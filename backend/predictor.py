"""ML inference wrapper loading trained RandomForest / LSTM artifacts for 60-min forecasting."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
import torch
import torch.nn as nn

logger = logging.getLogger(__name__)

ARTIFACTS_DIR = Path(__file__).resolve().parent / "artifacts"
SENSOR_COLS = ["temperature", "humidity", "soil_moisture", "light"]
TARGET_COLS = ["temperature", "humidity", "soil_moisture"]
LAG_STEPS = [1, 2, 3, 6]
ROLLING_WINDOW = 6
DELTA_STEP = 3

PHYSICAL_BOUNDS = {
    "temperature": (-10.0, 60.0),
    "humidity": (0.0, 100.0),
    "soil_moisture": (0.0, 100.0),
}


class GreenhouseLSTM(nn.Module):
    """Matches the PyTorch LSTM architecture saved during ml_pipeline/train.py."""

    def __init__(self, input_size: int, hidden_size: int = 48, num_layers: int = 2, dropout: float = 0.15):
        super().__init__()
        self.lstm = nn.LSTM(
            input_size=input_size,
            hidden_size=hidden_size,
            num_layers=num_layers,
            batch_first=True,
            dropout=dropout if num_layers > 1 else 0.0,
        )
        self.head = nn.Sequential(
            nn.Linear(hidden_size, 24),
            nn.ReLU(),
            nn.Linear(24, 1),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        out, _ = self.lstm(x)
        return self.head(out[:, -1, :]).squeeze(-1)


class GreenhousePredictor:
    """Loads scaler and best per-target models from backend/artifacts/."""

    def __init__(self, artifacts_dir: Path = ARTIFACTS_DIR) -> None:
        self.artifacts_dir = artifacts_dir
        self.manifest: dict[str, Any] | None = None
        self.scaler = None
        self.models: dict[str, tuple[str, Any]] = {}
        self.load_artifacts()

    def load_artifacts(self) -> None:
        manifest_path = self.artifacts_dir / "model_manifest.json"
        scaler_path = self.artifacts_dir / "scaler.joblib"

        if not manifest_path.exists() or not scaler_path.exists():
            logger.warning(
                "ML artifacts not found in %s; using trend-extrapolation fallback until train.py is run.",
                self.artifacts_dir,
            )
            self.manifest = None
            self.scaler = None
            self.models = {}
            return

        self.manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        self.scaler = joblib.load(scaler_path)
        self.models = {}

        for target, meta in self.manifest["targets"].items():
            model_type = meta["model_type"]
            artifact_path = self.artifacts_dir / meta["artifact_file"]
            if model_type == "rf":
                self.models[target] = ("rf", joblib.load(artifact_path))
            elif model_type == "lstm":
                checkpoint = torch.load(artifact_path, map_location="cpu", weights_only=True)
                arch = checkpoint["arch"]
                net = GreenhouseLSTM(
                    input_size=arch["input_size"],
                    hidden_size=arch["hidden_size"],
                    num_layers=arch["num_layers"],
                    dropout=arch["dropout"],
                )
                net.load_state_dict(checkpoint["state_dict"])
                net.eval()
                self.models[target] = ("lstm", net)

        logger.info("Loaded ML artifacts for targets: %s", list(self.models.keys()))

    @property
    def is_ready(self) -> bool:
        return self.manifest is not None and self.scaler is not None and len(self.models) == len(TARGET_COLS)

    def _build_feature_matrix(self, readings: list[dict[str, Any]]) -> np.ndarray:
        """Build scaled feature matrix from chronological readings, padding short histories."""
        seq_len = int(self.manifest["seq_len"]) if self.manifest else 12
        min_rows_needed = seq_len + max(LAG_STEPS)  # 18 rows to have 12 valid feature rows

        df = pd.DataFrame(readings).copy()
        df["timestamp"] = pd.to_datetime(df["timestamp"], utc=True)
        df = df.sort_values("timestamp").reset_index(drop=True)

        if len(df) < min_rows_needed:
            pad_count = min_rows_needed - len(df)
            first_row = df.iloc[[0]].copy()
            pad_rows = []
            for idx in range(pad_count, 0, -1):
                r = first_row.copy()
                r["timestamp"] = first_row["timestamp"] - pd.Timedelta(minutes=10 * idx)
                pad_rows.append(r)
            df = pd.concat([*pad_rows, df], ignore_index=True)

        ts = pd.to_datetime(df["timestamp"], utc=True)
        hour_frac = ts.dt.hour + ts.dt.minute / 60.0
        df["hour_sin"] = np.sin(2.0 * np.pi * hour_frac / 24.0)
        df["hour_cos"] = np.cos(2.0 * np.pi * hour_frac / 24.0)

        for col in SENSOR_COLS:
            for lag in LAG_STEPS:
                df[f"{col}_lag_{lag}"] = df[col].shift(lag)
            df[f"{col}_roll_mean_{ROLLING_WINDOW}"] = (
                df[col].rolling(window=ROLLING_WINDOW, min_periods=1).mean()
            )
            df[f"{col}_delta_{DELTA_STEP}"] = df[col] - df[col].shift(DELTA_STEP)

        feature_cols = self.manifest["feature_columns"]
        valid = df[feature_cols].dropna()
        X_raw = valid.to_numpy(dtype=np.float32)
        return self.scaler.transform(X_raw).astype(np.float32)

    def predict(self, recent_readings: list[dict[str, Any]]) -> dict[str, Any]:
        """Predict temperature, humidity, and soil_moisture 60 minutes ahead."""
        if not recent_readings:
            raise ValueError("At least one reading is required for prediction.")

        if not self.is_ready:
            return self._fallback_predict(recent_readings)

        X_scaled = self._build_feature_matrix(recent_readings)
        seq_len = int(self.manifest["seq_len"])
        latest_row = X_scaled[-1:].astype(np.float32)
        latest_window = X_scaled[-seq_len:][np.newaxis, :, :].astype(np.float32)

        predictions: dict[str, float] = {}
        model_info: dict[str, str] = {}

        for target in TARGET_COLS:
            model_type, model = self.models[target]
            if model_type == "rf":
                pred = float(model.predict(latest_row)[0])
            else:
                with torch.no_grad():
                    pred = float(model(torch.from_numpy(latest_window)).item())

            low, high = PHYSICAL_BOUNDS[target]
            predictions[target] = round(float(np.clip(pred, low, high)), 2)
            model_info[target] = model_type.upper()

        return {
            "horizon_minutes": int(self.manifest.get("forecast_horizon_minutes", 60)),
            "predicted_temperature": predictions["temperature"],
            "predicted_humidity": predictions["humidity"],
            "predicted_soil_moisture": predictions["soil_moisture"],
            "model_info": model_info,
        }

    def _fallback_predict(self, recent_readings: list[dict[str, Any]]) -> dict[str, Any]:
        """Simple momentum fallback only when model artifacts are absent."""
        latest = recent_readings[-1]
        prev = recent_readings[-min(len(recent_readings), 3)]
        out: dict[str, float] = {}
        for target in TARGET_COLS:
            delta = float(latest[target]) - float(prev[target])
            low, high = PHYSICAL_BOUNDS[target]
            out[target] = round(float(np.clip(float(latest[target]) + 0.8 * delta, low, high)), 2)

        return {
            "horizon_minutes": 60,
            "predicted_temperature": out["temperature"],
            "predicted_humidity": out["humidity"],
            "predicted_soil_moisture": out["soil_moisture"],
            "model_info": {t: "FALLBACK" for t in TARGET_COLS},
        }

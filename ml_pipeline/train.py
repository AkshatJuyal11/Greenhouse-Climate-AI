"""Train and compare RandomForestRegressor and PyTorch LSTM models for 60-min greenhouse forecasting."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import torch
import torch.nn as nn
from sklearn.ensemble import RandomForestRegressor
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.preprocessing import StandardScaler
from torch.utils.data import DataLoader, TensorDataset

from features import (
    FORECAST_HORIZON,
    SEQ_LEN,
    TARGET_COLS,
    clean_and_validate,
    engineer_features,
)


class GreenhouseLSTM(nn.Module):
    """Compact LSTM regressor over sliding windows of engineered features."""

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
        last_hidden = out[:, -1, :]
        return self.head(last_hidden).squeeze(-1)


def compute_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> dict[str, float]:
    mae = float(mean_absolute_error(y_true, y_pred))
    rmse = float(np.sqrt(mean_squared_error(y_true, y_pred)))
    r2 = float(r2_score(y_true, y_pred))
    return {"mae": round(mae, 4), "rmse": round(rmse, 4), "r2": round(r2, 4)}


def build_sequences(
    X_scaled: np.ndarray,
    y_values: np.ndarray,
    indices: np.ndarray,
    seq_len: int = SEQ_LEN,
) -> tuple[np.ndarray, np.ndarray]:
    """Create sliding windows [i - seq_len + 1 .. i] for each target index i."""
    valid_idx = [i for i in indices if i >= seq_len - 1]
    seqs = np.stack([X_scaled[i - seq_len + 1 : i + 1] for i in valid_idx], axis=0)
    targets = y_values[valid_idx]
    return seqs.astype(np.float32), targets.astype(np.float32)


def train_lstm_model(
    X_train_seq: np.ndarray,
    y_train_seq: np.ndarray,
    X_val_seq: np.ndarray,
    y_val_seq: np.ndarray,
    input_size: int,
    epochs: int = 40,
    batch_size: int = 64,
    lr: float = 1e-3,
    seed: int = 42,
) -> tuple[GreenhouseLSTM, dict[str, int | float]]:
    torch.manual_seed(seed)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    hidden_size = 48
    num_layers = 2
    dropout = 0.15
    model = GreenhouseLSTM(
        input_size=input_size,
        hidden_size=hidden_size,
        num_layers=num_layers,
        dropout=dropout,
    ).to(device)

    optimizer = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    scheduler = torch.optim.lr_scheduler.ReduceLROnPlateau(optimizer, mode="min", factor=0.5, patience=4)
    criterion = nn.MSELoss()

    train_loader = DataLoader(
        TensorDataset(torch.from_numpy(X_train_seq), torch.from_numpy(y_train_seq)),
        batch_size=batch_size,
        shuffle=True,
    )

    X_val_t = torch.from_numpy(X_val_seq).to(device)
    y_val_t = torch.from_numpy(y_val_seq).to(device)

    best_val_loss = float("inf")
    best_state = None
    patience_left = 8

    for _epoch in range(epochs):
        model.train()
        for xb, yb in train_loader:
            xb, yb = xb.to(device), yb.to(device)
            optimizer.zero_grad()
            preds = model(xb)
            loss = criterion(preds, yb)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
            optimizer.step()

        model.eval()
        with torch.no_grad():
            val_preds = model(X_val_t)
            val_loss = float(criterion(val_preds, y_val_t).item())

        scheduler.step(val_loss)
        if val_loss < best_val_loss - 1e-5:
            best_val_loss = val_loss
            best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
            patience_left = 8
        else:
            patience_left -= 1
            if patience_left <= 0:
                break

    if best_state is not None:
        model.load_state_dict(best_state)

    model.cpu().eval()
    arch_config = {
        "input_size": input_size,
        "hidden_size": hidden_size,
        "num_layers": num_layers,
        "dropout": dropout,
        "seq_len": SEQ_LEN,
    }
    return model, arch_config


def predict_lstm(model: GreenhouseLSTM, X_seq: np.ndarray) -> np.ndarray:
    model.eval()
    with torch.no_grad():
        preds = model(torch.from_numpy(X_seq))
    return preds.numpy()


def main() -> None:
    parser = argparse.ArgumentParser(description="Train RF and LSTM greenhouse forecast models.")
    parser.add_argument(
        "--data",
        type=Path,
        default=Path(__file__).resolve().parent.parent / "dataset" / "greenhouse_data.csv",
        help="Path to greenhouse_data.csv",
    )
    parser.add_argument(
        "--artifacts-dir",
        type=Path,
        default=Path(__file__).resolve().parent.parent / "backend" / "artifacts",
        help="Directory to save best models, scaler, and manifest.",
    )
    parser.add_argument("--epochs", type=int, default=40, help="Max LSTM training epochs.")
    args = parser.parse_args()

    if not args.data.exists():
        raise FileNotFoundError(
            f"Dataset not found at {args.data}. Run dataset/generate_dataset.py first."
        )

    raw_df = pd.read_csv(args.data)
    clean_df = clean_and_validate(raw_df)
    feat_df, feature_cols = engineer_features(clean_df)

    # Create 6-step (60-minute) ahead targets
    for target in TARGET_COLS:
        feat_df[f"target_{target}"] = feat_df[target].shift(-FORECAST_HORIZON)

    # Drop initial lag rows (first 6) and trailing horizon rows (last 6)
    valid_df = feat_df.dropna().reset_index(drop=True)
    n_total = len(valid_df)
    n_train = int(n_total * 0.70)
    n_val = int(n_total * 0.15)

    train_idx = np.arange(0, n_train)
    val_idx = np.arange(n_train, n_train + n_val)
    test_idx = np.arange(n_train + n_val, n_total)

    X_all = valid_df[feature_cols].to_numpy(dtype=np.float32)

    # Fit StandardScaler strictly on train split
    scaler = StandardScaler()
    scaler.fit(X_all[train_idx])
    X_scaled = scaler.transform(X_all).astype(np.float32)

    args.artifacts_dir.mkdir(parents=True, exist_ok=True)
    scaler_path = args.artifacts_dir / "scaler.joblib"
    joblib.dump(scaler, scaler_path)

    comparison_rows: list[dict[str, object]] = []
    manifest_targets: dict[str, dict[str, object]] = {}

    for target in TARGET_COLS:
        y_all = valid_df[f"target_{target}"].to_numpy(dtype=np.float32)

        # 1. Baseline: RandomForestRegressor
        rf = RandomForestRegressor(
            n_estimators=200,
            max_depth=14,
            min_samples_leaf=3,
            random_state=42,
            n_jobs=-1,
        )
        rf.fit(X_scaled[train_idx], y_all[train_idx])
        rf_val_preds = rf.predict(X_scaled[val_idx])
        rf_test_preds = rf.predict(X_scaled[test_idx])
        rf_val_metrics = compute_metrics(y_all[val_idx], rf_val_preds)
        rf_test_metrics = compute_metrics(y_all[test_idx], rf_test_preds)

        comparison_rows.append(
            {
                "Target": target,
                "Model": "RandomForest",
                "Val_RMSE": rf_val_metrics["rmse"],
                "Test_MAE": rf_test_metrics["mae"],
                "Test_RMSE": rf_test_metrics["rmse"],
                "Test_R2": rf_test_metrics["r2"],
            }
        )

        # 2. Sequence Model: Compact PyTorch LSTM (window = 12)
        X_train_seq, y_train_seq = build_sequences(X_scaled, y_all, train_idx, seq_len=SEQ_LEN)
        X_val_seq, y_val_seq = build_sequences(X_scaled, y_all, val_idx, seq_len=SEQ_LEN)
        X_test_seq, y_test_seq = build_sequences(X_scaled, y_all, test_idx, seq_len=SEQ_LEN)

        lstm_model, lstm_arch = train_lstm_model(
            X_train_seq,
            y_train_seq,
            X_val_seq,
            y_val_seq,
            input_size=len(feature_cols),
            epochs=args.epochs,
        )
        lstm_val_preds = predict_lstm(lstm_model, X_val_seq)
        lstm_test_preds = predict_lstm(lstm_model, X_test_seq)
        lstm_val_metrics = compute_metrics(y_val_seq, lstm_val_preds)
        lstm_test_metrics = compute_metrics(y_test_seq, lstm_test_preds)

        comparison_rows.append(
            {
                "Target": target,
                "Model": "LSTM (seq=12)",
                "Val_RMSE": lstm_val_metrics["rmse"],
                "Test_MAE": lstm_test_metrics["mae"],
                "Test_RMSE": lstm_test_metrics["rmse"],
                "Test_R2": lstm_test_metrics["r2"],
            }
        )

        # Select best model per target based on validation RMSE
        if lstm_val_metrics["rmse"] < rf_val_metrics["rmse"]:
            best_type = "lstm"
            artifact_name = f"lstm_{target}.pt"
            torch.save(
                {"state_dict": lstm_model.state_dict(), "arch": lstm_arch},
                args.artifacts_dir / artifact_name,
            )
            best_test = lstm_test_metrics
            best_val = lstm_val_metrics
        else:
            best_type = "rf"
            artifact_name = f"rf_{target}.joblib"
            joblib.dump(rf, args.artifacts_dir / artifact_name)
            best_test = rf_test_metrics
            best_val = rf_val_metrics

        manifest_targets[target] = {
            "model_type": best_type,
            "artifact_file": artifact_name,
            "val_metrics": best_val,
            "test_metrics": best_test,
        }

    manifest = {
        "feature_columns": feature_cols,
        "target_columns": TARGET_COLS,
        "forecast_horizon_steps": FORECAST_HORIZON,
        "forecast_horizon_minutes": FORECAST_HORIZON * 10,
        "seq_len": SEQ_LEN,
        "scaler_file": "scaler.joblib",
        "split_sizes": {
            "train": len(train_idx),
            "val": len(val_idx),
            "test": len(test_idx),
        },
        "targets": manifest_targets,
    }
    manifest_path = args.artifacts_dir / "model_manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    results_df = pd.DataFrame(comparison_rows)
    print("\n=== 60-Minute Forecast Model Comparison (70/15/15 Chronological Split) ===")
    print(results_df.to_string(index=False))
    print("\nSelected best models saved to:", args.artifacts_dir)
    for target, info in manifest_targets.items():
        print(
            f"  - {target}: {info['model_type'].upper()} ({info['artifact_file']}) "
            f"| Test MAE={info['test_metrics']['mae']}, RMSE={info['test_metrics']['rmse']}, "
            f"R2={info['test_metrics']['r2']}"
        )


if __name__ == "__main__":
    main()

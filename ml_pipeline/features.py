"""Feature engineering and data validation shared by training and inference."""

from __future__ import annotations

import numpy as np
import pandas as pd

SENSOR_COLS = ["temperature", "humidity", "soil_moisture", "light"]
TARGET_COLS = ["temperature", "humidity", "soil_moisture"]
LAG_STEPS = [1, 2, 3, 6]
ROLLING_WINDOW = 6
DELTA_STEP = 3
SEQ_LEN = 12
FORECAST_HORIZON = 6  # 6 x 10-minute intervals = 60 minutes ahead

PHYSICAL_BOUNDS = {
    "temperature": (-10.0, 60.0),
    "humidity": (0.0, 100.0),
    "soil_moisture": (0.0, 100.0),
    "light": (0.0, 150000.0),
}


def clean_and_validate(df: pd.DataFrame) -> pd.DataFrame:
    """Sort chronologically, coerce numeric types, and clip/interpolate outliers."""
    cleaned = df.copy()
    cleaned["timestamp"] = pd.to_datetime(cleaned["timestamp"], utc=True, errors="coerce")
    cleaned = cleaned.dropna(subset=["timestamp"]).sort_values("timestamp").reset_index(drop=True)

    for col in SENSOR_COLS:
        cleaned[col] = pd.to_numeric(cleaned[col], errors="coerce")
        low, high = PHYSICAL_BOUNDS[col]
        # Replace out-of-range spikes with NaN before interpolation
        cleaned.loc[(cleaned[col] < low) | (cleaned[col] > high), col] = np.nan

        # Mild IQR-based extreme jump check only for wildly corrupted sensor glitches
        q1 = cleaned[col].quantile(0.01)
        q99 = cleaned[col].quantile(0.99)
        iqr_span = max(q99 - q1, 1.0)
        cleaned.loc[
            (cleaned[col] < q1 - 3.0 * iqr_span) | (cleaned[col] > q99 + 3.0 * iqr_span),
            col,
        ] = np.nan

        cleaned[col] = cleaned[col].interpolate(method="linear").bfill().ffill()
        cleaned[col] = cleaned[col].clip(low, high)

    return cleaned


def engineer_features(df: pd.DataFrame) -> tuple[pd.DataFrame, list[str]]:
    """Build cyclical time, lag, rolling mean, and delta features for all 4 variables."""
    feat = df.copy()

    ts = pd.to_datetime(feat["timestamp"], utc=True)
    hour_frac = ts.dt.hour + ts.dt.minute / 60.0
    feat["hour_sin"] = np.sin(2.0 * np.pi * hour_frac / 24.0)
    feat["hour_cos"] = np.cos(2.0 * np.pi * hour_frac / 24.0)

    feature_cols: list[str] = ["hour_sin", "hour_cos", *SENSOR_COLS]

    for col in SENSOR_COLS:
        for lag in LAG_STEPS:
            lag_col = f"{col}_lag_{lag}"
            feat[lag_col] = feat[col].shift(lag)
            feature_cols.append(lag_col)

        roll_col = f"{col}_roll_mean_{ROLLING_WINDOW}"
        feat[roll_col] = feat[col].rolling(window=ROLLING_WINDOW, min_periods=1).mean()
        feature_cols.append(roll_col)

        delta_col = f"{col}_delta_{DELTA_STEP}"
        feat[delta_col] = feat[col] - feat[col].shift(DELTA_STEP)
        feature_cols.append(delta_col)

    return feat, feature_cols

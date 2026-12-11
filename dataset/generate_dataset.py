"""Synthetic time-series generator for greenhouse microclimate monitoring.

Generates 30 days of 10-minute interval readings (4,320 rows) with realistic
diurnal curves, inverse temperature-humidity correlation, evapotranspiration-driven
soil moisture decay with watering spikes, and occasional heatwave/dry-spell
anomalies so predictive and threshold alert rules trigger naturally.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd


DEFAULT_ROWS = 30 * 24 * 6  # 4,320 rows (30 days at 10-minute intervals)


def generate_greenhouse_dataset(
    num_rows: int = DEFAULT_ROWS,
    seed: int = 42,
    start_time: datetime | None = None,
) -> pd.DataFrame:
    """Generate a synthetic greenhouse microclimate DataFrame."""
    rng = np.random.default_rng(seed)

    if start_time is None:
        # End near a consistent recent timestamp or start 30 days prior
        start_time = datetime(2026, 11, 10, 0, 0, 0, tzinfo=timezone.utc)

    timestamps = [start_time + timedelta(minutes=10 * i) for i in range(num_rows)]
    hours = np.array([ts.hour + ts.minute / 60.0 for ts in timestamps])
    days = np.arange(num_rows) / (24.0 * 6.0)

    # 1. Light intensity (lux): daytime solar bell curve (~06:00 to ~18:30) with cloud dips
    solar_elevation = np.sin(np.pi * (hours - 6.0) / 12.5)
    solar_elevation = np.clip(solar_elevation, 0.0, None)
    # Cloud cover slow random walk (0.65 to 1.05)
    cloud_noise = np.zeros(num_rows)
    cloud_val = 0.92
    for i in range(num_rows):
        cloud_val = 0.92 * cloud_val + 0.08 * rng.normal(0.92, 0.14)
        cloud_noise[i] = np.clip(cloud_val, 0.55, 1.05)

    day_clear_factor = 1.0 + 0.08 * np.sin(2.0 * np.pi * days / 7.0)
    light = 52000.0 * (solar_elevation ** 1.35) * cloud_noise * day_clear_factor
    # Add small sensor noise during daytime only
    light = np.where(solar_elevation > 0.02, light + rng.normal(0, 450, num_rows), 0.0)
    light = np.clip(light, 0.0, 85000.0)

    # 2. Temperature (°C): diurnal curve peaking around 14:30 + weather drift + anomalies
    # Phase shift so peak is ~14.5h (sin peaks at pi/2 -> 14.5 - 8.5 = 6h)
    diurnal_temp = 23.0 + 5.2 * np.sin(2.0 * np.pi * (hours - 8.5) / 24.0)
    weather_drift = 1.4 * np.sin(2.0 * np.pi * days / 9.5)

    # Smooth AR(1) micro-fluctuation
    temp_ar = np.zeros(num_rows)
    t_err = 0.0
    for i in range(num_rows):
        t_err = 0.85 * t_err + rng.normal(0.0, 0.22)
        temp_ar[i] = t_err

    # Inject heatwave and cold-snap anomalies
    anomaly_temp = np.zeros(num_rows)
    # Day 7.5 - 9.0: afternoon heatwave (+6.8 °C peak)
    heatwave_1 = np.exp(-0.5 * ((days - 8.3) / 0.45) ** 2) * 6.8
    # Day 22.0 - 23.5: late heatwave (+7.5 °C peak)
    heatwave_2 = np.exp(-0.5 * ((days - 22.7) / 0.40) ** 2) * 7.5
    # Day 15.0 - 15.8: chilly damp night (-6.5 °C)
    cold_snap = -np.exp(-0.5 * ((days - 15.2) / 0.28) ** 2) * 6.5
    # Day 28.0 - 29.2: warm bright spell (+5.5 °C)
    heatwave_3 = np.exp(-0.5 * ((days - 28.6) / 0.35) ** 2) * 5.5
    anomaly_temp = heatwave_1 + heatwave_2 + cold_snap + heatwave_3

    temperature = diurnal_temp + weather_drift + temp_ar + anomaly_temp
    # Mild coupling with solar irradiance
    temperature += 0.000025 * (light - 15000.0)
    temperature = np.clip(temperature, 8.0, 44.0)

    # 3. Relative Humidity (%): inversely correlated with temperature + moisture drift
    hum_ar = np.zeros(num_rows)
    h_err = 0.0
    for i in range(num_rows):
        h_err = 0.86 * h_err + rng.normal(0.0, 0.65)
        hum_ar[i] = h_err

    # Baseline inverse relation: ~65% at 23°C, drops ~2.3% per °C rise
    humidity = 66.0 - 2.25 * (temperature - 23.0) + hum_ar
    # High humidity spike during cold snap (condensation risk)
    humidity += np.exp(-0.5 * ((days - 15.2) / 0.35) ** 2) * 10.0
    # Extra dry air during heatwaves
    humidity -= np.exp(-0.5 * ((days - 22.7) / 0.45) ** 2) * 8.0
    humidity = np.clip(humidity, 18.0, 97.0)

    # 4. Soil Moisture (%): gradual evapotranspiration decay + periodic watering spikes
    soil_moisture = np.zeros(num_rows)
    sm = 62.0
    # Regular watering roughly every ~2.3 days, except skipped around day 21-24 for dry spell
    watering_days = [2.3, 4.7, 7.1, 9.6, 12.0, 14.4, 16.8, 19.2, 24.4, 26.8, 29.1]
    watering_indices = {int(round(d * 24 * 6)) for d in watering_days}

    for i in range(num_rows):
        # Evapotranspiration rate increases with temperature, light, and dry air (VPD proxy)
        vpd_proxy = max(0.35, (temperature[i] - 10.0) / 14.0) * (1.15 - humidity[i] / 115.0)
        light_factor = 1.0 + 0.85 * (light[i] / 50000.0)
        decay = 0.10 * vpd_proxy * light_factor + rng.normal(0.0, 0.045)
        sm = sm - max(0.015, decay)

        if i in watering_indices:
            # Irrigation pulse brings soil moisture back toward 68-75%
            sm = min(75.0, sm + rng.uniform(30.0, 38.0))
        elif i - 1 in watering_indices:
            # Brief settling step right after irrigation
            sm = min(75.0, sm + rng.uniform(2.0, 4.0))

        sm = float(np.clip(sm, 16.0, 82.0))
        soil_moisture[i] = sm

    df = pd.DataFrame(
        {
            "timestamp": [ts.isoformat() for ts in timestamps],
            "temperature": np.round(temperature, 2),
            "humidity": np.round(humidity, 2),
            "soil_moisture": np.round(soil_moisture, 2),
            "light": np.round(light, 1),
        }
    )
    return df


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate synthetic greenhouse telemetry CSV.")
    parser.add_argument(
        "--output",
        type=Path,
        default=Path(__file__).resolve().parent / "greenhouse_data.csv",
        help="Output CSV path (default: dataset/greenhouse_data.csv).",
    )
    parser.add_argument("--rows", type=int, default=DEFAULT_ROWS, help="Number of 10-min rows.")
    parser.add_argument("--seed", type=int, default=42, help="Random seed.")
    args = parser.parse_args()

    args.output.parent.mkdir(parents=True, exist_ok=True)
    df = generate_greenhouse_dataset(num_rows=args.rows, seed=args.seed)
    df.to_csv(args.output, index=False)

    print(f"Generated {len(df)} rows -> {args.output}")
    print(df.describe().round(2).to_string())


if __name__ == "__main__":
    main()

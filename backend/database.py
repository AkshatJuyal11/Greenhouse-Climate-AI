"""SQLite persistence layer for readings, forecasts, crop targets, alerts, and push tokens."""

from __future__ import annotations

import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Iterator

import pandas as pd

BACKEND_DIR = Path(__file__).resolve().parent
DEFAULT_DB_PATH = BACKEND_DIR / "greenhouse.db"
DATASET_PATH = BACKEND_DIR.parent / "dataset" / "greenhouse_data.csv"

DEFAULT_TARGETS = [
    {
        "parameter": "temperature",
        "unit": "°C",
        "target_min": 18.0,
        "target_max": 30.0,
        "hard_min": 12.0,
        "hard_max": 35.0,
        "hysteresis": 0.8,
    },
    {
        "parameter": "humidity",
        "unit": "%",
        "target_min": 45.0,
        "target_max": 80.0,
        "hard_min": 30.0,
        "hard_max": 90.0,
        "hysteresis": 2.0,
    },
    {
        "parameter": "soil_moisture",
        "unit": "%",
        "target_min": 40.0,
        "target_max": 75.0,
        "hard_min": 25.0,
        "hard_max": 85.0,
        "hysteresis": 2.0,
    },
    {
        "parameter": "light",
        "unit": "lux",
        "target_min": 0.0,
        "target_max": 55000.0,
        "hard_min": 0.0,
        "hard_max": 75000.0,
        "hysteresis": 1000.0,
    },
]


def get_db_path() -> Path:
    env_path = os.getenv("GREENHOUSE_DB_PATH")
    return Path(env_path) if env_path else DEFAULT_DB_PATH


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


@contextmanager
def get_connection() -> Iterator[sqlite3.Connection]:
    db_path = get_db_path()
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    """Create tables and seed default crop targets if absent."""
    now = utc_now_iso()
    with get_connection() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS readings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp TEXT NOT NULL,
                temperature REAL NOT NULL,
                humidity REAL NOT NULL,
                soil_moisture REAL NOT NULL,
                light REAL NOT NULL,
                source TEXT NOT NULL DEFAULT 'manual',
                created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_readings_timestamp ON readings(timestamp);

            CREATE TABLE IF NOT EXISTS forecasts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                reading_id INTEGER NOT NULL,
                generated_at TEXT NOT NULL,
                horizon_minutes INTEGER NOT NULL,
                predicted_temperature REAL NOT NULL,
                predicted_humidity REAL NOT NULL,
                predicted_soil_moisture REAL NOT NULL,
                model_info_json TEXT NOT NULL,
                FOREIGN KEY (reading_id) REFERENCES readings(id)
            );

            CREATE TABLE IF NOT EXISTS crop_targets (
                parameter TEXT PRIMARY KEY,
                unit TEXT NOT NULL,
                target_min REAL NOT NULL,
                target_max REAL NOT NULL,
                hard_min REAL NOT NULL,
                hard_max REAL NOT NULL,
                hysteresis REAL NOT NULL DEFAULT 0.5,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS alerts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                parameter TEXT NOT NULL,
                severity TEXT NOT NULL,
                trigger_type TEXT NOT NULL,
                direction TEXT NOT NULL,
                metric_value REAL NOT NULL,
                threshold_value REAL NOT NULL,
                title TEXT NOT NULL,
                message TEXT NOT NULL,
                acknowledged INTEGER NOT NULL DEFAULT 0,
                acknowledged_at TEXT
            );

            CREATE TABLE IF NOT EXISTS alert_state (
                parameter TEXT PRIMARY KEY,
                last_high_alert_at TEXT,
                last_low_alert_at TEXT,
                active_high INTEGER NOT NULL DEFAULT 0,
                active_low INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS devices (
                token TEXT PRIMARY KEY,
                platform TEXT NOT NULL,
                device_name TEXT,
                registered_at TEXT NOT NULL,
                last_seen_at TEXT NOT NULL
            );
            """
        )

        for item in DEFAULT_TARGETS:
            conn.execute(
                """
                INSERT OR IGNORE INTO crop_targets
                (parameter, unit, target_min, target_max, hard_min, hard_max, hysteresis, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    item["parameter"],
                    item["unit"],
                    item["target_min"],
                    item["target_max"],
                    item["hard_min"],
                    item["hard_max"],
                    item["hysteresis"],
                    now,
                ),
            )
            conn.execute(
                """
                INSERT OR IGNORE INTO alert_state (parameter, active_high, active_low)
                VALUES (?, 0, 0)
                """,
                (item["parameter"],),
            )


def seed_history_if_empty(max_rows: int = 144) -> int:
    """Seed recent 24h synthetic history on first run so charts and ML lags work immediately."""
    with get_connection() as conn:
        count = conn.execute("SELECT COUNT(*) FROM readings").fetchone()[0]
        if count > 0 or not DATASET_PATH.exists():
            return 0

        df = pd.read_csv(DATASET_PATH).tail(max_rows).reset_index(drop=True)
        now = datetime.now(timezone.utc)
        n = len(df)
        inserted = 0
        for idx, row in df.iterrows():
            ts = now - timedelta(minutes=10 * (n - idx))
            ts_iso = ts.isoformat()
            conn.execute(
                """
                INSERT INTO readings (timestamp, temperature, humidity, soil_moisture, light, source, created_at)
                VALUES (?, ?, ?, ?, ?, 'sensor', ?)
                """,
                (
                    ts_iso,
                    float(row["temperature"]),
                    float(row["humidity"]),
                    float(row["soil_moisture"]),
                    float(row["light"]),
                    ts_iso,
                ),
            )
            inserted += 1
        return inserted


def insert_reading(
    timestamp: str,
    temperature: float,
    humidity: float,
    soil_moisture: float,
    light: float,
    source: str,
) -> dict[str, Any]:
    created_at = utc_now_iso()
    with get_connection() as conn:
        cur = conn.execute(
            """
            INSERT INTO readings (timestamp, temperature, humidity, soil_moisture, light, source, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (timestamp, temperature, humidity, soil_moisture, light, source, created_at),
        )
        row_id = cur.lastrowid
        row = conn.execute("SELECT * FROM readings WHERE id = ?", (row_id,)).fetchone()
        return dict(row)


def get_recent_readings(limit: int = 24) -> list[dict[str, Any]]:
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT * FROM readings
            ORDER BY timestamp DESC, id DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
    return [dict(r) for r in reversed(rows)]


def get_readings_since(since_iso: str) -> list[dict[str, Any]]:
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT * FROM readings
            WHERE timestamp >= ?
            ORDER BY timestamp ASC, id ASC
            """,
            (since_iso,),
        ).fetchall()
    return [dict(r) for r in rows]


def get_latest_reading() -> dict[str, Any] | None:
    with get_connection() as conn:
        row = conn.execute(
            "SELECT * FROM readings ORDER BY timestamp DESC, id DESC LIMIT 1"
        ).fetchone()
    return dict(row) if row else None


def insert_forecast(
    reading_id: int,
    horizon_minutes: int,
    predicted_temperature: float,
    predicted_humidity: float,
    predicted_soil_moisture: float,
    model_info: dict[str, str],
) -> dict[str, Any]:
    generated_at = utc_now_iso()
    with get_connection() as conn:
        cur = conn.execute(
            """
            INSERT INTO forecasts (
                reading_id, generated_at, horizon_minutes,
                predicted_temperature, predicted_humidity, predicted_soil_moisture, model_info_json
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                reading_id,
                generated_at,
                horizon_minutes,
                predicted_temperature,
                predicted_humidity,
                predicted_soil_moisture,
                json.dumps(model_info),
            ),
        )
        row = conn.execute("SELECT * FROM forecasts WHERE id = ?", (cur.lastrowid,)).fetchone()
    return _format_forecast_row(dict(row))


def get_latest_forecast() -> dict[str, Any] | None:
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM forecasts ORDER BY id DESC LIMIT 1").fetchone()
    return _format_forecast_row(dict(row)) if row else None


def _format_forecast_row(row: dict[str, Any]) -> dict[str, Any]:
    row["model_info"] = json.loads(row.pop("model_info_json", "{}"))
    return row


def get_targets() -> list[dict[str, Any]]:
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT * FROM crop_targets ORDER BY CASE parameter "
            "WHEN 'temperature' THEN 1 "
            "WHEN 'humidity' THEN 2 "
            "WHEN 'soil_moisture' THEN 3 "
            "WHEN 'light' THEN 4 ELSE 5 END"
        ).fetchall()
    return [dict(r) for r in rows]


def update_targets(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    now = utc_now_iso()
    with get_connection() as conn:
        for item in items:
            existing = conn.execute(
                "SELECT * FROM crop_targets WHERE parameter = ?", (item["parameter"],)
            ).fetchone()
            if not existing:
                continue
            hard_min = item["hard_min"] if item.get("hard_min") is not None else existing["hard_min"]
            hard_max = item["hard_max"] if item.get("hard_max") is not None else existing["hard_max"]
            hysteresis = (
                item["hysteresis"] if item.get("hysteresis") is not None else existing["hysteresis"]
            )
            if hard_min > item["target_min"]:
                raise ValueError(f"{item['parameter']}: hard_min ({hard_min}) > target_min ({item['target_min']})")
            if hard_max < item["target_max"]:
                raise ValueError(f"{item['parameter']}: hard_max ({hard_max}) < target_max ({item['target_max']})")

            conn.execute(
                """
                UPDATE crop_targets
                SET target_min = ?, target_max = ?, hard_min = ?, hard_max = ?, hysteresis = ?, updated_at = ?
                WHERE parameter = ?
                """,
                (
                    item["target_min"],
                    item["target_max"],
                    hard_min,
                    hard_max,
                    hysteresis,
                    now,
                    item["parameter"],
                ),
            )
    return get_targets()


def insert_alert(
    parameter: str,
    severity: str,
    trigger_type: str,
    direction: str,
    metric_value: float,
    threshold_value: float,
    title: str,
    message: str,
) -> dict[str, Any]:
    created_at = utc_now_iso()
    with get_connection() as conn:
        cur = conn.execute(
            """
            INSERT INTO alerts (
                created_at, parameter, severity, trigger_type, direction,
                metric_value, threshold_value, title, message, acknowledged
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
            """,
            (
                created_at,
                parameter,
                severity,
                trigger_type,
                direction,
                metric_value,
                threshold_value,
                title,
                message,
            ),
        )
        row = conn.execute("SELECT * FROM alerts WHERE id = ?", (cur.lastrowid,)).fetchone()
    return _format_alert_row(dict(row))


def get_alerts(limit: int = 50) -> list[dict[str, Any]]:
    with get_connection() as conn:
        rows = conn.execute(
            "SELECT * FROM alerts ORDER BY id DESC LIMIT ?", (limit,)
        ).fetchall()
    return [_format_alert_row(dict(r)) for r in rows]


def acknowledge_alert(alert_id: int) -> dict[str, Any] | None:
    now = utc_now_iso()
    with get_connection() as conn:
        existing = conn.execute("SELECT * FROM alerts WHERE id = ?", (alert_id,)).fetchone()
        if not existing:
            return None
        conn.execute(
            "UPDATE alerts SET acknowledged = 1, acknowledged_at = COALESCE(acknowledged_at, ?) WHERE id = ?",
            (now, alert_id),
        )
        row = conn.execute("SELECT * FROM alerts WHERE id = ?", (alert_id,)).fetchone()
    return _format_alert_row(dict(row))


def _format_alert_row(row: dict[str, Any]) -> dict[str, Any]:
    row["acknowledged"] = bool(row["acknowledged"])
    return row


def get_alert_state(parameter: str) -> dict[str, Any]:
    with get_connection() as conn:
        row = conn.execute(
            "SELECT * FROM alert_state WHERE parameter = ?", (parameter,)
        ).fetchone()
    if row:
        return dict(row)
    return {
        "parameter": parameter,
        "last_high_alert_at": None,
        "last_low_alert_at": None,
        "active_high": 0,
        "active_low": 0,
    }


def save_alert_state(
    parameter: str,
    last_high_alert_at: str | None,
    last_low_alert_at: str | None,
    active_high: int,
    active_low: int,
) -> None:
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO alert_state (parameter, last_high_alert_at, last_low_alert_at, active_high, active_low)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(parameter) DO UPDATE SET
                last_high_alert_at = excluded.last_high_alert_at,
                last_low_alert_at = excluded.last_low_alert_at,
                active_high = excluded.active_high,
                active_low = excluded.active_low
            """,
            (parameter, last_high_alert_at, last_low_alert_at, active_high, active_low),
        )


def register_device(token: str, platform: str, device_name: str | None) -> dict[str, Any]:
    now = utc_now_iso()
    with get_connection() as conn:
        conn.execute(
            """
            INSERT INTO devices (token, platform, device_name, registered_at, last_seen_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(token) DO UPDATE SET
                platform = excluded.platform,
                device_name = COALESCE(excluded.device_name, devices.device_name),
                last_seen_at = excluded.last_seen_at
            """,
            (token, platform, device_name, now, now),
        )
        row = conn.execute("SELECT * FROM devices WHERE token = ?", (token,)).fetchone()
    return dict(row)


def get_registered_tokens() -> list[str]:
    with get_connection() as conn:
        rows = conn.execute("SELECT token FROM devices").fetchall()
    return [r["token"] for r in rows]

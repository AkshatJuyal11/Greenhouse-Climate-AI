"""Rule + ML predictive alert engine with cooldown windows and hysteresis."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import database

COOLDOWN_MINUTES = 30

PARAMETER_LABELS = {
    "temperature": ("Temperature", "°C"),
    "humidity": ("Humidity", "%"),
    "soil_moisture": ("Soil Moisture", "%"),
    "light": ("Light Intensity", "lux"),
}

ADVISORY_ACTIONS = {
    ("temperature", "high"): "Ventilation or shade cloth recommended",
    ("temperature", "low"): "Thermal retention and greenhouse sealing recommended",
    ("humidity", "high"): "Increase airflow / ventilation to prevent condensation",
    ("humidity", "low"): "Misting or humidification recommended",
    ("soil_moisture", "low"): "Irrigation recommended",
    ("soil_moisture", "high"): "Pause watering and verify drainage",
    ("light", "high"): "Deploy shade netting to avoid leaf scorch",
    ("light", "low"): "Supplemental grow lighting recommended",
}


def _parse_iso(ts: str | None) -> datetime | None:
    if not ts:
        return None
    try:
        dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _in_cooldown(last_alert_at: str | None, now: datetime, cooldown_minutes: int) -> bool:
    last_dt = _parse_iso(last_alert_at)
    if last_dt is None:
        return False
    return (now - last_dt) < timedelta(minutes=cooldown_minutes)


def _build_alert_copy(
    parameter: str,
    direction: str,
    severity: str,
    trigger_type: str,
    metric_value: float,
    threshold_value: float,
    horizon_minutes: int,
    is_hard_limit: bool,
) -> tuple[str, str]:
    label, unit = PARAMETER_LABELS[parameter]
    action = ADVISORY_ACTIONS[(parameter, direction)]
    comparator = "exceeds" if direction == "high" else "falls below"
    limit_kind = (
        f"hard safety {'ceiling' if direction == 'high' else 'floor'}"
        if is_hard_limit
        else f"{'upper' if direction == 'high' else 'lower'} target"
    )

    if trigger_type == "current":
        title = f"{'CRITICAL' if severity == 'critical' else 'Alert'}: {label} {'High' if direction == 'high' else 'Low'}"
        message = (
            f"{action}: current {label.lower()} {metric_value:.1f}{unit} "
            f"{comparator} {limit_kind} {threshold_value:.1f}{unit}."
        )
    else:
        title = (
            f"{'CRITICAL ' if severity == 'critical' else ''}Predictive Advisory: "
            f"{label} {'Spike' if direction == 'high' else 'Drop'}"
        )
        message = (
            f"{action}: predicted {label.lower()} {metric_value:.1f}{unit} "
            f"{comparator} {limit_kind} {threshold_value:.1f}{unit} in {horizon_minutes} mins."
        )
    return title, message


def evaluate_alerts(
    reading: dict[str, Any],
    forecast: dict[str, Any],
    targets: list[dict[str, Any]],
    cooldown_minutes: int = COOLDOWN_MINUTES,
) -> list[dict[str, Any]]:
    """Evaluate current and predicted readings against targets with cooldown and hysteresis."""
    now = datetime.now(timezone.utc)
    now_iso = now.isoformat()
    horizon = int(forecast.get("horizon_minutes", 60))

    predicted_map = {
        "temperature": forecast.get("predicted_temperature"),
        "humidity": forecast.get("predicted_humidity"),
        "soil_moisture": forecast.get("predicted_soil_moisture"),
        "light": None,
    }

    triggered: list[dict[str, Any]] = []

    for cfg in targets:
        param = cfg["parameter"]
        curr_val = float(reading[param])
        pred_val = predicted_map.get(param)
        if pred_val is not None:
            pred_val = float(pred_val)

        target_min = float(cfg["target_min"])
        target_max = float(cfg["target_max"])
        hard_min = float(cfg["hard_min"])
        hard_max = float(cfg["hard_max"])
        hyst = float(cfg.get("hysteresis", 0.5))

        state = database.get_alert_state(param)
        last_high_at = state["last_high_alert_at"]
        last_low_at = state["last_low_alert_at"]
        active_high = int(state["active_high"])
        active_low = int(state["active_low"])

        # Evaluate HIGH breach candidate (current hard -> current target -> predicted hard -> predicted target)
        high_candidate = None
        if curr_val > hard_max:
            high_candidate = ("critical", "current", curr_val, hard_max, True)
        elif curr_val > target_max:
            high_candidate = ("critical", "current", curr_val, target_max, False)
        elif pred_val is not None and pred_val > hard_max:
            high_candidate = ("critical", "predicted", pred_val, hard_max, True)
        elif pred_val is not None and pred_val > target_max:
            high_candidate = ("advisory", "predicted", pred_val, target_max, False)

        # Hysteresis check for high condition
        max_seen_high = max(curr_val, pred_val) if pred_val is not None else curr_val
        if high_candidate is not None:
            if not active_high or not _in_cooldown(last_high_at, now, cooldown_minutes):
                severity, trigger_type, metric_val, thresh_val, is_hard = high_candidate
                title, message = _build_alert_copy(
                    param, "high", severity, trigger_type, metric_val, thresh_val, horizon, is_hard
                )
                alert = database.insert_alert(
                    parameter=param,
                    severity=severity,
                    trigger_type=trigger_type,
                    direction="high",
                    metric_value=round(metric_val, 2),
                    threshold_value=round(thresh_val, 2),
                    title=title,
                    message=message,
                )
                triggered.append(alert)
                last_high_at = now_iso
            active_high = 1
        elif active_high and max_seen_high <= (target_max - hyst):
            active_high = 0

        # Evaluate LOW breach candidate
        low_candidate = None
        if curr_val < hard_min:
            low_candidate = ("critical", "current", curr_val, hard_min, True)
        elif curr_val < target_min:
            low_candidate = ("critical", "current", curr_val, target_min, False)
        elif pred_val is not None and pred_val < hard_min:
            low_candidate = ("critical", "predicted", pred_val, hard_min, True)
        elif pred_val is not None and pred_val < target_min:
            low_candidate = ("advisory", "predicted", pred_val, target_min, False)

        min_seen_low = min(curr_val, pred_val) if pred_val is not None else curr_val
        if low_candidate is not None:
            if not active_low or not _in_cooldown(last_low_at, now, cooldown_minutes):
                severity, trigger_type, metric_val, thresh_val, is_hard = low_candidate
                title, message = _build_alert_copy(
                    param, "low", severity, trigger_type, metric_val, thresh_val, horizon, is_hard
                )
                alert = database.insert_alert(
                    parameter=param,
                    severity=severity,
                    trigger_type=trigger_type,
                    direction="low",
                    metric_value=round(metric_val, 2),
                    threshold_value=round(thresh_val, 2),
                    title=title,
                    message=message,
                )
                triggered.append(alert)
                last_low_at = now_iso
            active_low = 1
        elif active_low and min_seen_low >= (target_min + hyst):
            active_low = 0

        database.save_alert_state(
            parameter=param,
            last_high_alert_at=last_high_at,
            last_low_alert_at=last_low_at,
            active_high=active_high,
            active_low=active_low,
        )

    return triggered

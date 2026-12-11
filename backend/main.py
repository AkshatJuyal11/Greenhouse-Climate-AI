"""FastAPI application for Greenhouse Climate Optimization & Predictive Alerts."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

import alert_engine
import database
import notifier
from models import (
    AlertOut,
    DashboardResponse,
    DeviceRegisterRequest,
    DeviceRegisterResponse,
    ReadingCreate,
    ReadingIngestResponse,
    TargetConfigItem,
    TargetsUpdateRequest,
)
from predictor import GreenhousePredictor

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)

predictor: GreenhousePredictor | None = None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global predictor
    database.init_db()
    seeded = database.seed_history_if_empty()
    predictor = GreenhousePredictor()

    if seeded > 0 and database.get_latest_forecast() is None:
        recent = database.get_recent_readings(limit=24)
        if recent:
            pred = predictor.predict(recent)
            database.insert_forecast(
                reading_id=recent[-1]["id"],
                horizon_minutes=pred["horizon_minutes"],
                predicted_temperature=pred["predicted_temperature"],
                predicted_humidity=pred["predicted_humidity"],
                predicted_soil_moisture=pred["predicted_soil_moisture"],
                model_info=pred["model_info"],
            )
            logger.info("Seeded %d historical readings and generated initial forecast.", seeded)
    yield


app = FastAPI(
    title="Greenhouse Climate Optimization & Predictive Alert API",
    version="1.0.0",
    description="Notification-only greenhouse microclimate forecasting and alert service.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _get_predictor() -> GreenhousePredictor:
    global predictor
    if predictor is None:
        predictor = GreenhousePredictor()
    return predictor


@app.get("/health")
def health_check() -> dict[str, object]:
    pred = _get_predictor()
    return {
        "status": "ok",
        "ml_artifacts_loaded": pred.is_ready,
    }


@app.post("/api/readings", response_model=ReadingIngestResponse)
async def ingest_reading(payload: ReadingCreate) -> ReadingIngestResponse:
    ts = payload.timestamp or datetime.now(timezone.utc)
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=timezone.utc)
    ts_iso = ts.isoformat()

    saved_reading = database.insert_reading(
        timestamp=ts_iso,
        temperature=round(payload.temperature, 2),
        humidity=round(payload.humidity, 2),
        soil_moisture=round(payload.soil_moisture, 2),
        light=round(payload.light, 1),
        source=payload.source,
    )

    recent_readings = database.get_recent_readings(limit=30)
    pred_result = _get_predictor().predict(recent_readings)
    saved_forecast = database.insert_forecast(
        reading_id=saved_reading["id"],
        horizon_minutes=pred_result["horizon_minutes"],
        predicted_temperature=pred_result["predicted_temperature"],
        predicted_humidity=pred_result["predicted_humidity"],
        predicted_soil_moisture=pred_result["predicted_soil_moisture"],
        model_info=pred_result["model_info"],
    )

    targets = database.get_targets()
    triggered_alerts = alert_engine.evaluate_alerts(saved_reading, saved_forecast, targets)
    await notifier.dispatch_push_notifications(triggered_alerts)

    return ReadingIngestResponse(
        reading=saved_reading,
        forecast=saved_forecast,
        triggered_alerts=triggered_alerts,
    )


@app.get("/api/dashboard", response_model=DashboardResponse)
def get_dashboard() -> DashboardResponse:
    since_24h = (datetime.now(timezone.utc) - timedelta(hours=24)).isoformat()
    latest_reading = database.get_latest_reading()
    history_24h = database.get_readings_since(since_24h)
    latest_forecast = database.get_latest_forecast()
    targets = database.get_targets()
    alerts = database.get_alerts(limit=50)

    return DashboardResponse(
        latest_reading=latest_reading,
        history_24h=history_24h,
        latest_forecast=latest_forecast,
        targets=targets,
        alerts=alerts,
    )


@app.get("/api/targets", response_model=list[TargetConfigItem])
def get_targets() -> list[TargetConfigItem]:
    return database.get_targets()


@app.put("/api/targets", response_model=list[TargetConfigItem])
def update_targets(payload: TargetsUpdateRequest) -> list[TargetConfigItem]:
    try:
        items = [item.model_dump() for item in payload.targets]
        return database.update_targets(items)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/api/alerts/{alert_id}/acknowledge", response_model=AlertOut)
def acknowledge_alert(alert_id: int) -> AlertOut:
    updated = database.acknowledge_alert(alert_id)
    if updated is None:
        raise HTTPException(status_code=404, detail=f"Alert {alert_id} not found")
    return updated


@app.post("/api/devices/register", response_model=DeviceRegisterResponse)
def register_device(payload: DeviceRegisterRequest) -> DeviceRegisterResponse:
    record = database.register_device(
        token=payload.token.strip(),
        platform=payload.platform,
        device_name=payload.device_name,
    )
    return DeviceRegisterResponse(
        status="registered",
        token=record["token"],
        platform=record["platform"],
        registered_at=record["registered_at"],
    )

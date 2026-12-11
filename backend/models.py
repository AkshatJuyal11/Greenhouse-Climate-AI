"""Pydantic schemas for the Greenhouse Climate Optimization API."""

from __future__ import annotations

from datetime import datetime
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, Field, model_validator


class ReadingCreate(BaseModel):
    temperature: float = Field(..., ge=-10.0, le=60.0, description="Air temperature in °C")
    humidity: float = Field(..., ge=0.0, le=100.0, description="Relative humidity in %")
    soil_moisture: float = Field(..., ge=0.0, le=100.0, description="Soil moisture in %")
    light: float = Field(..., ge=0.0, le=150000.0, description="Light intensity in lux")
    timestamp: Optional[datetime] = Field(
        default=None,
        description="ISO-8601 timestamp; defaults to current UTC time if omitted",
    )
    source: Literal["manual", "sensor"] = Field(
        default="manual",
        description="Origin of reading: manual UI entry or ESP32 JSON telemetry",
    )


class ReadingOut(BaseModel):
    id: int
    timestamp: str
    temperature: float
    humidity: float
    soil_moisture: float
    light: float
    source: Literal["manual", "sensor"]
    created_at: str


class ForecastOut(BaseModel):
    id: int
    reading_id: int
    generated_at: str
    horizon_minutes: int
    predicted_temperature: float
    predicted_humidity: float
    predicted_soil_moisture: float
    model_info: Dict[str, str] = Field(default_factory=dict)


class TargetConfigItem(BaseModel):
    parameter: str
    unit: str
    target_min: float
    target_max: float
    hard_min: float
    hard_max: float
    hysteresis: float
    updated_at: str


class TargetUpdateItem(BaseModel):
    parameter: Literal["temperature", "humidity", "soil_moisture", "light"]
    target_min: float
    target_max: float
    hard_min: Optional[float] = None
    hard_max: Optional[float] = None
    hysteresis: Optional[float] = Field(default=None, ge=0.0)

    @model_validator(mode="after")
    def validate_bounds(self) -> "TargetUpdateItem":
        if self.target_min >= self.target_max:
            raise ValueError(f"{self.parameter}: target_min must be strictly less than target_max")
        if self.hard_min is not None and self.hard_min > self.target_min:
            raise ValueError(f"{self.parameter}: hard_min must be <= target_min")
        if self.hard_max is not None and self.hard_max < self.target_max:
            raise ValueError(f"{self.parameter}: hard_max must be >= target_max")
        return self


class TargetsUpdateRequest(BaseModel):
    targets: List[TargetUpdateItem]


class AlertOut(BaseModel):
    id: int
    created_at: str
    parameter: str
    severity: Literal["advisory", "critical"]
    trigger_type: Literal["predicted", "current"]
    direction: Literal["high", "low"]
    metric_value: float
    threshold_value: float
    title: str
    message: str
    acknowledged: bool
    acknowledged_at: Optional[str] = None


class DeviceRegisterRequest(BaseModel):
    token: str = Field(..., min_length=10, description="ExpoPushToken string")
    platform: Literal["android", "ios", "unknown"] = "android"
    device_name: Optional[str] = None


class DeviceRegisterResponse(BaseModel):
    status: str
    token: str
    platform: str
    registered_at: str


class ReadingIngestResponse(BaseModel):
    reading: ReadingOut
    forecast: ForecastOut
    triggered_alerts: List[AlertOut]


class DashboardResponse(BaseModel):
    latest_reading: Optional[ReadingOut]
    history_24h: List[ReadingOut]
    latest_forecast: Optional[ForecastOut]
    targets: List[TargetConfigItem]
    alerts: List[AlertOut]

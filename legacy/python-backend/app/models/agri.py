"""Agriculture / IoT / irrigation / AI tables. Mirrors backend/db/qatra_schema.sql (v3, local-first): `irrigation_lines`, one field controller per farm
that switches the pump and both valves, weather cache, planting calendar. tools/check_schema.py proves the models match the SQL file."""
import uuid
from datetime import date, datetime

from sqlalchemy import BigInteger, Boolean, Date, Float, ForeignKey, Index, Integer, SmallInteger, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import (
    Base, BigIntPK, HHMM, InetType, JSONType, MacType, SmallIntArray, UTCDateTime, created_col, enum_type, updated_col, uuid_pk,
)


class SoilType(Base):
    __tablename__ = "soil_types"
    code: Mapped[str] = mapped_column(String(10), primary_key=True)
    name_ar: Mapped[str] = mapped_column(String(60))
    name_en: Mapped[str] = mapped_column(String(60))
    sa_mm_per_m: Mapped[float] = mapped_column(Float)


class Crop(Base):
    __tablename__ = "crops"
    id: Mapped[uuid.UUID] = uuid_pk()
    code: Mapped[str] = mapped_column(String(30), unique=True)
    name_ar: Mapped[str] = mapped_column(String(80))
    name_en: Mapped[str] = mapped_column(String(80))
    category: Mapped[str] = mapped_column(String(30), default="vegetable")
    is_perennial: Mapped[bool] = mapped_column(Boolean, default=False)
    stage_ini_days: Mapped[int | None] = mapped_column(SmallInteger)
    stage_dev_days: Mapped[int | None] = mapped_column(SmallInteger)
    stage_mid_days: Mapped[int | None] = mapped_column(SmallInteger)
    stage_late_days: Mapped[int | None] = mapped_column(SmallInteger)
    kc_ini: Mapped[float | None] = mapped_column(Float)
    kc_mid_humid: Mapped[float | None] = mapped_column(Float)
    kc_mid_arid: Mapped[float | None] = mapped_column(Float)
    kc_end_humid: Mapped[float | None] = mapped_column(Float)
    kc_end_arid: Mapped[float | None] = mapped_column(Float)
    kc_monthly: Mapped[dict | None] = mapped_column(JSONType)
    root_depth_min_m: Mapped[float] = mapped_column(Float)
    root_depth_max_m: Mapped[float] = mapped_column(Float)
    p_fraction: Mapped[float] = mapped_column(Float)
    t_min_c: Mapped[float | None] = mapped_column(Float)
    t_opt_min_c: Mapped[float | None] = mapped_column(Float)
    t_opt_max_c: Mapped[float | None] = mapped_column(Float)
    t_max_c: Mapped[float | None] = mapped_column(Float)
    notes: Mapped[str | None] = mapped_column(Text)
    source: Mapped[str] = mapped_column(String(40), default="FAO-24")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = created_col()
    updated_at: Mapped[datetime] = updated_col()


class Farm(Base):
    __tablename__ = "farms"
    id: Mapped[uuid.UUID] = uuid_pk()
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    location_text: Mapped[str | None] = mapped_column(String(200))
    lat: Mapped[float | None] = mapped_column(Float)
    lng: Mapped[float | None] = mapped_column(Float)
    area_m2: Mapped[float | None] = mapped_column(Float)
    default_soil_type: Mapped[str | None] = mapped_column(ForeignKey("soil_types.code"))
    timezone: Mapped[str] = mapped_column(String(40), default="Africa/Tripoli")
    water_source: Mapped[str | None] = mapped_column(String(40))
    created_at: Mapped[datetime] = created_col()
    updated_at: Mapped[datetime] = updated_col()
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class IrrigationLine(Base):
    """خط ري: one crop on one valve. (Called "zone" before v3.)"""

    __tablename__ = "irrigation_lines"
    id: Mapped[uuid.UUID] = uuid_pk()
    farm_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("farms.id"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    crop_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("crops.id"), index=True)
    planting_date: Mapped[date | None] = mapped_column(Date)
    area_m2: Mapped[float] = mapped_column(Float)
    soil_type: Mapped[str] = mapped_column(ForeignKey("soil_types.code"))
    irrigation_method: Mapped[str] = mapped_column(enum_type("irrigation_method", "drip", "sprinkler", "surface"), default="drip")
    efficiency: Mapped[float] = mapped_column(Float, default=0.9)
    emitters_count: Mapped[int | None] = mapped_column(Integer)
    emitter_lph: Mapped[float | None] = mapped_column(Float)
    flow_rate_lpm: Mapped[float | None] = mapped_column(Float)
    moisture_target: Mapped[float | None] = mapped_column(Float, default=90.0)
    moisture_min_override: Mapped[float | None] = mapped_column(Float)
    max_runtime_min: Mapped[int] = mapped_column(SmallInteger, default=60)
    mode: Mapped[str] = mapped_column(enum_type("line_mode", "auto", "manual", "off"), default="auto")
    status: Mapped[str] = mapped_column(enum_type("line_status", "normal", "safe_mode", "fault"), default="normal")
    created_at: Mapped[datetime] = created_col()
    updated_at: Mapped[datetime] = updated_col()
    __table_args__ = (UniqueConstraint("farm_id", "name"),)


class IrrigationSchedule(Base):
    __tablename__ = "irrigation_schedules"
    id: Mapped[uuid.UUID] = uuid_pk()
    line_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("irrigation_lines.id"), index=True)
    kind: Mapped[str] = mapped_column(enum_type("schedule_kind", "ai", "fixed", "threshold"))
    days_of_week: Mapped[list | None] = mapped_column(SmallIntArray)
    start_time: Mapped[str | None] = mapped_column(HHMM)
    duration_min: Mapped[int | None] = mapped_column(SmallInteger)
    volume_l: Mapped[float | None] = mapped_column(Float)
    threshold_pct: Mapped[float | None] = mapped_column(Float)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = created_col()


class CropPlantingWindow(Base):
    __tablename__ = "crop_planting_windows"
    id: Mapped[uuid.UUID] = uuid_pk()
    crop_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("crops.id"), index=True)
    region: Mapped[str] = mapped_column(String(60), default="libya_coast")
    season: Mapped[str] = mapped_column(enum_type("planting_season", "spring", "summer", "autumn", "winter"))
    start_month: Mapped[int] = mapped_column(SmallInteger)
    start_day: Mapped[int] = mapped_column(SmallInteger)
    end_month: Mapped[int] = mapped_column(SmallInteger)
    end_day: Mapped[int] = mapped_column(SmallInteger)
    source: Mapped[str | None] = mapped_column(String(120))
    notes: Mapped[str | None] = mapped_column(Text)
    __table_args__ = (UniqueConstraint("crop_id", "region", "season"),)


class CropSoilSuitability(Base):
    __tablename__ = "crop_soil_suitability"
    crop_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("crops.id"), primary_key=True)
    soil_type: Mapped[str] = mapped_column(ForeignKey("soil_types.code"), primary_key=True, index=True)
    suitability: Mapped[str] = mapped_column(enum_type("soil_suitability", "suitable", "conditional", "unsuitable"))
    note_ar: Mapped[str | None] = mapped_column(Text)


class PlantingCheck(Base):
    __tablename__ = "planting_checks"
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    line_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("irrigation_lines.id"), index=True)
    crop_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("crops.id"), index=True)
    soil_type: Mapped[str] = mapped_column(ForeignKey("soil_types.code"), index=True)
    check_date: Mapped[date] = mapped_column(Date, default=date.today)
    mean_temp_c: Mapped[float | None] = mapped_column(Float)
    verdict: Mapped[str] = mapped_column(enum_type("planting_verdict", "suitable", "conditional", "unsuitable", "unknown"))
    reasons: Mapped[list | None] = mapped_column(JSONType)
    next_window_start: Mapped[date | None] = mapped_column(Date)
    expected_harvest: Mapped[date | None] = mapped_column(Date)
    confirmed: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = created_col()


class EdgeGateway(Base):
    """The local server (Banana Pi BPI-M5) of a farm."""

    __tablename__ = "edge_gateways"
    id: Mapped[uuid.UUID] = uuid_pk()
    farm_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("farms.id"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    hardware_model: Mapped[str] = mapped_column(String(40), default="BPI-M5")
    serial: Mapped[str | None] = mapped_column(String(60), unique=True)
    os_version: Mapped[str | None] = mapped_column(String(60))
    agent_version: Mapped[str | None] = mapped_column(String(20))
    ip_local: Mapped[str | None] = mapped_column(InetType)
    cert_fingerprint: Mapped[str | None] = mapped_column(String(100))
    relay_connected: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(enum_type("gateway_status", "online", "offline", "degraded"), default="offline")
    last_seen_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    created_at: Mapped[datetime] = created_col()


class Device(Base):
    """ESP32 field controller (all sensors + pump + valves). `extension_node` is reserved for a future second ESP32."""

    __tablename__ = "devices"
    id: Mapped[uuid.UUID] = uuid_pk()
    farm_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("farms.id"), index=True)
    gateway_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("edge_gateways.id"), index=True)
    line_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("irrigation_lines.id"), index=True)
    type: Mapped[str] = mapped_column(enum_type("device_type", "field_controller", "extension_node"), default="field_controller")
    hardware_model: Mapped[str] = mapped_column(String(40), default="ESP32")
    mac: Mapped[str] = mapped_column(MacType, unique=True)
    serial: Mapped[str | None] = mapped_column(String(60))
    firmware_version: Mapped[str | None] = mapped_column(String(20))
    mqtt_client_id: Mapped[str] = mapped_column(String(80), unique=True)
    trust_status: Mapped[str] = mapped_column(enum_type("trust_status", "pending", "approved", "quarantined", "revoked"), default="pending")
    last_seen_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    last_ip: Mapped[str | None] = mapped_column(InetType)
    rssi: Mapped[int | None] = mapped_column(SmallInteger)
    registered_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), index=True)
    approved_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), index=True)
    approved_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    created_at: Mapped[datetime] = created_col()


class DeviceCredential(Base):
    __tablename__ = "device_credentials"
    id: Mapped[uuid.UUID] = uuid_pk()
    device_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("devices.id"), index=True)
    kind: Mapped[str] = mapped_column(enum_type("credential_kind", "password", "certificate"))
    mqtt_username: Mapped[str] = mapped_column(String(80), unique=True)
    secret_hash: Mapped[str | None] = mapped_column(Text)
    cert_fingerprint: Mapped[str | None] = mapped_column(String(100))
    issued_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    issued_at: Mapped[datetime] = created_col()
    expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class Sensor(Base):
    __tablename__ = "sensors"
    id: Mapped[uuid.UUID] = uuid_pk()
    device_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("devices.id"), index=True)
    line_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("irrigation_lines.id"), index=True)
    kind: Mapped[str] = mapped_column(enum_type("sensor_kind", "soil_moisture", "air_temperature", "air_humidity", "flow"))
    model: Mapped[str | None] = mapped_column(String(40))
    unit: Mapped[str] = mapped_column(String(10))
    calib_dry_raw: Mapped[int | None] = mapped_column(Integer)
    calib_wet_raw: Mapped[int | None] = mapped_column(Integer)
    min_valid: Mapped[float | None] = mapped_column(Float)
    max_valid: Mapped[float | None] = mapped_column(Float)
    pulses_per_litre: Mapped[float | None] = mapped_column(Float)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)


class SensorReading(Base):
    """Partitioned by month on recorded_at in PostgreSQL (PRIMARY KEY (id, recorded_at)); the ORM keys on `id` alone, which is unique."""

    __tablename__ = "sensor_readings"
    id: Mapped[int] = mapped_column(BigIntPK, primary_key=True, autoincrement=True)
    sensor_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sensors.id"), index=True)
    line_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("irrigation_lines.id"), index=True)
    gateway_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("edge_gateways.id"), index=True)
    value: Mapped[float] = mapped_column(Float)
    raw_value: Mapped[int | None] = mapped_column(Integer)
    quality: Mapped[str] = mapped_column(enum_type("reading_quality", "ok", "suspect", "invalid"), default="ok")
    recorded_at: Mapped[datetime] = mapped_column(UTCDateTime)
    received_at: Mapped[datetime] = created_col()
    __table_args__ = (Index("ix_readings_line_time", "line_id", "recorded_at"), Index("ix_readings_sensor_time", "sensor_id", "recorded_at"))


class Valve(Base):
    """Switched by a relay channel of the field controller (`device_id` + `relay_channel`), never by the server's GPIO."""

    __tablename__ = "valves"
    id: Mapped[uuid.UUID] = uuid_pk()
    farm_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("farms.id"), index=True)
    line_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("irrigation_lines.id"), unique=True)
    device_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("devices.id"), index=True)
    relay_channel: Mapped[int] = mapped_column(SmallInteger)
    gpio_pin: Mapped[int | None] = mapped_column(SmallInteger)
    active_low: Mapped[bool] = mapped_column(Boolean, default=True)
    normally_closed: Mapped[bool] = mapped_column(Boolean, default=True)
    state: Mapped[str] = mapped_column(enum_type("valve_state", "open", "closed", "fault"), default="closed")
    last_changed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    __table_args__ = (UniqueConstraint("device_id", "relay_channel"),)


class Pump(Base):
    __tablename__ = "pumps"
    id: Mapped[uuid.UUID] = uuid_pk()
    farm_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("farms.id"), index=True)
    device_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("devices.id"), unique=True)
    flow_sensor_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("sensors.id"), index=True)
    no_flow_timeout_s: Mapped[int] = mapped_column(SmallInteger, default=10)
    flow_rate_lpm: Mapped[float] = mapped_column(Float)
    power_w: Mapped[float | None] = mapped_column(Float)
    max_runtime_min: Mapped[int] = mapped_column(SmallInteger, default=60)
    state: Mapped[str] = mapped_column(enum_type("pump_state", "on", "off", "fault"), default="off")
    last_changed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class WeatherForecast(Base):
    """The weather cache: filled hourly by the weather service, read by the AI engine and the apps. The decision path never calls the API."""

    __tablename__ = "weather_forecasts"
    id: Mapped[uuid.UUID] = uuid_pk()
    farm_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("farms.id"), index=True)
    provider: Mapped[str] = mapped_column(String(40), default="open-meteo")
    fetched_at: Mapped[datetime] = created_col()
    valid_for: Mapped[datetime] = mapped_column(UTCDateTime)
    granularity: Mapped[str] = mapped_column(enum_type("forecast_granularity", "hourly", "daily"))
    temp_c: Mapped[float | None] = mapped_column(Float)
    temp_max_c: Mapped[float | None] = mapped_column(Float)
    temp_min_c: Mapped[float | None] = mapped_column(Float)
    humidity_pct: Mapped[float | None] = mapped_column(Float)
    rain_mm: Mapped[float | None] = mapped_column(Float)
    rain_prob_pct: Mapped[float | None] = mapped_column(Float)
    wind_ms: Mapped[float | None] = mapped_column(Float)
    et0_mm: Mapped[float | None] = mapped_column(Float)
    __table_args__ = (UniqueConstraint("farm_id", "granularity", "valid_for", "fetched_at"), Index("ix_forecast_farm_time", "farm_id", "valid_for"))


class Prediction(Base):
    __tablename__ = "predictions"
    id: Mapped[uuid.UUID] = uuid_pk()
    line_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("irrigation_lines.id"), index=True)
    model_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("ml_models.id"), index=True)
    created_at: Mapped[datetime] = created_col()
    theta_now: Mapped[float] = mapped_column(Float)
    theta_1h: Mapped[float | None] = mapped_column(Float)
    theta_3h: Mapped[float | None] = mapped_column(Float)
    theta_6h: Mapped[float | None] = mapped_column(Float)
    theta_12h: Mapped[float | None] = mapped_column(Float)
    theta_crit: Mapped[float | None] = mapped_column(Float)
    hours_to_threshold: Mapped[float | None] = mapped_column(Float)
    decision: Mapped[str] = mapped_column(enum_type("irrigation_decision", "no_need", "within_hours", "immediate", "postpone_rain"))
    water_need_pct: Mapped[float | None] = mapped_column(Float)
    et0_mm: Mapped[float | None] = mapped_column(Float)
    kc: Mapped[float | None] = mapped_column(Float)
    etc_mm: Mapped[float | None] = mapped_column(Float)
    recommended_start_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    recommended_volume_l: Mapped[float | None] = mapped_column(Float)
    recommended_duration_min: Mapped[float | None] = mapped_column(Float)
    confidence: Mapped[float | None] = mapped_column(Float)
    used_fallback: Mapped[bool] = mapped_column(Boolean, default=False)
    forecast_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("weather_forecasts.id"), index=True)
    rain_expected_mm: Mapped[float | None] = mapped_column(Float)
    forecast_et0_mm: Mapped[float | None] = mapped_column(Float)
    features: Mapped[dict | None] = mapped_column(JSONType)
    __table_args__ = (Index("ix_pred_line_time", "line_id", "created_at"),)


class IrrigationEvent(Base):
    """One irrigation run. A manual start from the app creates a `queued` row; the executor (MQTT command to the field controller) picks it up."""

    __tablename__ = "irrigation_events"
    id: Mapped[uuid.UUID] = uuid_pk()
    line_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("irrigation_lines.id"), index=True)
    valve_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("valves.id"), index=True)
    pump_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("pumps.id"), index=True)
    trigger: Mapped[str] = mapped_column(enum_type("irrigation_trigger", "ai", "schedule", "threshold", "manual", "emergency_stop"))
    triggered_by_user: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), index=True)
    prediction_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("predictions.id"), index=True)
    planned_start: Mapped[datetime | None] = mapped_column(UTCDateTime)
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    ended_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    planned_volume_l: Mapped[float | None] = mapped_column(Float)
    actual_volume_l: Mapped[float | None] = mapped_column(Float)
    flow_verified: Mapped[bool | None] = mapped_column(Boolean)
    duration_s: Mapped[int | None] = mapped_column(Integer)
    moisture_before: Mapped[float | None] = mapped_column(Float)
    moisture_after: Mapped[float | None] = mapped_column(Float)
    status: Mapped[str] = mapped_column(enum_type("irrigation_status", "queued", "running", "completed", "aborted", "failed"), default="queued")
    abort_reason: Mapped[str | None] = mapped_column(String(120))
    created_at: Mapped[datetime] = created_col()
    __table_args__ = (Index("ix_events_line_time", "line_id", "started_at"),)


class DailyWaterUsage(Base):
    __tablename__ = "daily_water_usage"
    line_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("irrigation_lines.id"), primary_key=True)
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    volume_l: Mapped[float] = mapped_column(Float, default=0)
    events_count: Mapped[int] = mapped_column(SmallInteger, default=0)
    etc_mm: Mapped[float | None] = mapped_column(Float)


ALERT_KINDS = ("low_moisture", "sensor_offline", "abnormal_value", "pump_fault", "valve_fault", "irrigation_failed", "no_flow", "leak_detected",
               "heat_wave", "frost", "rain_expected", "security", "help_request")


class Alert(Base):
    __tablename__ = "alerts"
    id: Mapped[uuid.UUID] = uuid_pk()
    farm_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("farms.id"), index=True)
    line_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("irrigation_lines.id"), index=True)
    device_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("devices.id"), index=True)
    kind: Mapped[str] = mapped_column(enum_type("alert_kind", *ALERT_KINDS))
    severity: Mapped[str] = mapped_column(enum_type("alert_severity", "info", "low", "medium", "high", "critical"))
    message_ar: Mapped[str] = mapped_column(Text)
    message_en: Mapped[str | None] = mapped_column(Text)
    data: Mapped[dict | None] = mapped_column(JSONType)
    created_at: Mapped[datetime] = created_col()
    acknowledged_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"), index=True)
    acknowledged_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class Notification(Base):
    __tablename__ = "notifications"
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    alert_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("alerts.id"), index=True)
    title_ar: Mapped[str] = mapped_column(String(120))
    body_ar: Mapped[str] = mapped_column(Text)
    title_en: Mapped[str | None] = mapped_column(String(120))
    body_en: Mapped[str | None] = mapped_column(Text)
    data: Mapped[dict | None] = mapped_column(JSONType)
    channel: Mapped[str] = mapped_column(enum_type("notification_channel", "push", "in_app"), default="in_app")
    sent_at: Mapped[datetime] = created_col()
    read_at: Mapped[datetime | None] = mapped_column(UTCDateTime)

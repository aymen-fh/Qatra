import uuid
from datetime import date, datetime

from sqlalchemy import BigInteger, Boolean, Date, Float, ForeignKey, Index, Integer, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import (
    Base, InetType, JSONType, UTCDateTime, created_col, enum_type, updated_col, uuid_pk,
)


class SoilType(Base):
    __tablename__ = "soil_types"
    code: Mapped[str] = mapped_column(String(20), primary_key=True)
    name_ar: Mapped[str] = mapped_column(String(100))
    name_en: Mapped[str] = mapped_column(String(100))
    sa_mm_per_m: Mapped[float] = mapped_column(Float)


class Crop(Base):
    __tablename__ = "crops"
    id: Mapped[uuid.UUID] = uuid_pk()
    code: Mapped[str] = mapped_column(String(40), unique=True)
    name_ar: Mapped[str] = mapped_column(String(100))
    name_en: Mapped[str] = mapped_column(String(100))
    category: Mapped[str | None] = mapped_column(String(40))
    is_perennial: Mapped[bool] = mapped_column(Boolean, default=False)
    stage_ini_days: Mapped[int | None] = mapped_column(Integer)
    stage_dev_days: Mapped[int | None] = mapped_column(Integer)
    stage_mid_days: Mapped[int | None] = mapped_column(Integer)
    stage_late_days: Mapped[int | None] = mapped_column(Integer)
    kc_ini: Mapped[float | None] = mapped_column(Float)
    kc_mid_humid: Mapped[float | None] = mapped_column(Float)
    kc_mid_arid: Mapped[float | None] = mapped_column(Float)
    kc_end_humid: Mapped[float | None] = mapped_column(Float)
    kc_end_arid: Mapped[float | None] = mapped_column(Float)
    kc_monthly: Mapped[dict | None] = mapped_column(JSONType)
    root_depth_min_m: Mapped[float] = mapped_column(Float)
    root_depth_max_m: Mapped[float] = mapped_column(Float)
    p_fraction: Mapped[float] = mapped_column(Float)
    raw_fine: Mapped[float | None] = mapped_column(Float)
    raw_medium: Mapped[float | None] = mapped_column(Float)
    raw_coarse: Mapped[float | None] = mapped_column(Float)
    notes: Mapped[str | None] = mapped_column(Text)
    source: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = created_col()
    updated_at: Mapped[datetime] = updated_col()


class Farm(Base):
    __tablename__ = "farms"
    id: Mapped[uuid.UUID] = uuid_pk()
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    location_text: Mapped[str | None] = mapped_column(String(300))
    lat: Mapped[float | None] = mapped_column(Float)
    lng: Mapped[float | None] = mapped_column(Float)
    area_m2: Mapped[float | None] = mapped_column(Float)
    default_soil_type: Mapped[str | None] = mapped_column(ForeignKey("soil_types.code"))
    timezone: Mapped[str] = mapped_column(String(60), default="Africa/Tripoli")
    water_source: Mapped[str | None] = mapped_column(String(100))
    created_at: Mapped[datetime] = created_col()
    updated_at: Mapped[datetime] = updated_col()
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class Zone(Base):
    __tablename__ = "zones"
    id: Mapped[uuid.UUID] = uuid_pk()
    farm_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("farms.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    crop_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("crops.id"), index=True)
    planting_date: Mapped[date | None] = mapped_column(Date)
    area_m2: Mapped[float] = mapped_column(Float)
    soil_type: Mapped[str] = mapped_column(ForeignKey("soil_types.code"))
    irrigation_method: Mapped[str] = mapped_column(enum_type("irrigation_method", "drip", "sprinkler", "surface"), default="drip")
    efficiency: Mapped[float | None] = mapped_column(Float)
    emitters_count: Mapped[int | None] = mapped_column(Integer)
    emitter_lph: Mapped[float | None] = mapped_column(Float)
    flow_rate_lpm: Mapped[float | None] = mapped_column(Float)
    moisture_min_override: Mapped[float | None] = mapped_column(Float)
    moisture_target: Mapped[float] = mapped_column(Float, default=90.0)
    max_runtime_min: Mapped[int] = mapped_column(Integer, default=60)
    mode: Mapped[str] = mapped_column(enum_type("zone_mode", "auto", "manual", "off"), default="auto")
    status: Mapped[str] = mapped_column(String(30), default="ok")
    created_at: Mapped[datetime] = created_col()
    updated_at: Mapped[datetime] = updated_col()
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class EdgeGateway(Base):
    __tablename__ = "edge_gateways"
    id: Mapped[uuid.UUID] = uuid_pk()
    farm_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("farms.id"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    hardware_model: Mapped[str | None] = mapped_column(String(100))
    serial: Mapped[str | None] = mapped_column(String(100))
    os_version: Mapped[str | None] = mapped_column(String(100))
    agent_version: Mapped[str | None] = mapped_column(String(50))
    ip_local: Mapped[str | None] = mapped_column(InetType)
    last_seen_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    status: Mapped[str] = mapped_column(String(30), default="offline")
    cert_fingerprint: Mapped[str | None] = mapped_column(String(128))


class Device(Base):
    __tablename__ = "devices"
    id: Mapped[uuid.UUID] = uuid_pk()
    farm_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("farms.id"), index=True)
    gateway_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("edge_gateways.id"), index=True)
    zone_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("zones.id"), index=True)
    type: Mapped[str] = mapped_column(enum_type("device_type", "sensor_node", "pump_controller"))
    hardware_model: Mapped[str | None] = mapped_column(String(100))
    mac: Mapped[str] = mapped_column(String(17), unique=True)
    serial: Mapped[str | None] = mapped_column(String(100))
    firmware_version: Mapped[str | None] = mapped_column(String(50))
    mqtt_client_id: Mapped[str] = mapped_column(String(100), unique=True)
    trust_status: Mapped[str] = mapped_column(enum_type("trust_status", "pending", "approved", "quarantined", "revoked"), default="pending")
    last_seen_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    last_ip: Mapped[str | None] = mapped_column(InetType)
    rssi: Mapped[int | None] = mapped_column(Integer)
    registered_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    approved_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    approved_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class DeviceCredential(Base):
    __tablename__ = "device_credentials"
    id: Mapped[uuid.UUID] = uuid_pk()
    device_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("devices.id"), index=True)
    kind: Mapped[str] = mapped_column(enum_type("credential_kind", "password", "certificate"))
    mqtt_username: Mapped[str | None] = mapped_column(String(100), unique=True)
    secret_hash: Mapped[str | None] = mapped_column(String(255))
    cert_fingerprint: Mapped[str | None] = mapped_column(String(128))
    issued_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    issued_at: Mapped[datetime] = created_col()
    expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class Sensor(Base):
    __tablename__ = "sensors"
    id: Mapped[uuid.UUID] = uuid_pk()
    device_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("devices.id"), index=True)
    zone_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("zones.id"), index=True)
    kind: Mapped[str] = mapped_column(enum_type("sensor_kind", "soil_moisture", "air_temperature", "air_humidity", "flow", "water_level"))
    model: Mapped[str | None] = mapped_column(String(100))
    unit: Mapped[str] = mapped_column(String(20))
    calib_dry_raw: Mapped[float | None] = mapped_column(Float)
    calib_wet_raw: Mapped[float | None] = mapped_column(Float)
    min_valid: Mapped[float | None] = mapped_column(Float)
    max_valid: Mapped[float | None] = mapped_column(Float)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)


class SensorReading(Base):
    """Hypertable on recorded_at (Timescale) in Postgres; composite PK is required by Timescale."""

    __tablename__ = "sensor_readings"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=False)
    recorded_at: Mapped[datetime] = mapped_column(UTCDateTime, primary_key=True)
    sensor_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sensors.id"))
    zone_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("zones.id"))
    value: Mapped[float] = mapped_column(Float)
    raw_value: Mapped[float | None] = mapped_column(Float)
    quality: Mapped[str] = mapped_column(enum_type("reading_quality", "ok", "suspect", "invalid"), default="ok")
    received_at: Mapped[datetime] = created_col()
    gateway_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    __table_args__ = (Index("ix_readings_zone_time", "zone_id", "recorded_at"), Index("ix_readings_sensor_time", "sensor_id", "recorded_at"))


class Valve(Base):
    __tablename__ = "valves"
    id: Mapped[uuid.UUID] = uuid_pk()
    farm_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("farms.id"), index=True)
    zone_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("zones.id"), unique=True)
    driver: Mapped[str] = mapped_column(enum_type("valve_driver", "gateway_gpio", "esp32"), default="gateway_gpio")
    relay_channel: Mapped[int | None] = mapped_column(Integer)
    gpio_line: Mapped[str | None] = mapped_column(String(40))
    active_low: Mapped[bool] = mapped_column(Boolean, default=True)
    normally_closed: Mapped[bool] = mapped_column(Boolean, default=True)
    state: Mapped[str] = mapped_column(enum_type("valve_state", "open", "closed", "fault"), default="closed")
    last_changed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class Pump(Base):
    __tablename__ = "pumps"
    id: Mapped[uuid.UUID] = uuid_pk()
    farm_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("farms.id"), index=True)
    device_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("devices.id"))
    flow_rate_lpm: Mapped[float | None] = mapped_column(Float)
    power_w: Mapped[float | None] = mapped_column(Float)
    max_runtime_min: Mapped[int] = mapped_column(Integer, default=60)
    state: Mapped[str] = mapped_column(String(20), default="off")
    last_changed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class IrrigationSchedule(Base):
    __tablename__ = "irrigation_schedules"
    id: Mapped[uuid.UUID] = uuid_pk()
    zone_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("zones.id"), index=True)
    kind: Mapped[str] = mapped_column(enum_type("schedule_kind", "ai", "fixed", "threshold"))
    days_of_week: Mapped[list | None] = mapped_column(JSONType)
    start_time: Mapped[str | None] = mapped_column(String(5))
    duration_min: Mapped[int | None] = mapped_column(Integer)
    volume_l: Mapped[float | None] = mapped_column(Float)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))


class Prediction(Base):
    __tablename__ = "predictions"
    id: Mapped[uuid.UUID] = uuid_pk()
    zone_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("zones.id"))
    model_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("ml_models.id"))
    created_at: Mapped[datetime] = created_col()
    theta_now: Mapped[float | None] = mapped_column(Float)
    theta_1h: Mapped[float | None] = mapped_column(Float)
    theta_3h: Mapped[float | None] = mapped_column(Float)
    theta_6h: Mapped[float | None] = mapped_column(Float)
    theta_12h: Mapped[float | None] = mapped_column(Float)
    theta_crit: Mapped[float | None] = mapped_column(Float)
    hours_to_threshold: Mapped[float | None] = mapped_column(Float)
    decision: Mapped[str] = mapped_column(enum_type("irrigation_decision", "no_need", "within_hours", "immediate"))
    water_need_pct: Mapped[float | None] = mapped_column(Float)
    et0_mm: Mapped[float | None] = mapped_column(Float)
    kc: Mapped[float | None] = mapped_column(Float)
    etc_mm: Mapped[float | None] = mapped_column(Float)
    recommended_start_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    recommended_volume_l: Mapped[float | None] = mapped_column(Float)
    recommended_duration_min: Mapped[float | None] = mapped_column(Float)
    confidence: Mapped[float | None] = mapped_column(Float)
    used_fallback: Mapped[bool] = mapped_column(Boolean, default=False)
    features: Mapped[dict | None] = mapped_column(JSONType)
    __table_args__ = (Index("ix_predictions_zone_time", "zone_id", "created_at"),)


class IrrigationEvent(Base):
    __tablename__ = "irrigation_events"
    id: Mapped[uuid.UUID] = uuid_pk()
    zone_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("zones.id"))
    valve_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("valves.id"))
    pump_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("pumps.id"))
    trigger: Mapped[str] = mapped_column(enum_type("irrigation_trigger", "ai", "schedule", "threshold", "manual", "emergency_stop"))
    triggered_by_user: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    prediction_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("predictions.id"))
    planned_start: Mapped[datetime | None] = mapped_column(UTCDateTime)
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    ended_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    planned_volume_l: Mapped[float | None] = mapped_column(Float)
    actual_volume_l: Mapped[float | None] = mapped_column(Float)
    duration_s: Mapped[int | None] = mapped_column(Integer)
    moisture_before: Mapped[float | None] = mapped_column(Float)
    moisture_after: Mapped[float | None] = mapped_column(Float)
    status: Mapped[str] = mapped_column(enum_type("irrigation_status", "queued", "running", "completed", "aborted", "failed"), default="queued")
    abort_reason: Mapped[str | None] = mapped_column(String(200))
    __table_args__ = (Index("ix_irrigation_events_zone_time", "zone_id", "started_at"),)


class DailyWaterUsage(Base):
    __tablename__ = "daily_water_usage"
    zone_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("zones.id"), primary_key=True)
    date: Mapped[date] = mapped_column(Date, primary_key=True)
    volume_l: Mapped[float] = mapped_column(Float, default=0)
    events_count: Mapped[int] = mapped_column(Integer, default=0)
    et_c_mm: Mapped[float | None] = mapped_column(Float)


class Alert(Base):
    __tablename__ = "alerts"
    id: Mapped[uuid.UUID] = uuid_pk()
    farm_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("farms.id"), index=True)
    zone_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("zones.id"))
    device_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("devices.id"))
    kind: Mapped[str] = mapped_column(enum_type("alert_kind", "low_moisture", "sensor_offline", "abnormal_value", "pump_fault", "valve_fault", "irrigation_failed", "security", "help_request"))
    severity: Mapped[str] = mapped_column(enum_type("alert_severity", "info", "low", "medium", "high", "critical"))
    message_ar: Mapped[str] = mapped_column(Text)
    message_en: Mapped[str | None] = mapped_column(Text)
    data: Mapped[dict | None] = mapped_column(JSONType)
    created_at: Mapped[datetime] = created_col()
    acknowledged_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    acknowledged_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class Notification(Base):
    __tablename__ = "notifications"
    id: Mapped[uuid.UUID] = uuid_pk()
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    alert_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("alerts.id"))
    title_ar: Mapped[str] = mapped_column(String(300))
    body_ar: Mapped[str] = mapped_column(Text)
    title_en: Mapped[str | None] = mapped_column(String(300))
    body_en: Mapped[str | None] = mapped_column(Text)
    data: Mapped[dict | None] = mapped_column(JSONType)
    channel: Mapped[str] = mapped_column(enum_type("notification_channel", "push", "in_app"), default="in_app")
    sent_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    read_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class IrrigationCommand(Base):
    """Cloud -> edge command queue (manual start/stop from the farmer app). The edge fetches pending rows on `/edge/sync/pull`."""

    __tablename__ = "irrigation_commands"
    id: Mapped[uuid.UUID] = uuid_pk()
    zone_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("zones.id"), index=True)
    event_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("irrigation_events.id"))
    action: Mapped[str] = mapped_column(enum_type("command_action", "start", "stop"))
    duration_min: Mapped[float | None] = mapped_column(Float)
    requested_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    status: Mapped[str] = mapped_column(enum_type("command_status", "pending", "sent", "done", "failed", "expired"), default="pending")
    created_at: Mapped[datetime] = created_col()
    sent_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime)

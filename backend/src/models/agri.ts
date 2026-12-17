import mongoose, { type Model } from "mongoose";
const { model, models } = mongoose;
import { makeLogSchema, makeSchema, oneOf, ref, SEVERITIES } from "./base.js";

const SOILS = ["fine", "medium", "coarse"] as const;

export const SoilType: Model<any> = models.SoilType ?? model("SoilType", makeSchema({
  _id: { type: String },                     // 'fine' | 'medium' | 'coarse'
  name_ar: { type: String, required: true }, name_en: String, sa_mm_per_m: { type: Number, required: true },
}));

export const Crop: Model<any> = models.Crop ?? model("Crop", makeSchema({
  code: { type: String, required: true, unique: true },
  name_ar: { type: String, required: true }, name_en: { type: String, required: true },
  category: { type: String, default: "vegetable" }, is_perennial: { type: Boolean, default: false },
  stage_ini_days: Number, stage_dev_days: Number, stage_mid_days: Number, stage_late_days: Number,
  kc_ini: Number, kc_mid_humid: Number, kc_mid_arid: Number, kc_end_humid: Number, kc_end_arid: Number,
  root_depth_min_m: Number, root_depth_max_m: Number, p_fraction: Number,
  t_min_c: Number, t_opt_min_c: Number, t_opt_max_c: Number, t_max_c: Number,
  notes: String, source: String, is_active: { type: Boolean, default: true },
  planting_windows: [{ region: String, season: oneOf(["spring", "summer", "autumn", "winter"]), start_month: Number, start_day: Number, end_month: Number, end_day: Number, source: String, notes: String, _id: false }],
  soil_suitability: [{ soil_type: oneOf(SOILS), suitability: oneOf(["suitable", "conditional", "unsuitable"]), note_ar: String, _id: false }],
}));

export const Farm: Model<any> = models.Farm ?? model("Farm", makeSchema({
  owner_id: ref("User", { required: true, index: true }),
  name: { type: String, required: true, maxlength: 200 }, location_text: String, lat: Number, lng: Number, area_m2: Number,
  default_soil_type: oneOf(SOILS, { default: "medium" }), timezone: { type: String, default: "Africa/Tripoli" }, region: { type: String, default: "libya_coast" },
  deleted_at: Date,
}));

export const IrrigationLine: Model<any> = models.IrrigationLine ?? model("IrrigationLine", makeSchema({
  farm_id: ref("Farm", { required: true, index: true }),
  name: { type: String, required: true }, crop_id: ref("Crop"), area_m2: Number,
  soil_type: oneOf(SOILS, { default: "medium" }), irrigation_method: oneOf(["drip", "sprinkler", "surface"], { default: "drip" }),
  efficiency: { type: Number, default: 0.9 }, emitters_count: Number, emitter_lph: Number, flow_rate_lpm: Number,
  planting_date: Date, mode: oneOf(["auto", "manual", "off"], { default: "auto" }),
  status: oneOf(["normal", "safe_mode", "fault"], { default: "normal" }), max_runtime_min: { type: Number, default: 60 },
  threshold_pct: Number,
}, {}, [[{ farm_id: 1, name: 1 }, { unique: true }]]));

export const IrrigationSchedule: Model<any> = models.IrrigationSchedule ?? model("IrrigationSchedule", makeSchema({
  line_id: ref("IrrigationLine", { required: true, index: true }),
  kind: oneOf(["ai", "fixed", "threshold"], { required: true }), days_of_week: [Number], start_time: String,
  duration_min: Number, volume_l: Number, threshold_pct: Number, enabled: { type: Boolean, default: true }, created_by: ref("User"),
}));

export const PlantingCheck: Model<any> = models.PlantingCheck ?? model("PlantingCheck", makeLogSchema({
  crop_id: ref("Crop", { required: true }), soil_type: String, checked_for: Date, mean_temp_c: Number, region: String,
  verdict: oneOf(["suitable", "conditional", "unsuitable", "unknown"], { required: true }), reasons: [String], user_id: ref("User"),
}));

export const EdgeGateway: Model<any> = models.EdgeGateway ?? model("EdgeGateway", makeSchema({
  farm_id: ref("Farm", { required: true, index: true }), name: { type: String, required: true }, hardware_model: String,
  os_version: String, agent_version: String, ip_local: String, status: oneOf(["online", "offline", "degraded"], { default: "offline" }),
  last_seen_at: Date, relay_connected: { type: Boolean, default: false },
}));

export const Device: Model<any> = models.Device ?? model("Device", makeSchema({
  farm_id: ref("Farm", { required: true, index: true }), gateway_id: ref("EdgeGateway", { required: true }), line_id: ref("IrrigationLine"),
  type: oneOf(["field_controller", "extension_node"], { default: "field_controller" }),
  hardware_model: String, mac: { type: String, required: true, unique: true, uppercase: true }, serial: String,
  mqtt_client_id: { type: String, required: true, unique: true }, firmware_version: String,
  trust_status: oneOf(["pending", "approved", "quarantined", "revoked"], { default: "pending" }),
  registered_by: ref("User"), approved_by: ref("User"), approved_at: Date, last_seen_at: Date, rssi: Number, last_ip: String, last_seq: Number, last_ts: Number, state: String,
}));

export const DeviceCredential: Model<any> = models.DeviceCredential ?? model("DeviceCredential", makeSchema({
  device_id: ref("Device", { required: true, index: true }), kind: oneOf(["password", "certificate"], { default: "password" }),
  mqtt_username: { type: String, required: true, unique: true }, secret_hash: String, cert_fingerprint: String,
  issued_by: ref("User"), expires_at: Date, revoked_at: Date,
}));

export const Sensor: Model<any> = models.Sensor ?? model("Sensor", makeSchema({
  device_id: ref("Device", { required: true, index: true }), line_id: ref("IrrigationLine", { required: true, index: true }),
  kind: oneOf(["soil_moisture", "air_temperature", "air_humidity", "flow"], { required: true }), model: String, unit: String,
  min_valid: Number, max_valid: Number, calib_dry_raw: Number, calib_wet_raw: Number, pulses_per_litre: Number,
  last_seen_at: Date, active: { type: Boolean, default: true },
}));

/** Time-series: meta = {sensor_id, line_id}; documents expire after 90 days (retention). */
export const SensorReading: Model<any> = models.SensorReading ?? model("SensorReading", makeLogSchema({
  recorded_at: { type: Date, required: true },
  meta: { sensor_id: { type: String, required: true }, line_id: { type: String, required: true } },
  value: { type: Number, required: true }, raw_value: Number, gateway_id: String,
  quality: oneOf(["ok", "suspect", "invalid"], { default: "ok" }), received_at: { type: Date, default: () => new Date() },
}, { _id: true, timeseries: { timeField: "recorded_at", metaField: "meta", granularity: "minutes" }, expireAfterSeconds: 90 * 86400, timestamps: false, autoCreate: true, autoIndex: true }));

export const Valve: Model<any> = models.Valve ?? model("Valve", makeSchema({
  farm_id: ref("Farm", { required: true }), line_id: ref("IrrigationLine", { required: true, unique: true }), device_id: ref("Device", { required: true }),
  relay_channel: { type: Number, required: true }, gpio_pin: Number, active_low: { type: Boolean, default: true },
  normally_closed: { type: Boolean, default: true }, state: oneOf(["open", "closed", "fault"], { default: "closed" }), last_changed_at: Date,
}, {}, [[{ device_id: 1, relay_channel: 1 }, { unique: true }]]));

export const Pump: Model<any> = models.Pump ?? model("Pump", makeSchema({
  farm_id: ref("Farm", { required: true }), device_id: ref("Device", { required: true, unique: true }), flow_sensor_id: ref("Sensor"),
  flow_rate_lpm: Number, power_w: Number, max_runtime_min: { type: Number, default: 60 }, no_flow_timeout_s: { type: Number, default: 10 },
  state: oneOf(["on", "off", "fault"], { default: "off" }), last_changed_at: Date,
}));

export const WeatherForecast: Model<any> = models.WeatherForecast ?? model("WeatherForecast", makeLogSchema({
  farm_id: ref("Farm", { required: true }), granularity: oneOf(["hourly", "daily"], { required: true }), valid_at: { type: Date, required: true },
  temp_c: Number, temp_max_c: Number, temp_min_c: Number, humidity_pct: Number, wind_ms: Number, rain_mm: Number, rain_prob_pct: Number, et0_mm: Number, solar_mj: Number,
  fetched_at: { type: Date, default: () => new Date() }, source: { type: String, default: "open-meteo" },
}, {}, [[{ farm_id: 1, granularity: 1, valid_at: 1 }, { unique: true }]]));

export const Prediction: Model<any> = models.Prediction ?? model("Prediction", makeLogSchema({
  line_id: ref("IrrigationLine", { required: true, index: true }), forecast_id: String,
  decision: oneOf(["no_need", "within_hours", "immediate", "postpone_rain"], { required: true }),
  theta_now: Number, theta_1h: Number, theta_3h: Number, theta_6h: Number, theta_12h: Number, theta_crit: Number, hours_to_threshold: Number,
  water_need_pct: Number, et0_mm: Number, kc: Number, etc_mm: Number, rain_expected_mm: Number, forecast_et0_mm: Number,
  recommended_start_at: Date, recommended_volume_l: Number, recommended_duration_min: Number, confidence: Number,
  used_fallback: { type: Boolean, default: false }, model_id: String, features: {},
}));

export const IrrigationEvent: Model<any> = models.IrrigationEvent ?? model("IrrigationEvent", makeSchema({
  line_id: ref("IrrigationLine", { required: true, index: true }), valve_id: ref("Valve", { required: true }), pump_id: ref("Pump", { required: true }),
  trigger: oneOf(["ai", "schedule", "threshold", "manual", "emergency_stop"], { required: true }), triggered_by_user: ref("User"), prediction_id: String,
  planned_start: Date, started_at: Date, ended_at: Date, planned_volume_l: Number, actual_volume_l: Number, duration_s: Number,
  moisture_before: Number, moisture_after: Number, flow_verified: Boolean,
  status: oneOf(["queued", "running", "completed", "aborted", "failed"], { default: "queued" }), abort_reason: String, cmd_id: String,
}, { timestamps: { createdAt: "created_at", updatedAt: false } }));

export const DailyWaterUsage: Model<any> = models.DailyWaterUsage ?? model("DailyWaterUsage", makeSchema({
  line_id: ref("IrrigationLine", { required: true }), day: { type: String, required: true },   // YYYY-MM-DD in the farm's timezone
  volume_l: { type: Number, default: 0 }, events_count: { type: Number, default: 0 }, etc_mm: Number, baseline_l: Number,
}, {}, [[{ line_id: 1, day: 1 }, { unique: true }]]));

export const ALERT_KINDS = ["low_moisture", "sensor_offline", "abnormal_value", "pump_fault", "valve_fault", "irrigation_failed", "no_flow", "leak_detected", "heat_wave", "frost", "rain_expected", "security", "help_request"] as const;
export const Alert: Model<any> = models.Alert ?? model("Alert", makeSchema({
  farm_id: ref("Farm", { required: true, index: true }), line_id: ref("IrrigationLine"), device_id: ref("Device"),
  kind: oneOf(ALERT_KINDS, { required: true }), severity: oneOf(SEVERITIES, { required: true }),
  message_ar: { type: String, required: true }, message_en: String, data: {}, acknowledged_by: ref("User"), acknowledged_at: Date,
}));

export const Notification: Model<any> = models.Notification ?? model("Notification", makeSchema({
  user_id: ref("User", { required: true, index: true }), alert_id: ref("Alert"), title_ar: { type: String, required: true }, body_ar: { type: String, required: true },
  title_en: String, body_en: String, data: {}, channel: oneOf(["push", "in_app"], { default: "in_app" }), sent_at: Date, read_at: Date,
}));

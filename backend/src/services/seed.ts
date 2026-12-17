import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Alert, Crop, Device, EdgeGateway, EncryptionKey, Farm, IrrigationLine, Pump, Sensor, SecuritySetting, SoilType, User, Valve,
} from "../models/index.js";
import { hashPassword, passwordPolicyErrors } from "../security/passwords.js";

const here = dirname(fileURLToPath(import.meta.url));
export const CROPS_JSON = resolve(here, "../../../data/crops_seed.json");
const SOIL_EN: Record<string, string> = { fine: "Heavy (clay)", medium: "Medium (loam)", coarse: "Light (sandy)" };

export interface SeedPasswords { farmer?: string; admin?: string; super_admin?: string }

/** Potato = the case-study crop: planting windows on the Libyan coast + soil suitability (same rows as the old SQL seed). */
const POTATO = {
  t_min_c: 10, t_opt_min_c: 18, t_opt_max_c: 20, t_max_c: 30,
  planting_windows: [
    { region: "libya_coast", season: "spring", start_month: 1, start_day: 15, end_month: 2, end_day: 28, source: "FAO-24 Table 22; local practice", notes: "العروة الربيعية" },
    { region: "libya_coast", season: "autumn", start_month: 8, start_day: 15, end_month: 9, end_day: 30, source: "Local practice (Libyan coast)", notes: "العروة الخريفية" },
  ],
  soil_suitability: [
    { soil_type: "coarse", suitability: "suitable", note_ar: "تربة خفيفة جيدة الصرف مناسبة للبطاطا، مع ري أكثر تكراراً" },
    { soil_type: "medium", suitability: "suitable", note_ar: "تربة متوسطة مناسبة جداً للبطاطا" },
    { soil_type: "fine", suitability: "conditional", note_ar: "تربة ثقيلة: مناسبة بشرط تحسين الصرف لتجنب تعفن الدرنات" },
  ],
};

const SETTINGS: [string, string][] = [
  ["ids_min_confidence", "0.70"], ["notify_min_severity", "medium"], ["mfa_required_roles", '["super_admin"]'],
  ["sensor_jump_soil", "30"], ["sensor_jump_temp", "15"], ["sensor_jump_humidity", "40"], ["sensor_jump_window_s", "120"],
];

export async function seed(pw: SeedPasswords, cropsJson = CROPS_JSON): Promise<{ crops: number; users: number }> {
  const data = JSON.parse(readFileSync(cropsJson, "utf8"));

  for (const st of data.soil_types) {
    await SoilType.updateOne({ _id: st.code }, { $setOnInsert: { name_ar: st.name_ar, name_en: SOIL_EN[st.code], sa_mm_per_m: st.sa_mm_per_m } }, { upsert: true });
  }
  for (const c of data.crops) {
    const sd = c.stage_days ?? {};
    const doc = {
      code: c.code, name_ar: c.name_ar, name_en: c.name_en, category: c.category ?? "vegetable", is_perennial: c.is_perennial,
      stage_ini_days: sd.initial, stage_dev_days: sd.development, stage_mid_days: sd.mid_season, stage_late_days: sd.late_season,
      kc_ini: c.kc_initial_default, kc_mid_humid: c.kc_mid_humid, kc_mid_arid: c.kc_mid_arid, kc_end_humid: c.kc_end_humid, kc_end_arid: c.kc_end_arid,
      root_depth_min_m: c.root_depth_min_m, root_depth_max_m: c.root_depth_max_m, p_fraction: c.p_fraction,
      notes: c.notes, source: String(c.source ?? "FAO-24").slice(0, 40), is_active: true, ...(c.code === "potato" ? POTATO : {}),
    };
    await Crop.updateOne({ code: c.code }, { $setOnInsert: doc }, { upsert: true });
  }
  for (const [k, v] of SETTINGS) await SecuritySetting.updateOne({ _id: k }, { $setOnInsert: { value: v } }, { upsert: true });
  for (const [k, p] of [["evk-2026-01", "evidence"], ["mfa-2026-01", "mfa"]]) await EncryptionKey.updateOne({ _id: k }, { $setOnInsert: { purpose: p } }, { upsert: true });

  const users: Record<string, InstanceType<typeof User>> = {};
  for (const [role, email, name, p] of [
    ["farmer", "farmer@example.com", "الوجدي (مزارع تجريبي)", pw.farmer],
    ["admin", "admin@example.com", "مدير النظام (تجريبي)", pw.admin],
    ["super_admin", "security@example.com", "مسؤول الأمن (تجريبي)", pw.super_admin],
  ] as const) {
    let u = await User.findOne({ email });
    if (!u) {
      if (passwordPolicyErrors(p).length) throw new Error(`SEED_${role.toUpperCase()}_PASSWORD missing or too weak (need >=10 chars, upper+lower+digit)`);
      u = await User.create({ full_name: name, email, role, password_hash: await hashPassword(p!), phone: role === "farmer" ? "+218910000000" : undefined });
    }
    users[role] = u;
  }

  if (!(await Farm.exists({}))) {
    const farm = await Farm.create({ owner_id: users.farmer!.id, name: "مزرعة النور", location_text: "طرابلس، المنطقة الشمالية", lat: 32.887, lng: 13.191, area_m2: 5000, default_soil_type: "medium" });
    const gw = await EdgeGateway.create({ farm_id: farm.id, name: "Qatra Server 1", hardware_model: "BPI-M5", status: "offline" });
    // one ESP32 field controller: reads every sensor, switches the 2 valves (relay CH1/CH2) and the pump (MOSFET on GPIO25)
    const ctl = await Device.create({ farm_id: farm.id, gateway_id: gw.id, type: "field_controller", hardware_model: "ESP32 DevKit V1", mac: "AA:BB:CC:00:00:01",
      mqtt_client_id: "qatra-fc-1", trust_status: "pending", registered_by: users.admin!.id });
    const lines = [];
    for (const [i, [code, name, area, gpio]] of ([["potato", "خط 1 — بطاطا", 800, 26], ["tomato", "خط 2 — طماطم", 1200, 33]] as const).entries()) {
      const crop = await Crop.findOne({ code });
      const line = await IrrigationLine.create({ farm_id: farm.id, name, crop_id: crop!.id, area_m2: area, soil_type: "medium", irrigation_method: "drip", efficiency: 0.9, flow_rate_lpm: 5 });
      lines.push(line);
      await Sensor.create({ device_id: ctl.id, line_id: line.id, kind: "soil_moisture", model: "Capacitive Soil Moisture v1.2", unit: "%", min_valid: 0, max_valid: 100, calib_dry_raw: 3200, calib_wet_raw: 1400 });
      await Valve.create({ farm_id: farm.id, line_id: line.id, device_id: ctl.id, relay_channel: i + 1, gpio_pin: gpio, active_low: true, normally_closed: true });
    }
    // one DHT11 and one flow sensor serve the whole farm; `sensors.line_id` is mandatory so they hang on line 1
    await Sensor.create({ device_id: ctl.id, line_id: lines[0]!.id, kind: "air_temperature", model: "DHT11", unit: "°C", min_valid: 0, max_valid: 50 });
    await Sensor.create({ device_id: ctl.id, line_id: lines[0]!.id, kind: "air_humidity", model: "DHT11", unit: "%", min_valid: 20, max_valid: 90 });
    const flow = await Sensor.create({ device_id: ctl.id, line_id: lines[0]!.id, kind: "flow", model: "YF-S201", unit: "L/min", min_valid: 0, max_valid: 30, pulses_per_litre: 450 });
    await Pump.create({ farm_id: farm.id, device_id: ctl.id, flow_sensor_id: flow.id, no_flow_timeout_s: 10, flow_rate_lpm: 10, max_runtime_min: 60 });
    await Alert.create({ farm_id: farm.id, kind: "low_moisture", severity: "info", message_ar: 'تنبيه تجريبي: خط الري "خط 2 — طماطم" يحتاج ري خلال 4 ساعات.' });
  }
  return { crops: await Crop.countDocuments(), users: Object.keys(users).length };
}

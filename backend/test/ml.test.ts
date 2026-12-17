/** Parity: the Node inference must reproduce the Python reference (fixtures written by ml/export/export_models.py) number by number. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import * as fao from "../src/ml/fao.js";
import { buildFeatures, decide, hoursToThreshold, ruleForecast } from "../src/ml/features.js";
import { FlowModel, HttpModel, IrrigationModel, loadVerified } from "../src/ml/models.js";
import { normalizeRequest } from "../src/ids/signatures.js";

const ROOT = join(process.cwd(), "..");
const fx = JSON.parse(readFileSync(join(process.cwd(), "test/fixtures/parity.json"), "utf8"));
const crops = Object.fromEntries((JSON.parse(readFileSync(join(ROOT, "data/crops_seed.json"), "utf8")).crops as any[]).map((c) => [c.code, c]));
const cropOf = (c: any): fao.Crop => { const sd = c.stage_days; return { code: c.code, p_fraction: c.p_fraction, root_min_m: c.root_depth_min_m, root_max_m: c.root_depth_max_m, is_perennial: c.is_perennial,
  stage_days: sd ? [sd.initial, sd.development, sd.mid_season, sd.late_season] : null, kc_ini: c.kc_initial_default ?? null, kc_mid_humid: c.kc_mid_humid ?? null, kc_mid_arid: c.kc_mid_arid ?? null, kc_end_humid: c.kc_end_humid ?? null, kc_end_arid: c.kc_end_arid ?? null }; };
const close = (a: number, b: number, tol = 1e-9) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(b)));

test("FAO-24 / feature vector parity with the Python reference", () => {
  for (const f of fx.features) {
    const i = f.input, t = new Date(i.now_local + "Z");
    const { vec, ctx } = buildFeatures({
      nowLocal: { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate(), hour: t.getUTCHours(), minute: t.getUTCMinutes() }, lat: i.lat, soilType: i.soil_type, crop: cropOf(crops[f.crop]),
      planting: fao.parseDate(i.planting), thetaNow: i.theta_now, theta1hAgo: i.theta_1h_ago, theta3hAgo: i.theta_3h_ago, theta6hAgo: i.theta_6h_ago, tempNow: i.temp_now, humNow: i.hum_now,
      tempMean6h: i.temp_mean_6h, humMean6h: i.hum_mean_6h, tmax24h: i.tmax_24h, tmin24h: i.tmin_24h, rhMin24h: i.rh_min_24h, hoursSinceIrrigation: i.hours_since_irrigation,
      lastIrrigationLM2: i.last_irrigation_l_m2, moistureMinOverride: i.moisture_min_override });
    vec.forEach((v, k) => close(v, f.vec[k]));
    close(ctx.et0, f.ctx.et0); close(ctx.taw, f.ctx.taw); expect(ctx.kc_assumed).toBe(f.ctx.kc_assumed);
    const rf = ruleForecast(i.theta_now, ctx);
    rf.forEach((v, k) => close(v, f.rule_forecast[k]));
    expect(decide(i.theta_now, ctx.theta_crit, rf)).toBe(f.decide);
    const h = hoursToThreshold(i.theta_now, ctx.theta_crit, rf);
    if (f.hours === null) expect(h).toBeNull(); else close(h!, f.hours);
  }
});

test("irrigation plan and ET0 parity", () => {
  for (const c of fx.fao) {
    if (c.plan) { const p = fao.irrigationPlan(c.args[0], c.args[1], c.args[2], c.args[3], c.args[4], c.args[5], c.args[6], c.args[7]); close(p.volume_l, c.plan.volume_l); expect(p.capped).toBe(c.plan.capped); if (c.plan.duration_min === null) expect(p.duration_min).toBeNull(); else close(p.duration_min!, c.plan.duration_min); }
    else c.et0.forEach(([lat, d, tx, tn]: number[], k: number) => close(fao.et0Hargreaves(lat!, d!, tx!, tn!), c.et0_out[k]));
  }
});

test("random forest (irrigation) gives the same forecast and class probabilities as scikit-learn", () => {
  const m = IrrigationModel.load(join(ROOT, "ml/irrigation/models/irrigation_rf_v1.model.json"));
  for (const c of fx.irrigation) {
    const p = m.predict(c.vec);
    p.theta.forEach((v, k) => close(v, c.theta[k], 1e-9));
    for (const k of Object.keys(c.proba)) close(p.proba[k]!, c.proba[k], 1e-9);
  }
});

test("HTTP classifier and normaliser match the Python reference; flow forest too", () => {
  const h = HttpModel.load(join(ROOT, "ml/ids/models/ids_http_v1.json"));
  for (const c of fx.http) {
    const n = normalizeRequest(c.method, c.path, c.query, c.body);
    expect(n).toBe(c.normalized);
    const p = h.predictNormalized(n);
    expect(p.label).toBe(c.label); close(p.confidence, c.conf, 1e-9);
  }
  const f = FlowModel.load(join(ROOT, "ml/ids/models/ids_flow_v1.json"));
  for (const c of fx.flow) { const p = f.predict(c.flow); expect(p.label).toBe(c.label); close(p.confidence, c.conf, 1e-9); }
});

test("a model file with the wrong SHA-256 is refused before it is parsed", () => {
  expect(() => loadVerified(join(ROOT, "ml/ids/models/ids_http_v1.json"), "0".repeat(64))).toThrow("model_hash_mismatch");
});

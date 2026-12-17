import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import "../src/models/index.js";
import {
  AuditLog, ChainOfCustody, Crop, Device, Farm, IrrigationEvent, IrrigationLine, Pump, SecuritySetting, Sensor, SensorReading, SoilType, User, Valve,
} from "../src/models/index.js";
import { seed } from "../src/services/seed.js";
import { PW, resetDb, startDb, stopDb, syncIndexes } from "./helpers.js";

let mongo: MongoMemoryServer;
beforeAll(async () => { mongo = await startDb(); await syncIndexes(); });
afterAll(() => stopDb(mongo));
beforeEach(resetDb);

describe("seed", () => {
  test("loads catalog, users, 1 farm / 2 lines / 1 controller / pump / 2 valves, and is idempotent", async () => {
    await seed(PW);
    await seed(PW);
    expect(await Crop.countDocuments()).toBe(28);
    expect(await Crop.countDocuments({ is_active: true })).toBe(28);
    expect(await SoilType.countDocuments()).toBe(3);
    expect(await User.countDocuments()).toBe(3);
    expect((await User.find()).map((u) => u.role).sort()).toEqual(["admin", "farmer", "super_admin"]);
    expect(await Farm.countDocuments()).toBe(1);
    expect(await IrrigationLine.countDocuments()).toBe(2);
    expect(await Device.countDocuments()).toBe(1);
    expect(await Pump.countDocuments()).toBe(1);
    expect((await Valve.find()).map((v) => v.relay_channel).sort()).toEqual([1, 2]);   // CH1/CH2 = valves, the pump is a MOSFET
    expect(await Sensor.countDocuments({ kind: "soil_moisture" })).toBe(2);
    expect(await Sensor.countDocuments({ kind: "flow" })).toBe(1);
    expect(await SecuritySetting.countDocuments()).toBeGreaterThan(3);

    const potato = await Crop.findOne({ code: "potato" });
    expect(potato!.planting_windows).toHaveLength(2);
    expect(potato!.soil_suitability).toHaveLength(3);
    const tomato = await Crop.findOne({ code: "tomato" });
    expect([tomato!.stage_ini_days, tomato!.stage_dev_days, tomato!.stage_mid_days, tomato!.stage_late_days, tomato!.p_fraction]).toEqual([30, 40, 45, 30, 0.4]);
  });

  test("refuses weak seed passwords and never stores them in clear", async () => {
    await expect(seed({ farmer: "short", admin: PW.admin, super_admin: PW.super_admin })).rejects.toThrow(/too weak/);
    await seed(PW);
    const u = await User.findOne({ role: "admin" });
    expect(u!.password_hash).toMatch(/^\$argon2id\$/);
    expect(JSON.stringify(u!.toJSON())).not.toContain(PW.admin);
  });
});

describe("constraints (the old SQL CHECKs / UNIQUEs)", () => {
  test("user needs an email or phone; emails and phones are unique", async () => {
    await expect(User.create({ full_name: "x", password_hash: "h", role: "farmer" })).rejects.toThrow(/email_or_phone_required/);
    await User.create({ full_name: "a", phone: "+218911111111", password_hash: "h", role: "farmer" });
    await expect(User.create({ full_name: "b", phone: "+218911111111", password_hash: "h", role: "farmer" })).rejects.toThrow(/E11000/);
    await User.create({ full_name: "c", email: "c@example.com", password_hash: "h", role: "farmer" });   // phone-less and email-less users do not clash
    await User.create({ full_name: "d", email: "d@example.com", password_hash: "h", role: "farmer" });
    await expect(User.create({ full_name: "e", email: "D@example.com", password_hash: "h", role: "farmer" })).rejects.toThrow(/E11000/);
  });

  test("enums are enforced and ids are uuid strings that serialise as `id`", async () => {
    await expect(User.create({ full_name: "x", email: "z@example.com", password_hash: "h", role: "root" })).rejects.toThrow(/role/);
    const u = await User.create({ full_name: "x", email: "z@example.com", password_hash: "h", role: "farmer" });
    const j = u.toJSON() as Record<string, unknown>;
    expect(j.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(j).not.toHaveProperty("_id");
    expect(j).not.toHaveProperty("__v");
  });

  test("a relay channel and a line's valve are unique per controller", async () => {
    await seed(PW);
    const v = (await Valve.findOne())!;
    await expect(Valve.create({ farm_id: v.farm_id, line_id: "other-line", device_id: v.device_id, relay_channel: v.relay_channel })).rejects.toThrow(/E11000/);
    await expect(Valve.create({ farm_id: v.farm_id, line_id: v.line_id, device_id: v.device_id, relay_channel: 9 })).rejects.toThrow(/E11000/);
  });

  test("the same irrigation line name cannot repeat inside a farm", async () => {
    await seed(PW);
    const l = (await IrrigationLine.findOne())!;
    await expect(IrrigationLine.create({ farm_id: l.farm_id, name: l.name })).rejects.toThrow(/E11000/);
  });

  test("irrigation events default to queued and reject unknown statuses", async () => {
    await seed(PW);
    const v = (await Valve.findOne())!, p = (await Pump.findOne())!;
    const e = await IrrigationEvent.create({ line_id: v.line_id, valve_id: v.id, pump_id: p.id, trigger: "manual" });
    expect(e.status).toBe("queued");
    await expect(IrrigationEvent.create({ line_id: v.line_id, valve_id: v.id, pump_id: p.id, trigger: "manual", status: "paused" })).rejects.toThrow(/status/);
  });

  test("audit and custody chains reject a duplicate position", async () => {
    await AuditLog.create({ seq: 1, action: "a", entity: "x", ts: new Date(), hash: "h1" });
    await expect(AuditLog.create({ seq: 1, action: "b", entity: "x", ts: new Date(), hash: "h2" })).rejects.toThrow(/E11000/);
    await ChainOfCustody.create({ evidence_id: "e1", seq: 1, action: "collected", ts: new Date(), entry_hash: "x" });
    await ChainOfCustody.create({ evidence_id: "e2", seq: 1, action: "collected", ts: new Date(), entry_hash: "y" });   // one chain per evidence item
    await expect(ChainOfCustody.create({ evidence_id: "e1", seq: 1, action: "viewed", ts: new Date(), entry_hash: "z" })).rejects.toThrow(/E11000/);
  });
});

describe("sensor readings (time-series)", () => {
  test("is a time-series collection with 90-day retention and stores quality flags", async () => {
    const info = (await mongoose.connection.db!.listCollections({ name: "sensorreadings" }).toArray())[0] as any;
    expect(info.type).toBe("timeseries");
    expect(info.options.timeseries.timeField).toBe("recorded_at");
    expect(info.options.expireAfterSeconds).toBe(90 * 86400);
    await SensorReading.create({ recorded_at: new Date(), meta: { sensor_id: "s1", line_id: "l1" }, value: 41.5, raw_value: 2400 });
    await SensorReading.create({ recorded_at: new Date(), meta: { sensor_id: "s1", line_id: "l1" }, value: 480, quality: "suspect" });
    await expect(SensorReading.create({ recorded_at: new Date(), meta: { sensor_id: "s1", line_id: "l1" }, value: 1, quality: "bad" })).rejects.toThrow(/quality/);
    expect(await SensorReading.countDocuments({ "meta.line_id": "l1" })).toBe(2);
  });
});

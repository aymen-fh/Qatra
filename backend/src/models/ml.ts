import mongoose, { type Model } from "mongoose";
const { model, models } = mongoose;
import { makeLogSchema, makeSchema, oneOf, ref } from "./base.js";

const PURPOSES = ["irrigation", "ids_flow", "ids_http"] as const;

export const MLModel: Model<any> = models.MLModel ?? model("MLModel", makeSchema({
  purpose: oneOf(PURPOSES, { required: true }), version: { type: String, required: true }, algorithm: String,
  file_path: { type: String, required: true }, sha256: { type: String, required: true }, metrics: {}, feature_importance: {},
  is_active: { type: Boolean, default: false }, deployed_targets: [String], trained_at: Date, created_by: ref("User"),
}, {}, [[{ purpose: 1, version: 1 }, { unique: true }]]));

export const TrainingJob: Model<any> = models.TrainingJob ?? model("TrainingJob", makeSchema({
  purpose: oneOf(PURPOSES, { required: true }), status: oneOf(["queued", "running", "succeeded", "failed"], { default: "queued" }),
  requested_by: ref("User"), params: {}, result_model_id: String, log: String, started_at: Date, finished_at: Date,
}));

export const Benchmark: Model<any> = models.Benchmark ?? model("Benchmark", makeLogSchema({
  location: oneOf(["edge", "cloud"], { required: true }), model_purpose: oneOf(PURPOSES, { required: true }), model_id: String,
  samples: Number, latency_ms_p50: Number, latency_ms_p95: Number, throughput_per_s: Number, cpu_pct: Number, mem_mb: Number,
  accuracy: Number, f1: Number, notes: String, run_at: { type: Date, default: () => new Date() },
}));

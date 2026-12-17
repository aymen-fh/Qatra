/** Registers a trained JSON model (written by ml/) in the database, with its SHA-256.
 *    npx tsx src/models-cli.ts register ../ml/ids/models/ids_http_v1.json ids_http v1 --activate */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { loadConfig } from "./config.js";
import { connectDb, disconnectDb } from "./db.js";
import { MLModel } from "./models/index.js";

const [cmd, file, purpose, version, ...flags] = process.argv.slice(2);
if (cmd !== "register" || !file || !purpose || !version) { console.error("usage: models-cli register <file.json> <irrigation|ids_http|ids_flow> <version> [--activate]"); process.exit(2); }
const cfg = loadConfig();
await connectDb(cfg.MONGO_URL);
const abs = resolve(file), raw = readFileSync(abs), spec = JSON.parse(raw.toString("utf8"));
const sha256 = createHash("sha256").update(raw).digest("hex");
if (flags.includes("--activate")) await MLModel.updateMany({ purpose, is_active: true }, { is_active: false });
const row = await MLModel.findOneAndUpdate({ purpose, version }, { purpose, version, algorithm: spec.kind, file_path: relative(process.cwd(), abs), sha256, metrics: spec.metrics ?? null, trained_at: spec.trained_at ? new Date(spec.trained_at) : new Date(),
  is_active: flags.includes("--activate"), deployed_targets: ["local"] }, { upsert: true, returnDocument: "after" });
console.log(`registered ${purpose} ${version} id=${row.id} sha256=${sha256.slice(0, 16)}… active=${row.is_active}`);
await disconnectDb();

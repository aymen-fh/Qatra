/** Runtime inference in pure Node. Models are JSON files exported by ml/ (Python is used for training only). A file is parsed only after its SHA-256 matches the registry. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { FEATURES } from "./features.js";

export function loadVerified(path: string, sha256?: string | null): { spec: any; sha256: string } {   // eslint-disable-line @typescript-eslint/no-explicit-any
  const raw = readFileSync(path);
  const actual = createHash("sha256").update(raw).digest("hex");
  if (sha256 && actual !== sha256) throw new Error("model_hash_mismatch");
  return { spec: JSON.parse(raw.toString("utf8")), sha256: actual };
}

interface Tree { l: number[]; r: number[]; f: number[]; t: number[]; v: number[][] }
const leafOf = (t: Tree, x: number[]): number[] => {
  let i = 0;
  while (t.l[i] !== -1) i = x[t.f[i]!]! <= t.t[i]! ? t.l[i]! : t.r[i]!;   // sklearn rule: <= goes left
  return t.v[i]!;
};

/** RandomForest regressor (theta at +1/3/6/12 h) + classifier (no_need / within_hours / immediate). */
export class IrrigationModel {
  readonly version: string; readonly classes: string[]; sha256 = "";
  private reg: Tree[]; private clf: Tree[];
  constructor(spec: any) {   // eslint-disable-line @typescript-eslint/no-explicit-any
    if (spec.kind !== "irrigation_rf") throw new Error("not an irrigation model");
    if (JSON.stringify(spec.features) !== JSON.stringify(FEATURES)) throw new Error("model was trained with a different feature list");
    this.version = spec.version ?? "?"; this.classes = spec.classes; this.reg = spec.regressor; this.clf = spec.classifier;
  }
  static load(path: string, sha256?: string | null): IrrigationModel { const { spec, sha256: h } = loadVerified(path, sha256); const m = new IrrigationModel(spec); m.sha256 = h; return m; }
  predict(x: number[]): { theta: number[]; proba: Record<string, number>; decision: string; confidence: number } {
    const k = this.reg[0]!.v[0]!.length, theta = new Array<number>(k).fill(0);
    for (const t of this.reg) { const v = leafOf(t, x); for (let i = 0; i < k; i++) theta[i]! += v[i]!; }
    const acc = new Array<number>(this.classes.length).fill(0);
    for (const t of this.clf) { const v = leafOf(t, x); for (let i = 0; i < acc.length; i++) acc[i]! += v[i]!; }
    const proba = Object.fromEntries(this.classes.map((c, i) => [c, acc[i]! / this.clf.length]));
    const [decision, confidence] = Object.entries(proba).reduce((a, b) => (b[1] > a[1] ? b : a));
    return { theta: theta.map((v) => v / this.reg.length), proba, decision, confidence };
  }
}

/** Hashed character n-gram TF-IDF + multinomial logistic regression (HTTP request classifier). */
export class HttpModel {
  readonly version: string; readonly classes: string[]; sha256 = "";
  private buckets: number; private idf: number[]; private coef: number[][]; private intercept: number[]; private ngram: [number, number];
  constructor(spec: any) {   // eslint-disable-line @typescript-eslint/no-explicit-any
    if (spec.kind !== "http_tfidf_lr") throw new Error("not an http model");
    this.version = spec.version ?? "?"; this.classes = spec.classes; this.buckets = spec.buckets; this.idf = spec.idf; this.coef = spec.coef; this.intercept = spec.intercept; this.ngram = spec.ngram ?? [2, 4];
  }
  static load(path: string, sha256?: string | null): HttpModel { const { spec, sha256: h } = loadVerified(path, sha256); const m = new HttpModel(spec); m.sha256 = h; return m; }
  /** Python zlib.crc32 of the UTF-8 bytes of each character n-gram (n counted in code points, like Python str slicing). */
  private static crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  private static crc32(b: Buffer): number { let c = 0xffffffff; for (const x of b) c = HttpModel.crcTable[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  predictNormalized(text: string): { label: string; confidence: number; probs: Record<string, number> } {
    const cps = [...text], counts = new Map<number, number>();
    for (let k = this.ngram[0]; k <= this.ngram[1]; k++) for (let i = 0; i + k <= cps.length; i++) {
      const b = HttpModel.crc32(Buffer.from(cps.slice(i, i + k).join(""), "utf8")) % this.buckets;
      counts.set(b, (counts.get(b) ?? 0) + 1);
    }
    const vec = new Map<number, number>();
    let norm = 0;
    for (const [b, c] of counts) { const v = (1 + Math.log(c)) * this.idf[b]!; vec.set(b, v); norm += v * v; }
    norm = Math.sqrt(norm) || 1;
    const logits = this.coef.map((w, j) => { let s = this.intercept[j]!; for (const [i, v] of vec) s += w[i]! * (v / norm); return s; });
    const m = Math.max(...logits), exps = logits.map((x) => Math.exp(x - m)), sum = exps.reduce((a, b) => a + b, 0);
    const probs = Object.fromEntries(this.classes.map((c, i) => [c, exps[i]! / sum]));
    const [label, confidence] = Object.entries(probs).reduce((a, b) => (b[1] > a[1] ? b : a));
    return { label, confidence, probs };
  }
}

export const FLOW_FEATURES = ["duration_s", "src_pkts", "dst_pkts", "src_bytes", "dst_bytes", "pkts_per_s", "bytes_per_s", "mean_pkt_size", "syn_ratio", "rst_ratio", "unique_dst_ports", "flows_from_src", "dst_port_is_mqtt", "dst_port_is_http", "failed_auth_ratio"];
/** Random forest over network-flow features (port scan / DoS / DDoS ...). */
export class FlowModel {
  readonly version: string; readonly classes: string[]; sha256 = "";
  private features: string[]; private trees: Tree[];
  constructor(spec: any) {   // eslint-disable-line @typescript-eslint/no-explicit-any
    if (spec.kind !== "flow_rf") throw new Error("not a flow model");
    this.version = spec.version ?? "?"; this.classes = spec.classes; this.features = spec.features; this.trees = spec.trees;
  }
  static load(path: string, sha256?: string | null): FlowModel { const { spec, sha256: h } = loadVerified(path, sha256); const m = new FlowModel(spec); m.sha256 = h; return m; }
  predict(flow: Record<string, number | undefined>): { label: string; confidence: number; probs: Record<string, number> } {
    const x = this.features.map((f) => Number(flow[f] ?? 0) || 0);
    const acc = new Array<number>(this.classes.length).fill(0);
    for (const t of this.trees) { const v = leafOf(t, x); for (let i = 0; i < acc.length; i++) acc[i]! += v[i]!; }
    const probs = Object.fromEntries(this.classes.map((c, i) => [c, acc[i]! / this.trees.length]));
    const [label, confidence] = Object.entries(probs).reduce((a, b) => (b[1] > a[1] ? b : a));
    return { label, confidence, probs };
  }
}

import { Writable } from "node:stream";

/** In-process ring buffer of recent application log lines: the "app_log" evidence source. Fed by the pino stream (tee'd to stdout). */
const buf: { ts: Date; level: number; msg: string }[] = [];
const MAX = 3000;

export function record(line: string): void {
  try {
    const j = JSON.parse(line) as { time?: number; level?: number; msg?: string };
    buf.push({ ts: new Date(j.time ?? Date.now()), level: j.level ?? 30, msg: String(j.msg ?? "").slice(0, 1000) });
    if (buf.length > MAX) buf.shift();
  } catch { /* not a JSON line */ }
}
export const windowOf = (t0: Date, t1: Date) => buf.filter((r) => r.ts >= t0 && r.ts <= t1).map((r) => ({ ts: r.ts, level: r.level, msg: r.msg }));
export const logStream = (): Writable => new Writable({ write(chunk, _enc, cb) { process.stdout.write(chunk); record(String(chunk)); cb(); } });

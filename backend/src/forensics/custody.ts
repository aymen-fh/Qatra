import { createHash } from "node:crypto";
import { ChainOfCustody } from "../models/index.js";
import { canonical } from "../services/audit.js";

/**
 * Append-only chain of custody, one hash chain per evidence item (`seq` unique per item). Each entry commits to the previous one, so editing, deleting
 * or reordering any row breaks verification. The app exposes no update/delete route; in production the Mongo role has no update/delete on this collection.
 */
export const ACTIONS = ["collected", "sealed", "viewed", "downloaded", "verified", "exported", "transferred", "decrypted"] as const;
type Action = (typeof ACTIONS)[number];

interface Fields { evidence_id: string; seq: number; action: string; actor_id?: string | null; actor_ip?: string | null; ts: Date; sha256_observed?: string | null; integrity_ok?: boolean | null; note?: string | null }

export function entryHash(prev: string | null, f: Fields): string {
  const body = { evidence_id: f.evidence_id, seq: f.seq, action: f.action, actor_id: f.actor_id ?? null, actor_ip: f.actor_ip ?? null, ts: f.ts.toISOString(),
    sha256_observed: f.sha256_observed ?? null, integrity_ok: f.integrity_ok ?? null, note: f.note ?? null };
  return createHash("sha256").update(`${prev ?? ""}|${canonical(body)}`).digest("hex");
}

let queue: Promise<unknown> = Promise.resolve();
export function appendCustody(evidenceId: string, action: Action, o: { actor_id?: string | null; actor_ip?: string | null; sha256_observed?: string | null; integrity_ok?: boolean | null; note?: string | null } = {}) {
  const run = queue.then(() => append(evidenceId, action, o));
  queue = run.catch(() => undefined);
  return run;
}

async function append(evidenceId: string, action: Action, o: Parameters<typeof appendCustody>[2] = {}) {
  for (let i = 0; i < 8; i++) {
    const tip = await ChainOfCustody.findOne({ evidence_id: evidenceId }).sort({ seq: -1 }).lean();
    const f: Fields = { evidence_id: evidenceId, seq: (tip?.seq ?? 0) + 1, action, ts: new Date(), ...o, note: o.note?.slice(0, 500) };
    try { return await ChainOfCustody.create({ ...f, prev_entry_hash: tip?.entry_hash ?? null, entry_hash: entryHash(tip?.entry_hash ?? null, f) }); }
    catch (e) { if ((e as { code?: number }).code !== 11000) throw e; }
  }
  throw new Error("custody_chain_contention");
}

export async function verifyCustodyChain(): Promise<{ valid: boolean; checked: number; first_bad_id: string | null }> {
  let n = 0, cur: string | null = null, prev: string | null = null, expect = 1;
  for await (const r of ChainOfCustody.find().sort({ evidence_id: 1, seq: 1 }).lean().cursor()) {
    n++;
    if (r.evidence_id !== cur) { cur = r.evidence_id; prev = null; expect = 1; }
    const f: Fields = { evidence_id: r.evidence_id, seq: r.seq, action: r.action, actor_id: r.actor_id, actor_ip: r.actor_ip, ts: r.ts, sha256_observed: r.sha256_observed, integrity_ok: r.integrity_ok, note: r.note };
    if (r.seq !== expect || (r.prev_entry_hash ?? null) !== prev || r.entry_hash !== entryHash(prev, f)) return { valid: false, checked: n, first_bad_id: r._id as unknown as string };
    prev = r.entry_hash; expect++;
  }
  return { valid: true, checked: n, first_bad_id: null };
}

import { createHash } from "node:crypto";
import { AuditLog } from "../models/index.js";

export interface AuditInput {
  actor_id?: string | null; actor_role?: string | null; action: string; entity: string; entity_id?: string | null;
  before?: unknown; after?: unknown; ip?: string | null; user_agent?: string | null;
}

/** Canonical JSON (sorted keys) so the same content always hashes the same. */
export function canonical(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
}

export function computeHash(prev: string | null, row: { seq: number; ts: Date } & Omit<AuditInput, "ip" | "user_agent"> & { ip?: string | null; user_agent?: string | null }): string {
  const body = {
    seq: row.seq, actor_id: row.actor_id ?? null, actor_role: row.actor_role ?? null, action: row.action, entity: row.entity, entity_id: row.entity_id ?? null,
    before: row.before ?? null, after: row.after ?? null, ip: row.ip ?? null, user_agent: row.user_agent ?? null, ts: row.ts.toISOString(),
  };
  return createHash("sha256").update(`${prev ?? ""}|${canonical(body)}`).digest("hex");
}

/**
 * Appends to the single global chain. `seq` is unique, so two concurrent writers cannot both extend the same tip: the loser gets a
 * duplicate-key error and retries on top of the winner (same guarantee the old SQL advisory lock gave).
 */
let queue: Promise<unknown> = Promise.resolve();
/** Writers inside this process are serialised; the unique `seq` index covers other processes. */
export function recordAudit(input: AuditInput): Promise<void> {
  const run = queue.then(() => append(input));
  queue = run.catch(() => undefined);
  return run;
}

async function append(input: AuditInput): Promise<void> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const tip = await AuditLog.findOne().sort({ seq: -1 }).lean();
    const seq = (tip?.seq ?? 0) + 1;
    const ts = new Date();
    const row = { ...input, user_agent: input.user_agent?.slice(0, 400) ?? null, seq, ts };
    try {
      await AuditLog.create({ ...row, prev_hash: tip?.hash ?? null, hash: computeHash(tip?.hash ?? null, row) });
      return;
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e;
    }
  }
  throw new Error("audit_chain_contention");   // 8 collisions in a row with other processes: surface it, never skip the log
}

export interface ChainResult { valid: boolean; checked: number; first_bad_seq: number | null }

export async function verifyAuditChain(): Promise<ChainResult> {
  let prev: string | null = null, n = 0, expectSeq = 1;
  for await (const r of AuditLog.find().sort({ seq: 1 }).lean().cursor()) {
    n++;
    const row = { seq: r.seq, ts: r.ts as Date, actor_id: r.actor_id, actor_role: r.actor_role, action: r.action, entity: r.entity, entity_id: r.entity_id,
      before: r.before, after: r.after, ip: r.ip, user_agent: r.user_agent };
    if (r.seq !== expectSeq || (r.prev_hash ?? null) !== prev || r.hash !== computeHash(prev, row)) return { valid: false, checked: n, first_bad_seq: r.seq };
    prev = r.hash; expectSeq++;
  }
  return { valid: true, checked: n, first_bad_seq: null };
}

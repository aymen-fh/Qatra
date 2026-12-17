import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname } from "node:path";
import type { Config } from "../config.js";
import { EncryptionKey } from "../models/index.js";

/** Evidence key provider. KMS-ready: replace `get` with a KMS call and nothing else changes. Only key metadata is stored in the database. */
export class KeyStore {
  private keys = new Map<string, Buffer>();
  constructor(private cfg: Config) {}
  get activeId(): string { return this.cfg.FORENSICS_KEY_ID; }

  get(keyId: string): Buffer {
    const cached = this.keys.get(keyId);
    if (cached) return cached;
    if (keyId !== this.cfg.FORENSICS_KEY_ID) throw new Error(`unknown evidence key ${keyId} (rotated keys must be provided to the key store)`);
    let b64 = this.cfg.FORENSICS_ENC_KEY;
    if (!b64) {
      const p = this.cfg.FORENSICS_KEY_PATH;
      if (existsSync(p)) b64 = readFileSync(p, "utf8").trim();
      else if (this.cfg.NODE_ENV !== "production") {   // dev/test convenience only; production must provide the key explicitly
        mkdirSync(dirname(p), { recursive: true });
        b64 = randomBytes(32).toString("base64");
        writeFileSync(p, b64, { mode: 0o600 }); chmodSync(p, 0o600);
      } else throw new Error("FORENSICS_ENC_KEY is not configured");
    }
    const key = Buffer.from(b64, "base64");
    if (key.length !== 32) throw new Error("forensics key must be 32 bytes (base64)");
    this.keys.set(keyId, key);
    return key;
  }

  async ensureMetadata(): Promise<string> {
    const id = this.activeId;
    this.get(id);
    if (!(await EncryptionKey.exists({ _id: id }))) await EncryptionKey.create({ _id: id, purpose: "evidence", status: "active" });
    return id;
  }
}

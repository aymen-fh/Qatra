import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { SignJWT, jwtVerify, type JWTPayload } from "jose";

export const sha256Hex = (s: string | Buffer): string => createHash("sha256").update(s).digest("hex");
export const newOpaqueToken = (): string => randomBytes(48).toString("base64url");
export const safeEqual = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export type TokenType = "access" | "mfa";
export interface Claims extends JWTPayload { sub: string; role: string; typ: TokenType; sid?: string; setup?: boolean }

/** EdDSA (Ed25519) tokens with a `kid`; keys come from PEM (files or env), never from source. */
export class JWTManager {
  readonly kid: string;
  private priv; private pub;
  constructor(privatePem: string, publicPem: string, private accessTtlMin = 15, private mfaTtlMin = 5) {
    this.priv = createPrivateKey(privatePem);
    this.pub = createPublicKey(publicPem);
    this.kid = sha256Hex(this.pub.export({ type: "spki", format: "der" })).slice(0, 16);
  }
  static fromFiles(privPath: string, pubPath: string, accessTtlMin?: number, mfaTtlMin?: number): JWTManager {
    return new JWTManager(readFileSync(privPath, "utf8"), readFileSync(pubPath, "utf8"), accessTtlMin, mfaTtlMin);
  }
  private issue(sub: string, role: string, typ: TokenType, ttlMin: number, extra: Record<string, unknown> = {}): Promise<string> {
    return new SignJWT({ role, typ, ...extra }).setProtectedHeader({ alg: "EdDSA", kid: this.kid })
      .setSubject(sub).setIssuedAt().setExpirationTime(`${ttlMin}m`).setJti(randomUUID()).sign(this.priv);
  }
  access(userId: string, role: string, sessionId: string): Promise<string> { return this.issue(userId, role, "access", this.accessTtlMin, { sid: sessionId }); }
  mfa(userId: string, role: string, setup: boolean): Promise<string> { return this.issue(userId, role, "mfa", this.mfaTtlMin, { setup }); }
  /** Throws on a bad signature, expiry or wrong token type. */
  async decode(token: string, typ: TokenType): Promise<Claims> {
    const { payload } = await jwtVerify(token, this.pub, { algorithms: ["EdDSA"], requiredClaims: ["exp", "sub", "typ"] });
    if (payload.typ !== typ) throw new Error("wrong_token_type");
    return payload as Claims;
  }
  async tryAccess(token: string): Promise<Claims | null> { try { return await this.decode(token, "access"); } catch { return null; } }
}

/** AES-256-GCM for small secrets at rest (TOTP seeds). base64(nonce | ciphertext | tag). */
export class SecretBox {
  private key: Buffer;
  constructor(b64Key: string) {
    this.key = Buffer.from(b64Key || "", "base64");
    if (this.key.length !== 32) throw new Error("MFA_ENC_KEY must be base64 of 32 random bytes");
  }
  encrypt(plain: string): string {
    const nonce = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.key, nonce);
    const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
    return Buffer.concat([nonce, ct, c.getAuthTag()]).toString("base64");
  }
  decrypt(blob: string): string {
    const raw = Buffer.from(blob, "base64");
    const d = createDecipheriv("aes-256-gcm", this.key, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(raw.length - 16));
    return Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()]).toString("utf8");
  }
}

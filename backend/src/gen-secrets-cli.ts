/** Creates local dev secrets, never overwriting anything that exists: Ed25519 JWT keypair + forensics key in secrets/ (git-ignored) and a .env with random values.
 *    npm run secrets */
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";

mkdirSync("secrets", { recursive: true });
if (!existsSync("secrets/jwt_private.pem")) {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  writeFileSync("secrets/jwt_private.pem", privateKey.export({ type: "pkcs8", format: "pem" }));
  writeFileSync("secrets/jwt_public.pem", publicKey.export({ type: "spki", format: "pem" }));
  chmodSync("secrets/jwt_private.pem", 0o600);
  console.log("wrote secrets/jwt_*.pem");
}
if (!existsSync("secrets/forensics_key.b64")) { writeFileSync("secrets/forensics_key.b64", randomBytes(32).toString("base64"), { mode: 0o600 }); console.log("wrote secrets/forensics_key.b64"); }
if (existsSync(".env")) console.log(".env already exists, not touching it");
else {
  const pw = () => randomBytes(9).toString("base64url") + "aA1";
  writeFileSync(".env", [
    "NODE_ENV=development", "PORT=8000", "MONGO_URL=mongodb://127.0.0.1:27017/qatra",
    "JWT_PRIVATE_KEY_PATH=secrets/jwt_private.pem", "JWT_PUBLIC_KEY_PATH=secrets/jwt_public.pem",
    `MFA_ENC_KEY=${randomBytes(32).toString("base64")}`,
    "SIMULATE_HARDWARE=true   # in-memory MQTT bus + a fake ESP32 (demo). For real hardware: set MQTT_URL and remove this line",
    `SEED_FARMER_PASSWORD=${pw()}`, `SEED_ADMIN_PASSWORD=${pw()}`, `SEED_SUPER_ADMIN_PASSWORD=${pw()}`, "",
  ].join("\n"), { mode: 0o600 });
  console.log("wrote .env (seed passwords are inside; they are not printed)");
}

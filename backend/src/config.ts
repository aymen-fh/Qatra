import { z } from "zod";

const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().default(8000),
  MONGO_URL: z.string().default("mongodb://127.0.0.1:27017/qatra"),
  JWT_PRIVATE_KEY_PATH: z.string().optional(),
  JWT_PUBLIC_KEY_PATH: z.string().optional(),
  CORS_ORIGINS: z.string().default("http://localhost:5173,http://localhost:5174"),
  MFA_ENC_KEY: z.string().default(""),                 // base64 of 32 random bytes (AES-256-GCM for TOTP seeds)
  ACCESS_TTL_MIN: z.coerce.number().default(15),
  REFRESH_TTL_DAYS: z.coerce.number().default(7),
  MFA_TOKEN_TTL_MIN: z.coerce.number().default(5),
  LOCKOUT_THRESHOLD: z.coerce.number().default(5),
  REGISTER_PER_IP_HOUR: z.coerce.number().default(5),
  EMAIL_BACKEND: z.enum(["console", "off"]).default("console"),   // console = mock mailer (dev only)
  MAX_BODY_BYTES: z.coerce.number().default(1_000_000),
  AI_API_KEY: z.string().default(""),                   // optional: Anthropic key for the notification helper; empty = built-in guide only
  AI_MODEL: z.string().default("claude-haiku-5-5"),
  FORENSICS_ENC_KEY: z.string().default(""),            // base64 of 32 bytes (AES-256-GCM for evidence). Empty: read/create FORENSICS_KEY_PATH (dev only)
  FORENSICS_KEY_ID: z.string().default("fk-1"),
  FORENSICS_KEY_PATH: z.string().default("secrets/forensics_key.b64"),
  EVIDENCE_DIR: z.string().default("evidence"),          // encrypted evidence blobs and report PDFs (git-ignored)
  REPORT_FONT_PATH: z.string().default(""),
  MQTT_URL: z.string().default(""),                     // e.g. mqtts://127.0.0.1:8883; empty = worker disabled (or in-memory bus when SIMULATE_HARDWARE)
  MQTT_USERNAME: z.string().default("qatra-server"),
  MQTT_PASSWORD: z.string().default(""),                // from .env / secrets only
  MQTT_CA_PATH: z.string().default("secrets/pki/ca.crt"),
  SIMULATE_HARDWARE: z.stringbool().default(false),     // run the fake ESP32 field controller in-process on an in-memory bus
  MQTT_MAX_SKEW_S: z.coerce.number().default(60),
  HEARTBEAT_INTERVAL_S: z.coerce.number().default(5),
  WEATHER_ENABLED: z.stringbool().default(true),        // Open-Meteo (free, no key). Off or offline: sensors-only rules (Hargreaves ET0)
  WEATHER_URL: z.string().default("https://api.open-meteo.com/v1/forecast"),
  WEATHER_REFRESH_MIN: z.coerce.number().default(60),
  WEATHER_MAX_AGE_H: z.coerce.number().default(24),     // older cache = no forecast information
  HEAT_ALERT_C: z.coerce.number().default(40),
  FROST_ALERT_C: z.coerce.number().default(2),
  RAIN_ALERT_MM: z.coerce.number().default(10),
  RAIN_HORIZON_H: z.coerce.number().default(6),         // hold automatic irrigation if this much rain is likely within this many hours
  RAIN_MIN_MM: z.coerce.number().default(1),
  AI_INTERVAL_MIN: z.coerce.number().default(15),
  AI_MIN_CONFIDENCE: z.coerce.number().default(0.6),    // below this the FAO rule forecast replaces the model
  TRUST_PROXY: z.string().default(""),                  // "" = off; "true" or a comma list of proxy IPs/CIDRs: then req.ip is the real client (needed behind nginx)
  TZ: z.string().default("Africa/Tripoli"),
});

export type Config = z.infer<typeof Env>;

/** Reads the environment once. Secrets come only from env / files under secrets/, never from code. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return Env.parse(env);
}

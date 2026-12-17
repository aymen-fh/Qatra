import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { startMqtt } from "./mqtt/start.js";
import { startBackground } from "./background.js";
import { connectDb, disconnectDb } from "./db.js";

const cfg = loadConfig();
await connectDb(cfg.MONGO_URL);
const app = buildApp(cfg);
await app.ready();
const stopBackground = await startBackground(app);
const mqtt = await startMqtt(app);   // null when neither MQTT_URL nor SIMULATE_HARDWARE is set (API only)
await app.listen({ port: cfg.PORT, host: "0.0.0.0" });

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => { stopBackground(); await mqtt?.stop(); await app.close(); await disconnectDb(); process.exit(0); });
}

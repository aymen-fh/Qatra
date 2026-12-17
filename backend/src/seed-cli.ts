import { loadConfig } from "./config.js";
import { connectDb, disconnectDb } from "./db.js";
import { seed } from "./services/seed.js";

const cfg = loadConfig();
await connectDb(cfg.MONGO_URL);
console.log(await seed({ farmer: process.env.SEED_FARMER_PASSWORD, admin: process.env.SEED_ADMIN_PASSWORD, super_admin: process.env.SEED_SUPER_ADMIN_PASSWORD }));
await disconnectDb();

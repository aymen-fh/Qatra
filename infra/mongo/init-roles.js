// Run once by the mongo container (docker-entrypoint-initdb.d) as the root user. Creates the application user with a custom role.
// Mongo grants are additive (no deny), so the role lists collections explicitly: `auditlogs` and `chainofcustodies` get find + insert ONLY.
// A compromised API process therefore cannot rewrite or delete the audit trail or the chain of custody; the hash chains also detect tampering made by an admin of the DB.
// Generated from the Mongoose models; when a model/collection is added, add it to RW below (the API logs "not authorized" until it is).
const DB = "qatra";
const RW = ["alerts", "apirequestlogs", "benchmarks", "blockedips", "casetimelines", "crops", "dailywaterusages", "devicecredentials", "devices", "edgegateways", "encryptionkeys", "evidences", "farms", "forensicreports", "idsdetections", "irrigationevents", "irrigationlines", "irrigationschedules", "loginattempts", "mlmodels", "notifications", "passwordresets", "pentestreports", "plantingchecks", "predictions", "pumps", "pushtokens", "responseactions", "securitycases", "securityevents", "securitysettings", "sensorreadings", "sensors", "sessions", "soiltypes", "trainingjobs", "users", "valves", "weatherforecasts"];
const APPEND_ONLY = ["auditlogs", "chainofcustodies"];
const d = db.getSiblingDB(DB);
const privileges = [
  { resource: { db: DB, collection: "" }, actions: ["listCollections"] },
  ...RW.map((c) => ({ resource: { db: DB, collection: c }, actions: ["find", "insert", "update", "remove", "createIndex", "createCollection", "collMod", "listIndexes", "dropIndex"] })),
  ...APPEND_ONLY.map((c) => ({ resource: { db: DB, collection: c }, actions: ["find", "insert", "createIndex", "createCollection", "listIndexes"] })),
];
d.createRole({ role: "qatraApp", privileges, roles: [] });
d.createUser({ user: "qatra_app", pwd: process.env.MONGO_APP_PASSWORD, roles: ["qatraApp"] });

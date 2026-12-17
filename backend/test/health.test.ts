import { MongoMemoryServer } from "mongodb-memory-server";
import { afterAll, beforeAll, expect, test } from "vitest";
import { connectDb, disconnectDb } from "../src/db.js";
import { makeApp } from "./helpers.js";

let mongo: MongoMemoryServer;
beforeAll(async () => { mongo = await MongoMemoryServer.create(); await connectDb(mongo.getUri("qatra_test")); });
afterAll(async () => { await disconnectDb(); await mongo.stop(); });

test("health reports the database", async () => {
  const app = makeApp();
  const r = await app.inject({ method: "GET", url: "/api/v1/health" });
  expect(r.statusCode).toBe(200);
  expect(r.json()).toEqual({ status: "ok", db: true });
  expect(r.headers["x-content-type-options"]).toBe("nosniff");
});

import type { FastifyInstance } from "fastify";

/** Periodic jobs that live next to the API: model load, AI decisions, weather alerts, expiry of blocks/penalties. Returns a stop function. */
export async function startBackground(app: FastifyInstance): Promise<() => void> {
  await app.models.reload();
  app.ai.start();
  const every = (ms: number, fn: () => Promise<unknown>) => { const t = setInterval(() => void fn().catch((e) => app.log.error({ err: String(e) }, "background job failed")), ms); t.unref(); return t; };
  const timers = [every(60_000, () => app.security.expire()), every(30 * 60_000, () => app.weather.alertSweep())];
  return () => { app.ai.stop(); timers.forEach(clearInterval); };
}

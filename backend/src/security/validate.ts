import type { z } from "zod";
import { HttpError } from "./errors.js";

/** Validates a body/query with zod; failures become the same 422 shape everywhere. */
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data ?? {});
  if (!r.success) throw new HttpError(422, r.error.issues.map((i) => ({ loc: i.path, msg: i.message })));
  return r.data;
}

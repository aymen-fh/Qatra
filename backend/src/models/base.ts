import { randomUUID } from "node:crypto";
import { Schema, type SchemaDefinition, type SchemaOptions } from "mongoose";

/** API ids stay UUID strings (the Flutter app and both dashboards already use them). Fields stay snake_case for the same reason. */
export const uuidId = { type: String, default: () => randomUUID() } as const;

const toJSON = {
  virtuals: false,
  versionKey: false,
  transform: (_doc: unknown, ret: Record<string, unknown>) => {
    ret.id = ret._id;
    delete ret._id;
    return ret;
  },
};

export type Index = [Record<string, 1 | -1>, Record<string, unknown>?];

export function makeSchema<T>(def: SchemaDefinition<T> | Record<string, unknown>, opts: SchemaOptions = {}, indexes: Index[] = []): Schema {
  const d = opts._id === true || "_id" in def ? def : { ...def, _id: uuidId };
  const s = new Schema(d as SchemaDefinition, {
    timestamps: { createdAt: "created_at", updatedAt: "updated_at" },
    toJSON,
    toObject: toJSON,
    ...opts,
    _id: opts._id ?? true,
  });
  for (const [fields, o] of indexes) s.index(fields, o ?? {});
  return s;
}

/** Same, for append-only / time-stamped-by-us collections that have no updated_at. */
export const makeLogSchema = (def: Record<string, unknown>, opts: SchemaOptions = {}, indexes: Index[] = []) =>
  makeSchema(def, { timestamps: { createdAt: "created_at", updatedAt: false }, ...opts }, indexes);

export const ref = (to: string, extra: Record<string, unknown> = {}) => ({ type: String, ref: to, ...extra });
export const oneOf = (values: readonly string[], extra: Record<string, unknown> = {}) => ({ type: String, enum: values, ...extra });

export const SEVERITIES = ["info", "low", "medium", "high", "critical"] as const;
export const ROLES = ["farmer", "admin", "super_admin"] as const;

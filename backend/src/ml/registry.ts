/** Loads the active model of each purpose from `mlmodels` (SHA-256 verified), hot-swappable. A file that fails verification is refused and reported as a security event. */
import { resolve } from "node:path";
import type { FastifyBaseLogger } from "fastify";
import { MLModel } from "../models/index.js";
import { logEvent } from "../services/events.js";
import { FlowModel, HttpModel, IrrigationModel } from "./models.js";

export class ModelRegistry {
  irrigation: IrrigationModel | null = null;
  http: HttpModel | null = null;
  flow: FlowModel | null = null;
  errors: Record<string, string> = {};
  constructor(private log: FastifyBaseLogger, private baseDir = process.cwd()) {}

  private path(p: string): string { return resolve(this.baseDir, p); }

  async reload(): Promise<void> {
    for (const [purpose, assign] of [["irrigation", (m: any) => (this.irrigation = m ? IrrigationModel.load(this.path(m.file_path), m.sha256) : null)],   // eslint-disable-line @typescript-eslint/no-explicit-any
      ["ids_http", (m: any) => (this.http = m ? HttpModel.load(this.path(m.file_path), m.sha256) : null)], ["ids_flow", (m: any) => (this.flow = m ? FlowModel.load(this.path(m.file_path), m.sha256) : null)]] as const) {   // eslint-disable-line @typescript-eslint/no-explicit-any
      const row = await MLModel.findOne({ purpose, is_active: true }).sort({ trained_at: -1 });
      try { assign(row); delete this.errors[purpose]; }
      catch (e) {   // never run a model that does not match its registered hash; keep running on rules / FAO fallback
        this.errors[purpose] = (e as Error).message;
        assign(null);
        this.log.error({ purpose, err: this.errors[purpose] }, "model refused");
        await logEvent({ source: "system", event_type: "model_integrity_failure", severity: "high", raw: { purpose, model_id: row?.id, reason: this.errors[purpose] } }).catch(() => undefined);
      }
    }
  }

  /** Adapter for SecurityEngine.setClassifier. */
  classifier() {
    return {
      classifyHttp: async (r: { normalized: string }) => (this.http ? this.http.predictNormalized(r.normalized) : null),
      classifyFlow: async (f: Record<string, number | undefined>) => (this.flow ? this.flow.predict(f) : null),
    };
  }
}

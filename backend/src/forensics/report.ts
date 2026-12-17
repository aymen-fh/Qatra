/** Forensic report: versioned JSON content plus a PDF (Arabic + English headings) whose SHA-256 is stored. */
import { createWriteStream, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import PDFDocument from "pdfkit";
import { CaseTimeline, Evidence, ForensicReport, IdsDetection, ResponseAction } from "../models/index.js";
import { verifyCustodyChain } from "./custody.js";
import { NOT_COLLECTED, sha, type Vault } from "./vault.js";

type Doc = any;   // eslint-disable-line @typescript-eslint/no-explicit-any
const FONTS = ["/System/Library/Fonts/Supplemental/Arial Unicode.ttf", "/Library/Fonts/Arial Unicode.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  "/usr/share/fonts/truetype/noto/NotoNaskhArabic-Regular.ttf", "/usr/share/fonts/TTF/DejaVuSans.ttf", "C:/Windows/Fonts/arial.ttf"];
export const findFont = (configured: string): string | null => [configured, ...FONTS].find((p) => p && existsSync(p)) ?? null;

export async function buildContent(vault: Vault, c: Doc, actorId?: string | null, ip?: string | null) {
  const evs = await Evidence.find({ case_id: c.id }).sort({ evidence_number: 1 });
  const ok = new Map<string, boolean>();
  for (const e of evs) ok.set(e.evidence_number, (await vault.verify(e, actorId, ip)).integrity_ok);   // the report states the integrity result at generation time
  const [dets, acts, tl, chain] = await Promise.all([IdsDetection.find({ case_id: c.id }).sort({ created_at: 1 }), ResponseAction.find({ case_id: c.id }).sort({ executed_at: 1 }),
    CaseTimeline.find({ case_id: c.id }).sort({ ts: 1 }), verifyCustodyChain()]);
  const bad = [...ok].filter(([, v]) => !v).map(([k]) => k);
  return {
    incident: { case_number: c.case_number, title: c.title, attack_type: c.attack_type, severity: c.severity, status: c.status, detected_at: c.detected_at, first_seen_at: c.first_seen_at,
      last_seen_at: c.last_seen_at, src_ips: c.src_ips ?? [], target: `${c.target_kind}:${c.target_ref}`, ai_confidence: c.ai_confidence },
    timeline: tl.map((t) => ({ ts: t.ts, kind: t.kind, description: t.description })),
    detections: dets.map((d) => ({ ts: d.created_at, detector: d.detector, label: d.label, confidence: Math.round(d.confidence * 1000) / 1000, ip: d.src_ip })),
    actions: acts.map((a) => ({ ts: a.executed_at, action: a.action, automatic: a.automatic, status: a.status, result: a.result })),
    evidence: evs.map((e) => ({ number: e.evidence_number, kind: e.kind, description: e.description, size: e.size_bytes, sha256_plain: e.sha256_plain, sha256_cipher: e.sha256_cipher, integrity_ok: ok.get(e.evidence_number) })),
    custody_chain: chain, not_collected: NOT_COLLECTED,
    conclusions: {
      automatic_findings: [`${dets.length} detection(s); detectors: ${[...new Set(dets.map((d) => d.detector))].sort().join(", ")}; max confidence ${Math.max(0, ...dets.map((d) => d.confidence)).toFixed(2)}`,
        `${acts.filter((a) => a.status === "done").length} response action(s) executed, ${acts.filter((a) => a.status === "reverted").length} reverted`],
      summary: c.summary ?? null, root_cause: c.root_cause ?? null, lessons_learned: c.lessons_learned ?? null,
      integrity: bad.length ? "INTEGRITY FAILURE on: " + bad.join(", ") : "all evidence verified",
    },
  };
}

const AR = /[\u0600-\u06ff]/;
/** pdfkit shapes Arabic letters through the font but lays text out left-to-right, so Arabic-only runs are reversed for visual order. */
const visual = (s: string): string => (AR.test(s) ? [...s].reverse().join("") : s);
const cell = (v: unknown): string => (v == null ? "" : v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v));

function render(content: Awaited<ReturnType<typeof buildContent>>, fontPath: string | null, out: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 36, info: { Title: content.incident.case_number, Author: "Qatra" } });
    const ws = createWriteStream(out);
    ws.on("finish", () => resolve()); ws.on("error", reject); doc.on("error", reject);
    doc.pipe(ws);
    if (fontPath) doc.font(fontPath); else doc.font("Helvetica");
    const t = (x: unknown) => { const s = cell(x); return fontPath ? visual(s) : s.replace(/[^\x00-\xff]/g, "?"); };   // no Arabic font available: degrade instead of crashing
    const h = (x: string) => { doc.moveDown(0.8).fontSize(13).fillColor("#0b5d3b").text(t(x)).fillColor("black").fontSize(8).moveDown(0.2); };
    const row = (cols: unknown[], widths: number[]) => {
      const y = doc.y; let x = 36, maxY = y;
      cols.forEach((c, i) => { doc.text(t(c), x, y, { width: widths[i]! - 4 }); maxY = Math.max(maxY, doc.y); x += widths[i]!; });
      doc.y = maxY + 2; if (doc.y > 770) doc.addPage();
    };
    const inc = content.incident;
    doc.fontSize(17).text(t("تقرير الأدلة الجنائية · Forensic Report")).fontSize(9).moveDown(0.3).text(t(`${inc.case_number} · ${inc.title}`));
    h("تفاصيل الحادثة · Incident details"); for (const [k, v] of Object.entries(inc)) row([k, v], [110, 420]);
    h("الخط الزمني · Timeline"); for (const r of content.timeline) row([r.ts, r.kind, r.description], [110, 60, 360]);
    h("الأدلة · Evidence (SHA-256)"); for (const e of content.evidence) row([e.number, e.kind, e.size, e.sha256_plain, e.integrity_ok ? "OK" : "FAIL"], [100, 60, 40, 295, 35]);
    h("الإجراءات المتخذة · Actions taken"); for (const a of content.actions) row([a.ts, a.action, a.automatic, a.status, a.result], [110, 110, 35, 50, 225]);
    h("الاستنتاجات · Conclusions");
    const c = content.conclusions;
    for (const l of [...c.automatic_findings, c.integrity, `Chain of custody: ${content.custody_chain.valid ? "valid" : "BROKEN"} (${content.custody_chain.checked} entries)`,
      `Summary: ${c.summary ?? "-"}`, `Root cause: ${c.root_cause ?? "-"}`, `Lessons learned: ${c.lessons_learned ?? "-"}`]) doc.text(t(l));
    h("غير مجمَّع · Not collected"); for (const [k, v] of Object.entries(content.not_collected)) doc.fontSize(7).text(t(`${k}: ${v}`));
    doc.end();
  });
}

export async function generateReport(vault: Vault, c: Doc, actorId?: string | null, ip?: string | null) {
  const content = await buildContent(vault, c, actorId, ip);
  const last = await ForensicReport.findOne({ case_id: c.id }).sort({ version: -1 });
  const version = (last?.version ?? 0) + 1;
  const dir = join(vault.cfg.EVIDENCE_DIR, "reports");
  mkdirSync(dir, { recursive: true });
  const out = join(dir, `${c.case_number}-v${version}.pdf`);
  const font = findFont(vault.cfg.REPORT_FONT_PATH);
  await render(content, font, out);
  const rep = await ForensicReport.create({ case_id: c.id, version, file_path: out, sha256: sha(readFileSync(out)), generated_by: actorId ?? undefined,
    integrity_summary: { evidence: content.conclusions.integrity, custody_chain: content.custody_chain, pdf_font: font ? "embedded" : "latin-only fallback (no Arabic font found)" },
    content: JSON.parse(JSON.stringify(content)) });
  await CaseTimeline.create({ case_id: c.id, kind: "note", description: `تم توليد التقرير الجنائي v${version} sha256=${rep.sha256.slice(0, 16)}…`, actor_id: actorId ?? undefined });
  return rep;
}

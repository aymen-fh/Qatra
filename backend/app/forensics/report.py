"""Forensic report: versioned JSON content plus a PDF (Arabic + English headings) whose SHA-256 is stored."""
import hashlib
from pathlib import Path

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.base import utcnow
from app.forensics import custody
from app.forensics.vault import NOT_COLLECTED, Vault
from app.models import IdsDetection, ResponseAction, SecurityCase
from app.models.security import CaseTimeline, Evidence, ForensicReport

FONTS = ("/System/Library/Fonts/Supplemental/Arial Unicode.ttf", "/Library/Fonts/Arial Unicode.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
         "/usr/share/fonts/truetype/noto/NotoNaskhArabic-Regular.ttf", "/usr/share/fonts/TTF/DejaVuSans.ttf", "C:/Windows/Fonts/arial.ttf")


def find_font(configured: str) -> str | None:
    for p in ([configured] if configured else []) + list(FONTS):
        if p and Path(p).exists():
            return p
    return None


async def build_content(db: AsyncSession, vault: Vault, case: SecurityCase, actor_id, ip) -> dict:
    """Re-verifies every evidence item first: the report states the integrity result at generation time."""
    evs = (await db.execute(select(Evidence).where(Evidence.case_id == case.id).order_by(Evidence.evidence_number))).scalars().all()
    verif = [await vault.verify(db, e, actor_id, ip) for e in evs]
    ok = {v["evidence_number"]: v["integrity_ok"] for v in verif}
    dets = (await db.execute(select(IdsDetection).where(IdsDetection.case_id == case.id).order_by(IdsDetection.created_at))).scalars().all()
    acts = (await db.execute(select(ResponseAction).where(ResponseAction.case_id == case.id).order_by(ResponseAction.executed_at))).scalars().all()
    tl = (await db.execute(select(CaseTimeline).where(CaseTimeline.case_id == case.id).order_by(CaseTimeline.ts))).scalars().all()
    chain = await custody.verify_chain(db)
    findings = [f"{len(dets)} detection(s); detectors: {sorted({d.detector for d in dets})}; max confidence {max((d.confidence for d in dets), default=0):.2f}",
                f"{sum(1 for a in acts if a.status == 'done')} response action(s) executed, {sum(1 for a in acts if a.status == 'reverted')} reverted"]
    return {
        "incident": {"case_number": case.case_number, "title": case.title, "attack_type": case.attack_type, "severity": case.severity, "status": case.status, "detected_at": case.detected_at,
                     "first_seen_at": case.first_seen_at, "last_seen_at": case.last_seen_at, "src_ips": [str(i) for i in (case.src_ips or [])], "target": f"{case.target_kind}:{case.target_ref}", "ai_confidence": case.ai_confidence},
        "timeline": [{"ts": t.ts, "kind": t.kind, "description": t.description} for t in tl],
        "detections": [{"ts": d.created_at, "detector": d.detector, "label": d.label, "confidence": round(d.confidence, 3), "ip": d.src_ip} for d in dets],
        "actions": [{"ts": a.executed_at, "action": a.action, "automatic": a.automatic, "status": a.status, "result": a.result} for a in acts],
        "evidence": [{"number": e.evidence_number, "kind": e.kind, "description": e.description, "size": e.size_bytes, "sha256_plain": e.sha256_plain, "sha256_cipher": e.sha256_cipher, "integrity_ok": ok[e.evidence_number]} for e in evs],
        "custody_chain": chain, "not_collected": NOT_COLLECTED,
        "conclusions": {"automatic_findings": findings, "summary": case.summary, "root_cause": case.root_cause, "lessons_learned": case.lessons_learned,
                        "integrity": "all evidence verified" if all(ok.values()) else "INTEGRITY FAILURE on: " + ", ".join(k for k, v in ok.items() if not v)},
    }


def _render(content: dict, font_path: str | None, out: Path) -> None:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    font = "Helvetica"
    if font_path:
        pdfmetrics.registerFont(TTFont("QFont", font_path))
        font = "QFont"
    import arabic_reshaper
    from bidi.algorithm import get_display

    def t(x) -> str:
        s = "" if x is None else str(x)
        s = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
        if font == "Helvetica":
            return s.encode("latin-1", "replace").decode("latin-1")  # no Arabic font available: degrade instead of crashing
        return get_display(arabic_reshaper.reshape(s)) if any("\u0600" <= c <= "\u06ff" for c in s) else s

    h = ParagraphStyle("h", fontName=font, fontSize=13, spaceBefore=10, spaceAfter=4, textColor=colors.HexColor("#0b5d3b"))
    p = ParagraphStyle("p", fontName=font, fontSize=9, leading=12)
    sm = ParagraphStyle("s", fontName=font, fontSize=7, leading=9)
    inc = content["incident"]
    story = [Paragraph(t("تقرير الأدلة الجنائية · Forensic Report"), ParagraphStyle("t", fontName=font, fontSize=17, spaceAfter=6)),
             Paragraph(t(f"{inc['case_number']} · {inc['title']}"), p), Spacer(1, 6)]

    def table(head, rows, widths):
        d = [[Paragraph(t(c), sm) for c in head]] + [[Paragraph(t(c), sm) for c in r] for r in rows]
        tb = Table(d, colWidths=widths, repeatRows=1)
        tb.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.3, colors.grey), ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e8f3ee")), ("VALIGN", (0, 0), (-1, -1), "TOP")]))
        story.append(tb)

    story.append(Paragraph(t("تفاصيل الحادثة · Incident details"), h))
    table(["Field", "Value"], [[k, v] for k, v in inc.items()], [110, 400])
    story.append(Paragraph(t("الخط الزمني · Timeline"), h))
    table(["Time", "Kind", "Description"], [[r["ts"], r["kind"], r["description"]] for r in content["timeline"]], [100, 60, 350])
    story.append(Paragraph(t("الأدلة · Evidence (SHA-256)"), h))
    table(["No.", "Kind", "Bytes", "SHA-256 plaintext", "OK"], [[e["number"], e["kind"], e["size"], e["sha256_plain"], "✓" if e["integrity_ok"] else "FAIL"] for e in content["evidence"]], [95, 60, 40, 280, 35])
    story.append(Paragraph(t("الإجراءات المتخذة · Actions taken"), h))
    table(["Time", "Action", "Auto", "Status", "Result"], [[a["ts"], a["action"], a["automatic"], a["status"], a["result"]] for a in content["actions"]], [100, 110, 35, 50, 215])
    story.append(Paragraph(t("الاستنتاجات · Conclusions"), h))
    c = content["conclusions"]
    for line in [*c["automatic_findings"], c["integrity"], f"Chain of custody: {'valid' if content['custody_chain']['valid'] else 'BROKEN'} ({content['custody_chain']['checked']} entries)",
                 f"Summary: {c['summary'] or '-'}", f"Root cause: {c['root_cause'] or '-'}", f"Lessons learned: {c['lessons_learned'] or '-'}"]:
        story.append(Paragraph(t(line), p))
    story.append(Paragraph(t("غير مجمَّع · Not collected"), h))
    for k, v in content["not_collected"].items():
        story.append(Paragraph(t(f"{k}: {v}"), sm))
    SimpleDocTemplate(str(out), pagesize=A4, leftMargin=36, rightMargin=36, topMargin=36, bottomMargin=36, title=inc["case_number"], author="Qatra").build(story)


async def generate(db: AsyncSession, vault: Vault, case: SecurityCase, actor_id, ip) -> ForensicReport:
    content = await build_content(db, vault, case, actor_id, ip)
    version = (await db.execute(select(func.max(ForensicReport.version)).where(ForensicReport.case_id == case.id))).scalar_one() or 0
    version += 1
    d = Path(vault.s.evidence_dir) / "reports"
    d.mkdir(parents=True, exist_ok=True)
    out = d / f"{case.case_number}-v{version}.pdf"
    font = find_font(vault.s.report_font_path)
    _render(content, font, out)
    content["pdf_font"] = "embedded" if font else "latin-only fallback (no Arabic font found)"
    rep = ForensicReport(case_id=case.id, version=version, file_path=str(out), sha256=hashlib.sha256(out.read_bytes()).hexdigest(), generated_by=actor_id, content=_plain(content))
    db.add(rep)
    db.add(CaseTimeline(case_id=case.id, kind="note", description=f"تم توليد التقرير الجنائي v{version} sha256={rep.sha256[:16]}…", actor_id=actor_id))
    await db.flush()
    return rep


def _plain(o):
    import json
    return json.loads(json.dumps(o, default=str))

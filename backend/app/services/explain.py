"""Plain-language help for farmer notifications. Three steps: (1) built-in guide per notification kind, (2) ask a question (AI when configured, otherwise the guide),
(3) hand over to the admin. Nothing here is technical on purpose: short Arabic sentences a non-technical farmer can follow."""
import re

import httpx

GUIDE: dict[str, dict] = {
    "irrigation_started": {"what": "بدأ النظام يسقي هذه المنطقة تلقائياً لأن التربة تحتاج ماء.", "do": ["لا تحتاج أن تفعل شيئاً.", "تقدر توقف الري من تبويب «الري» إذا أردت."]},
    "irrigation_soon": {"what": "التربة بدأت تجف، وستحتاج ماء بعد وقت قصير.", "do": ["لا تحتاج أن تفعل شيئاً الآن، النظام سيسقي في الوقت المناسب.", "إذا أردت تسقي الآن، افتح تبويب «الري»."]},
    "irrigation_skipped_rain": {"what": "النظام أجّل الري لأن المطر متوقع قريباً، فنوفّر الماء.", "do": ["لا تحتاج أن تفعل شيئاً.", "إذا لم ينزل المطر والتربة جفّت كثيراً، سيسقي النظام تلقائياً."]},
    "sensor_offline": {"what": "جهاز قياس رطوبة التربة توقف عن إرسال القراءات، فالنظام لا يعرف حالة التربة الآن.", "do": ["تأكد أن الجهاز في مكانه ومشغّل (البطارية أو الكهرباء).", "إذا استمرت المشكلة بعد ساعة، تواصل مع المدير."]},
    "low_moisture": {"what": "التربة في هذه المنطقة جافة أكثر من اللازم.", "do": ["افتح تبويب «الري» وابدأ الري لهذه المنطقة.", "أو انتظر، النظام قد يسقي تلقائياً إذا كان الوضع تلقائي."]},
    "abnormal_value": {"what": "القراءة التي وصلت من الجهاز غريبة، ربما الجهاز به عطل. لذلك أوقف النظام الري التلقائي لهذه المنطقة حفاظاً على المحصول.", "do": ["افحص الجهاز في الأرض.", "إذا لم تعرف السبب، تواصل مع المدير."]},
    "pump_fault": {"what": "المضخة لا تعمل بشكل سليم.", "do": ["لا تحاول إصلاحها بنفسك.", "تواصل مع المدير."]},
    "valve_fault": {"what": "الصمام (المحبس) لا يفتح أو لا يغلق كما يجب.", "do": ["لا تحاول إصلاحه بنفسك.", "تواصل مع المدير."]},
    "irrigation_failed": {"what": "حاول النظام يسقي لكن الري لم يكتمل.", "do": ["جرّب البدء مرة ثانية من تبويب «الري».", "إذا فشل مرة ثانية، تواصل مع المدير."]},
    "security": {"what": "النظام لاحظ محاولة غريبة للدخول إلى حسابك أو إلى النظام، وتصرف لحمايتك.", "do": ["إذا لم تكن أنت، غيّر كلمة المرور من «المزيد».", "تواصل مع المدير لو تكررت الرسالة."]},
    "broadcast": {"what": "هذه رسالة عامة من إدارة النظام لكل المزارعين.", "do": ["اقرأها، وإذا لم تفهمها تواصل مع المدير."]},
}
DEFAULT = {"what": "هذا إشعار من النظام عن مزرعتك.", "do": ["إذا لم تفهمه، اسأل المساعد أو تواصل مع المدير."]}

# keyword -> which part of the guide answers it (used when the AI helper is not configured)
INTENTS = (
    (("خطر", "خطير", "مشكلة", "قلق", "ضرر", "يضر"), "danger"),
    (("افعل", "أفعل", "اعمل", "أعمل", "المطلوب", "ماذا أسوي", "شنو", "شن نعمل", "نسوي", "نعمل"), "do"),
    (("معنى", "يعني", "ماذا", "لماذا", "ليش", "علاش", "شن", "اشرح", "فهم"), "what"),
)


def kind_of(data: dict | None) -> str:
    d = data or {}
    return str(d.get("kind") or d.get("type") or "")


def guide_for(data: dict | None) -> dict:
    return GUIDE.get(kind_of(data), DEFAULT)


def explain(title: str, body: str, data: dict | None) -> dict:
    g = guide_for(data)
    return {"what": g["what"], "do": g["do"], "kind": kind_of(data) or None}


def guide_answer(question: str, data: dict | None) -> str | None:
    g = guide_for(data)
    for words, intent in INTENTS:
        if any(w in question for w in words):
            if intent == "danger":
                urgent = kind_of(data) in ("security", "pump_fault", "valve_fault", "abnormal_value")
                return ("نعم، الموضوع يحتاج انتباه. " if urgent else "لا، ما فيه خطر. ") + " ".join(g["do"])
            return g["what"] if intent == "what" else " ".join(g["do"])
    return None


SYSTEM = ("أنت مساعد في تطبيق «قطرة» للري الذكي. تتحدث مع مزارع لا يعرف شيئاً في التقنية. أجب بالعربية البسيطة (لهجة مفهومة)، بثلاث جمل قصيرة كحد أقصى، "
          "بدون أي مصطلح تقني. أجب فقط عن الإشعار المعطى. لا تخترع معلومات ولا تعد بشيء. إذا لم تستطع الإجابة بثقة من المعلومات المعطاة، أجب بكلمة واحدة فقط: CONTACT_ADMIN")


async def ask_ai(api_key: str, model: str, title: str, body: str, question: str, client: httpx.AsyncClient | None = None) -> str | None:
    """Returns the answer, or None when the AI is unsure / unavailable (the caller then hands over to the admin)."""
    payload = {"model": model, "max_tokens": 300, "system": SYSTEM,
               "messages": [{"role": "user", "content": f"الإشعار: {title}\n{body}\n\nسؤال المزارع: {question}"}]}
    try:
        c = client or httpx.AsyncClient(timeout=15)
        async with c:
            r = await c.post("https://api.anthropic.com/v1/messages", json=payload, headers={"x-api-key": api_key, "anthropic-version": "2023-06-01"})
        r.raise_for_status()
        text = "".join(b.get("text", "") for b in r.json().get("content", []) if b.get("type") == "text").strip()
    except Exception:  # noqa: BLE001 - AI is a convenience; any failure means "hand over to the admin"
        return None
    if not text or "CONTACT_ADMIN" in text:
        return None
    return re.sub(r"\s+", " ", text)[:700]

/** Plain-language help for farmer notifications: (1) built-in guide per kind, (2) ask a question (AI when configured, else the guide), (3) hand over to the admin. */
interface Guide { what: string; do: string[] }
const GUIDE: Record<string, Guide> = {
    "irrigation_started": {what: "بدأ النظام يسقي هذا الخط تلقائياً لأن التربة تحتاج ماء.", do: ["لا تحتاج أن تفعل شيئاً.", "تقدر توقف الري من تبويب «الري» إذا أردت."]},
    "irrigation_soon": {what: "التربة بدأت تجف، وستحتاج ماء بعد وقت قصير.", do: ["لا تحتاج أن تفعل شيئاً الآن، النظام سيسقي في الوقت المناسب.", "إذا أردت تسقي الآن، افتح تبويب «الري»."]},
    "irrigation_skipped_rain": {what: "النظام أجّل الري لأن المطر متوقع قريباً، فنوفّر الماء.", do: ["لا تحتاج أن تفعل شيئاً.", "إذا لم ينزل المطر والتربة جفّت كثيراً، سيسقي النظام تلقائياً."]},
    "sensor_offline": {what: "جهاز قياس رطوبة التربة توقف عن إرسال القراءات، فالنظام لا يعرف حالة التربة الآن.", do: ["تأكد أن الجهاز في مكانه ومشغّل (البطارية أو الكهرباء).", "إذا استمرت المشكلة بعد ساعة، تواصل مع المدير."]},
    "low_moisture": {what: "التربة في هذا الخط جافة أكثر من اللازم.", do: ["افتح تبويب «الري» وابدأ الري لهذا الخط.", "أو انتظر، النظام قد يسقي تلقائياً إذا كان الوضع تلقائي."]},
    "abnormal_value": {what: "القراءة التي وصلت من الجهاز غريبة، ربما الجهاز به عطل. لذلك أوقف النظام الري التلقائي لهذا الخط حفاظاً على المحصول.", do: ["افحص الجهاز في الأرض.", "إذا لم تعرف السبب، تواصل مع المدير."]},
    "pump_fault": {what: "المضخة لا تعمل بشكل سليم.", do: ["لا تحاول إصلاحها بنفسك.", "تواصل مع المدير."]},
    "valve_fault": {what: "الصمام (المحبس) لا يفتح أو لا يغلق كما يجب.", do: ["لا تحاول إصلاحه بنفسك.", "تواصل مع المدير."]},
    "irrigation_failed": {what: "حاول النظام يسقي لكن الري لم يكتمل.", do: ["جرّب البدء مرة ثانية من تبويب «الري».", "إذا فشل مرة ثانية، تواصل مع المدير."]},
    "security": {what: "النظام لاحظ محاولة غريبة للدخول إلى حسابك أو إلى النظام، وتصرف لحمايتك.", do: ["إذا لم تكن أنت، غيّر كلمة المرور من «المزيد».", "تواصل مع المدير لو تكررت الرسالة."]},
    "broadcast": {what: "هذه رسالة عامة من إدارة النظام لكل المزارعين.", do: ["اقرأها، وإذا لم تفهمها تواصل مع المدير."]},
};
const DEFAULT: Guide = { what: "هذا إشعار من النظام عن مزرعتك.", do: ["إذا لم تفهمه، اسأل المساعد أو تواصل مع المدير."] };

const INTENTS: [string[], "danger" | "do" | "what"][] = [
  [["خطر", "خطير", "مشكلة", "قلق", "ضرر", "يضر"], "danger"],
  [["افعل", "أفعل", "اعمل", "أعمل", "المطلوب", "ماذا أسوي", "شنو", "شن نعمل", "نسوي", "نعمل"], "do"],
  [["معنى", "يعني", "ماذا", "لماذا", "ليش", "علاش", "شن", "اشرح", "فهم"], "what"],
];

type Data = Record<string, unknown> | null | undefined;
export const kindOf = (d: Data): string => String(d?.kind ?? d?.type ?? "");
const guideFor = (d: Data): Guide => GUIDE[kindOf(d)] ?? DEFAULT;

export function explain(d: Data): { what: string; do: string[]; kind: string | null } {
  const g = guideFor(d);
  return { what: g.what, do: g.do, kind: kindOf(d) || null };
}

export function guideAnswer(question: string, d: Data): string | null {
  const g = guideFor(d);
  for (const [words, intent] of INTENTS) {
    if (words.some((w) => question.includes(w))) {
      if (intent === "danger") return (["security", "pump_fault", "valve_fault", "abnormal_value"].includes(kindOf(d)) ? "نعم، الموضوع يحتاج انتباه. " : "لا، ما فيه خطر. ") + g.do.join(" ");
      return intent === "what" ? g.what : g.do.join(" ");
    }
  }
  return null;
}

const SYSTEM = "أنت مساعد في تطبيق «قطرة» للري الذكي. تتحدث مع مزارع لا يعرف شيئاً في التقنية. أجب بالعربية البسيطة (لهجة مفهومة)، بثلاث جمل قصيرة كحد أقصى، بدون أي مصطلح تقني. أجب فقط عن الإشعار المعطى. لا تخترع معلومات ولا تعد بشيء. إذا لم تستطع الإجابة بثقة من المعلومات المعطاة، أجب بكلمة واحدة فقط: CONTACT_ADMIN";

/** The answer, or null when the AI is unsure or unavailable (the caller then hands over to the admin). */
export async function askAi(apiKey: string, model: string, title: string, body: string, question: string, fetchFn: typeof fetch = fetch): Promise<string | null> {
  try {
    const r = await fetchFn("https://api.anthropic.com/v1/messages", {
      method: "POST", signal: AbortSignal.timeout(15_000), headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model, max_tokens: 300, system: SYSTEM, messages: [{ role: "user", content: `الإشعار: ${title}\n${body}\n\nسؤال المزارع: ${question}` }] }),
    });
    if (!r.ok) return null;
    const j = (await r.json()) as { content?: { type: string; text?: string }[] };
    const text = (j.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("").trim();
    return !text || text.includes("CONTACT_ADMIN") ? null : text.replace(/\s+/g, " ").slice(0, 700);
  } catch { return null; }   // AI is a convenience: any failure means "hand over to the admin"
}

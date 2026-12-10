 /* Alert records shared by the alert list and the alert detail screen. */
import type { Copy } from "./copy";
import type { IconName, Panel, Tone } from "./ui";

export type AlertCategory = "agri" | "system" | "security";
export type AlertItem = {
  id: number; icon: IconName; tone: Tone; cat: AlertCategory; title: string; text: string; time: string;
  farm: string; device: string; level: string; action: string; cta: Panel; ctaLabel: string;
};

export function getAlerts(t: Copy, ar: (arabic: string, english: string) => string): AlertItem[] {
  return [
    { id: 0, icon: "drop", tone: "amber", cat: "agri", title: t.lowMoisture, text: t.lowText, time: ar("منذ دقيقتين", "2 min ago"), farm: t.farm, device: "Soil Sensor S-01", level: ar("تحذير", "Warning"),
      action: ar("راجع توصية الري الذكية قبل اتخاذ أي إجراء. المستشعر يعمل بشكل طبيعي.", "Review the AI irrigation recommendation before taking action. The sensor is operating normally."), cta: "ai", ctaLabel: t.ai },
    { id: 1, icon: "sensor", tone: "green", cat: "system", title: t.sensorBack, text: t.sensorOnlineText, time: ar("منذ 24 دقيقة", "24 min ago"), farm: t.farm, device: "Soil Sensor S-04", level: ar("معلومة", "Info"),
      action: ar("لا يلزم أي إجراء. المستشعر يرسل البيانات بصورة طبيعية.", "No action needed. The sensor is reporting normally."), cta: "system", ctaLabel: t.system },
    { id: 2, icon: "shield", tone: "blue", cat: "security", title: t.security, text: t.signInText, time: ar("منذ ساعتين", "2 h ago"), farm: t.account, device: ar("هاتفك", "Your phone"), level: ar("معلومة", "Info"),
      action: ar("إذا لم تكن أنت، غيّر كلمة المرور وراجع الجلسات النشطة.", "If this wasn't you, change your password and review active sessions."), cta: "settings", ctaLabel: t.settings },
    { id: 3, icon: "thermometer", tone: "red", cat: "agri", title: t.highTemp, text: t.highText, time: t.yesterday, farm: t.greenValley, device: "Temp Sensor T-02", level: ar("تنبيه", "Alert"),
      action: ar("راقب درجة الحرارة وفكّر في زيادة الري إذا استمر الارتفاع.", "Keep an eye on temperature and consider extra irrigation if it stays high."), cta: "sensors", ctaLabel: t.sensors },
  ];
}

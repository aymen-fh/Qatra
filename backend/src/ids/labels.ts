export const SEVERITY: Record<string, string> = { sql_injection: "high", xss: "high", brute_force: "high", port_scan: "medium", dos: "high", ddos: "critical",
  unauthorized_access: "high", suspicious_api: "medium", sensor_tampering: "high", normal: "info" };
export const SEV_ORDER: Record<string, number> = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };
export const ATTACK_AR: Record<string, string> = { sql_injection: "حقن SQL", xss: "XSS", brute_force: "تخمين كلمات المرور", port_scan: "فحص المنافذ", dos: "حجب الخدمة (DoS)",
  ddos: "حجب الخدمة الموزّع (DDoS)", unauthorized_access: "دخول غير مصرّح", suspicious_api: "طلبات API مشبوهة", sensor_tampering: "تلاعب بالحساسات" };

/** Is today a good time to plant this crop? Month-window rule for the Libyan coast (FAO-24 table 22 + local practice): a farmer-facing hint, not an agronomic guarantee. */
export const MONTHS_AR = ["", "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];

const WINDOWS: Record<string, number[]> = {
  tomato: [2, 3, 4, 8, 9],
  potato: [1, 2, 3, 8, 9],
  onion_dry: [10, 11, 12],
  onion_green: [9, 10, 11, 2, 3],
  pepper: [2, 3, 4, 7, 8],
  cucumber: [2, 3, 4, 8, 9],
  melon: [3, 4, 5],
  eggplant: [2, 3, 4, 7, 8],
  beans_green: [3, 4, 9],
  peas: [10, 11, 12],
  carrot: [9, 10, 11, 2, 3],
  cabbage: [8, 9, 10],
  lettuce: [9, 10, 11, 12, 1, 2],
  spinach: [9, 10, 11, 12, 1, 2],
  beet_table: [9, 10, 11, 2, 3],
  wheat: [11, 12],
  barley: [11, 12],
  maize: [3, 4, 7],
  sorghum: [4, 5, 6],
  sunflower: [3, 4],
  groundnut: [4, 5],
  sugarbeet: [10, 11],
  alfalfa: [9, 10, 3, 4],
  olive: [11, 12, 1, 2, 3],
  date_palm: [3, 4, 5, 9, 10],
  citrus: [2, 3, 4, 9, 10],
  grapes: [12, 1, 2],
  strawberry: [9, 10]
};

function rangeText(months: number[]): string {
  const ms = [...new Set(months)].sort((a, b) => a - b);
  const start = ms.find((m) => !ms.includes(((m - 2 + 12) % 12) + 1)) ?? ms[0]!;   // rotate so a window that wraps the year end reads as one run
  const run = [start];
  let m = start;
  for (;;) {
    m = (m % 12) + 1;
    if (ms.includes(m) && !run.includes(m)) run.push(m); else break;
  }
  const rest = ms.filter((x) => !run.includes(x));
  let txt = run.length === 1 ? MONTHS_AR[run[0]!]! : `${MONTHS_AR[run[0]!]} إلى ${MONTHS_AR[run[run.length - 1]!]}`;
  if (rest.length) txt += " و" + rangeText(rest);
  return txt;
}

export interface SeasonCheck { status: "good" | "near" | "bad" | "unknown"; suitable: boolean; best_months: number[]; next_month?: number; message_ar: string }

export function checkSeason(code: string, nameAr: string, month: number): SeasonCheck {
  const win = WINDOWS[code];
  if (!win) return { status: "unknown", suitable: true, best_months: [], message_ar: "لا توجد بيانات موسم لهذا المحصول، استشر مهندساً زراعياً قبل الزراعة." };
  const near = new Set([...win.map((w) => (w % 12) + 1), ...win.map((w) => ((w - 2 + 12) % 12) + 1)]);
  const best = rangeText(win);
  if (win.includes(month)) return { status: "good", suitable: true, best_months: win, message_ar: `الوقت مناسب لزراعة ${nameAr} الآن (${MONTHS_AR[month]}). أفضل مواسم الزراعة: ${best}.` };
  let nxt = win[0]!;
  for (let i = 1; i <= 12; i++) { const c = ((month + i - 1) % 12) + 1; if (win.includes(c)) { nxt = c; break; } }
  if (near.has(month)) return { status: "near", suitable: true, best_months: win, next_month: nxt, message_ar: `الوقت قريب من موسم ${nameAr} لكنه ليس الأفضل. أفضل المواسم: ${best}. يُفضَّل الانتظار حتى ${MONTHS_AR[nxt]} أو استشارة مهندس زراعي.` };
  return { status: "bad", suitable: false, best_months: win, next_month: nxt, message_ar: `تنبيه: ${MONTHS_AR[month]} ليس وقتاً مناسباً لزراعة ${nameAr}. أفضل المواسم: ${best}. يُنصح بتأجيل الزراعة إلى ${MONTHS_AR[nxt]}.` };
}

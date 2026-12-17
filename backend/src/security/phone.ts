const E164 = /^\+[1-9]\d{7,14}$/;
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

/** E.164 form (Libyan local numbers: 0 + 9 digits get +218), or null when it is not a plausible phone number. */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let s = raw.trim().replace(/[\s\-().]/g, "").replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)));
  if (s.startsWith("00")) s = "+" + s.slice(2);
  else if (s.startsWith("0") && s.length === 10) s = "+218" + s.slice(1);
  else if (s.startsWith("218") && s.length === 12) s = "+" + s;
  else if (/^9\d{8}$/.test(s)) s = "+218" + s;
  return E164.test(s) ? s : null;
}

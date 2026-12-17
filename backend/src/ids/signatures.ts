/**
 * High-precision signature layer next to the ML classifier: classic, unambiguous attack tokens only. A model alone misses payload families it never saw;
 * signatures catch the textbook ones. They run on the normalised text (decoded twice, lowercased, digits squashed to 0).
 */
const S: [string, RegExp][] = [
  ["sql_injection", /\bunion\b[\s/*()a-z0-9,<>]{0,40}\bselect\b/], ["sql_injection", /['"`]\s*\)?\s*(or|and)\s+[(]?\s*['"`0-9]/], ["sql_injection", /\b(or|and)\s+0\s*=\s*0/],
  ["sql_injection", /;\s*(drop|exec|insert|update|delete|truncate)\b/], ["sql_injection", /\b(pg_sleep|sleep|benchmark|waitfor\s+delay)\s*\(|xp_cmdshell|information_schema|@@version/],
  ["sql_injection", /['"]\s*\)?\s*(--|#|\/\*)/], ["sql_injection", /\border\s+by\s+0+\s*(--|#)/],
  ["xss", /<\s*script\b/], ["xss", /\bon(error|load|focus|toggle|start|mouseover|click)\s*=/], ["xss", /javascript\s*:/], ["xss", /<\s*(svg|iframe|object|embed|body)\b[^>]*/],
  ["xss", /\balert\s*\(|document\.(cookie|domain)/],
  ["suspicious_api", /\.\.\/|\.\.\\/], ["suspicious_api", /\/etc\/(passwd|shadow)|win\.ini/], ["suspicious_api", /(^|\/)\.(env|git|ssh)\b|id_rsa|backup\.sql/],
  ["suspicious_api", /wp-admin|phpmyadmin|actuator\/env|cgi-bin|server-status/], ["suspicious_api", /\$\(|\$\{\s*jndi|`[^`]{1,40}`/], ["suspicious_api", /__proto__|\{\s*"\$(ne|gt|where)"/],
  ["suspicious_api", /169\.254\.169\.254|file:\/\/|php:\/\/|\{\{.*\}\}/],
];

export const signatureMatch = (normalized: string): string | null => S.find(([, rx]) => rx.test(normalized))?.[0] ?? null;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const ENTITIES: Record<string, string> = { "&lt;": "<", "&gt;": ">", "&amp;": "&", "&quot;": '"', "&#39;": "'", "&apos;": "'" };
const dec = (s: string): string => { try { return decodeURIComponent(s.replace(/\+/g, " ")); } catch { return s; } };

/** Decode (twice: attackers double-encode), unescape HTML entities, lowercase, squash ids/digits so rules see shapes, not values. */
export function normalizeRequest(method: string, path: string, query?: string | null, body?: string | null): string {
  let t = `${method.toUpperCase()} ${path}${query ? `?${query}` : ""}${body ? ` ${body}` : ""}`;
  t = dec(dec(t));
  t = t.replace(/&(lt|gt|amp|quot|#39|apos);/gi, (m) => ENTITIES[m.toLowerCase()] ?? m).replace(/&#x?[0-9a-f]+;/gi, (m) => { const n = m[2]!.toLowerCase() === "x" ? parseInt(m.slice(3, -1), 16) : parseInt(m.slice(2, -1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; });
  return t.toLowerCase().replace(UUID, "<id>").replace(/\p{Nd}+/gu, "0").replace(/\s+/g, " ").slice(0, 600);
}

import type { LocalTime } from "./features.js";

/** Wall-clock parts of an instant in an IANA timezone (Libya has been UTC+2 without DST since 2013, but we do not hard-code it). */
export function localParts(ms: number, tz = "Africa/Tripoli"): LocalTime & { weekday: number } {
  let parts: Record<string, string>;
  try {
    parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", weekday: "short" })
      .formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  } catch { return localParts(ms, "UTC"); }
  return { year: +parts.year!, month: +parts.month!, day: +parts.day!, hour: +parts.hour!, minute: +parts.minute!, weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday!) };
}
export const localDay = (ms: number, tz?: string): string => { const t = localParts(ms, tz); return `${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}`; };
/** UTC ms of a local wall-clock time (works because offsets are constant for the dates we ask about: we correct by the measured offset). */
export function fromLocal(t: Pick<LocalTime, "year" | "month" | "day" | "hour" | "minute">, tz = "Africa/Tripoli"): number {
  const guess = Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute);
  const l = localParts(guess, tz);
  return guess - (Date.UTC(l.year, l.month - 1, l.day, l.hour, l.minute) - guess);
}

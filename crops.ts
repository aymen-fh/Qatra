/* Crop catalog, ready irrigation presets, and helpers. */
export const PLANTS = [["tomato","طماطم","Tomato"],["cucumber","خيار","Cucumber"],["pepper","فلفل","Pepper"],["potato","بطاطس","Potato"],["wheat","قمح","Wheat"],["barley","شعير","Barley"],["olive","زيتون","Olive"],["citrus","حمضيات","Citrus"],["date","نخيل التمر","Date palm"],["other","أخرى","Other"]] as const;

export type Crop = { id: string; key: string; custom?: string; area: number; preset: string };
export const CROP_BASE: Record<string, [number, number, number]> = { tomato: [45, 850, 15], cucumber: [50, 900, 16], pepper: [42, 700, 13], potato: [48, 800, 15], wheat: [35, 1100, 20], barley: [32, 950, 18], olive: [28, 600, 12], citrus: [38, 750, 14], date: [30, 1000, 18], other: [40, 800, 15] };
export const PRESET_TEMPLATES = [
  { id: "eco", ar: "اقتصادي", en: "Water saver", dAr: "استهلاك أقل للمياه وري أقل تكراراً", dEn: "Lower water use with less frequent irrigation", factor: 0.8, shift: -6 },
  { id: "balanced", ar: "متوازن", en: "Balanced", dAr: "توازن بين رطوبة التربة وترشيد المياه", dEn: "Balances soil moisture and water efficiency", factor: 1, shift: 0 },
  { id: "intensive", ar: "مكثف", en: "Intensive", dAr: "رطوبة أعلى للنمو السريع أو الطقس الحار", dEn: "Higher moisture for fast growth or hot weather", factor: 1.25, shift: 8 },
];
export function getPresets(key: string) {
  const [moisture, liters, minutes] = CROP_BASE[key] ?? CROP_BASE.other;
  return PRESET_TEMPLATES.map((p) => ({ ...p, threshold: moisture + p.shift, liters: Math.round(liters * p.factor / 10) * 10, minutes: Math.round(minutes * p.factor) }));
}
export function cropName(crop: Crop, isArabic: boolean) {
  if (crop.custom) return crop.custom;
  const plant = PLANTS.find(([key]) => key === crop.key);
  return plant ? (isArabic ? plant[1] : plant[2]) : crop.key;
}
export function activePreset(crop: Crop) {
  const presets = getPresets(crop.key);
  return presets.find((p) => p.id === crop.preset) ?? presets[1];
}
export const INITIAL_CROPS: Crop[] = [
  { id: "c1", key: "tomato", area: 1200, preset: "balanced" },
  { id: "c2", key: "cucumber", area: 800, preset: "eco" },
];
/** Formats a water volume; Arabic uses the word "لتر" so the unit reads correctly in RTL. */
export function liters(n: number | string, isArabic: boolean) {
  return isArabic ? `${n} لتر` : `${n} L`;
}

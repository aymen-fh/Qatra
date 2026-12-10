export type Farm = {
  id: string;
  nameAr: string;
  nameEn: string;
  placeAr: string;
  placeEn: string;
  moisture: number;
  temp: number;
  devicesOnline: number;
  devicesTotal: number;
  ok: boolean;
};

export const INITIAL_FARMS: Farm[] = [
  { id: "f1", nameAr: "مزرعة النور", nameEn: "Al-Nour Farm", placeAr: "طرابلس، المنطقة الشمالية", placeEn: "Tripoli, North District", moisture: 42, temp: 27, devicesOnline: 8, devicesTotal: 8, ok: true },
  { id: "f2", nameAr: "مزرعة الوادي الأخضر", nameEn: "Green Valley Farm", placeAr: "مصراتة، المنطقة الشرقية", placeEn: "Misrata, East District", moisture: 36, temp: 29, devicesOnline: 5, devicesTotal: 6, ok: false },
  { id: "f3", nameAr: "مزرعة السلام", nameEn: "Al-Salam Farm", placeAr: "الزاوية، المنطقة الساحلية", placeEn: "Zawiya, Coastal District", moisture: 48, temp: 26, devicesOnline: 6, devicesTotal: 6, ok: true },
];

export const farmName = (farm: Farm, isArabic: boolean) => isArabic ? farm.nameAr : farm.nameEn;
export const farmPlace = (farm: Farm, isArabic: boolean) => isArabic ? farm.placeAr : farm.placeEn;

export type IrrigationRecord = {
  id: string;
  dayAr: string;
  dayEn: string;
  time: string;
  liters: number;
  kind: "ai" | "manual" | "scheduled";
  minutes: number;
};

export const INITIAL_HISTORY: IrrigationRecord[] = [
  { id: "r1", dayAr: "اليوم", dayEn: "Today", time: "08:30", liters: 850, kind: "ai", minutes: 15 },
  { id: "r2", dayAr: "أمس", dayEn: "Yesterday", time: "09:10", liters: 790, kind: "manual", minutes: 14 },
  { id: "r3", dayAr: "30 سبتمبر", dayEn: "30 Sep", time: "08:45", liters: 820, kind: "scheduled", minutes: 15 },
  { id: "r4", dayAr: "29 سبتمبر", dayEn: "29 Sep", time: "08:35", liters: 810, kind: "ai", minutes: 14 },
  { id: "r5", dayAr: "28 سبتمبر", dayEn: "28 Sep", time: "09:00", liters: 760, kind: "scheduled", minutes: 13 },
];

"""Is today a good time to plant this crop? Simple month-window rule for the Libyan Mediterranean coast (Tripoli).

The windows are an approximation drawn from FAO-24 Table 22 (planting seasons) and common local practice; they are a farmer-facing hint, not an
agronomic guarantee (see docs/ASSUMPTIONS.md). A month inside a window = good; the month right before/after a window = acceptable with care;
anything else = not recommended, together with the next good window.
"""
from __future__ import annotations

from datetime import date

MONTHS_AR = ["", "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"]

# crop code -> good planting / sowing months
WINDOWS: dict[str, tuple[int, ...]] = {
    "tomato": (2, 3, 4, 8, 9), "potato": (1, 2, 3, 8, 9), "onion_dry": (10, 11, 12), "onion_green": (9, 10, 11, 2, 3),
    "pepper": (2, 3, 4, 7, 8), "cucumber": (2, 3, 4, 8, 9), "melon": (3, 4, 5), "eggplant": (2, 3, 4, 7, 8),
    "beans_green": (3, 4, 9), "peas": (10, 11, 12), "carrot": (9, 10, 11, 2, 3), "cabbage": (8, 9, 10),
    "lettuce": (9, 10, 11, 12, 1, 2), "spinach": (9, 10, 11, 12, 1, 2), "beet_table": (9, 10, 11, 2, 3),
    "wheat": (11, 12), "barley": (11, 12), "maize": (3, 4, 7), "sorghum": (4, 5, 6), "sunflower": (3, 4),
    "groundnut": (4, 5), "sugarbeet": (10, 11), "alfalfa": (9, 10, 3, 4), "olive": (11, 12, 1, 2, 3),
    "date_palm": (3, 4, 5, 9, 10), "citrus": (2, 3, 4, 9, 10), "grapes": (12, 1, 2), "strawberry": (9, 10),
}


def _range_text(months: tuple[int, ...]) -> str:
    ms = sorted(set(months))
    # rotate so a window that wraps the year end (e.g. 11,12,1,2) reads as one run
    start = next((m for m in ms if ((m - 2) % 12 + 1) not in ms), ms[0])
    run, m = [start], start
    while True:
        m = m % 12 + 1
        if m in ms and m not in run:
            run.append(m)
        else:
            break
    rest = [x for x in ms if x not in run]
    txt = MONTHS_AR[run[0]] if len(run) == 1 else f"{MONTHS_AR[run[0]]} إلى {MONTHS_AR[run[-1]]}"
    if rest:
        txt += " و" + _range_text(tuple(rest))
    return txt


def check(code: str, crop_name_ar: str, on: date) -> dict:
    win = WINDOWS.get(code)
    if not win:
        return {"status": "unknown", "suitable": True, "best_months": [], "message_ar": "لا توجد بيانات موسم لهذا المحصول، استشر مهندساً زراعياً قبل الزراعة."}
    m = on.month
    near = {(w % 12) + 1 for w in win} | {((w - 2) % 12) + 1 for w in win}
    best = _range_text(win)
    if m in win:
        return {"status": "good", "suitable": True, "best_months": list(win),
                "message_ar": f"الوقت مناسب لزراعة {crop_name_ar} الآن ({MONTHS_AR[m]}). أفضل مواسم الزراعة: {best}."}
    nxt = next(((m + i - 1) % 12 + 1 for i in range(1, 13) if ((m + i - 1) % 12 + 1) in win), win[0])
    if m in near:
        return {"status": "near", "suitable": True, "best_months": list(win), "next_month": nxt,
                "message_ar": f"الوقت قريب من موسم {crop_name_ar} لكنه ليس الأفضل. أفضل المواسم: {best}. يُفضَّل الانتظار حتى {MONTHS_AR[nxt]} أو استشارة مهندس زراعي."}
    return {"status": "bad", "suitable": False, "best_months": list(win), "next_month": nxt,
            "message_ar": f"تنبيه: {MONTHS_AR[m]} ليس وقتاً مناسباً لزراعة {crop_name_ar}. أفضل المواسم: {best}. يُنصح بتأجيل الزراعة إلى {MONTHS_AR[nxt]}."}

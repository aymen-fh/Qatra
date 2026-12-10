"""FAO-24 (Doorenbos & Pruitt) crop water logic, spec section 4. Pure functions, no I/O.
Single source of truth: the edge decision engine, the data simulator and the model trainer all import this module.

Units: depths in mm, volumes in litres, theta in % of plant-available water (100 = field capacity, 0 = wilting point)."""
import math
from dataclasses import dataclass
from datetime import date

SOIL_SA_MM_PER_M = {"fine": 200.0, "medium": 140.0, "coarse": 60.0}   # Table 39
EFFICIENCY = {"drip": 0.90, "sprinkler": 0.75, "surface": 0.60}
KC_INI_DEFAULT = 0.45          # FAO-24 gives kc_ini only as a chart (Fig. 7): editable approximation
KC_UNKNOWN_DEFAULT = 0.75      # crops with no kc in the catalog (grapes, strawberry): flagged as assumed
GSC = 0.0820                   # MJ m-2 min-1 (FAO-56)
DHT_MIN_RANGE_K = 2.0          # DHT11 resolution is 1-2 C: never let Tmax-Tmin collapse to 0


@dataclass(frozen=True)
class Crop:
    code: str
    p_fraction: float
    root_min_m: float
    root_max_m: float
    is_perennial: bool = False
    stage_days: tuple[int, int, int, int] | None = None   # initial, development, mid, late
    kc_ini: float | None = None
    kc_mid_humid: float | None = None
    kc_mid_arid: float | None = None
    kc_end_humid: float | None = None
    kc_end_arid: float | None = None

    @classmethod
    def from_seed(cls, c: dict) -> "Crop":
        sd = c.get("stage_days")
        return cls(code=c["code"], p_fraction=c["p_fraction"], root_min_m=c["root_depth_min_m"], root_max_m=c["root_depth_max_m"],
                   is_perennial=c["is_perennial"], stage_days=(sd["initial"], sd["development"], sd["mid_season"], sd["late_season"]) if sd else None,
                   kc_ini=c.get("kc_initial_default"), kc_mid_humid=c.get("kc_mid_humid"), kc_mid_arid=c.get("kc_mid_arid"),
                   kc_end_humid=c.get("kc_end_humid"), kc_end_arid=c.get("kc_end_arid"))


# ---------------- atmosphere ----------------
def extraterrestrial_radiation_mj(lat_deg: float, doy: int) -> float:
    """Ra in MJ m-2 day-1 (FAO-56 eq. 21)."""
    phi = math.radians(lat_deg)
    dr = 1 + 0.033 * math.cos(2 * math.pi * doy / 365)
    delta = 0.409 * math.sin(2 * math.pi * doy / 365 - 1.39)
    ws = math.acos(max(-1.0, min(1.0, -math.tan(phi) * math.tan(delta))))
    return (24 * 60 / math.pi) * GSC * dr * (ws * math.sin(phi) * math.sin(delta) + math.cos(phi) * math.cos(delta) * math.sin(ws))


def et0_hargreaves(lat_deg: float, doy: int, tmax: float, tmin: float, tmean: float | None = None) -> float:
    """ET0 (mm/day) = 0.0023 * Ra * (Tmean + 17.8) * sqrt(Tmax - Tmin), Ra expressed in mm/day (0.408 * MJ)."""
    tmean = (tmax + tmin) / 2 if tmean is None else tmean
    ra_mm = 0.408 * extraterrestrial_radiation_mj(lat_deg, doy)
    return max(0.0, 0.0023 * ra_mm * (tmean + 17.8) * math.sqrt(max(tmax - tmin, DHT_MIN_RANGE_K)))


# ---------------- crop coefficient and stage ----------------
def _interp_rh(humid: float | None, arid: float | None, rh_min: float) -> float | None:
    """humid values apply at RHmin >= 70 %, arid at <= 20 %; linear in between (spec 4.3)."""
    if humid is None and arid is None:
        return None
    humid = arid if humid is None else humid
    arid = humid if arid is None else arid
    w = max(0.0, min(1.0, (rh_min - 20.0) / 50.0))
    return arid + w * (humid - arid)


def growth_stage(crop: Crop, planting: date | None, today: date) -> tuple[int, int | None]:
    """(stage index, days since planting). 0 ini, 1 dev, 2 mid, 3 late, 4 = perennial / unknown calendar."""
    if crop.is_perennial or crop.stage_days is None or planting is None:
        return 4, None
    d = (today - planting).days
    ini, dev, mid, late = crop.stage_days
    if d < ini:
        return 0, d
    if d < ini + dev:
        return 1, d
    if d < ini + dev + mid:
        return 2, d
    return 3, d  # includes "past the end of the season": we keep using the late-season values


def kc_now(crop: Crop, planting: date | None, today: date, rh_min: float) -> tuple[float, bool]:
    """Returns (kc, assumed). `assumed` is True when the catalog has no usable value and a default was used."""
    mid = _interp_rh(crop.kc_mid_humid, crop.kc_mid_arid, rh_min)
    end = _interp_rh(crop.kc_end_humid, crop.kc_end_arid, rh_min)
    stage, d = growth_stage(crop, planting, today)
    if stage == 4:
        return (mid, False) if mid is not None else (KC_UNKNOWN_DEFAULT, True)
    ini = crop.kc_ini if crop.kc_ini is not None else KC_INI_DEFAULT
    if mid is None or end is None:
        return KC_UNKNOWN_DEFAULT, True
    ini_d, dev_d, mid_d, late_d = crop.stage_days
    if stage == 0:
        return ini, False
    if stage == 1:
        return ini + (mid - ini) * (d - ini_d) / dev_d, False
    if stage == 2:
        return mid, False
    if d >= ini_d + dev_d + mid_d + late_d:
        return end, False
    return mid + (end - mid) * (d - ini_d - dev_d - mid_d) / late_d, False


# ---------------- soil water ----------------
def root_depth_m(crop: Crop, planting: date | None, today: date) -> float:
    """Linear from root_min at planting to root_max at the end of the development stage; perennials use root_max."""
    if crop.is_perennial or crop.stage_days is None or planting is None:
        return crop.root_max_m
    d = max(0, (today - planting).days)
    grow = crop.stage_days[0] + crop.stage_days[1]
    return crop.root_min_m + (crop.root_max_m - crop.root_min_m) * min(1.0, d / grow)


def taw_mm(soil_type: str, zr_m: float) -> float:
    return SOIL_SA_MM_PER_M[soil_type] * zr_m


def p_adjusted(p: float, etc_mm_day: float) -> float:
    """Table 39 footnote: p x1.3 (cap 0.8) when ETc <= 3 mm/day, p x0.7 when ETc >= 8 mm/day."""
    if etc_mm_day <= 3:
        return min(0.8, p * 1.3)
    if etc_mm_day >= 8:
        return p * 0.7
    return p


def theta_crit(p: float, override: float | None = None) -> float:
    return override if override is not None else (1 - p) * 100.0


def depletion_mm(theta: float, taw: float) -> float:
    return (1 - theta / 100.0) * taw


def water_need_pct(theta: float, p: float) -> float:
    """Dr / p * 100: 100 % means the allowable depletion is used up (irrigate now), above 100 % = stressed."""
    return max(0.0, (1 - theta / 100.0) / p * 100.0)


def hourly_etc_mm(etc_day: float, hour: float) -> float:
    """Spread the daily ETc over daylight (06-18 h, sine shaped); the 12 daylight hours sum to the daily total."""
    w = lambda h: max(0.0, math.sin(math.pi * (h - 6.0) / 12.0))
    total = sum(w(h + 0.5) for h in range(24))
    return etc_day * w(hour + 0.5) / total


# ---------------- irrigation amount ----------------
def irrigation_plan(theta_now: float, theta_target: float, taw: float, area_m2: float, flow_lpm: float | None,
                    method: str = "drip", efficiency: float | None = None, max_runtime_min: float | None = None) -> dict:
    """Net depth = (target - now)/100 * TAW; gross = net / Ea; volume (L) = gross (mm) * area (m2); duration = volume / flow."""
    ea = efficiency or EFFICIENCY[method]
    net = max(0.0, (theta_target - theta_now) / 100.0 * taw)
    gross = net / ea
    volume = gross * area_m2
    duration = volume / flow_lpm if flow_lpm else None
    capped = False
    if duration is not None and max_runtime_min is not None and duration > max_runtime_min:
        duration, volume, capped = max_runtime_min, max_runtime_min * flow_lpm, True
    return {"net_mm": net, "gross_mm": gross, "volume_l": volume, "duration_min": duration, "capped": capped}


def next_irrigation_days(raw_mm: float, etc_mm_day: float) -> float:
    """Interval estimate RAW / ETc (days)."""
    return raw_mm / etc_mm_day if etc_mm_day > 0 else float("inf")

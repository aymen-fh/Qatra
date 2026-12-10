"""Feature vector for the irrigation model (spec 5.1). Shared by the simulator, the trainer and the edge so they can never drift apart.
Added to the spec's list (documented in docs/ml/irrigation.md): theta_crit and margin = theta_now - theta_crit, because the model
cannot otherwise know the crop's allowable depletion."""
import math
from dataclasses import dataclass
from datetime import date, datetime

from qatra_edge import fao

HORIZONS = (1, 3, 6, 12)
FEATURES = [
    "theta_now", "d1h", "d3h", "d6h", "temp_now", "hum_now", "temp_mean_6h", "hum_mean_6h",
    "hour_sin", "hour_cos", "doy_sin", "doy_cos", "kc", "stage", "soil_fine", "soil_medium", "soil_coarse",
    "taw", "etc", "theta_crit", "margin", "hours_since_irrigation", "last_irrigation_l_m2",
]
MAX_HOURS_SINCE = 240.0
# Tripoli-like monthly normals (Tmax C, Tmin C, RHmin %): used by the simulator and as the weather fallback when the DHT has too few readings
CLIMATE = {1: (17, 9, 62), 2: (18, 9, 58), 3: (20, 11, 55), 4: (23, 14, 52), 5: (26, 17, 50), 6: (29, 20, 48),
           7: (31, 22, 47), 8: (32, 23, 48), 9: (31, 22, 50), 10: (27, 18, 55), 11: (23, 14, 58), 12: (19, 10, 62)}


@dataclass
class FeatureInput:
    now_local: datetime                 # farm local time (Africa/Tripoli)
    lat: float
    soil_type: str
    crop: fao.Crop
    planting: date | None
    theta_now: float
    theta_1h_ago: float | None
    theta_3h_ago: float | None
    theta_6h_ago: float | None
    temp_now: float
    hum_now: float
    temp_mean_6h: float
    hum_mean_6h: float
    tmax_24h: float
    tmin_24h: float
    rh_min_24h: float
    hours_since_irrigation: float | None = None
    last_irrigation_l_m2: float = 0.0
    moisture_min_override: float | None = None


def build_features(fi: FeatureInput) -> tuple[list[float], dict]:
    """Returns (feature vector in FEATURES order, context used by the decision engine: taw, p, theta_crit, et0, etc, kc, ...)."""
    today = fi.now_local.date()
    doy = today.timetuple().tm_yday
    tmean = (fi.tmax_24h + fi.tmin_24h) / 2
    et0 = fao.et0_hargreaves(fi.lat, doy, fi.tmax_24h, fi.tmin_24h, tmean)
    kc, kc_assumed = fao.kc_now(fi.crop, fi.planting, today, fi.rh_min_24h)
    etc = kc * et0
    zr = fao.root_depth_m(fi.crop, fi.planting, today)
    taw = fao.taw_mm(fi.soil_type, zr)
    p = fao.p_adjusted(fi.crop.p_fraction, etc)
    crit = fao.theta_crit(p, fi.moisture_min_override)
    stage, _ = fao.growth_stage(fi.crop, fi.planting, today)
    th = fi.theta_now
    ago = lambda v: th if v is None else v
    hour = fi.now_local.hour + fi.now_local.minute / 60
    hsi = MAX_HOURS_SINCE if fi.hours_since_irrigation is None else min(fi.hours_since_irrigation, MAX_HOURS_SINCE)
    vec = [
        th, th - ago(fi.theta_1h_ago), th - ago(fi.theta_3h_ago), th - ago(fi.theta_6h_ago),
        fi.temp_now, fi.hum_now, fi.temp_mean_6h, fi.hum_mean_6h,
        math.sin(2 * math.pi * hour / 24), math.cos(2 * math.pi * hour / 24),
        math.sin(2 * math.pi * doy / 365), math.cos(2 * math.pi * doy / 365),
        kc, float(stage), float(fi.soil_type == "fine"), float(fi.soil_type == "medium"), float(fi.soil_type == "coarse"),
        taw, etc, crit, th - crit, hsi, fi.last_irrigation_l_m2,
    ]
    ctx = {"et0": et0, "kc": kc, "kc_assumed": kc_assumed, "etc": etc, "zr": zr, "taw": taw, "p": p, "theta_crit": crit,
           "stage": stage, "hour": hour, "raw_mm": p * taw}
    return vec, ctx

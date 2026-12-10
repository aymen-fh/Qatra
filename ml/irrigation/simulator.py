"""Hourly soil-water-balance simulator (FAO-24 formulas) with Libyan coastal climate, sensor noise (DHT11-like) and farmer irrigation habits.
It produces training rows for the irrigation model. Targets are COUNTERFACTUAL: the moisture that would follow if nothing were
irrigated and no rain fell, because that is what the decision engine needs to know ("when will this zone cross theta_crit?")."""
import json
import math
from dataclasses import dataclass
from datetime import date, datetime, timedelta

import numpy as np

import _edge_path  # noqa: F401
from _edge_path import SEED
from qatra_edge import fao
from qatra_edge.features import FEATURES, HORIZONS, FeatureInput, build_features
from qatra_edge.forecast import CLASSES, decide

from qatra_edge.features import CLIMATE  # Tripoli-like monthly normals (Tmax, Tmin, RHmin)
RAIN_PROB = {1: .12, 2: .10, 3: .07, 4: .04, 5: .02, 6: .005, 7: 0, 8: .005, 9: .03, 10: .08, 11: .11, 12: .13}
LAT = 32.9
WARMUP_H = 48


def load_crops() -> list[fao.Crop]:
    return [fao.Crop.from_seed(c) for c in json.loads(SEED.read_text())["crops"]]


@dataclass
class Dataset:
    X: np.ndarray            # (n, len(FEATURES))
    Y: np.ndarray            # (n, len(HORIZONS)) counterfactual theta
    y_cls: np.ndarray        # decision label (str)
    groups: np.ndarray       # zone index
    hour: np.ndarray         # local hour (for the rule-based baseline)


def _weather(rng, start: date, n_days: int):
    n = n_days * 24
    T, RH = np.zeros(n), np.zeros(n)
    tmax_d, tmin_d, rhmin_d, rain_d = [], [], [], []
    heat = 0
    for d in range(n_days):
        day = start + timedelta(days=d)
        tx, tn, rh = CLIMATE[day.month]
        if heat == 0 and rng.random() < 0.03 and day.month in (4, 5, 6, 7, 8, 9, 10):
            heat = int(rng.integers(2, 5))  # a "gibli" hot dry spell
        shift = (rng.uniform(5, 9), -15) if heat else (0, 0)
        heat = max(0, heat - 1)
        txd, tnd = tx + rng.normal(0, 2.2) + shift[0], tn + rng.normal(0, 1.8) + shift[0] * 0.5
        rhd = float(np.clip(rh + rng.normal(0, 7) + shift[1], 12, 90))
        tmax_d.append(txd); tmin_d.append(tnd); rhmin_d.append(rhd)
        rain_d.append(float(rng.uniform(3, 20)) if rng.random() < RAIN_PROB[day.month] else 0.0)
        mean, amp = (txd + tnd) / 2, (txd - tnd) / 2
        for h in range(24):
            t = mean + amp * math.cos(2 * math.pi * (h - 14) / 24)
            T[d * 24 + h] = t
            RH[d * 24 + h] = np.clip(rhd + (txd - t) * 30 / max(txd - tnd, 2), 10, 100)
    return T, RH, np.array(tmax_d), np.array(tmin_d), np.array(rhmin_d), np.array(rain_d)


def simulate_zone(rng, zone_idx: int, crop: fao.Crop, n_days: int, row_step: int = 2):
    soil = rng.choice(["fine", "medium", "coarse"], p=[.25, .5, .25])
    if crop.is_perennial or crop.stage_days is None:
        planting, start = None, date(2025, 1, 1) + timedelta(days=int(rng.integers(0, 365)))
    else:
        total = sum(crop.stage_days)
        planting = date(2025, 1, 1) + timedelta(days=int(rng.integers(0, 330)))
        start = planting + timedelta(days=int(rng.integers(0, max(1, total // 2))))
    total_days = n_days + 2
    sim_start = start - timedelta(days=2)
    T, RH, txd, tnd, rhd, rain = _weather(rng, sim_start, total_days)
    n = total_days * 24
    et_scale = rng.uniform(0.9, 1.15)         # wind, advection, canopy: things the model cannot see
    diligence = float(rng.choice([6, 0, -8, -15, -25], p=[.2, .25, .25, .2, .1]))   # farmer habit: when to irrigate relative to theta_crit
    # daily truth
    day_info = []
    for d in range(total_days):
        day = sim_start + timedelta(days=d)
        et0 = fao.et0_hargreaves(LAT, day.timetuple().tm_yday, txd[d], tnd[d])
        kc, _ = fao.kc_now(crop, planting, day, rhd[d])
        etc = kc * et0 * et_scale
        taw = fao.taw_mm(soil, fao.root_depth_m(crop, planting, day))
        day_info.append((etc, taw, fao.p_adjusted(crop.p_fraction, etc)))
    obs_T = np.round(T + rng.normal(0, 0.8, n))                  # DHT11: integer degrees
    obs_RH = np.clip(np.round(RH + rng.normal(0, 2, n)), 5, 100)
    taw0 = day_info[0][1]
    D = (1 - rng.uniform(55, 95) / 100) * taw0
    D_start, taw_t, crit_t, th_true, th_obs, cum = np.zeros(n), np.zeros(n), np.zeros(n), np.zeros(n), np.zeros(n), np.zeros(n + 1)
    last_irr_t, last_irr_mm = None, 0.0
    hsi, lirr = np.full(n, np.nan), np.zeros(n)
    for t in range(n):
        d, h = divmod(t, 24)
        etc, taw, p = day_info[d]
        crit = fao.theta_crit(p)
        if h == 3 and rain[d] > 0:
            D = max(0.0, D - 0.8 * rain[d])
        th = 100 * (1 - D / taw)
        if h == 6 and (th <= crit + diligence or rng.random() < 0.01):   # the farmer waters in the morning
            target = rng.uniform(80, 100)
            net = max(0.0, (target - th) / 100 * taw)
            D = max(0.0, D - net)
            last_irr_t, last_irr_mm = t, net / fao.EFFICIENCY["drip"]
        D = min(D, taw)
        D_start[t], taw_t[t], crit_t[t] = D, taw, crit
        th_true[t] = 100 * (1 - D / taw)
        th_obs[t] = float(np.clip(th_true[t] + rng.normal(0, 1.5), 0, 100))
        hsi[t] = np.nan if last_irr_t is None else t - last_irr_t
        lirr[t] = last_irr_mm
        e = fao.hourly_etc_mm(etc, h)
        cum[t + 1] = cum[t] + e
        D = min(D + e, taw)
    rows, targets, labels, hours = [], [], [], []
    for t in range(WARMUP_H, n - max(HORIZONS) - 1, row_step):
        d, h = divmod(t, 24)
        day = sim_start + timedelta(days=d)
        w = slice(t - 23, t + 1)
        fi = FeatureInput(
            now_local=datetime(day.year, day.month, day.day, h), lat=LAT, soil_type=str(soil), crop=crop, planting=planting,
            theta_now=th_obs[t], theta_1h_ago=th_obs[t - 1], theta_3h_ago=th_obs[t - 3], theta_6h_ago=th_obs[t - 6],
            temp_now=obs_T[t], hum_now=obs_RH[t], temp_mean_6h=float(obs_T[t - 5:t + 1].mean()), hum_mean_6h=float(obs_RH[t - 5:t + 1].mean()),
            tmax_24h=float(obs_T[w].max()), tmin_24h=float(obs_T[w].min()), rh_min_24h=float(obs_RH[w].min()),
            hours_since_irrigation=None if np.isnan(hsi[t]) else float(hsi[t]), last_irrigation_l_m2=float(lirr[t]))
        vec, _ = build_features(fi)
        cf = [max(0.0, 100 * (1 - (D_start[t] + cum[t + k] - cum[t]) / taw_t[t])) for k in HORIZONS]
        rows.append(vec); targets.append(cf); labels.append(decide(th_true[t], crit_t[t], cf)); hours.append(h)
    return rows, targets, labels, hours


def generate(n_zones: int = 30, n_days: int = 240, seed: int = 42, row_step: int = 2) -> Dataset:
    rng = np.random.default_rng(seed)
    crops = load_crops()
    X, Y, L, G, H = [], [], [], [], []
    for z in range(n_zones):
        crop = crops[int(rng.integers(0, len(crops)))]
        r, t, l, h = simulate_zone(rng, z, crop, n_days, row_step)
        X += r; Y += t; L += l; H += h; G += [z] * len(r)
    return Dataset(np.asarray(X, float), np.asarray(Y, float), np.asarray(L), np.asarray(G), np.asarray(H, float))

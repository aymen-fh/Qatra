"""FAO calculations checked against FAO-56 Example 8 (Ra) and worked examples computed by hand (shown in the comments)."""
import json
import math
from datetime import date
from pathlib import Path

import pytest

from qatra_edge import fao

SEED = json.loads((Path(__file__).resolve().parents[2] / "data/crops_seed.json").read_text())
CROPS = {c["code"]: fao.Crop.from_seed(c) for c in SEED["crops"]}
TOMATO = CROPS["tomato"]  # stages 30/40/45/30, kc_mid 1.05 (humid) .. 1.20 (arid), kc_end 0.60..0.65, root 0.7-1.5 m, p 0.4


def test_extraterrestrial_radiation_matches_fao56_example_8():
    # FAO-56 Example 8: latitude 20 S, 3 September (day 246) -> Ra = 32.2 MJ m-2 day-1
    assert fao.extraterrestrial_radiation_mj(-20.0, 246) == pytest.approx(32.2, abs=0.2)


def test_hargreaves_hand_worked_example_for_tripoli_in_june():
    # lat 32.887 N, 21 June (doy 172): Ra ~ 41.6 MJ = 16.97 mm/day. Tmax 34, Tmin 22 -> Tmean 28, range 12:
    # ET0 = 0.0023 * 16.97 * (28 + 17.8) * sqrt(12) = 6.19 mm/day
    ra = fao.extraterrestrial_radiation_mj(32.887, 172)
    assert ra == pytest.approx(41.6, abs=0.4)
    et0 = fao.et0_hargreaves(32.887, 172, 34, 22)
    assert et0 == pytest.approx(0.0023 * 0.408 * ra * 45.8 * math.sqrt(12), rel=1e-9)
    assert et0 == pytest.approx(6.19, abs=0.15)


def test_hargreaves_is_lower_in_winter_and_never_negative_or_zero_range():
    assert fao.et0_hargreaves(32.887, 355, 18, 10) < 2.0 < fao.et0_hargreaves(32.887, 172, 34, 22)
    assert fao.et0_hargreaves(32.887, 172, 30, 30) > 0  # DHT11 resolution floor on Tmax - Tmin


def test_root_depth_grows_linearly_until_end_of_development():
    plant = date(2026, 3, 1)
    assert fao.root_depth_m(TOMATO, plant, plant) == pytest.approx(0.7)
    assert fao.root_depth_m(TOMATO, plant, date(2026, 4, 5)) == pytest.approx(0.7 + 0.8 * 35 / 70)  # day 35 of 70
    assert fao.root_depth_m(TOMATO, plant, date(2026, 8, 1)) == pytest.approx(1.5)
    assert fao.root_depth_m(CROPS["olive"], None, date(2026, 8, 1)) == pytest.approx(1.7)  # perennial: max


def test_taw_raw_and_theta_crit_worked_example():
    # tomato, medium soil (Sa 140), full root 1.5 m: TAW = 210 mm; p 0.4 at ETc 5 mm/day -> RAW 84 mm; theta_crit = 60 %
    taw = fao.taw_mm("medium", 1.5)
    assert taw == 210
    p = fao.p_adjusted(0.4, 5.0)
    assert p == 0.4 and p * taw == pytest.approx(84) and fao.theta_crit(p) == pytest.approx(60)
    assert fao.theta_crit(p, override=70) == 70  # admin override per zone


def test_p_is_corrected_for_low_and_high_demand():
    assert fao.p_adjusted(0.4, 2.0) == pytest.approx(0.52)       # x1.3
    assert fao.p_adjusted(0.65, 2.0) == pytest.approx(0.8)       # capped at 0.8
    assert fao.p_adjusted(0.4, 8.5) == pytest.approx(0.28)       # x0.7
    assert fao.p_adjusted(0.4, 3.0001) == 0.4


def test_kc_stages_and_humidity_interpolation_for_tomato():
    plant = date(2026, 3, 1)
    at = lambda d, rh: fao.kc_now(TOMATO, plant, date.fromordinal(plant.toordinal() + d), rh)[0]
    assert at(10, 40) == pytest.approx(0.45)                                   # initial: kc_ini default
    # development, halfway (day 50 of 30..70): kc_mid at RHmin 40 % = 1.2 + 0.4*(1.05-1.2) = 1.14 -> 0.45 + (1.14-0.45)*0.5
    assert at(50, 40) == pytest.approx(0.45 + (1.14 - 0.45) * 0.5)
    assert at(90, 70) == pytest.approx(1.05) and at(90, 20) == pytest.approx(1.2) and at(90, 45) == pytest.approx(1.125)
    assert at(125, 70) == pytest.approx(1.05 + (0.60 - 1.05) * 10 / 30)        # late stage, humid end
    assert at(400, 70) == pytest.approx(0.60)                                  # past the season: stays at kc_end
    assert fao.kc_now(TOMATO, plant, plant, 40)[1] is False


def test_perennial_and_missing_kc_defaults():
    assert fao.kc_now(CROPS["olive"], None, date(2026, 7, 1), 70) == (pytest.approx(0.4), False)
    assert fao.kc_now(CROPS["olive"], None, date(2026, 7, 1), 20)[0] == pytest.approx(0.7)
    kc, assumed = fao.kc_now(CROPS["grapes"], None, date(2026, 7, 1), 40)
    assert assumed is True and kc == fao.KC_UNKNOWN_DEFAULT
    assert fao.kc_now(CROPS["strawberry"], date(2026, 3, 1), date(2026, 4, 1), 40)[1] is True


def test_irrigation_amount_worked_example():
    # TAW 210 mm, theta 55 -> target 90: net = 0.35*210 = 73.5 mm; drip Ea 0.9 -> gross 81.67 mm
    # area 100 m2 -> 8166.7 L; flow 20 L/min -> 408.3 min, capped by max runtime 60 min -> 1200 L
    plan = fao.irrigation_plan(55, 90, 210, 100, 20, "drip")
    assert plan["net_mm"] == pytest.approx(73.5) and plan["gross_mm"] == pytest.approx(81.6667, abs=1e-3)
    assert plan["volume_l"] == pytest.approx(8166.67, abs=0.1) and plan["duration_min"] == pytest.approx(408.33, abs=0.05)
    capped = fao.irrigation_plan(55, 90, 210, 100, 20, "drip", max_runtime_min=60)
    assert capped["capped"] and capped["duration_min"] == 60 and capped["volume_l"] == 1200
    assert fao.irrigation_plan(95, 90, 210, 100, 20)["volume_l"] == 0  # already above target
    assert fao.irrigation_plan(55, 90, 210, 100, 20, "surface")["gross_mm"] == pytest.approx(73.5 / 0.6)


def test_interval_and_water_need():
    assert fao.next_irrigation_days(84, 6.0) == 14
    assert fao.water_need_pct(60, 0.4) == pytest.approx(100) and fao.water_need_pct(100, 0.4) == 0 and fao.water_need_pct(40, 0.4) == pytest.approx(150)


def test_hourly_etc_sums_to_daily_and_is_zero_at_night():
    assert sum(fao.hourly_etc_mm(6.0, h) for h in range(24)) == pytest.approx(6.0)
    assert fao.hourly_etc_mm(6.0, 2) == 0 and fao.hourly_etc_mm(6.0, 12) > fao.hourly_etc_mm(6.0, 7)


def test_catalog_is_complete():
    assert len(CROPS) == 28
    assert all(0 < c.p_fraction < 1 and c.root_max_m >= c.root_min_m for c in CROPS.values())

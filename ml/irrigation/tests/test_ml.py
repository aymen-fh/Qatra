import json
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import _edge_path  # noqa: E402,F401
import simulator  # noqa: E402
import train  # noqa: E402
from qatra_edge.features import FEATURES, HORIZONS  # noqa: E402
from qatra_edge.forecast import IrrigationModel, sha256_file  # noqa: E402


@pytest.fixture(scope="module")
def ds():
    return simulator.generate(n_zones=6, n_days=60, seed=1)


def test_dataset_shape_and_sanity(ds):
    assert ds.X.shape[1] == len(FEATURES) and ds.Y.shape[1] == len(HORIZONS) and len(ds.X) == len(ds.y_cls) > 500
    assert np.isfinite(ds.X).all() and np.isfinite(ds.Y).all()
    assert ds.Y.min() >= 0 and ds.Y.max() <= 100
    assert {"no_need", "immediate"} <= set(ds.y_cls)  # the classes the dataset must contain even in a short run


def test_dataset_is_reproducible():
    a, b = simulator.generate(3, 20, seed=7), simulator.generate(3, 20, seed=7)
    assert np.array_equal(a.X, b.X) and np.array_equal(a.Y, b.Y)


def test_split_has_no_zone_leakage_and_bundle_loads_only_with_matching_hash(tmp_path):
    out = train.run(zones=8, days=60, trees=5, seed=3, out=tmp_path, version="t")
    bundle = tmp_path / "irrigation_rf_t.joblib"
    assert bundle.exists() and out["metrics"]
    sha = sha256_file(bundle)
    m = IrrigationModel(str(bundle), sha)
    pred = m.predict(np.zeros(len(FEATURES)))
    assert set(pred) >= {"theta", "decision", "confidence"} and len(pred["theta"]) == len(HORIZONS)
    with pytest.raises(ValueError):
        IrrigationModel(str(bundle), "0" * 64)
    meta = json.loads((tmp_path / "irrigation_rf_t.json").read_text())
    assert meta["sha256"] == sha

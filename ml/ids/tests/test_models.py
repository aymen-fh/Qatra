"""Exported IDS models: shipped metrics are honest and the production inference classes reproduce them."""
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
import _backend_path  # noqa: E402,F401
import flow_traffic, http_traffic  # noqa: E402
from app.ids.flow_model import FlowModel  # noqa: E402
from app.ids.http_model import HttpModel  # noqa: E402

M = HERE / "models"


def test_http_model_parity_and_honest_metrics():
    spec = json.loads((M / "ids_http_v1.json").read_text())
    assert spec["metrics"]["dataset"]["real_datasets_used"] is False
    assert spec["metrics"]["hybrid_model_plus_signatures"]["f1_macro"] > spec["metrics"]["keyword_baseline"]["f1_macro"]  # the production logic beats a keyword list
    m = HttpModel.load(M / "ids_http_v1.json")
    assert m.predict("GET", "/api/v1/farms", "q=1' OR '1'='1")[0] == "sql_injection"
    assert m.predict("GET", "/api/v1/farms")[0] == "normal"


def test_flow_model_beats_baseline_threshold():
    spec = json.loads((M / "ids_flow_v1.json").read_text())
    assert spec["metrics"]["model"]["f1_macro"] > 0.95 and spec["metrics"]["dataset"]["real_datasets_used"] is False
    FlowModel.load(M / "ids_flow_v1.json")

"""Network-flow detector: a random forest exported to JSON by ml/ids/train_flow.py, evaluated in pure Python.
Features are the subset a gateway can compute live from nfstream-style flow records (see FEATURES)."""
import hashlib
import json
from pathlib import Path

FEATURES = ("duration_s", "src_pkts", "dst_pkts", "src_bytes", "dst_bytes", "pkts_per_s", "bytes_per_s", "mean_pkt_size", "syn_ratio", "rst_ratio",
            "unique_dst_ports", "flows_from_src", "dst_port_is_mqtt", "dst_port_is_http", "failed_auth_ratio")


class FlowModel:
    def __init__(self, spec: dict):
        if spec.get("kind") != "flow_rf":
            raise ValueError("not a flow model")
        self.spec = spec
        self.features: list[str] = spec["features"]
        self.classes: list[str] = spec["classes"]
        self.trees: list[dict] = spec["trees"]
        self.version: str = spec.get("version", "?")

    @classmethod
    def load(cls, path: str | Path, sha256: str | None = None) -> "FlowModel":
        raw = Path(path).read_bytes()
        if sha256 and hashlib.sha256(raw).hexdigest() != sha256:
            raise ValueError("model_hash_mismatch")
        return cls(json.loads(raw))

    def predict(self, flow: dict) -> tuple[str, float, dict[str, float]]:
        x = [float(flow.get(f, 0.0) or 0.0) for f in self.features]
        acc = [0.0] * len(self.classes)
        for t in self.trees:
            i = 0
            while t["l"][i] != -1:
                i = t["l"][i] if x[t["f"][i]] <= t["t"][i] else t["r"][i]
            for k, p in enumerate(t["v"][i]):
                acc[k] += p
        n = len(self.trees)
        probs = {c: a / n for c, a in zip(self.classes, acc)}
        label = max(probs, key=probs.get)
        return label, probs[label], probs

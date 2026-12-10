"""Synthetic network-flow records (nfstream-style features) for the flow detector.

Each class draws from overlapping distributions (noise, rare cross-over, benign scanners such as a monitoring probe) so metrics are not
trivially 100%. Replace/extend with Edge-IIoTset / TON_IoT / CIC-IDS2017 via app.ids.labels.load_csv when those files are available.
"""
import random

CLASSES = ["normal", "port_scan", "dos", "ddos", "brute_force", "unauthorized_access"]


def _rec(rng: random.Random, **kw) -> dict:
    sp, dp, sb, db, dur = kw["src_pkts"], kw["dst_pkts"], kw["src_bytes"], kw["dst_bytes"], max(kw["duration_s"], 0.001)
    rec = {"duration_s": dur, "src_pkts": sp, "dst_pkts": dp, "src_bytes": sb, "dst_bytes": db, "pkts_per_s": (sp + dp) / dur, "bytes_per_s": (sb + db) / dur,
           "mean_pkt_size": (sb + db) / max(sp + dp, 1), "syn_ratio": kw.get("syn_ratio", 0.02), "rst_ratio": kw.get("rst_ratio", 0.01),
           "unique_dst_ports": kw.get("unique_dst_ports", 1), "flows_from_src": kw.get("flows_from_src", 3), "dst_port_is_mqtt": kw.get("mqtt", 0),
           "dst_port_is_http": kw.get("http", 0), "failed_auth_ratio": kw.get("failed_auth_ratio", 0.0)}
    return rec


def sample(rng: random.Random, label: str) -> dict:
    g = rng.gauss
    if label == "normal":
        mqtt = rng.random() < 0.6
        r = _rec(rng, duration_s=rng.uniform(1, 600), src_pkts=rng.randint(2, 80), dst_pkts=rng.randint(2, 80), src_bytes=rng.randint(100, 20000), dst_bytes=rng.randint(100, 20000),
                 syn_ratio=abs(g(0.03, 0.03)), rst_ratio=abs(g(0.01, 0.02)), unique_dst_ports=rng.choice([1, 1, 1, 2, 3]), flows_from_src=rng.randint(1, 15),
                 mqtt=int(mqtt), http=int(not mqtt), failed_auth_ratio=abs(g(0.0, 0.03)))
        if rng.random() < 0.03:  # benign scanner / burst: the model must not flag every spike
            r["unique_dst_ports"] = rng.randint(8, 25)
        return r
    if label == "port_scan":
        return _rec(rng, duration_s=rng.uniform(0.2, 40), src_pkts=rng.randint(1, 6), dst_pkts=rng.randint(0, 4), src_bytes=rng.randint(40, 400), dst_bytes=rng.randint(0, 250),
                    syn_ratio=min(1, abs(g(0.9, 0.12))), rst_ratio=min(1, abs(g(0.6, 0.25))), unique_dst_ports=max(2, int(g(60, 40))), flows_from_src=max(2, int(g(80, 50))), http=rng.randint(0, 1))
    if label == "dos":
        return _rec(rng, duration_s=rng.uniform(5, 120), src_pkts=rng.randint(2000, 60000), dst_pkts=rng.randint(0, 3000), src_bytes=rng.randint(100000, 5_000_000), dst_bytes=rng.randint(0, 200000),
                    syn_ratio=min(1, abs(g(0.5, 0.35))), rst_ratio=abs(g(0.05, 0.05)), unique_dst_ports=rng.choice([1, 1, 2]), flows_from_src=max(1, int(g(40, 30))), http=rng.randint(0, 1), mqtt=rng.randint(0, 1))
    if label == "ddos":  # many sources, each one looks modest
        return _rec(rng, duration_s=rng.uniform(5, 120), src_pkts=rng.randint(200, 5000), dst_pkts=rng.randint(0, 500), src_bytes=rng.randint(10000, 600000), dst_bytes=rng.randint(0, 40000),
                    syn_ratio=min(1, abs(g(0.7, 0.25))), rst_ratio=abs(g(0.03, 0.04)), unique_dst_ports=rng.choice([1, 1, 2]), flows_from_src=max(1, int(g(8, 6))), http=rng.randint(0, 1), mqtt=rng.randint(0, 1))
    if label == "brute_force":
        mqtt = rng.random() < 0.35
        return _rec(rng, duration_s=rng.uniform(1, 30), src_pkts=rng.randint(8, 60), dst_pkts=rng.randint(8, 60), src_bytes=rng.randint(800, 9000), dst_bytes=rng.randint(800, 9000),
                    syn_ratio=abs(g(0.2, 0.12)), rst_ratio=abs(g(0.1, 0.08)), unique_dst_ports=1, flows_from_src=max(4, int(g(30, 15))), mqtt=int(mqtt), http=int(not mqtt),
                    failed_auth_ratio=min(1, abs(g(0.85, 0.15))))
    # unauthorized_access: unknown MQTT client / ACL abuse: short connects, immediate rejects, a few ports
    return _rec(rng, duration_s=rng.uniform(0.1, 10), src_pkts=rng.randint(3, 20), dst_pkts=rng.randint(2, 12), src_bytes=rng.randint(100, 3000), dst_bytes=rng.randint(60, 1500),
                syn_ratio=abs(g(0.1, 0.08)), rst_ratio=abs(g(0.35, 0.2)), unique_dst_ports=rng.choice([1, 1, 2, 3]), flows_from_src=rng.randint(1, 12), mqtt=1, failed_auth_ratio=min(1, abs(g(0.5, 0.25))))


def _blend(rng: random.Random, attack: dict) -> dict:
    """Low-and-slow attacks: part of the record looks like ordinary traffic (this is what makes the task non-trivial)."""
    normal, a = sample(rng, "normal"), rng.uniform(0.25, 0.65)
    return {k: a * attack[k] + (1 - a) * normal[k] for k in attack}


def generate(n: int, seed: int, hard_fraction: float = 0.25) -> list[tuple[dict, str]]:
    rng = random.Random(seed)
    weights = [0.55, 0.1, 0.08, 0.08, 0.1, 0.09]
    out = []
    for lab in rng.choices(CLASSES, weights, k=n):
        rec = sample(rng, lab)
        if lab != "normal" and rng.random() < hard_fraction:
            rec = _blend(rng, rec)
        out.append((rec, lab))
    return out

"""One label set for every detector and dataset (spec 5.2) + loaders that map the public datasets onto it.

The datasets themselves (Edge-IIoTset, TON_IoT, CIC-IDS2017) are large third-party downloads and are NOT in the repo; `load_csv` reads a
CSV the owner has downloaded. Without them the shipped models are trained on the synthetic generators in ml/ids (see docs/security/ids.md).
"""
import csv
from collections.abc import Iterator
from pathlib import Path

LABELS = ("normal", "sql_injection", "xss", "brute_force", "port_scan", "dos", "ddos", "unauthorized_access", "suspicious_api", "sensor_tampering")
SEVERITY = {"sql_injection": "high", "xss": "high", "brute_force": "high", "port_scan": "medium", "dos": "high", "ddos": "critical",
            "unauthorized_access": "high", "suspicious_api": "medium", "sensor_tampering": "high", "normal": "info"}
SEV_ORDER = {"info": 0, "low": 1, "medium": 2, "high": 3, "critical": 4}
ATTACK_AR = {"sql_injection": "حقن SQL", "xss": "XSS", "brute_force": "تخمين كلمات المرور", "port_scan": "فحص المنافذ", "dos": "حجب الخدمة (DoS)",
             "ddos": "حجب الخدمة الموزّع (DDoS)", "unauthorized_access": "دخول غير مصرّح", "suspicious_api": "طلبات API مشبوهة", "sensor_tampering": "تلاعب بالحساسات"}

# raw dataset label (lower-cased, stripped) -> unified label. Anything unknown maps to None and is skipped by the loaders (never silently "normal").
DATASET_MAP: dict[str, dict[str, str]] = {
    "cicids2017": {
        "benign": "normal", "ftp-patator": "brute_force", "ssh-patator": "brute_force", "web attack � brute force": "brute_force", "web attack - brute force": "brute_force",
        "web attack � xss": "xss", "web attack - xss": "xss", "web attack � sql injection": "sql_injection", "web attack - sql injection": "sql_injection",
        "portscan": "port_scan", "dos hulk": "dos", "dos goldeneye": "dos", "dos slowloris": "dos", "dos slowhttptest": "dos", "ddos": "ddos", "bot": "suspicious_api",
        "infiltration": "unauthorized_access", "heartbleed": "suspicious_api",
    },
    "edge_iiotset": {
        "normal": "normal", "sql_injection": "sql_injection", "xss": "xss", "password": "brute_force", "port_scanning": "port_scan", "ddos_udp": "ddos",
        "ddos_icmp": "ddos", "ddos_tcp": "ddos", "ddos_http": "ddos", "dos_tcp": "dos", "dos_udp": "dos", "dos_icmp": "dos", "dos_http": "dos",
        "uploading": "suspicious_api", "backdoor": "unauthorized_access", "mitm": "unauthorized_access", "vulnerability_scanner": "port_scan",
        "ransomware": "suspicious_api", "fingerprinting": "port_scan",
    },
    "ton_iot": {
        "normal": "normal", "backdoor": "unauthorized_access", "ddos": "ddos", "dos": "dos", "injection": "sql_injection", "mitm": "unauthorized_access",
        "password": "brute_force", "ransomware": "suspicious_api", "scanning": "port_scan", "xss": "xss",
    },
}
LABEL_COLUMN = {"cicids2017": "Label", "edge_iiotset": "Attack_type", "ton_iot": "type"}


def map_label(dataset: str, raw: str) -> str | None:
    return DATASET_MAP[dataset].get(str(raw).strip().lower())


def load_csv(path: str | Path, dataset: str, limit: int | None = None) -> Iterator[tuple[dict[str, float], str]]:
    """Yields (numeric feature columns, unified label); rows with an unmapped label or a non-numeric cell are skipped, not guessed."""
    col = LABEL_COLUMN[dataset]
    with open(path, newline="", encoding="utf-8", errors="replace") as f:
        for n, row in enumerate(csv.DictReader(f)):
            if limit is not None and n >= limit:
                return
            row = {k.strip(): v for k, v in row.items()}
            label = map_label(dataset, row.get(col, ""))
            if label is None:
                continue
            feats: dict[str, float] = {}
            for k, v in row.items():
                if k == col:
                    continue
                try:
                    feats[k] = float(v)
                except (TypeError, ValueError):
                    continue
            yield feats, label

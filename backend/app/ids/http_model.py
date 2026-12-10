"""HTTP-request detector: character n-gram TF-IDF (hashed) + multinomial logistic regression, exported to JSON by ml/ids/train_http.py.
Inference is pure Python so the API server needs no scikit-learn."""
import hashlib
import html
import json
import math
import re
import zlib
from pathlib import Path
from urllib.parse import unquote_plus

_WS = re.compile(r"\s+")
_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
_DIGITS = re.compile(r"\d+")
MAX_CHARS = 600


def normalize(method: str, path: str, query: str | None, body: str | None) -> str:
    """Decode (twice, attackers double-encode), unescape HTML entities, lowercase, squash ids/digits so the model learns shapes, not values."""
    text = f"{method.upper()} {path}"
    if query:
        text += f"?{query}"
    if body:
        text += f" {body}"
    for _ in range(2):
        text = unquote_plus(text)
    text = html.unescape(text).lower()
    text = _UUID.sub("<id>", text)
    text = _DIGITS.sub("0", text)
    return _WS.sub(" ", text)[:MAX_CHARS]


def ngram_counts(text: str, buckets: int, lo: int = 2, hi: int = 4) -> dict[int, int]:
    counts: dict[int, int] = {}
    n = len(text)
    for k in range(lo, hi + 1):
        for i in range(n - k + 1):
            b = zlib.crc32(text[i:i + k].encode("utf-8")) % buckets
            counts[b] = counts.get(b, 0) + 1
    return counts


def vectorize(text: str, buckets: int, idf: list[float], lo: int = 2, hi: int = 4) -> dict[int, float]:
    vec = {b: (1 + math.log(c)) * idf[b] for b, c in ngram_counts(text, buckets, lo, hi).items()}
    norm = math.sqrt(sum(v * v for v in vec.values())) or 1.0
    return {b: v / norm for b, v in vec.items()}


class HttpModel:
    def __init__(self, spec: dict):
        if spec.get("kind") != "http_tfidf_lr":
            raise ValueError("not an http model")
        self.spec = spec
        self.classes: list[str] = spec["classes"]
        self.buckets: int = spec["buckets"]
        self.idf: list[float] = spec["idf"]
        self.coef: list[list[float]] = spec["coef"]
        self.intercept: list[float] = spec["intercept"]
        self.ngram = tuple(spec.get("ngram", (2, 4)))
        self.version: str = spec.get("version", "?")

    @classmethod
    def load(cls, path: str | Path, sha256: str | None = None) -> "HttpModel":
        raw = Path(path).read_bytes()
        if sha256 and hashlib.sha256(raw).hexdigest() != sha256:
            raise ValueError("model_hash_mismatch")
        return cls(json.loads(raw))

    def predict(self, method: str, path: str, query: str | None = None, body: str | None = None) -> tuple[str, float, dict[str, float]]:
        vec = vectorize(normalize(method, path, query, body), self.buckets, self.idf, *self.ngram)
        logits = [b + sum(w[i] * v for i, v in vec.items()) for w, b in zip(self.coef, self.intercept)]
        m = max(logits)
        exps = [math.exp(x - m) for x in logits]
        s = sum(exps)
        probs = {c: e / s for c, e in zip(self.classes, exps)}
        label = max(probs, key=probs.get)
        return label, probs[label], probs

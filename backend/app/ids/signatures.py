"""High-precision signature layer next to the ML model: classic, unambiguous attack tokens only. The model alone misses payload families it never
saw; signatures catch the textbook ones. Runs on the normalised text (decoded twice, lowercased, digits squashed to 0)."""
import re

_S = [
    ("sql_injection", r"\bunion\b[\s/*()a-z0-9,<>]{0,40}\bselect\b"), ("sql_injection", r"['\"`]\s*\)?\s*(or|and)\s+[\(]?\s*['\"`0-9]"), ("sql_injection", r"\b(or|and)\s+0\s*=\s*0"),
    ("sql_injection", r";\s*(drop|exec|insert|update|delete|truncate)\b"), ("sql_injection", r"\b(pg_sleep|sleep|benchmark|waitfor\s+delay)\s*\(|xp_cmdshell|information_schema|@@version"),
    ("sql_injection", r"['\"]\s*\)?\s*(--|#|/\*)"), ("sql_injection", r"\border\s+by\s+0+\s*(--|#)"),
    ("xss", r"<\s*script\b"), ("xss", r"\bon(error|load|focus|toggle|start|mouseover|click)\s*="), ("xss", r"javascript\s*:"), ("xss", r"<\s*(svg|iframe|object|embed|body)\b[^>]*"),
    ("xss", r"\balert\s*\(|document\.(cookie|domain)"),
    ("suspicious_api", r"\.\./|\.\.\\"), ("suspicious_api", r"/etc/(passwd|shadow)|win\.ini"), ("suspicious_api", r"(^|/)\.(env|git|ssh)\b|id_rsa|backup\.sql"),
    ("suspicious_api", r"wp-admin|phpmyadmin|actuator/env|cgi-bin|server-status"), ("suspicious_api", r"\$\(|\$\{\s*jndi|`[^`]{1,40}`"), ("suspicious_api", r"__proto__|\{\s*\"\$(ne|gt|where)\""),
    ("suspicious_api", r"169\.254\.169\.254|file://|php://|\{\{.*\}\}"),
]
_RX = [(label, re.compile(rx)) for label, rx in _S]


def match(normalized: str) -> str | None:
    for label, rx in _RX:
        if rx.search(normalized):
            return label
    return None

"""In-process ring buffer of recent application log records: the "app_log" evidence source."""
import logging
from collections import deque
from datetime import datetime, timezone


class RingHandler(logging.Handler):
    def __init__(self, size: int = 3000) -> None:
        super().__init__(level=logging.INFO)
        self.buf: deque = deque(maxlen=size)

    def emit(self, record: logging.LogRecord) -> None:
        try:
            self.buf.append({"ts": datetime.fromtimestamp(record.created, timezone.utc), "level": record.levelname, "logger": record.name, "msg": record.getMessage()[:1000]})
        except Exception:  # noqa: BLE001
            pass

    def window(self, t0, t1) -> list[dict]:
        t0, t1 = (t.replace(tzinfo=timezone.utc) if t.tzinfo is None else t for t in (t0, t1))
        return [r for r in list(self.buf) if t0 <= r["ts"] <= t1]


handler = RingHandler()


def install() -> None:
    root = logging.getLogger()
    if handler not in root.handlers:
        root.addHandler(handler)

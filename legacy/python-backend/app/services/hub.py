"""In-process pub/sub for WebSocket fan-out (channels `line:<id>`, `farm:<id>`). One backend process only: with several workers swap the
transport for Redis pub/sub (same `publish`/`subscribe` interface)."""
import asyncio
from collections import defaultdict


class Hub:
    def __init__(self) -> None:
        self._subs: dict[str, set[asyncio.Queue]] = defaultdict(set)

    def subscribe(self, channel: str, q: asyncio.Queue) -> None:
        self._subs[channel].add(q)

    def unsubscribe(self, channel: str, q: asyncio.Queue) -> None:
        self._subs[channel].discard(q)
        if not self._subs[channel]:
            self._subs.pop(channel, None)

    def publish(self, channel: str, message: dict) -> None:
        for q in list(self._subs.get(channel, ())):
            try:
                q.put_nowait({"channel": channel, **message})
            except asyncio.QueueFull:  # slow consumer: drop the oldest message, keep the stream live
                try:
                    q.get_nowait()
                    q.put_nowait({"channel": channel, **message})
                except (asyncio.QueueEmpty, asyncio.QueueFull):
                    pass

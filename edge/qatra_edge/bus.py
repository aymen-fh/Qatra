"""Message bus abstraction: InMemoryBus (simulator/tests) and MqttBus (real broker over TLS)."""
import asyncio
import json
import ssl
from collections.abc import Awaitable, Callable
from typing import Protocol

Handler = Callable[[str, bytes], Awaitable[None]]


def topic_matches(pattern: str, topic: str) -> bool:
    p, t = pattern.split("/"), topic.split("/")
    for i, seg in enumerate(p):
        if seg == "#":
            return True
        if i >= len(t) or (seg != "+" and seg != t[i]):
            return False
    return len(p) == len(t)


class Bus(Protocol):
    connected: bool
    async def publish(self, topic: str, payload: dict | bytes, retain: bool = False) -> None: ...
    async def subscribe(self, pattern: str, handler: Handler) -> None: ...


def _raw(payload: dict | bytes) -> bytes:
    return payload if isinstance(payload, bytes) else json.dumps(payload, separators=(",", ":")).encode()


class InMemoryBus:
    """Delivers messages through the event loop (not inline), like a real broker would."""

    def __init__(self) -> None:
        self.connected = True
        self.subs: list[tuple[str, Handler]] = []
        self.retained: dict[str, bytes] = {}
        self.log: list[tuple[str, bytes]] = []
        self._tasks: set[asyncio.Task] = set()

    async def publish(self, topic: str, payload: dict | bytes, retain: bool = False) -> None:
        if not self.connected:
            return  # offline clients cannot publish
        raw = _raw(payload)
        self.log.append((topic, raw))
        if retain:
            self.retained[topic] = raw
        for pattern, h in list(self.subs):
            if topic_matches(pattern, topic):
                t = asyncio.create_task(h(topic, raw))
                self._tasks.add(t)
                t.add_done_callback(self._tasks.discard)

    async def subscribe(self, pattern: str, handler: Handler) -> None:
        self.subs.append((pattern, handler))

    def published(self, pattern: str) -> list[dict]:
        return [json.loads(r) for t, r in self.log if topic_matches(pattern, t)]


class MqttBus:
    """aiomqtt client: TLS 1.2+ on 8883, per-device username/password, CA pinned from a file."""

    def __init__(self, host: str, port: int, username: str, password: str, ca_file: str, client_id: str):
        import aiomqtt
        ctx = ssl.create_default_context(cafile=ca_file)
        ctx.minimum_version = ssl.TLSVersion.TLSv1_2
        self._aiomqtt = aiomqtt
        self.client = aiomqtt.Client(hostname=host, port=port, username=username, password=password, identifier=client_id, tls_context=ctx)
        self.connected = False
        self.subs: list[tuple[str, Handler]] = []
        self._task: asyncio.Task | None = None

    async def start(self) -> None:
        self._task = asyncio.create_task(self._run())

    async def _run(self) -> None:
        backoff = 1
        while True:
            try:
                async with self.client:
                    self.connected, backoff = True, 1
                    for pattern, _ in self.subs:
                        await self.client.subscribe(pattern, qos=1)
                    async for msg in self.client.messages:
                        for pattern, h in self.subs:
                            if topic_matches(pattern, str(msg.topic)):
                                await h(str(msg.topic), bytes(msg.payload))
            except self._aiomqtt.MqttError:
                self.connected = False
                await asyncio.sleep(backoff)
                backoff = min(backoff * 2, 30)

    async def publish(self, topic: str, payload: dict | bytes, retain: bool = False) -> None:
        await self.client.publish(topic, _raw(payload), qos=1, retain=retain)

    async def subscribe(self, pattern: str, handler: Handler) -> None:
        self.subs.append((pattern, handler))
        if self.connected:
            await self.client.subscribe(pattern, qos=1)

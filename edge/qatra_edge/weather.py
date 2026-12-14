"""Rain forecast (Open-Meteo, free, no API key). The gateway asks for the next hours of precipitation at the farm's lat/lng, caches it, and the decision
engine holds back automatic irrigation when meaningful rain is expected soon. Offline or failing API => no hold (irrigation never depends on the internet)."""
import time
from typing import Awaitable, Callable

URL = "https://api.open-meteo.com/v1/forecast"
Fetcher = Callable[[float, float], Awaitable[dict]]


async def fetch_open_meteo(lat: float, lng: float, url: str = URL) -> dict:
    import httpx
    async with httpx.AsyncClient(timeout=10) as c:
        r = await c.get(url, params={"latitude": lat, "longitude": lng, "hourly": "precipitation,precipitation_probability", "forecast_hours": 24,
                                     "timezone": "UTC", "timeformat": "unixtime"})
        r.raise_for_status()
        return r.json()


class WeatherService:
    def __init__(self, fetcher: Fetcher = fetch_open_meteo, refresh_s: float = 1800.0, max_stale_s: float = 3 * 3600.0, clock=time.time):
        self.fetcher, self.refresh_s, self.max_stale_s, self.clock = fetcher, refresh_s, max_stale_s, clock
        self.hours: list[tuple[float, float, float | None]] = []   # (hour start ts, mm, probability %)
        self.fetched_at: float | None = None
        self.last_error: str | None = None

    async def refresh(self, lat: float, lng: float) -> None:
        now = self.clock()
        if self.fetched_at is not None and now - self.fetched_at < self.refresh_s:
            return
        try:
            h = (await self.fetcher(lat, lng))["hourly"]
            probs = h.get("precipitation_probability") or [None] * len(h["time"])
            self.hours = [(float(t), float(mm or 0.0), None if p is None else float(p)) for t, mm, p in zip(h["time"], h["precipitation"], probs)]
            self.fetched_at, self.last_error = now, None
        except Exception as e:  # noqa: BLE001 - weather is advisory: any failure means "no information"
            self.last_error = f"{type(e).__name__}: {e}"[:200]

    def rain_expected(self, horizon_h: float = 6.0, min_mm: float = 1.0, min_prob: float = 50.0) -> dict | None:
        """Rain that is likely (probability >= min_prob) within the horizon, summed in mm. None when there is no fresh data or not enough rain."""
        now = self.clock()
        if self.fetched_at is None or now - self.fetched_at > self.max_stale_s:
            return None
        window = [(t, mm) for t, mm, p in self.hours if now - 3600 < t <= now + horizon_h * 3600 and (p is None or p >= min_prob)]
        total = sum(mm for _, mm in window)
        if total < min_mm:
            return None
        first = min(t for t, mm in window if mm > 0)
        return {"mm": round(total, 1), "starts_in_h": round(max(0.0, (first - now) / 3600), 1), "horizon_h": horizon_h}

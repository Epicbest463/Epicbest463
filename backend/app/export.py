"""Saves the API's own answers in one file, because the website can't ask a server: python -m app.export ../botarena/market.json

The answers are the real ones, in the same form. Candles are shortened to [seconds, open, high, low, close, volume] of the last 3 days.
"""
import json
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from app.api.main import app

CHARTS = 25  # per chain, those with the most trading


def bundle(client: TestClient) -> dict[str, Any]:
    def get(path: str, **params: Any) -> Any:
        r = client.get("/api/v1" + path, params=params)
        if r.status_code != 200:
            raise RuntimeError(f"{path} answered {r.status_code}: {r.text[:200]}")
        return r.json()

    now = datetime.now(UTC)
    out = {"at": now.isoformat(), "answers": {p: get(p, **q) for p, q in {
        "/chains": {}, "/system/providers": {}, "/system/status": {}, "/markets/overview": {}, "/markets/trending": {"limit": 1000},
        "/ingestion/jobs": {"limit": 40}, "/ingestion/quality": {"limit": 60}, "/datasets": {}, "/research/bots": {}, "/portfolios": {}, "/portfolios/compare": {}, "/research/collective": {}}.items()}, "candles": {}}
    for p in out["answers"]["/portfolios"]["data"]:
        out["answers"][f"/portfolios/{p['slug']}/decisions"] = get(f"/portfolios/{p['slug']}/decisions", limit=40)
    left: dict[str, int] = {}
    for p in sorted(out["answers"]["/markets/trending"]["data"], key=lambda p: -max((float(q["volume_24h_usd"] or 0) for q in p["quotes"]), default=0)):
        left[p["chain"]] = left.get(p["chain"], 0) + 1
        if left[p["chain"]] <= CHARTS:
            rows = get(f"/pools/{p['id']}/candles", timeframe="1h", since=(now - timedelta(days=3)).isoformat(), limit=100)["data"]
            out["candles"][p["id"]] = [[int(datetime.fromisoformat(c["open_time"]).timestamp()), *(None if c[k] is None else float(f"{float(c[k]):.6g}") for k in ("open", "high", "low", "close", "volume_usd"))] for c in rows]
    return out


if __name__ == "__main__":
    path = Path(sys.argv[1])
    path.write_text(json.dumps(bundle(TestClient(app)), separators=(",", ":")))
    print(f"EXPORTED {path.stat().st_size // 1000} kB")

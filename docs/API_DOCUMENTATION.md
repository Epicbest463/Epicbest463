# API

Start: `uvicorn app.api.main:app --host 127.0.0.1 --port 8000`. Then `/` is the site, `/docs` lets you try every address, `/openapi.json` is the full description.

## Forms

    one thing   {"data": {...}}
    a list      {"data": [...], "page": {"limit": 50, "offset": 0, "total": 123}}
    a problem   {"error": {"code": "not_found", "message": "...", "details": []}}

- `limit` is 1 to 1000 (50 if left out), `offset` starts at 0.
- Prices and other money are text, so no digit is lost. Times are UTC. `null` means the provider didn't say.
- `stale: true` means older than 3 hours. Show it as old, never as live.
- Codes: 404 `not_found`, 409 `busy`, 422 `invalid_request` with the place in `details`, 503 `unavailable`.

## Addresses, all under `/api/v1`

| Address | Gives |
|---|---|
| `GET /health` | Is the database there? 503 if not |
| `GET /system/status` | The newest result of every job |
| `GET /system/providers` | Each provider: ok, trouble, down, stale or no data |
| `GET /chains`, `/chains/{id or slug}` | Chains |
| `GET /assets?search=&chain=`, `/assets/{id}`, `/assets/{id}/markets` | Coins and their pools |
| `GET /markets/overview` | Per chain, only the pools we follow |
| `GET /markets/trending?chain=` | Pools that were trending when found, with each provider's newest numbers |
| `GET /pools/{id}`, `/pools/{id}/candles?timeframe=&since=&until=`, `/pools/{id}/snapshots?provider=&since=&until=` | One pool |
| `POST /ingestion/jobs` | Starts a download of past candles. 202 with the job's id at once, 409 if that chain is busy |
| `GET /ingestion/jobs?status=&kind=`, `/ingestion/jobs/{id}` | Jobs |
| `GET /ingestion/quality?severity=&check=&run_id=&pool_id=` | Problems found |
| `POST /datasets` | 201 with a new version, or 200 with the newest one if nothing changed |
| `GET /datasets`, `/datasets/{id}`, `/datasets/{id}/versions`, `POST /datasets/{id}/validate` | Datasets |
| `GET /research/bots` | The market bots (numbers here are not text: they are results, not prices) |
| `GET /research/collective` | The portfolio manager against 100 managers with shuffled findings |
| `GET /portfolios/compare` | Bots and collective from the same moment: return, realized, unrealized, worst fall, wins, costs, decisions, and results per kind of market |
| `GET /portfolios` | Every simulated portfolio: cash, realized, unrealized, costs, deepest fall, number of decisions |
| `GET /portfolios/{slug}/decisions?action=`, `/portfolios/{slug}/transactions` | What it chose and why, and every filled order. Newest first |

    curl -X POST localhost:8000/api/v1/ingestion/jobs -H 'content-type: application/json' \
      -d '{"chain":"solana","timeframe":"1h","since":"2026-12-20T00:00:00Z","until":"2026-12-27T00:00:00Z"}'

    curl -X POST localhost:8000/api/v1/datasets -H 'content-type: application/json' \
      -d '{"name":"First week","kind":"candles","timeframe":"1h","chains":["solana","base"],"since":"2026-12-20T00:00:00Z","until":"2026-12-27T00:00:00Z"}'

A job runs inside the API process. If that stops, the job is marked `FAILED` by the next round, or after 2 hours.

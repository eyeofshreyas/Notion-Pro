# Load testing

`scripts/loadtest/` has three standalone [autocannon](https://github.com/mcollina/autocannon)
scripts, one per endpoint: login, list-notes, and search. Each registers (and
logs in) a throwaway user via plain `fetch`, then drives the real endpoint
with 10 connections for 10 seconds.

## What's covered, and what isn't

Only endpoints with no LLM call in their request path are load-tested:

- `POST /api/v1/auth/login`
- `GET /api/v1/notes`
- `POST /api/v1/search`

Chat (`/api/v1/conversations`) and the AI-tools routes (`/api/v1/ai`) are
**deliberately excluded**. There's no local stand-in for the OpenAI API, so
load-testing them for real would mean firing hundreds of real requests at
OpenAI — exactly what this phase's constraint rules out. Those two routes
rely on their existing per-IP rate limits (20 req/15min, see
`chatRateLimiter`/`aiToolsRateLimiter` in `apps/api/src/middleware/rateLimit.ts`)
as their protection instead of load-test numbers.

Note that `/api/v1/search` itself calls out to the AI service for semantic
results (`search.service.ts`'s `fetchSemanticHits`), which in turn would call
OpenAI's embeddings endpoint to embed the query. To keep this load test from
ever reaching OpenAI, run it **without** the `ai` service in Docker Compose.
With `ai` unreachable, `fetchSemanticHits` catches the failed fetch and
degrades to keyword-only results (same as a real AI-service outage) — the
endpoint still does real work (Mongo `$text` queries, auth, response
shaping), it just never embeds anything.

## Running them

```bash
docker compose up -d mongo mongo-init redis qdrant api worker
# deliberately omit `ai` and `web` — see above

node scripts/loadtest/login.mjs
node scripts/loadtest/list-notes.mjs
node scripts/loadtest/search.mjs
```

Each prints autocannon's own latency/throughput summary. `TARGET_URL`
overrides the default `http://localhost:4000`.

`login` and `search` share rate limiters with other setup calls
(`authRateLimiter`, `searchRateLimiter`) that are keyed per IP across a
15-minute window. Running the scripts back-to-back from the same machine can
exhaust that budget before a script's own run even starts — if a script's
setup `fetch` calls start failing with 429, run `docker compose restart api`
first to clear the rate limiter's in-memory store (it isn't persisted
anywhere, so a restart is enough).

## Results (2026-12-26, this machine, Docker Desktop on the host, no other load)

### `login.mjs` — `POST /api/v1/auth/login`

```
┌─────────┬──────┬──────┬───────┬───────┬─────────┬─────────┬────────┐
│ Stat    │ 2.5% │ 50%  │ 97.5% │ 99%   │ Avg     │ Stdev   │ Max    │
├─────────┼──────┼──────┼───────┼───────┼─────────┼─────────┼────────┤
│ Latency │ 3 ms │ 4 ms │ 10 ms │ 13 ms │ 4.71 ms │ 9.31 ms │ 568 ms │
└─────────┴──────┴──────┴───────┴───────┴─────────┴─────────┴────────┘
┌───────────┬─────────┬─────────┬────────┬─────────┬─────────┬────────┬─────────┐
│ Stat      │ 1%      │ 2.5%    │ 50%    │ 97.5%   │ Avg     │ Stdev  │ Min     │
├───────────┼─────────┼─────────┼────────┼─────────┼─────────┼────────┼─────────┤
│ Req/Sec   │ 835     │ 835     │ 1,974  │ 2,237   │ 1,915.7 │ 400.99 │ 835     │
├───────────┼─────────┼─────────┼────────┼─────────┼─────────┼────────┼─────────┤
│ Bytes/Sec │ 1.02 MB │ 1.02 MB │ 2.4 MB │ 2.71 MB │ 2.32 MB │ 485 kB │ 1.02 MB │
└───────────┴─────────┴─────────┴────────┴─────────┴─────────┴────────┴─────────┘
19k requests in 10.01s, 23.2 MB read — 9 2xx, 19,145 non-2xx, 0 errors/timeouts
```

The non-2xx count isn't a performance problem — it's `authRateLimiter`
working as designed. The limiter allows 10 requests per IP per 15 minutes
on `/login`; this run's one `/register` setup call plus the autocannon load
consumed that budget after the 10th request, and the remaining ~19k requests
got a fast 429. The latency/throughput numbers above describe the server's
raw request-handling capacity (connection + routing + rate-limiter-check
overhead), not sustained successful-login throughput — by design, nothing
can sustain successful-login throughput past 10 req/15min/IP.

### `list-notes.mjs` — `GET /api/v1/notes`

```
┌─────────┬───────┬───────┬───────┬───────┬──────────┬─────────┬───────┐
│ Stat    │ 2.5%  │ 50%   │ 97.5% │ 99%   │ Avg      │ Stdev   │ Max   │
├─────────┼───────┼───────┼───────┼───────┼──────────┼─────────┼───────┤
│ Latency │ 10 ms │ 14 ms │ 27 ms │ 32 ms │ 15.35 ms │ 4.97 ms │ 78 ms │
└─────────┴───────┴───────┴───────┴───────┴──────────┴─────────┴───────┘
┌───────────┬────────┬────────┬────────┬─────────┬────────┬────────┬────────┐
│ Stat      │ 1%     │ 2.5%   │ 50%    │ 97.5%   │ Avg    │ Stdev  │ Min    │
├───────────┼────────┼────────┼────────┼─────────┼────────┼────────┼────────┤
│ Req/Sec   │ 444    │ 444    │ 639    │ 765     │ 629.71 │ 102.46 │ 444    │
├───────────┼────────┼────────┼────────┼─────────┼────────┼────────┼────────┤
│ Bytes/Sec │ 615 kB │ 615 kB │ 886 kB │ 1.06 MB │ 873 kB │ 142 kB │ 615 kB │
└───────────┴────────┴────────┴────────┴─────────┴────────┴────────┴────────┘
6,297 requests in 10.01s, 8.73 MB read — all 2xx, 0 errors/timeouts
```

No rate limiter on this route, so this reflects real sustained throughput:
~630 req/sec average, p50 14ms / p99 32ms, against a workspace with one note.

### `search.mjs` — `POST /api/v1/search`

```
┌─────────┬──────┬──────┬───────┬───────┬─────────┬──────────┬────────┐
│ Stat    │ 2.5% │ 50%  │ 97.5% │ 99%   │ Avg     │ Stdev    │ Max    │
├─────────┼──────┼──────┼───────┼───────┼─────────┼──────────┼────────┤
│ Latency │ 4 ms │ 6 ms │ 16 ms │ 21 ms │ 7.62 ms │ 12.21 ms │ 498 ms │
└─────────┴──────┴──────┴───────┴───────┴─────────┴──────────┴────────┘
┌───────────┬────────┬────────┬─────────┬─────────┬─────────┬────────┬────────┐
│ Stat      │ 1%     │ 2.5%   │ 50%     │ 97.5%   │ Avg     │ Stdev  │ Min    │
├───────────┼────────┼────────┼─────────┼─────────┼─────────┼────────┼────────┤
│ Req/Sec   │ 372    │ 372    │ 1,191   │ 1,689   │ 1,229.5 │ 356.28 │ 372    │
├───────────┼────────┼────────┼─────────┼─────────┼─────────┼────────┼────────┤
│ Bytes/Sec │ 455 kB │ 455 kB │ 1.44 MB │ 2.05 MB │ 1.49 MB │ 431 kB │ 455 kB │
└───────────┴────────┴────────┴─────────┴─────────┴─────────┴────────┴────────┘
12k requests in 10.01s, 14.9 MB read — 60 2xx, 12,235 non-2xx, 0 errors/timeouts
```

Same story as login: `searchRateLimiter` allows 60 req/15min/IP, and this run
hit exactly that cap (60 successful responses) before the rest got 429. The
API logs confirmed every search request degraded gracefully to keyword-only
(`"[search] semantic search unavailable, falling back to keyword-only"`) —
the `ai` service was never started for this run, so the query-embedding step
never ran and nothing was sent to OpenAI.

## Teardown

```bash
docker compose down
```

# Phase 1 — Repository and Development Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stand up the monorepo skeleton (web, api, worker, AI service, shared types), wire MongoDB/Redis/Qdrant through Docker Compose, and get every service passing a real health check locally and in CI — with nothing beyond that scaffolding.

**Architecture:** Three runtimes in one npm-workspaces monorepo (`apps/web`, `apps/api`, `services/ai`) plus `packages/shared-types`. The Express API and its BullMQ worker are separate entrypoints built from the same `apps/api` package but run as distinct processes/containers. FastAPI stays internal-only, reachable from the worker, not from the browser.

**Tech Stack:** TypeScript (React 18 + Vite + Tailwind for web; Express for api/worker; npm workspaces), Python 3.11 + FastAPI for the AI service, MongoDB 7 (single-node replica set), Redis 7, Qdrant, Docker Compose, GitHub Actions.

**Spec:** `plan.md` (master spec, §5, §14 Phase 1, §15, §16) and `docs/decisions/0001-monorepo-tooling.md`, `0003-storage-adapter.md` (env shape only), `0005-ai-provider-defaults.md`, `0006-infra-defaults.md`.

## Global Constraints

- Monorepo tool: npm workspaces, root `package.json` with `workspaces: ["apps/*", "packages/*"]` (ADR 0001). `services/ai` is Python, outside the npm workspace.
- Node 20 LTS, Python 3.11, MongoDB 7, Redis 7, Qdrant pinned by tag, not `:latest` (ADR 0006).
- MongoDB runs as a single-node replica set, even in dev Compose, because later phases need multi-document transactions (ADR 0006).
- Health checks are deep: they confirm real connectivity to each service's dependencies within a short timeout, not just "process is up" (ADR 0006).
- The BullMQ worker is a separate process/container from the Express API, sharing the `apps/api` codebase with its own entrypoint (ADR 0006).
- Environment variables are validated at service startup; a missing/invalid required variable fails fast with a clear error (`plan.md` §16).
- No real secrets committed; `.env` is gitignored, `.env.example` holds placeholders only (`plan.md` §11, §16).
- TypeScript everywhere on the JS side (`plan.md` §19 working rule 6).
- No AI provider logic, auth, notes, or documents in this phase — Phase 1's only deliverable is: all services start locally and pass health checks (`plan.md` §14 Phase 1).

## Review Focus

- A required env var missing at boot must fail the process with a readable error naming the missing key, not a stack trace or a silent `undefined` that breaks later. → env-loader test asserts on the exact failure.
- A health endpoint must return unhealthy (503) when a real dependency is down, not 200 just because the HTTP server itself is up — a shallow check would violate ADR 0006 silently. → health-route tests exercise both the all-healthy and one-dependency-down paths.
- Automated tests must not silently require Mongo/Redis/Qdrant to already be running on the machine that runs them — such a test passes on a laptop with Docker running and fails mysteriously in CI. → every Phase 1 test injects fakes/mocks for dependency pings; only the manual Compose verification touches real services.
- First boot of the Mongo container must produce a working replica set, not a standalone instance that silently can't do transactions until someone remembers to run `rs.initiate()` by hand. → Compose task's manual verification step checks replica set status, not just that Mongo is reachable.
- `.env` must never be committable even if someone runs `git add .` carelessly later. → root task's manual verification step attempts to stage a real `.env` and confirms git refuses it.

---

## File Structure

```text
package.json                      # npm workspaces root
tsconfig.base.json
.eslintrc.cjs
.prettierrc
.env.example
docker-compose.yml
.github/workflows/ci.yml

packages/shared-types/
  package.json
  tsconfig.json
  src/index.ts                    # ApiResponse<T>, placeholder shared types

apps/web/
  package.json, vite.config.ts, tsconfig.json, tailwind.config.ts, index.html
  src/main.tsx
  src/App.tsx                     # minimal shell, no real features yet
  src/App.test.tsx

apps/api/
  package.json, tsconfig.json
  src/config/env.ts                # loadEnv()
  src/config/env.test.ts
  src/health/health.service.ts     # getHealthStatus()
  src/health/health.service.test.ts
  src/health/health.routes.ts      # buildHealthRouter()
  src/health/health.routes.test.ts
  src/server.ts                    # createServer()
  src/index.ts                      # entrypoint: loadEnv() + createServer().listen()
  src/jobs/worker.ts                # createWorker()
  src/jobs/worker.test.ts
  src/worker.ts                     # thin entrypoint: loadEnv() + createWorker().run()

services/ai/
  pyproject.toml
  app/__init__.py
  app/core/config.py               # Settings, get_settings()
  app/core/config_test.py
  app/api/health.py                # health router, get_qdrant_client()
  app/api/health_test.py
  app/main.py                      # FastAPI app factory
```

---

### Task 1: Root workspace and tooling

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `.eslintrc.cjs`, `.prettierrc`, `.env.example`
- Modify: `.gitignore`

**Interfaces:**
- Produces: a root `package.json` with `"workspaces": ["apps/*", "packages/*"]` and scripts `lint`, `typecheck`, `test`, `build` that fan out to workspaces (`npm run <script> --workspaces --if-present`). Every later JS/TS task relies on these script names existing at the root.

- [ ] **Step 1: Write `package.json`** with `"workspaces": ["apps/*", "packages/*"]`, `"private": true`, and the four fan-out scripts above. No dependencies yet.
- [ ] **Step 2: Write `tsconfig.base.json`** with `"strict": true`, `"target": "ES2022"`, `"module": "ESNext"`, `"moduleResolution": "Bundler"`, `"skipLibCheck": true`.
- [ ] **Step 3: Write `.eslintrc.cjs` and `.prettierrc`** using `@typescript-eslint` recommended + prettier-eslint integration (exact rule set is the implementer's call; it must at minimum fail on unused vars and `any` without a comment).
- [ ] **Step 4: Write `.env.example`** with every variable from `plan.md` §16, values blank or placeholder (never a real secret).
- [ ] **Step 5: Update `.gitignore`** to add `.env`, `.env.*.local`, `node_modules/`, `dist/`, `.venv/`, `__pycache__/` — keep the existing `CLAUDE.md`/`plan.md` entries, and explicitly re-allow `.env.example` with `!.env.example` if the `.env*` pattern would otherwise catch it.
- [ ] **Step 6: Verify** — run `npm install` at the root; it must succeed with zero workspaces yet (empty glob is fine). Run `echo "REAL_SECRET=abc123" > .env && git add .env`; expect git to refuse/ignore it (`git status` shows `.env` untracked only if `git add` was forced — confirm it is NOT staged), then `rm .env`.
- [ ] **Step 7: Commit**

```bash
git add package.json tsconfig.base.json .eslintrc.cjs .prettierrc .env.example .gitignore
git commit -m "chore: scaffold npm workspaces root and tooling config"
```

---

### Task 2: Shared types package

**Files:**
- Create: `packages/shared-types/package.json`, `packages/shared-types/tsconfig.json`, `packages/shared-types/src/index.ts`

**Interfaces:**
- Produces: `ApiResponse<T>` type (`{ success: true; data: T } | { success: false; error: { message: string; code?: string } }`), matching the response envelope in `plan.md` §8. `apps/api` and `apps/web` both import this from `@notion-pro/shared-types` (package name is the implementer's call, consistent across the workspace).

- [ ] **Step 1: Write `packages/shared-types/package.json`** — name, `"main": "src/index.ts"`, `"types": "src/index.ts"`, extends root tsconfig.
- [ ] **Step 2: Write `src/index.ts`** exporting `ApiResponse<T>` exactly as specified above.
- [ ] **Step 3: Verify** — `npm install` at root (links the new workspace), then `npx tsc --noEmit -p packages/shared-types` passes with no errors.
- [ ] **Step 4: Commit**

```bash
git add packages/shared-types
git commit -m "feat: add shared-types workspace package"
```

---

### Task 3: apps/web scaffold

**Files:**
- Create: `apps/web/package.json`, `apps/web/vite.config.ts`, `apps/web/tsconfig.json`, `apps/web/tailwind.config.ts`, `apps/web/index.html`, `apps/web/src/main.tsx`, `apps/web/src/App.tsx`, `apps/web/src/App.test.tsx`

**Interfaces:**
- Consumes: nothing from other tasks yet (shared-types import is exercised later, when real API calls exist).
- Produces: `<App />` default export, rendering a heading with the exact text `"Notion Pro"` — later phases replace this body, not this contract, since Task 8's CI build step depends on `apps/web` building successfully.

- [ ] **Step 1: Scaffold Vite + React + TypeScript** per Vite's standard `react-ts` template layout, then add Tailwind (`tailwind.config.ts`, `postcss.config.js`, Tailwind directives in `src/index.css`) per Tailwind's official Vite guide. Add Vitest + React Testing Library as devDependencies.
- [ ] **Step 2: Write the failing test** in `src/App.test.tsx`:

```tsx
import { render, screen } from "@testing-library/react";
import App from "./App";

test("renders the app heading", () => {
  render(<App />);
  expect(screen.getByRole("heading", { name: "Notion Pro" })).toBeInTheDocument();
});
```

- [ ] **Step 3: Run test to verify it fails** — `npm run test --workspace=apps/web`; expect FAIL (`App` doesn't render that heading yet, or doesn't exist).
- [ ] **Step 4: Write `App.tsx`** as a minimal functional component rendering an `<h1>Notion Pro</h1>` inside whatever shell markup the implementer chooses (no routing, no nav yet — that's Phase 2+).
- [ ] **Step 5: Run test to verify it passes** — same command, expect PASS.
- [ ] **Step 6: Verify build** — `npm run build --workspace=apps/web` succeeds and produces `apps/web/dist/`.
- [ ] **Step 7: Commit**

```bash
git add apps/web
git commit -m "feat: scaffold web app with Vite, React, Tailwind"
```

---

### Task 4: apps/api — env validation, server, and deep health check

**Files:**
- Create: `apps/api/package.json`, `apps/api/tsconfig.json`, `apps/api/src/config/env.ts`, `apps/api/src/config/env.test.ts`, `apps/api/src/health/health.service.ts`, `apps/api/src/health/health.service.test.ts`, `apps/api/src/health/health.routes.ts`, `apps/api/src/health/health.routes.test.ts`, `apps/api/src/server.ts`, `apps/api/src/index.ts`

**Interfaces:**
- Produces:
  - `loadEnv(source?: NodeJS.ProcessEnv): AppEnv` in `src/config/env.ts` — throws `Error` with a message listing every missing/invalid key when validation fails. `AppEnv` has at least `NODE_ENV`, `PORT: number`, `MONGODB_URI`, `REDIS_URL`, `QDRANT_URL` (unused by api directly but validated so misconfiguration is caught at the API's boot too — api never calls Qdrant itself, only the AI service does), `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `AI_SERVICE_URL`, `INTERNAL_SERVICE_SECRET`.
  - `type HealthCheck = { name: string; check: () => Promise<void> }` and `getHealthStatus(checks: HealthCheck[]): Promise<{ status: "ok" | "degraded"; checks: Record<string, "ok" | "error"> }>` in `src/health/health.service.ts` — a check that throws (or times out) counts as `"error"`; any `"error"` makes overall `status` `"degraded"`.
  - `buildHealthRouter(checks: HealthCheck[]): Router` in `src/health/health.routes.ts` — `GET /health` responds 200 with the status body when `"ok"`, 503 with the same body when `"degraded"`.
  - `createServer(env: AppEnv, checks: HealthCheck[]): Express` in `src/server.ts` — mounts the health router at `/health`; later phases mount their own routers here, this task does not add any other route.
- Consumes: `loadEnv` and `HealthCheck`/`getHealthStatus` from this same task's earlier steps (health.routes uses health.service; server uses health.routes).

- [ ] **Step 1: Write the failing test** for env loading in `src/config/env.test.ts`:

```ts
test("throws listing missing keys when required vars are absent", () => {
  expect(() => loadEnv({})).toThrow(/MONGODB_URI/);
});

test("returns a typed AppEnv when all required vars are present", () => {
  const env = loadEnv({
    NODE_ENV: "test", PORT: "4000", MONGODB_URI: "mongodb://localhost/test",
    REDIS_URL: "redis://localhost", QDRANT_URL: "http://localhost:6333",
    JWT_ACCESS_SECRET: "a", JWT_REFRESH_SECRET: "b",
    AI_SERVICE_URL: "http://localhost:8000", INTERNAL_SERVICE_SECRET: "c",
  });
  expect(env.PORT).toBe(4000);
});
```

- [ ] **Step 2: Run test to verify it fails** — `npm run test --workspace=apps/api`; expect FAIL (`loadEnv` not defined).
- [ ] **Step 3: Implement `loadEnv`** in `src/config/env.ts` using a schema validator (`zod` — one new dependency, justified: hand-rolled validation of ~9 required keys with typed coercion is exactly what it exists to replace, and it's already implied by "validate request bodies" elsewhere in the spec so the API needs it regardless). Coerce `PORT` to a number.
- [ ] **Step 4: Run test to verify it passes.**
- [ ] **Step 5: Write the failing test** for the health service in `src/health/health.service.test.ts`:

```ts
test("status is ok when every check succeeds", async () => {
  const result = await getHealthStatus([{ name: "mongo", check: async () => {} }]);
  expect(result).toEqual({ status: "ok", checks: { mongo: "ok" } });
});

test("status is degraded when any check throws", async () => {
  const result = await getHealthStatus([
    { name: "mongo", check: async () => {} },
    { name: "redis", check: async () => { throw new Error("down"); } },
  ]);
  expect(result.status).toBe("degraded");
  expect(result.checks).toEqual({ mongo: "ok", redis: "error" });
});
```

- [ ] **Step 6: Run test to verify it fails.**
- [ ] **Step 7: Implement `getHealthStatus`** in `src/health/health.service.ts` exactly per the Interfaces block (use `Promise.allSettled` so one failing check doesn't short-circuit the others).
- [ ] **Step 8: Run test to verify it passes.**
- [ ] **Step 9: Write the failing test** for the route in `src/health/health.routes.test.ts` (using `supertest` against an `express()` app with `buildHealthRouter` mounted):

```ts
test("GET /health returns 200 when all checks pass", async () => {
  const app = express().use(buildHealthRouter([{ name: "mongo", check: async () => {} }]));
  const res = await request(app).get("/health");
  expect(res.status).toBe(200);
  expect(res.body.status).toBe("ok");
});

test("GET /health returns 503 when a check fails", async () => {
  const app = express().use(buildHealthRouter([
    { name: "mongo", check: async () => { throw new Error("down"); } },
  ]));
  const res = await request(app).get("/health");
  expect(res.status).toBe(503);
  expect(res.body.status).toBe("degraded");
});
```

- [ ] **Step 10: Run test to verify it fails.**
- [ ] **Step 11: Implement `buildHealthRouter`** in `src/health/health.routes.ts` per the Interfaces block.
- [ ] **Step 12: Run test to verify it passes.**
- [ ] **Step 13: Implement `createServer`** in `src/server.ts`: calls `loadEnv(process.env)` is NOT done here (env loading happens once in the entrypoint, not inside `createServer`, so tests can pass a fixed `AppEnv`) — `createServer(env, checks)` just builds the Express app and mounts `buildHealthRouter(checks)` at `/health`. Add a thin `src/index.ts` entrypoint (not listed above as it has no exported interface) that calls `loadEnv(process.env)`, builds the real Mongo/Redis ping `HealthCheck`s (e.g. `mongoose.connection.db.admin().ping()`, an `ioredis` client's `.ping()`), and calls `createServer(env, checks).listen(env.PORT)`.
- [ ] **Step 14: Verify manually** — with Mongo and Redis NOT running, start the api (`npm run dev --workspace=apps/api` or equivalent) and `curl localhost:4000/health`; expect 503 with `checks.mongo` / `checks.redis` as `"error"`. This is the one place in Phase 1 that exercises the real network path end to end before Task 7's Compose setup exists.
- [ ] **Step 15: Commit**

```bash
git add apps/api
git commit -m "feat: add api env validation and deep health check"
```

---

### Task 5: apps/api — worker entrypoint (separate process)

**Files:**
- Create: `apps/api/src/jobs/worker.ts`, `apps/api/src/jobs/worker.test.ts`, `apps/api/src/worker.ts`

**Interfaces:**
- Consumes: `loadEnv` and `AppEnv` from Task 4.
- Produces: `createWorker(env: AppEnv): Worker` in `src/jobs/worker.ts`, built on BullMQ, listening on a placeholder queue named `"phase1-noop"` (real queues/processors arrive in Phase 4). Later phases replace the queue name and processor, not the factory's signature.

- [ ] **Step 1: Write the failing test** in `src/jobs/worker.test.ts`, mocking `bullmq`'s `Worker` constructor so no real Redis connection is attempted:

```ts
vi.mock("bullmq", () => ({ Worker: vi.fn() }));

test("createWorker constructs a BullMQ Worker for the phase1-noop queue", () => {
  createWorker(testEnv);
  expect(Worker).toHaveBeenCalledWith("phase1-noop", expect.any(Function), expect.objectContaining({
    connection: expect.objectContaining({ /* parsed from testEnv.REDIS_URL */ }),
  }));
});
```

- [ ] **Step 2: Run test to verify it fails.**
- [ ] **Step 3: Implement `createWorker`** per the Interfaces block; the processor function for `"phase1-noop"` just resolves immediately (no real job logic until Phase 4).
- [ ] **Step 4: Run test to verify it passes.**
- [ ] **Step 5: Write `src/worker.ts`** (thin entrypoint, no exported interface): `const worker = createWorker(loadEnv(process.env)); process.on("SIGTERM", () => worker.close());`
- [ ] **Step 6: Verify manually** — with Redis running (even standalone, ahead of Task 7's full Compose), run `node` against the built `worker.ts` (or `tsx apps/api/src/worker.ts`) and confirm it starts without throwing and logs readiness; stop it with Ctrl+C and confirm no hung process.
- [ ] **Step 7: Commit**

```bash
git add apps/api/src/jobs apps/api/src/worker.ts
git commit -m "feat: add standalone BullMQ worker entrypoint"
```

---

### Task 6: services/ai — FastAPI scaffold, env validation, deep health check

**Files:**
- Create: `services/ai/pyproject.toml`, `services/ai/app/__init__.py`, `services/ai/app/core/config.py`, `services/ai/app/core/config_test.py`, `services/ai/app/api/health.py`, `services/ai/app/api/health_test.py`, `services/ai/app/main.py`

**Interfaces:**
- Produces:
  - `class Settings(BaseSettings)` and `get_settings() -> Settings` in `app/core/config.py`, fields `qdrant_url: str`, `internal_service_secret: str`, `openai_api_key: str`, `openai_chat_model: str`, `openai_embedding_model: str` — pydantic raises `ValidationError` when a required field is missing; `get_settings` is cached (`functools.lru_cache`) so it reads the environment once per process.
  - `get_qdrant_client()` dependency and `router: APIRouter` with `GET /health` in `app/api/health.py` — pings Qdrant (e.g. its collections-list endpoint) within a short timeout; returns `{"status": "ok"}` (200) or `{"status": "degraded", "checks": {"qdrant": "error"}}` (503).
  - `app: FastAPI` in `app/main.py`, including `health.router`.

- [ ] **Step 1: Write the failing test** in `app/core/config_test.py`:

```python
def test_get_settings_raises_when_required_var_missing(monkeypatch):
    monkeypatch.delenv("QDRANT_URL", raising=False)
    get_settings.cache_clear()
    with pytest.raises(ValidationError):
        get_settings()

def test_get_settings_reads_required_vars(monkeypatch):
    monkeypatch.setenv("QDRANT_URL", "http://localhost:6333")
    monkeypatch.setenv("INTERNAL_SERVICE_SECRET", "c")
    monkeypatch.setenv("OPENAI_API_KEY", "k")
    monkeypatch.setenv("OPENAI_CHAT_MODEL", "gpt-x")
    monkeypatch.setenv("OPENAI_EMBEDDING_MODEL", "embed-x")
    get_settings.cache_clear()
    assert get_settings().qdrant_url == "http://localhost:6333"
```

- [ ] **Step 2: Run test to verify it fails** — `pytest services/ai/app/core/config_test.py`; expect FAIL (`config.py` doesn't exist).
- [ ] **Step 3: Implement `Settings`/`get_settings`** per the Interfaces block using `pydantic-settings`.
- [ ] **Step 4: Run test to verify it passes.**
- [ ] **Step 5: Write the failing test** in `app/api/health_test.py`, overriding the `get_qdrant_client` dependency on a `TestClient`:

```python
def test_health_ok_when_qdrant_reachable(client_with_fake_qdrant_ok):
    res = client_with_fake_qdrant_ok.get("/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"

def test_health_degraded_when_qdrant_unreachable(client_with_fake_qdrant_down):
    res = client_with_fake_qdrant_down.get("/health")
    assert res.status_code == 503
    assert res.json()["status"] == "degraded"
```

(`client_with_fake_qdrant_ok`/`_down` are local pytest fixtures the implementer defines in the test file, each building a `TestClient(app)` with `app.dependency_overrides[get_qdrant_client]` set to a fake that succeeds or raises.)

- [ ] **Step 6: Run test to verify it fails.**
- [ ] **Step 7: Implement `get_qdrant_client` and the `/health` route** per the Interfaces block.
- [ ] **Step 8: Run test to verify it passes.**
- [ ] **Step 9: Write `app/main.py`** wiring `app = FastAPI()` and `app.include_router(health.router)`.
- [ ] **Step 10: Verify manually** — with Qdrant NOT running, `uvicorn app.main:app --port 8000` then `curl localhost:8000/health`; expect 503.
- [ ] **Step 11: Commit**

```bash
git add services/ai
git commit -m "feat: scaffold AI service with env validation and deep health check"
```

---

### Task 7: Docker Compose — wire all services together

**Files:**
- Create: `docker-compose.yml`

**Interfaces:**
- Consumes: `createServer`/entrypoints from Tasks 4–6 (api, worker, ai) and the Vite dev server from Task 3 (web); no new exported code interfaces — this task's deliverable is infrastructure, verified by the steps below rather than a unit test.

- [ ] **Step 1: Write `docker-compose.yml`** with these services:
  - `mongo`: official `mongo:7` image, started with `--replSet rs0`, healthcheck runs `mongosh --eval "db.adminCommand('ping')"`.
  - `mongo-init`: same image, `depends_on: mongo (service_healthy)`, `restart: "no"`, command runs `mongosh --host mongo --eval "try { rs.status() } catch (e) { rs.initiate() }"` so re-running Compose doesn't re-initiate an already-initiated set.
  - `redis`: official `redis:7` image, healthcheck `redis-cli ping`.
  - `qdrant`: official `qdrant/qdrant` image pinned to a specific tag, healthcheck against its REST port.
  - `api`: `node:20` image, mounts the repo, `working_dir` at `apps/api`, command runs the dev script, `depends_on` mongo/redis as `service_healthy`, env from `.env`.
  - `worker`: same image/mount as `api` but running `src/worker.ts`'s dev script instead — a second service, not a `replicas` of `api` (ADR 0006: separate process).
  - `ai`: `python:3.11` image, mounts `services/ai`, command runs `uvicorn app.main:app --host 0.0.0.0 --reload`, `depends_on` qdrant as `service_healthy`.
  - `web`: `node:20` image, mounts `apps/web`, command runs the Vite dev server bound to `0.0.0.0`.
- [ ] **Step 2: Verify — full stack boots.** `docker compose up -d --wait`; expect every service to report healthy (Compose's own `--wait` exits non-zero if any healthcheck never passes).
- [ ] **Step 3: Verify — Mongo is really a working replica set,** not just reachable: `docker compose exec mongo mongosh --eval "rs.status().myState"`; expect `1` (PRIMARY).
- [ ] **Step 4: Verify — every health endpoint is actually healthy now that dependencies are up:** `curl localhost:4000/health` → 200 `{"status":"ok",...}`; `curl localhost:8000/health` → 200 `{"status":"ok",...}`.
- [ ] **Step 5: Verify — web serves.** `curl -sI localhost:5173` (or the configured Vite port) returns `200`.
- [ ] **Step 6: Commit**

```bash
git add docker-compose.yml
git commit -m "build: wire mongo, redis, qdrant, api, worker, ai, and web through compose"
```

---

### Task 8: CI workflow

**Files:**
- Create: `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: the root `lint`/`typecheck`/`test`/`build` scripts (Task 1) and `pytest`/`ruff` (or equivalent, implementer's call) for `services/ai`.

- [ ] **Step 1: Write `.github/workflows/ci.yml`** with a job that: checks out the repo, sets up Node 20 and Python 3.11, runs `npm ci`, then `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` (all fanning out across workspaces per Task 1's scripts), and separately installs and runs the Python service's lint/test commands for `services/ai`. No service containers are declared — per this plan's Review Focus, every automated test is hermetic and needs no real Mongo/Redis/Qdrant.
- [ ] **Step 2: Verify locally first** — run the exact same commands the workflow runs (`npm ci && npm run lint && npm run typecheck && npm run test && npm run build`, plus the Python equivalents) in a clean checkout; all must pass before trusting CI to catch anything.
- [ ] **Step 3: Verify in CI** — push the branch and confirm the workflow run is green (this is the plan's acceptance of Phase 1: "all services start locally and pass health checks" plus CI enforcing lint/typecheck/test/build per `plan.md` §13 quality gates).
- [ ] **Step 4: Commit**

```bash
git add .github/workflows/ci.yml
git commit -m "ci: add lint, typecheck, test, and build workflow"
```

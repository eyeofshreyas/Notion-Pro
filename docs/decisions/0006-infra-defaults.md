# ADR 0006: Infra defaults for Phase 1

## Context
A builder-check pass on the Phase 0 docs surfaced four Phase 1 scaffolding details that `plan.md` and ADRs 0001-0005 left unpinned, each cheap to decide now and expensive to redo once containers/CI exist.

## Decisions

**MongoDB runs as a single-node replica set, even in dev Compose.** `plan.md`'s data model (workspace cascade-delete, conversation+message writes) needs multi-document transactions, which plain standalone MongoDB cannot do. A standalone container would need to be reconfigured later; starting as a single-node replica set costs nothing now.

**Health checks are deep, not shallow.** `/health` on Express and FastAPI confirms the process is up *and* that it can reach MongoDB/Redis/Qdrant (FastAPI) within a short timeout. "All services pass health checks" (Phase 1 deliverable) means this, and Compose `healthcheck`/`depends_on` and CI both assert on it. Phase 9 readiness probes reuse the same contract.

**The BullMQ worker is a separate process from the Express API**, sharing the `apps/api` codebase but with its own entrypoint (`src/worker.ts` vs `src/server.ts`) and its own Compose service/container built from the same image. Keeps the API responsive under load without worker work stealing its event loop, and matches "background processing must be asynchronous" (`plan.md` §10) at the process level, not just the request level.

**Pinned baseline versions:** Node 20 LTS, Python 3.11, MongoDB 7, Redis 7, Qdrant latest stable image pinned by tag (not `:latest`) at the time Phase 1 is built. Recorded in each Dockerfile/CI config, not hard-coded assumptions.

## Consequences
- Compose for local dev needs a one-time replica-set initiation step (`rs.initiate()`) on first boot of the Mongo container.
- Two Docker services run from the `apps/api` image (`api`, `worker`) instead of one.
- Version bumps later are deliberate, reviewed changes to pinned tags, not implicit `:latest` drift.

## Amendment: Node baseline moved to 22

Real CI (GitHub Actions, pinned to Node 20) failed on `apps/web`'s test job right after Phase 1 merged, even though every local verification during implementation passed — the local sandbox ran Node 26 throughout, which silently masked the gap. Root cause, confirmed in `package-lock.json`: `undici@8.14.1`, pulled in transitively by the vite/vitest toolchain, declares `"engines": {"node": ">=22.19.0"}` and simply does not run on Node 20. The same drift was already visible in `eslint@10`'s own engines field (`^20.19.0 || ^22.13.0 || >=24`) during the Phase 1 final review, and Node 20 LTS's support window is also close to ending around this time — this isn't one package being unusual, it's the toolchain as a whole moving past Node 20.

**Decision:** move the Node baseline from 20 LTS to 22 LTS, everywhere Node 20 was pinned: `docker-compose.yml`'s `node:20` images, `.github/workflows/ci.yml`'s `node-version`, and `apps/api/package.json`'s `engines.node`. Python 3.11, MongoDB 7, Redis 7, and Qdrant's pinned tag are unaffected and unchanged.

**Consequences:**
- Real CI (not just local sandbox runs) is now the thing that has to pass before merging — this gap shouldn't recur silently as long as CI actually blocks merges going forward.
- Any future Node-version-pinned assumption (Dockerfiles in Phase 9, etc.) should target 22, not 20.

# ADR 0001: Monorepo tooling

## Context
`plan.md` §15 lays out an `apps/`, `services/`, `packages/` structure but does not pin a workspace tool. The repo has three runtimes (React, Node/Express, Python/FastAPI) plus a shared TypeScript types package, so *something* needs to link `packages/shared-types` into both `apps/web` and `apps/api` without publishing it.

## Decision
Use **npm workspaces** (root `package.json` with a `workspaces` field covering `apps/*` and `packages/*`). The Python service is not part of the npm workspace; it keeps its own `pyproject.toml`/`requirements.txt` under `services/ai`.

No Turborepo/Nx. There are only two JS/TS packages consuming the shared types right now — a task runner earns its keep once there are real cross-package build-caching problems, not before.

## Consequences
- One lockfile (`package-lock.json`) at the repo root.
- `packages/shared-types` is imported via workspace protocol, no publishing step.
- If build times become painful later, Turborepo is an additive change, not a rewrite.

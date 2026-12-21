# Architecture overview

Refines `plan.md` §6 with the tooling decisions from `docs/decisions/`. This is the diagram to build Phase 1 against.

## Components

```text
┌─────────────────┐
│ React + Vite     │  apps/web  (TypeScript, Tailwind, shadcn/ui, Redux Toolkit/RTK Query)
└────────┬─────────┘
         │ HTTPS (Bearer access token; httpOnly refresh cookie only on /auth/*)
         ▼
┌──────────────────────────────────────────────┐
│ Express API — apps/api                        │  public boundary, owns authZ
│  modules/{auth,users,workspaces,notes,         │
│           documents,conversations,search}      │
└──┬──────────┬───────────────┬──────────────┬──┘
   │          │               │              │
   ▼          ▼               ▼              ▼
MongoDB   StorageAdapter   BullMQ queue   (reads) Qdrant
(app data) (local → S3)    on Redis       via AI service only
                               │
                               ▼
              Node worker (apps/api, src/worker.ts entrypoint,
              separate container from the API — see ADR 0006)
                               │ internal, signed service-to-service call
                               ▼
                 FastAPI AI service — services/ai
                  (private network only, not internet-facing)
                  extraction → normalize/chunk → embeddings (OpenAI)
                               │
                               ▼
                          Qdrant (vectors + ownership metadata)
```

## Request flow: a question

1. Browser sends `POST /api/v1/conversations/:id/messages` with Bearer token.
2. Express verifies the token, loads the conversation, and checks the caller owns it and the requested scope (workspace/collection/source IDs) before anything else happens.
3. Express calls the FastAPI service over the internal network with the **verified** user/workspace/source IDs and an `INTERNAL_SERVICE_SECRET` — the AI service does not independently re-derive or trust any ID from the original request.
4. FastAPI embeds the query, searches Qdrant with a server-generated `owner_id`/`workspace_id` filter (defense in depth even though Express already scoped it), assembles chunks, calls the LLM, and returns an answer plus the chunk records used.
5. Express persists the assistant message with citations built from the real chunk records (never from free-form model text) and returns it to the browser.

## Request flow: a document upload

1. Browser `POST`s the file; Express validates type/size/signature, writes it via `StorageAdapter`, creates a `Document` record (`status: queued`) and a `ProcessingJob`, enqueues the job, and responds immediately.
2. The Node worker picks up the job and calls FastAPI's extraction endpoint for that document.
3. FastAPI extracts text, chunks it, embeds the chunks, and upserts vectors into Qdrant keyed by a stable `(sourceId, chunkIndex)` point ID, so retries overwrite instead of duplicating.
4. The worker marks the document `completed` or `failed` (with a stored, user-safe error) only after every step succeeds; the UI polls or subscribes to status.

## Why FastAPI stays internal

Express is the only service that terminates user sessions. FastAPI trusts nothing from the public internet — it is reachable only from the Express worker, over the internal service network, authenticated with `INTERNAL_SERVICE_SECRET`. This is what makes the "never trust a client-supplied ownership ID" rule (`plan.md` §6, §11) actually enforceable: there is only one place IDs get verified against a real session.

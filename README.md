# Notion Pro

An AI-powered personal knowledge management workspace: Notion-style notes, a document library with async ingestion, and (in progress) semantic search and a RAG chat assistant over everything you've written or uploaded.

The product goal: one workspace instead of separate note-taking and chatbot apps, where AI answers are always grounded in — and cite — your own notes and documents.

---

## Features

**Shipped**

- **Authentication** — register/login/logout, Argon2id password hashing, short-lived JWT access tokens, rotating refresh tokens with family-wide reuse detection, double-submit CSRF protection, rate limiting on auth endpoints.
- **Workspaces** — per-user workspaces, each one fully isolated at the database query level (a non-owner gets a 404, never a 403 or leaked existence).
- **Notes** — nested pages, a TipTap rich-text editor (headings, lists, links, images, tables, markdown shortcuts), debounced autosave with visible save-state and conflict detection, tags, favorites, archive, and trash.
- **Document library** — upload PDF/DOCX/TXT, validated by size, MIME type, and file-signature (magic bytes); private local storage with generated opaque keys; background ingestion that extracts text, chunks it, embeds it, and indexes it into a vector database; live status (`queued` → `processing` → `completed`/`failed`) with polling in the UI; authenticated download, delete, and reprocess.

**In progress**

- Unified semantic + keyword search across notes and documents.
- A RAG-based AI chat assistant with source citations.
- AI note/document tools (summaries, flashcards, question generation).

---

## Technologies used

| Layer | Technology |
|---|---|
| Frontend | React + Vite + TypeScript, Tailwind CSS, Redux Toolkit + RTK Query |
| Rich-text editor | TipTap (ProseMirror) |
| Backend API | Node.js + Express + TypeScript |
| Database | MongoDB + Mongoose |
| Background jobs | Redis + BullMQ |
| AI / ingestion service | Python + FastAPI |
| Document extraction | PyMuPDF (PDF), python-docx (DOCX) |
| Embeddings | OpenAI embeddings API |
| Vector database | Qdrant |
| Testing | Vitest + Supertest (Node), pytest (Python) |
| Local dev / deployment | Docker Compose |

---

## Architecture

Three services, each with a single responsibility:

```
                         USER
                           |
                           v
                  REACT + VITE (web)
                           |
                    HTTPS / REST
                           |
                           v
              NODE + EXPRESS API (api)  ← public boundary, owns auth/authorization
               /          |          \
              v           v           v
          MongoDB   Private file   enqueue ingest job
                     storage              |
                                          v
                                   Redis / BullMQ
                                          |
                                          v
                              NODE WORKER (worker)
                                          |
                           authenticated internal call
                           (X-Internal-Secret header)
                                          |
                                          v
                         PYTHON / FASTAPI AI SERVICE (ai)
                                          |
                        extract → chunk → embed → upsert
                                          |
                                          v
                                  QDRANT (vectors)
```

- **`api`** is the only public-facing, authenticated boundary. It never trusts a client-supplied owner/workspace ID — every query is scoped server-side.
- **`worker`** dequeues ingestion jobs and is the only thing that talks to the AI service. It classifies failures as terminal (a `422` — bad content, don't retry) vs. transient (everything else — retry with backoff), and never writes a result back for a document that was deleted mid-flight.
- **`ai`** is internal-only, authenticated by a shared secret header, and never touches Mongo or the filesystem directly — it receives file bytes over HTTP and returns structured results.
- Document uploads are capped, MIME- and signature-checked; ingestion is idempotent (re-processing a document deletes its old vectors before writing new ones, keyed by a deterministic UUID so retries never duplicate data).

---

## Setup and installation

Requirements: Node 22, Docker + Docker Compose, an OpenAI API key (only needed for document embedding — everything else works without one).

```bash
git clone https://github.com/eyeofshreyas/Notion-Pro.git
cd Notion-Pro
npm install
cp .env.example .env
```

Edit `.env` and set at least:
- `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `INTERNAL_SERVICE_SECRET` — any random strings for local dev.
- `OPENAI_API_KEY` — only required if you want uploaded documents to actually finish processing (`completed`). Without it, uploads still work but documents end up `failed` with a clear "AI provider not configured" message instead of silently hanging.

## Running the application

```bash
docker compose up -d --wait
```

This starts MongoDB, Redis, Qdrant, the API, the background worker, the AI service, and the web frontend. `api`, `worker`, and `web` bind-mount the repo and run against the `node_modules` installed by `npm install` above — that step has to happen first. `ai` is the exception: it installs its own Python dependencies inside its container automatically on startup (first boot takes a little longer).

Once everything reports healthy:

```bash
curl localhost:4000/health          # api
curl localhost:8000/health          # ai (loopback-only, not reachable from the LAN)
curl localhost:6333/collections     # qdrant
docker compose exec redis redis-cli ping   # redis
```

Open the app at **http://localhost:5173**, register an account, create a workspace, and start writing notes or uploading documents.

To stop everything: `docker compose down` (add `-v` to also wipe the database/vector volumes).

---

## Screenshots

| Login | Workspaces |
|---|---|
| ![Login screen](docs/screenshots/login.jpg) | ![Workspaces list](docs/screenshots/workspaces.jpg) |

| Notes editor | Document library |
|---|---|
| ![Notes editor](docs/screenshots/notes-editor.jpg) | ![Document library](docs/screenshots/documents.jpg) |

The document library screenshot shows a real upload that went through the full pipeline — extraction, chunking, embedding, and indexing into Qdrant — ending at `completed`.

---

## AI development experience

This project was built end-to-end with **Claude Code**, Anthropic's agentic CLI, using a structured subagent-driven workflow rather than a single long chat: for each phase, a plan was written first (data model, API shape, security constraints, task breakdown), then each task in that plan was implemented by a fresh subagent, independently reviewed by another subagent against the plan's requirements, and any findings were fixed and re-reviewed before moving to the next task. Each phase closed with a whole-branch review looking for integration bugs no single task's diff could reveal, before merging.

That process caught real bugs before they shipped, not just style nits — for example, the whole-branch review for the document-ingestion phase spun up a real Qdrant container (rather than trusting the test suite's mocks) and found that the vector point-ID format being used was rejected by Qdrant's actual API, which would have made every single document upload silently fail in production.

**Specific tasks Claude Code was used for:**

1. **Designing and writing the full implementation plan for the document-library phase** — the Mongo schema, the async BullMQ job pipeline, the FastAPI ingestion contract, and the exact security constraints (file-signature validation, IDOR-safe routes, internal-service authentication) — before any code was written.
2. **Implementing the async ingestion pipeline across two languages** — a Node/BullMQ worker that calls an internal, authenticated Python/FastAPI endpoint, which extracts text (PDF/DOCX/TXT), chunks it, embeds it via OpenAI, and upserts it into Qdrant with idempotent, deterministic point IDs.
3. **Running an independent whole-branch code review** that caught a production-breaking bug the entire test suite had missed: Qdrant point IDs in the format the code used (`documentId:chunkIndex`) are rejected by Qdrant's real API (which only accepts integers or UUIDs) — every upload would have failed silently. The review verified this against a live Qdrant container, and the fix (deriving a UUIDv5 from the same string) was implemented and re-verified the same way.
4. **End-to-end manual testing of the running application** — after merging, Claude Code brought up the full Docker Compose stack, drove the API directly, and found an unrelated real bug: an unset `OPENAI_API_KEY` produced a cryptic low-level network error instead of a clear configuration message. It was fixed, tested against the live stack before and after, and re-verified by re-running the entire upload → process → download → delete flow with a real API key.
5. **Browser-driven UI verification and screenshot capture** — logging into the running app, creating a workspace and a note, uploading a document, and capturing the screenshots used in this README, to confirm the frontend actually works end-to-end rather than relying on unit tests alone.

**CodeZero AI IDE** (a VS Code extension) was also used for one small, isolated task: replacing the document library's plain "Loading…" text with a proper loading-skeleton UI (`apps/web/src/features/documents/DocumentsPage.tsx`).

It was also used, on separate branches not yet merged into this one, for: drafting the testing strategy doc (`docs/operations/testing-plan.md`) on `code0/testing-plan`, and fixing an orphaned-vector race in cascade delete/note ingest plus adding a missing rate limiter to document delete on `fix/cascade-delete-vector-leak`.

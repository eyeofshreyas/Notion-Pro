# Security review — 2026-12-27

Phase 8, Task 11. Walks plan.md §11's checklist against the implementation as
of `feat/phase-8-hardening` (after Tasks 1-10), plus dependency audits. No
code changes came out of this pass — everything below is either
confirmed-as-is or a documented known gap.

## How to re-run this

```bash
# Dependency audits
npm audit
npm audit --workspace=apps/api
npm audit --workspace=apps/web

cd services/ai
python3 -m venv /tmp/ai-audit-venv   # isolated venv — see note below
/tmp/ai-audit-venv/bin/pip install -e ".[dev]" pip-audit
/tmp/ai-audit-venv/bin/pip-audit
```

**Don't run `pip-audit` against whatever `pip`/`python3` resolves to on a dev
machine with Anaconda or another big global environment on `PATH`.** It will
audit every package in that environment (torch, conda, tornado, twisted,
...), not this project's dependencies, and buries the real signal under
hundreds of irrelevant findings. Use a throwaway venv built from
`services/ai/pyproject.toml` instead, as above.

## Step 1 — Dependency audits

### `npm audit` (root)

```
found 0 vulnerabilities
```

### `npm audit --workspace=apps/api`

```
found 0 vulnerabilities
```

### `npm audit --workspace=apps/web`

```
found 0 vulnerabilities
```

### `pip-audit` (services/ai, isolated venv from `pyproject.toml`)

```
No known vulnerabilities found
Name       Skip Reason
---------- -------------------------------------------------------------------------
ai-service Dependency not found on PyPI and could not be audited: ai-service (0.1.0)
```

The one "skip" is the local editable package itself (`services/ai` installed
as `ai-service`, not a real PyPI package) — expected, not a gap.

**Result: all four audits clean.** No fixes needed, so Step 4 (re-running
test suites) doesn't apply this pass.

## Step 2 — plan.md §11 checklist walk

### Authentication and authorization

| Item | Status |
|---|---|
| Hash passwords with Argon2id or bcrypt | **Confirmed.** `apps/api/src/modules/auth/auth.service.ts` uses `argon2` (argon2id). |
| Secure, HTTP-only, same-site cookies for refresh sessions | **Confirmed.** `auth.routes.ts`'s `setRefreshCookie` sets `httpOnly: true, secure: true, sameSite: 'strict'`, scoped to `path: '/api/v1/auth'`. |
| Rotate refresh tokens and support revocation | **Confirmed.** `refresh()` atomically claims-and-rotates the current session (`findOneAndUpdate` on `revoked: false`), and reuse of an already-rotated token revokes the whole session family (`SessionReuseError` path). `logout` and account deletion revoke sessions explicitly. |
| Enforce authorization on every resource access | **Confirmed.** Every router mounts `requireAuth()` (bearer access token, verified via `verifyAccessToken`); every service function takes `ownerId` and scopes its Mongo query to it (`{ _id, ownerId }` / `{ ownerId, workspaceId }` throughout `workspace.service.ts`, `note.service.ts`, `document.service.ts`, `ai-tools.service.ts`, `conversation.service.ts`). |
| Prevent IDOR / don't trust client-provided ownership identifiers | **Confirmed.** `ownerId` always comes from `req.userId` (set by `requireAuth()` from the verified JWT), never from the request body or params. Zod schemas for create/update bodies are `.strict()` and never include an `ownerId`/`userId` field, so there's no mass-assignment path to override it either. Also confirmed by reading the call sites: `workspace.service.ts:192-195`'s `deleteWorkspace` still throws `WorkspaceNotEmptyError` (409) when `noteCount > 0` — a workspace with notes can't be deleted through the public `DELETE /workspaces/:id` route. The not-empty guard is only bypassed by `forceDeleteWorkspace` (`workspace.service.ts:196` onward), whose own comment states it's "never routed to from a direct 'delete this workspace' request"; its sole caller is `auth.service.ts:216`, reached only via account deletion (`DELETE /api/v1/auth/me`), not the workspace-deletion route. |
| Validate workspace and parent-page membership on every create/move operation | **Confirmed.** `note.service.ts`'s `createNote`/`updateNote` validate `workspaceId` ownership via `getWorkspace(ownerId, workspaceId)` and `parentId` via `InvalidParentError` when the parent doesn't resolve under the same owner/workspace. |

### File security

| Item | Status |
|---|---|
| Allowlist file types, validate signatures | **Confirmed.** `document.upload-validation.ts`'s `SUPPORTED_MIME_TYPES` allowlist (PDF/DOCX/plain text) plus magic-byte checks (`%PDF`, PK zip header, null-byte heuristic for text) catch a mislabeled upload; `multer`'s `fileFilter` rejects anything off the allowlist before it's even buffered. |
| Enforce file-size and request limits | **Confirmed.** `multer` limits (`fileSize: MAX_UPLOAD_SIZE_BYTES`, `files: 1, fields: 2, fieldSize: 4096, fieldNameSize: 100, fieldNestingDepth: 0`) bound both the file and the surrounding multipart body, not just the file bytes. |
| Generate storage keys; don't trust user-supplied filenames as paths | **Confirmed.** `LocalFileStorage.put()` always generates a `randomUUID()`-based key; the original filename is kept only as metadata and only ever used for the `Content-Disposition` response header (sanitized by `contentDispositionFor`), never as a path component. `validateStorageKey()` additionally rejects any key containing `/`, `\`, or `..` before touching the filesystem. |
| Store private files outside the public web root | **Confirmed.** `STORAGE_LOCAL_DIR` is never mounted via `express.static` or any other route — `server.ts` has no static file serving at all. Downloads go through `GET /documents/:id/download`, which requires auth and ownership. |
| Scan uploads where an available scanning service is configured | **Known gap, deferred.** No antivirus/malware scanning integration exists or is configured for this project (no ClamAV, no cloud scanning API). Acceptable for the current scope — not a regression introduced by this phase, and plan.md's phrasing ("where an available scanning service is configured") makes this conditional, not mandatory. |
| Protect downloads with authorization and short-lived signed URLs where applicable | **Partially confirmed.** Downloads are authorization-checked (`requireAuth()` + ownership check in `getDocumentFile`). There's no signed-URL scheme — files are streamed directly through the authenticated API route rather than via a separate pre-signed link. This is a deliberate architecture choice (local disk storage, no object-store/CDN in front of it), not an oversight; revisit if uploads ever move to S3/GCS-style storage. |
| Prevent path traversal and unsafe archive extraction | **Confirmed.** Path traversal: see storage-key generation/validation above. Archive extraction: DOCX files are zip archives, parsed in-memory by `python-docx` (never extracted to disk, so zip-slip doesn't apply). `services/ai/app/document_processing/extraction.py`'s `_check_docx_zip_bounds` additionally guards against zip-bomb-style DOCX uploads before `python-docx` ever touches them: it caps entry count, rejects unsupported compression types, and streams each entry through fixed-size chunks to measure *real* decompressed bytes (not the attacker-controlled declared `ZipInfo.file_size`) against a hard limit. |

### API and application security

| Item | Status |
|---|---|
| Configure CORS narrowly | **Confirmed.** `server.ts`: `cors({ origin: env.WEB_ORIGIN, credentials: true })` — a single configured origin, not a wildcard, with credentials enabled only for that origin. |
| Use Helmet and secure headers | **Confirmed.** `app.use(helmet())` is the first middleware registered in `server.ts`. |
| Rate-limit sensitive endpoints | **Confirmed.** `apps/api/src/middleware/rateLimit.ts` defines per-concern limiters, all per-IP/15-min: `authRateLimiter` (10, register/login), `refreshRateLimiter` (60, refresh), `uploadRateLimiter` (20, document upload), `searchRateLimiter` (60, search), `chatRateLimiter` (20, chat messages), `aiToolsRateLimiter` (20, summary/flashcard/quiz/concept-list generation), and `destructiveActionRateLimiter` (10, added in Task 2/4). The last one is applied to both `DELETE /api/v1/workspaces/:id` (`workspace.routes.ts`) and `DELETE /api/v1/auth/me` (`auth.routes.ts`), confirming they share the same 10-req/15-min budget as `authRateLimiter`, as the phase plan specifies. |
| Validate and sanitize input | **Confirmed.** Every route with a body/query validates it through a `.strict()` Zod schema before it reaches a service function; `.strict()` specifically rejects unknown keys (blocking both mass assignment and NoSQL-operator-shaped payloads like `{ email: { $gt: "" } }`) rather than silently stripping them. |
| Protect against XSS, CSRF, injection, mass assignment | **Confirmed, with design notes:**<br>— **CSRF**: only the two cookie-authenticated routes (`/auth/refresh`, `/auth/logout`) need protection, since every other route authenticates via a bearer `Authorization` header that a cross-site form/script can't attach. Both are gated by `requireCsrfHeader()` — a double-submit check comparing the `__Host-csrf_token` cookie (non-`httpOnly`, `secure`, `sameSite: strict`, `path: /`) against an `X-CSRF-Token` header, using `timingSafeEqual`. The `__Host-` prefix additionally enforces `secure` + no `Domain` attribute + `path: /` at the browser level, so the cookie can't be set by a subdomain or over plain HTTP.<br>— **XSS**: the frontend editor (TipTap/ProseMirror) renders note content from its own structured JSON document model, not raw HTML — no `dangerouslySetInnerHTML`/`innerHTML` usage found anywhere in `apps/web/src`. The access token is held in Redux state (confirmed no `localStorage`/`sessionStorage` use for it), limiting the blast radius of a theoretical XSS to the current page's memory rather than a persisted, exfiltratable token.<br>— **Injection**: see "validate and sanitize input" above; all Mongo access goes through Mongoose with typed queries built from validated fields, no raw query construction from user input.<br>— **Mass assignment**: see IDOR row above — `.strict()` schemas never carry an ownership field. |
| Avoid logging passwords, tokens, document contents, or sensitive prompts by default | **Confirmed.** `apps/api/src/lib/logger.ts`'s `redact.paths` covers `req.headers.cookie`, `req.headers.authorization`, `req.headers["x-csrf-token"]`, `res.headers["set-cookie"]`, and bare + one-level-wildcard forms of `password`, `currentPassword`, `passwordHash`, `token`, `accessToken`, `refreshToken`. Checked every `logger.*`/`req.log.*` call site in `apps/api/src` (none in test files): none logs a raw request body, note/document content, or an unredacted error object — the error handler and job handlers all project errors down to `{ name, message }` first. The AI service's `app/core/logging.py` JSON formatter only ever logs `record.getMessage()` plus exception info from explicit `logger.warning`/`logger.error` calls in `extraction.py`, `parsing.py`, `answer.py`, `openai_chat.py`, `openai_provider.py` — none of those pass request bodies, prompts, or document text; there's no HTTP access-log middleware in the AI service logging headers/bodies at all (Task 7 added structured log *formatting*, not request logging), so there's no secret-bearing header surface to redact there in the first place. |
| Keep `.env` out of version control; provide `.env.example` | **Confirmed.** `git ls-files` shows no `.env` tracked anywhere in the repo; root `.gitignore` excludes `.env`/`.env.*.local` while explicitly keeping `.env.example`. `.env.example` exists at the repo root. |
| Least-privilege database and service credentials | **Known gap (out of scope for this phase), reason deferred.** Docker Compose / local dev config uses default/root-equivalent credentials for Mongo, Redis, and Qdrant (no scoped roles). This is standard for a local dev/demo stack and there's no managed-cloud deployment yet (Phase 9) where a least-privilege IAM/DB-role setup would actually apply — tracked as a Phase 9 deployment concern, not fixed here. |

### AI-specific security

| Item | Status |
|---|---|
| Treat retrieved content as untrusted | **Confirmed by design.** Retrieved chunks are passed to the LLM as grounding context in a clearly delimited role (system/context), never concatenated into a prompt that could be interpreted as an instruction from the retrieved text itself; `app/rag/answer.py` only extracts citations/passages, it doesn't execute or re-interpret retrieved content as commands. |
| Prevent cross-user retrieval | **Confirmed.** `app/vector_store/qdrant_store.py`'s search/delete functions always build their Qdrant filter with `owner_id` (and `workspace_id`) as a hard filter clause, sourced from the caller's verified identity end to end (API → AI service's internal routes, authenticated via `X-Internal-Secret`) — never from client-suppliable query params. |
| Restrict tool access; no destructive AI tools | **Confirmed.** The AI-tools module (`apps/api/src/modules/ai-tools`) only generates summaries, flashcards, quizzes, and concept lists from existing notes/documents — read-only with respect to user content. There's no AI-invoked delete/write-note/write-document tool anywhere in the codebase. |
| Apply token and cost limits | **Confirmed.** `chatRateLimiter` and `aiToolsRateLimiter` (20 req/15min/IP each) bound how often the expensive LLM-backed routes can be hit; `_MAX_RETRIEVED_CHUNKS` in `app/rag/answer.py` bounds how much retrieved context gets sent per request. There's no separate per-user token-budget accounting (e.g., a monthly token cap) — acceptable for this project's scope; flagged here as a known gap if usage-based billing/limits are ever needed. |
| Avoid sending unnecessary personal data to model providers | **Confirmed.** The chat/AI-tools request payloads sent to the AI service and onward to the LLM provider carry note/document text and the user's query — not account fields like email, password hash, or other PII beyond what's intrinsic to the content being summarized/discussed. |
| Make data retention/deletion behavior explicit | **Confirmed.** Tasks 1-4 of this phase made workspace/account deletion cascade through every owned resource (notes, documents + their files, vectors, conversations, messages, summaries/flashcards/quizzes/concept-lists) rather than leaving orphaned data behind. |
| Test prompt-injection attempts embedded in notes and files | **Known gap, deferred.** No automated test case feeds an adversarial "ignore previous instructions..." string through a note/document into the RAG pipeline and asserts the model doesn't act on it. The architectural mitigation (treating retrieved content as inert context, not instructions — see above) exists, but there's no regression test enforcing it. Recorded here as a gap rather than fixed in this pass: writing a real prompt-injection eval needs either a live LLM call (out of scope for a hardening-phase unit/integration test) or a mocked LLM fixture asserting the *prompt construction* never collapses the retrieved-content/instruction boundary — that's meaningfully new test infrastructure, not a one-line fix, so it's left as follow-up rather than scope-crept into this review task. |

## Step 3 — Summary

Every plan.md §11 item is either confirmed-as-is against the current
implementation, or recorded above as a known, reasoned gap. No item required
a code fix this pass — the four dependency audits (`npm audit` × 3,
`pip-audit`) all came back clean, and the manual checklist walk didn't turn
up an actual vulnerability, only the gaps listed above (file-scanning
integration, DB least-privilege for local dev, per-user token budgets, and a
prompt-injection regression test), all of which are either genuinely
out-of-scope for this project's current stage or deliberate architecture
trade-offs already called out in code comments elsewhere in the codebase.

## Step 4 — Test suites

Not applicable — no code changed in this pass, so there's nothing to
re-verify beyond the audits and checklist walk already captured above.

# Phase 2 — Authentication and Workspaces Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Users can register, log in, stay logged in across a rotating refresh token, log out, and create/list/rename/delete their own workspaces — with every endpoint enforcing that a user can only ever touch their own data.

**Architecture:** All new code lives in `apps/api` (two new modules: `auth`, `workspaces`) and `apps/web` (routing + Redux store + two feature areas). No changes to `services/ai`, the worker, or Docker Compose — Phase 2 is pure application logic on top of Phase 1's already-running Express/Mongo/web stack.

**Tech Stack:** `argon2` (password hashing), `jsonwebtoken` (access tokens), `cookie-parser`, `cors`, `helmet`, `express-rate-limit`, `mongoose` (already present), `mongodb-memory-server` (dev-only, integration tests) on the API side; `react-router-dom` and `@reduxjs/toolkit` + `react-redux` (RTK Query for server state) on the web side.

**Spec:** `plan.md` (§3 journeys A, §4.1-4.2, §7.1-7.2, §8 auth/workspace endpoints, §11 security, §14 Phase 2, §19 working rules) plus `docs/decisions/0002-ui-component-library.md`, `0004-auth-token-strategy.md`, `0007-visual-direction.md`, `0008-session-model.md`.

## Global Constraints

- Password hashing: Argon2id (`argon2` package, default options — it already defaults to argon2id).
- Access token: JWT, 15-minute expiry, returned in the response body only (never in a cookie), verified via `Authorization: Bearer <token>`.
- Refresh token: opaque random value, stored only as a SHA-256 hash in the `Session` collection (ADR 0008), set as an `httpOnly`, `secure`, `sameSite=strict` cookie scoped to path `/api/v1/auth/refresh`. Rotated on every use; reuse of an already-rotated token revokes every session sharing its `familyId`.
- CSRF: a double-submit token, set as a readable (non-`httpOnly`) cookie at login and checked against an `X-CSRF-Token` header, required only on `/api/v1/auth/refresh` and `/api/v1/auth/logout` (the only two endpoints a browser's ambient refresh-cookie could hit cross-site). No CSRF check on Bearer-token-authenticated routes — they aren't cookie-authenticated.
- Every route under `/api/v1` except `/health`, `/auth/register`, `/auth/login`, `/auth/refresh` requires a valid access token.
- No endpoint ever trusts a client-supplied `userId`/`ownerId`/`workspaceId` for authorization — the authenticated session's own user ID, read server-side, is the only source of identity.
- Rate limits on `/api/v1/auth/*` (registration, login, refresh) — brute-force and credential-stuffing surface.
- CORS restricted to `env.WEB_ORIGIN` (already in `AppEnv` from Phase 1), credentials allowed (cookies must cross the browser/API origin boundary in dev).
- API responses use `ApiResponse<T>` from `@notion-pro/shared-types` (built in Phase 1 Task 2, unused until now).
- List endpoints are paginated (`plan.md` §8 convention) — applies to `GET /api/v1/workspaces`.
- Workspaces are single-owner only in this release — no membership/role collection (`plan.md` §19 rule 17, explicitly deferred).
- TypeScript everywhere; no AI, notes, or document code in this phase.
- This project's `CLAUDE.md` governs commit style and forbids Claude/Anthropic attribution.

## Review Focus

- A user supplying another user's real `workspaceId` in the URL (`GET/PATCH/DELETE /api/v1/workspaces/:id`) must get a 404 (not a 403 that confirms the ID exists, not a 500) — IDOR is the single most likely real-world attack against this phase's endpoints.
- Registering with an email that's already taken must fail with a clean 409/400, not a raw Mongo duplicate-key error leaking as a 500.
- An expired or tampered access token on a protected route must return a consistent 401 JSON body, not an uncaught JWT-library exception that crashes the request.
- A replayed (already-rotated) refresh token must revoke the entire session family, not just reject that one request and leave the family usable — this is the one case that's easy to implement as "reject" and silently skip the family-wide revoke.
- The CSRF check on `/auth/refresh`/`/auth/logout` must actually reject a request missing or mismatching the header, not just read it for logging — a CSRF check with no enforcing branch is a common half-implementation.

---

## File Structure

```text
apps/api/src/modules/auth/
  user.model.ts                 # Mongoose User schema
  session.model.ts              # Mongoose Session schema (ADR 0008)
  password.ts                   # hashPassword(), verifyPassword()
  password.test.ts
  tokens.ts                     # signAccessToken(), verifyAccessToken(), issueRefreshToken(), hashRefreshToken()
  tokens.test.ts
  csrf.ts                       # issueCsrfCookie(), requireCsrfHeader() middleware
  csrf.test.ts
  auth.service.ts                # register(), login(), refresh(), logout()
  auth.service.test.ts
  auth.middleware.ts             # requireAuth() — verifies Bearer token, attaches req.user
  auth.middleware.test.ts
  auth.routes.ts                 # wires the 5 endpoints
  auth.routes.test.ts

apps/api/src/modules/workspaces/
  workspace.model.ts
  workspace.service.ts           # createWorkspace(), listWorkspaces(), getWorkspace(), updateWorkspace(), deleteWorkspace() — every read/write takes the authenticated userId and scopes by it
  workspace.service.test.ts
  workspace.routes.ts
  workspace.routes.test.ts

apps/api/src/middleware/
  rateLimit.ts                   # authRateLimiter (shared config for the three auth endpoints that need it)

apps/api/src/server.ts           # MODIFY: mount cors/helmet/cookie-parser, auth router, workspaces router under /api/v1
apps/api/package.json            # MODIFY: add argon2, jsonwebtoken, cookie-parser, cors, express-rate-limit, helmet + their @types

apps/web/src/
  store/store.ts                 # configureStore
  store/authSlice.ts             # in-memory access token + current user, selectors
  services/apiClient.ts          # RTK Query baseQuery with silent-refresh-on-401 retry, CSRF header attach
  services/authApi.ts            # RTK Query endpoints: register, login, logout, getMe
  services/workspacesApi.ts      # RTK Query endpoints: list/create/update/delete workspace
  routes/ProtectedRoute.tsx       # redirects to /login if not authenticated
  features/auth/LoginPage.tsx
  features/auth/RegisterPage.tsx
  features/workspaces/WorkspacesPage.tsx   # list + create + rename + delete, minimal UI
  App.tsx                         # MODIFY: wire react-router routes (/, /login, /register, /workspaces)
  apps/web/package.json           # MODIFY: add react-router-dom, @reduxjs/toolkit, react-redux
```

---

### Task 1: User model, password hashing, Session model

**Files:**
- Create: `apps/api/src/modules/auth/user.model.ts`, `apps/api/src/modules/auth/session.model.ts`, `apps/api/src/modules/auth/password.ts`, `apps/api/src/modules/auth/password.test.ts`
- Modify: `apps/api/package.json` (add `argon2`, `mongoose` already present)

**Interfaces:**
- Produces: `hashPassword(plain: string): Promise<string>` and `verifyPassword(hash: string, plain: string): Promise<boolean>` in `password.ts` (thin wrapper over `argon2.hash`/`argon2.verify`, default options).
- Produces: a Mongoose model `User` (fields per `plan.md` §7.1: `name`, `email` unique+normalized-lowercase, `passwordHash`, `avatarUrl?`, timestamps) exported from `user.model.ts`.
- Produces: a Mongoose model `Session` (fields per ADR 0008: `userId`, `familyId`, `refreshTokenHash`, `revoked`, `userAgent?`, `ip?`, `expiresAt`, timestamps; indexes `{userId:1, familyId:1}` and a TTL index on `expiresAt`) exported from `session.model.ts`.

- [ ] **Step 1: Write the failing test** in `password.test.ts`:

```ts
test("verifyPassword returns true for the correct password and false for a wrong one", async () => {
  const hash = await hashPassword("correct horse battery staple");
  expect(await verifyPassword(hash, "correct horse battery staple")).toBe(true);
  expect(await verifyPassword(hash, "wrong password")).toBe(false);
});

test("hashPassword never returns the plaintext", async () => {
  const hash = await hashPassword("correct horse battery staple");
  expect(hash).not.toContain("correct horse battery staple");
});
```

- [ ] **Step 2: Run test to verify it fails** — `npm run test --workspace=apps/api`; expect FAIL (`password.ts` doesn't exist).
- [ ] **Step 3: Implement `password.ts`** using `argon2.hash`/`argon2.verify` (add `argon2` to `apps/api/package.json` dependencies first).
- [ ] **Step 4: Run test to verify it passes.**
- [ ] **Step 5: Implement `user.model.ts` and `session.model.ts`** per the Interfaces block. `email` gets a unique index; store it lowercased/trimmed at the schema level (a `set` transform or pre-save hook — implementer's call which).
- [ ] **Step 6: Verify** — `npx tsc --noEmit -p apps/api` passes (models compile; no runtime DB needed for this task).
- [ ] **Step 7: Commit**

```bash
git add apps/api/src/modules/auth/user.model.ts apps/api/src/modules/auth/session.model.ts apps/api/src/modules/auth/password.ts apps/api/src/modules/auth/password.test.ts apps/api/package.json
git commit -m "feat: add user/session models and password hashing"
```

---

### Task 2: Access and refresh token utilities

**Files:**
- Create: `apps/api/src/modules/auth/tokens.ts`, `apps/api/src/modules/auth/tokens.test.ts`
- Modify: `apps/api/package.json` (add `jsonwebtoken`, `@types/jsonwebtoken`)

**Interfaces:**
- Consumes: `AppEnv` from Phase 1's `apps/api/src/config/env.ts` (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` — the refresh secret isn't used for signing a JWT, but as an HMAC key so the raw refresh token isn't pure randomness an attacker could brute-force client-side if they ever saw a hash; implementer's call on exact construction, see Step 3).
- Produces:
  - `signAccessToken(payload: { sub: string }, secret: string): string` — a JWT with a 15-minute expiry, `sub` claim set to the user ID.
  - `verifyAccessToken(token: string, secret: string): { sub: string }` — throws on invalid/expired tokens (callers catch this, per Task 5's middleware).
  - `generateRefreshToken(): { raw: string; hash: string }` — `raw` is a cryptographically random value (e.g. `crypto.randomBytes(32).toString("hex")`) to set as the cookie; `hash` is its SHA-256 hex digest, the only thing ever persisted (per ADR 0008).
  - `hashRefreshToken(raw: string): string` — same hashing function `generateRefreshToken` uses internally, exposed so `refresh`/`logout` can hash an incoming cookie value to look up its `Session` row.

- [ ] **Step 1: Write the failing test** in `tokens.test.ts`:

```ts
test("signAccessToken produces a token verifyAccessToken can read back", () => {
  const token = signAccessToken({ sub: "user-123" }, "test-secret");
  expect(verifyAccessToken(token, "test-secret").sub).toBe("user-123");
});

test("verifyAccessToken throws on a token signed with a different secret", () => {
  const token = signAccessToken({ sub: "user-123" }, "test-secret");
  expect(() => verifyAccessToken(token, "wrong-secret")).toThrow();
});

test("generateRefreshToken's hash matches hashRefreshToken(raw)", () => {
  const { raw, hash } = generateRefreshToken();
  expect(hashRefreshToken(raw)).toBe(hash);
});
```

- [ ] **Step 2: Run test to verify it fails.**
- [ ] **Step 3: Implement `tokens.ts`** per the Interfaces block, using `jsonwebtoken` for the access token and Node's `crypto` for the refresh token/hash.
- [ ] **Step 4: Run test to verify it passes.**
- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/auth/tokens.ts apps/api/src/modules/auth/tokens.test.ts apps/api/package.json
git commit -m "feat: add access/refresh token utilities"
```

---

### Task 3: CSRF double-submit helper

**Files:**
- Create: `apps/api/src/modules/auth/csrf.ts`, `apps/api/src/modules/auth/csrf.test.ts`

**Interfaces:**
- Produces: `issueCsrfCookie(res: Response): string` — generates a random token, sets it as a readable (`httpOnly: false`), `secure`, `sameSite=strict` cookie named `csrf_token`, and returns the same raw value (callers don't need the return value today, but tests do, to assert what was set).
- Produces: `requireCsrfHeader(): RequestHandler` — Express middleware. Rejects with 403 (`ApiResponse` error envelope) if `req.cookies.csrf_token` is missing, or doesn't match `req.header("X-CSRF-Token")` exactly. Calls `next()` only on a match.

- [ ] **Step 1: Write the failing test** in `csrf.test.ts` (using `supertest` against a tiny Express app mounting `requireCsrfHeader()`):

```ts
test("rejects with 403 when the header is missing", async () => {
  const app = express().use(cookieParser()).get("/x", requireCsrfHeader(), (_req, res) => res.sendStatus(200));
  const res = await request(app).get("/x").set("Cookie", "csrf_token=abc123");
  expect(res.status).toBe(403);
});

test("rejects with 403 when the header doesn't match the cookie", async () => {
  const app = express().use(cookieParser()).get("/x", requireCsrfHeader(), (_req, res) => res.sendStatus(200));
  const res = await request(app).get("/x").set("Cookie", "csrf_token=abc123").set("X-CSRF-Token", "wrong");
  expect(res.status).toBe(403);
});

test("calls next() when the header matches the cookie", async () => {
  const app = express().use(cookieParser()).get("/x", requireCsrfHeader(), (_req, res) => res.sendStatus(200));
  const res = await request(app).get("/x").set("Cookie", "csrf_token=abc123").set("X-CSRF-Token", "abc123");
  expect(res.status).toBe(200);
});
```

- [ ] **Step 2: Run test to verify it fails.**
- [ ] **Step 3: Implement `csrf.ts`** per the Interfaces block (add `cookie-parser` + `@types/cookie-parser` to `apps/api/package.json` if not already present from a sibling task — check before adding a duplicate entry).
- [ ] **Step 4: Run test to verify it passes.**
- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/auth/csrf.ts apps/api/src/modules/auth/csrf.test.ts apps/api/package.json
git commit -m "feat: add CSRF double-submit cookie helper"
```

---

### Task 4: Auth service — register, login, refresh, logout

**Files:**
- Create: `apps/api/src/modules/auth/auth.service.ts`, `apps/api/src/modules/auth/auth.service.test.ts`

**Interfaces:**
- Consumes: `User`/`Session` models (Task 1), `hashPassword`/`verifyPassword` (Task 1), `signAccessToken`/`verifyAccessToken`/`generateRefreshToken`/`hashRefreshToken` (Task 2).
- Produces:
  - `register(input: { name: string; email: string; password: string }): Promise<{ user: UserDTO }>` — throws a typed `EmailTakenError` if the email already exists (service layer, not a raw Mongo error — the route layer in Task 6 maps this to a 409).
  - `login(input: { email: string; password: string }, meta: { userAgent?: string; ip?: string }): Promise<{ accessToken: string; refreshToken: string; user: UserDTO }>` — throws a typed `InvalidCredentialsError` on wrong email/password (deliberately the same error for "no such user" and "wrong password" — don't leak which one). Creates a new `Session` with a fresh `familyId`.
  - `refresh(rawRefreshToken: string, meta: { userAgent?: string; ip?: string }): Promise<{ accessToken: string; refreshToken: string }>` — looks up the session by `hashRefreshToken`. If it's revoked (replay), revoke every session with that `familyId` and throw `SessionReuseError`. If it's missing/expired, throw `InvalidSessionError`. Otherwise: revoke the matched session, insert a new one with the same `familyId`, return new tokens.
  - `logout(rawRefreshToken: string): Promise<void>` — revokes only the matching session (not the family). A no-op (not an error) if the token doesn't match any session — logout is idempotent.
  - `UserDTO` — `{ id: string; name: string; email: string; avatarUrl?: string }` (never includes `passwordHash`).

- [ ] **Step 1: Write the failing test** in `auth.service.test.ts` (using an in-memory MongoDB — check whether `apps/api` already has a test-Mongo setup from Phase 1; if not, this task adds `mongodb-memory-server` as a dev dependency, since real session/token logic needs a real-enough Mongo to test against, unlike Phase 1's pure-mock health checks):

```ts
test("register creates a user and rejects a duplicate email", async () => {
  await register({ name: "Ada", email: "ada@example.com", password: "s3cret-password" });
  await expect(register({ name: "Ada2", email: "ada@example.com", password: "other-password" }))
    .rejects.toThrow(EmailTakenError);
});

test("login rejects a wrong password with the same error as a nonexistent email", async () => {
  await register({ name: "Ada", email: "ada@example.com", password: "s3cret-password" });
  await expect(login({ email: "ada@example.com", password: "wrong" }, {})).rejects.toThrow(InvalidCredentialsError);
  await expect(login({ email: "nobody@example.com", password: "wrong" }, {})).rejects.toThrow(InvalidCredentialsError);
});

test("refresh rotates the session and reuse of the old token revokes the whole family", async () => {
  await register({ name: "Ada", email: "ada@example.com", password: "s3cret-password" });
  const { refreshToken: rt1 } = await login({ email: "ada@example.com", password: "s3cret-password" }, {});
  const { refreshToken: rt2 } = await refresh(rt1, {});
  // rt1 is now rotated out — using it again must be treated as a replay
  await expect(refresh(rt1, {})).rejects.toThrow(SessionReuseError);
  // and the family (including rt2) must now be dead too
  await expect(refresh(rt2, {})).rejects.toThrow(InvalidSessionError);
});
```

- [ ] **Step 2: Run test to verify it fails.**
- [ ] **Step 3: Implement `auth.service.ts`** per the Interfaces block.
- [ ] **Step 4: Run test to verify it passes.**
- [ ] **Step 5: Commit**

```bash
git add apps/api/src/modules/auth/auth.service.ts apps/api/src/modules/auth/auth.service.test.ts apps/api/package.json
git commit -m "feat: add auth service with session rotation and reuse detection"
```

---

### Task 5: Auth middleware + routes

**Files:**
- Create: `apps/api/src/modules/auth/auth.middleware.ts`, `apps/api/src/modules/auth/auth.middleware.test.ts`, `apps/api/src/modules/auth/auth.routes.ts`, `apps/api/src/modules/auth/auth.routes.test.ts`, `apps/api/src/middleware/rateLimit.ts`

**Interfaces:**
- Consumes: `verifyAccessToken` (Task 2), `register`/`login`/`refresh`/`logout` (Task 4), `requireCsrfHeader`/`issueCsrfCookie` (Task 3).
- Produces:
  - `requireAuth(): RequestHandler` in `auth.middleware.ts` — reads `Authorization: Bearer <token>`, calls `verifyAccessToken`, attaches `req.userId = payload.sub` on success. On any failure (missing header, invalid/expired token), responds 401 with the `ApiResponse` error envelope and does not call `next()`.
  - `authRouter: Router` in `auth.routes.ts`, mounted at `/api/v1/auth`, implementing exactly the 5 endpoints from `plan.md` §8: `POST /register`, `POST /login`, `POST /refresh`, `POST /logout`, `GET /me`. `/refresh` and `/logout` run `requireCsrfHeader()` first. `/me` runs `requireAuth()` and returns the current `UserDTO` by looking it up from `req.userId` (not from any client-supplied field). `/login` and `/refresh` set the refresh-token cookie (`httpOnly`, `secure`, `sameSite=strict`, `path: /api/v1/auth/refresh`) and the CSRF cookie via `issueCsrfCookie`.
  - `authRateLimiter: RequestHandler` in `rateLimit.ts` (uses `express-rate-limit`; exact window/limit is the implementer's call — a reasonable brute-force-resistant default, e.g. 10 requests per 15 minutes per IP on `/register` and `/login`), applied to `/register` and `/login` in `auth.routes.ts`.

- [ ] **Step 1: Write the failing test** for the middleware in `auth.middleware.test.ts`:

```ts
test("requireAuth attaches req.userId for a valid token and calls next()", async () => {
  const token = signAccessToken({ sub: "user-123" }, "test-secret");
  const req: any = { header: (n: string) => (n === "Authorization" ? `Bearer ${token}` : undefined) };
  const next = vi.fn();
  requireAuth()(req, {} as any, next);
  // depends on exact signature — implementer wires the secret via closure/env, not a parameter, so this test
  // may need to construct the middleware against a test AppEnv rather than passing the secret directly; use
  // your judgment on the cleanest way to make this testable without a real Express app if `supertest` is overkill.
});

test("requireAuth responds 401 and does not call next() for a missing header", async () => {
  // ... 401, no req.userId set, next not called
});
```

(The exact test harness for the middleware is left to the implementer — the two behaviors above, "attaches req.userId + calls next() on success" and "401 + no next() on failure," are the requirement; write whichever test shape proves them cleanly, direct unit test or `supertest` against a tiny app.)

- [ ] **Step 2: Run test to verify it fails.**
- [ ] **Step 3: Implement `auth.middleware.ts`** per the Interfaces block.
- [ ] **Step 4: Run test to verify it passes.**
- [ ] **Step 5: Write the failing test** for the routes in `auth.routes.test.ts` (using `supertest` against an Express app mounting `authRouter`, with the real `auth.service.ts` against an in-memory Mongo — this is an integration test, not a unit test, matching `plan.md` §13's "integration tests for authentication... APIs"):

```ts
test("register then login then access /me with the returned access token", async () => {
  await request(app).post("/api/v1/auth/register").send({ name: "Ada", email: "ada@example.com", password: "s3cret-password" }).expect(201);
  const loginRes = await request(app).post("/api/v1/auth/login").send({ email: "ada@example.com", password: "s3cret-password" }).expect(200);
  const { accessToken } = loginRes.body.data;
  const meRes = await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${accessToken}`).expect(200);
  expect(meRes.body.data.email).toBe("ada@example.com");
});

test("/me without a token returns 401", async () => {
  await request(app).get("/api/v1/auth/me").expect(401);
});

test("/refresh without the CSRF header returns 403", async () => {
  // login first to get cookies, then call /refresh with the refresh cookie but no X-CSRF-Token header
});
```

- [ ] **Step 6: Run test to verify it fails.**
- [ ] **Step 7: Implement `auth.routes.ts` and `rateLimit.ts`** per the Interfaces block.
- [ ] **Step 8: Run test to verify it passes.**
- [ ] **Step 9: Commit**

```bash
git add apps/api/src/modules/auth/auth.middleware.ts apps/api/src/modules/auth/auth.middleware.test.ts apps/api/src/modules/auth/auth.routes.ts apps/api/src/modules/auth/auth.routes.test.ts apps/api/src/middleware/rateLimit.ts apps/api/package.json
git commit -m "feat: add auth middleware, routes, and rate limiting"
```

---

### Task 6: Workspace service, routes, and cross-user authorization tests

**Files:**
- Create: `apps/api/src/modules/workspaces/workspace.model.ts`, `apps/api/src/modules/workspaces/workspace.service.ts`, `apps/api/src/modules/workspaces/workspace.service.test.ts`, `apps/api/src/modules/workspaces/workspace.routes.ts`, `apps/api/src/modules/workspaces/workspace.routes.test.ts`

**Interfaces:**
- Consumes: `requireAuth()` (Task 5, attaches `req.userId`).
- Produces:
  - `Workspace` Mongoose model per `plan.md` §7.2 (`ownerId`, `name`, `description?`, timestamps).
  - `createWorkspace(ownerId: string, input: { name: string; description?: string }): Promise<WorkspaceDTO>`
  - `listWorkspaces(ownerId: string, pagination: { limit: number; cursor?: string }): Promise<{ items: WorkspaceDTO[]; nextCursor: string | null }>` — scoped to `ownerId`, always, no exceptions.
  - `getWorkspace(ownerId: string, workspaceId: string): Promise<WorkspaceDTO>` — throws `WorkspaceNotFoundError` if the workspace doesn't exist **or** exists but belongs to a different owner (same error either way — never reveal existence to a non-owner).
  - `updateWorkspace(ownerId: string, workspaceId: string, input: { name?: string; description?: string }): Promise<WorkspaceDTO>` — same not-found-if-not-yours semantics.
  - `deleteWorkspace(ownerId: string, workspaceId: string): Promise<void>` — same semantics. (No cascade logic needed yet — Phase 2 has no notes/documents/collections that could reference a workspace; that arrives in Phase 3+ and is explicitly out of this task's scope.)
  - `workspaceRouter: Router` mounted at `/api/v1/workspaces`, all five routes behind `requireAuth()`, implementing exactly `plan.md` §8's workspace table. List is paginated per the Global Constraints.

- [ ] **Step 1: Write the failing test** in `workspace.service.test.ts`, specifically covering the cross-user case `plan.md` §13 calls out:

```ts
test("getWorkspace throws not-found for a workspace owned by a different user", async () => {
  const ws = await createWorkspace("user-A", { name: "Alice's workspace" });
  await expect(getWorkspace("user-B", ws.id)).rejects.toThrow(WorkspaceNotFoundError);
});

test("listWorkspaces for user B never returns user A's workspace", async () => {
  await createWorkspace("user-A", { name: "Alice's workspace" });
  const { items } = await listWorkspaces("user-B", { limit: 10 });
  expect(items).toHaveLength(0);
});

test("deleteWorkspace throws not-found rather than deleting another user's workspace", async () => {
  const ws = await createWorkspace("user-A", { name: "Alice's workspace" });
  await expect(deleteWorkspace("user-B", ws.id)).rejects.toThrow(WorkspaceNotFoundError);
  await expect(getWorkspace("user-A", ws.id)).resolves.toBeDefined(); // still there
});
```

- [ ] **Step 2: Run test to verify it fails.**
- [ ] **Step 3: Implement `workspace.model.ts` and `workspace.service.ts`** per the Interfaces block — every query includes `ownerId` in its filter, never fetches by `_id` alone and checks ownership after the fact.
- [ ] **Step 4: Run test to verify it passes.**
- [ ] **Step 5: Write the failing test** in `workspace.routes.test.ts` (integration, two real users via the auth routes from Task 5):

```ts
test("user B gets 404 fetching user A's workspace by ID", async () => {
  const tokenA = await registerAndLogin(app, "a@example.com");
  const tokenB = await registerAndLogin(app, "b@example.com");
  const created = await request(app).post("/api/v1/workspaces").set("Authorization", `Bearer ${tokenA}`).send({ name: "A's workspace" }).expect(201);
  await request(app).get(`/api/v1/workspaces/${created.body.data.id}`).set("Authorization", `Bearer ${tokenB}`).expect(404);
});

test("workspace endpoints require authentication", async () => {
  await request(app).get("/api/v1/workspaces").expect(401);
});
```

- [ ] **Step 6: Run test to verify it fails.**
- [ ] **Step 7: Implement `workspace.routes.ts`** per the Interfaces block, mapping `WorkspaceNotFoundError` to a 404.
- [ ] **Step 8: Run test to verify it passes.**
- [ ] **Step 9: Mount both routers in `apps/api/src/server.ts`** at `/api/v1`, alongside the existing health router, and add `cors()` (restricted to `env.WEB_ORIGIN`, `credentials: true`), `cookie-parser()`, and `helmet()` to the app (per `plan.md` §11's "Configure CORS narrowly. Use Helmet and secure headers," not yet done in Phase 1 since there were no real routes to protect).
- [ ] **Step 10: Run the full suite** — `npm run test --workspace=apps/api` — to confirm nothing in Phase 1's health-check tests broke from the new middleware stack.
- [ ] **Step 11: Commit**

```bash
git add apps/api/src/modules/workspaces apps/api/src/server.ts apps/api/package.json
git commit -m "feat: add workspace CRUD with per-owner authorization"
```

---

### Task 7: Frontend — Redux store, RTK Query API client, silent refresh

**Files:**
- Create: `apps/web/src/store/store.ts`, `apps/web/src/store/authSlice.ts`, `apps/web/src/services/apiClient.ts`, `apps/web/src/services/authApi.ts`
- Modify: `apps/web/src/main.tsx` (wrap `<App />` in `<Provider store={store}>`), `apps/web/package.json` (add `@reduxjs/toolkit`, `react-redux`)

**Interfaces:**
- Produces:
  - `authSlice` with state `{ accessToken: string | null; user: UserDTO | null }`, actions `setCredentials({ accessToken, user })` and `clearCredentials()`, selectors `selectAccessToken`, `selectCurrentUser`, `selectIsAuthenticated`.
  - `apiClient` — an RTK Query `baseQuery` (via `fetchBaseQuery`, `credentials: "include"` so the refresh cookie rides along) that attaches `Authorization: Bearer <accessToken>` from the Redux store to every request, and on a 401 response, attempts exactly one `POST /api/v1/auth/refresh` (including the CSRF header, read from the `csrf_token` cookie) before retrying the original request once; on a second 401, dispatches `clearCredentials()` and lets the 401 propagate (the `ProtectedRoute` in Task 8 reacts to `selectIsAuthenticated` being false).
  - `authApi` — RTK Query endpoints `register`, `login`, `logout`, `getMe`, each using `apiClient`, with `login`'s `onQueryStarted` dispatching `setCredentials` on success.

- [ ] **Step 1: Scaffold the store and slice** (`store.ts`, `authSlice.ts`) — this is configuration, not independently TDD-able; no test for `configureStore` itself.
- [ ] **Step 2: Write the failing test** for the refresh-retry behavior in a new `apiClient.test.ts` (mock `fetch`/MSW — implementer's call which, `msw` is the more realistic choice for RTK Query but adds a dependency; a hand-rolled `fetch` mock is also acceptable if it keeps the test simple):

```ts
test("retries the original request once after a successful silent refresh", async () => {
  // first call to the protected endpoint returns 401
  // call to /auth/refresh succeeds and returns a new accessToken
  // the retried original request succeeds
  // assert: exactly 3 fetch calls happened, in that order, and the final result is the success response
});

test("clears credentials and does not loop forever when refresh itself returns 401", async () => {
  // protected endpoint returns 401, refresh also returns 401
  // assert: clearCredentials was dispatched, and the client did not retry a second time
});
```

- [ ] **Step 3: Run test to verify it fails.**
- [ ] **Step 4: Implement `apiClient.ts`** per the Interfaces block.
- [ ] **Step 5: Run test to verify it passes.**
- [ ] **Step 6: Implement `authApi.ts`** per the Interfaces block (no new test required — it's thin RTK Query endpoint definitions over `apiClient`, already covered by Task 8's integration-level component tests).
- [ ] **Step 7: Wire `<Provider store={store}>` into `main.tsx`.**
- [ ] **Step 8: Verify** — `npm run build --workspace=apps/web` succeeds.
- [ ] **Step 9: Commit**

```bash
git add apps/web/src/store apps/web/src/services apps/web/src/main.tsx apps/web/package.json
git commit -m "feat: add redux store and api client with silent token refresh"
```

---

### Task 8: Frontend — routing, login/register pages, protected routes

**Files:**
- Create: `apps/web/src/routes/ProtectedRoute.tsx`, `apps/web/src/features/auth/LoginPage.tsx`, `apps/web/src/features/auth/RegisterPage.tsx`
- Modify: `apps/web/src/App.tsx` (add `react-router-dom` routing), `apps/web/package.json` (add `react-router-dom`)

**Interfaces:**
- Consumes: `authApi` (Task 7), `selectIsAuthenticated` (Task 7).
- Produces:
  - `<ProtectedRoute>` — renders its children if `selectIsAuthenticated` is true, otherwise `<Navigate to="/login" />`.
  - Routes in `App.tsx`: `/login` → `LoginPage`, `/register` → `RegisterPage`, `/` → the existing `Notion Pro` heading content wrapped in `<ProtectedRoute>` (so the app's root now requires auth — the Task 3/Phase-1 `App.test.tsx` assertion that the heading renders must still pass, which means the test needs to render the app in an authenticated state or route directly to a non-protected representation; reconcile this in Step 1 below, don't just delete the old test).
  - `LoginPage`/`RegisterPage` — minimal forms (email/password, plus name on register) using shadcn/ui form primitives per ADR 0002, themed per ADR 0007's warm palette; on success, navigate to `/`.

- [ ] **Step 1: Before adding routing, re-examine `apps/web/src/App.test.tsx`** (from Phase 1 Task 3) and update it so it still proves something real post-routing: either wrap the test render in a `MemoryRouter` with a pre-authenticated store state and assert the heading still renders at `/`, or move the original "renders Notion Pro" assertion onto whatever the now-protected root page component is (your call on the cleanest shape) — do not just delete the test to make routing easier.
- [ ] **Step 2: Implement `ProtectedRoute.tsx`, `LoginPage.tsx`, `RegisterPage.tsx`, and the routes in `App.tsx`** per the Interfaces block.
- [ ] **Step 3: Write a component test** for `ProtectedRoute` (the one genuinely new piece of logic in this task):

```tsx
test("redirects to /login when not authenticated", () => {
  render(<MemoryRouter initialEntries={["/"]}><Provider store={storeWithNoUser}><Routes><Route path="/" element={<ProtectedRoute><div>secret</div></ProtectedRoute>} /><Route path="/login" element={<div>login page</div>} /></Routes></Provider></MemoryRouter>);
  expect(screen.getByText("login page")).toBeInTheDocument();
});

test("renders children when authenticated", () => {
  // same shape, storeWithUser, assert screen.getByText("secret")
});
```

- [ ] **Step 4: Run tests to verify they fail, then pass after implementation.**
- [ ] **Step 5: Verify manually** — `npm run dev --workspace=apps/web` (or through the already-running Compose stack), visit `/`, confirm redirect to `/login`; register a user through the UI, confirm redirect back to `/` and the heading renders.
- [ ] **Step 6: Commit**

```bash
git add apps/web/src/routes apps/web/src/features/auth apps/web/src/App.tsx apps/web/src/App.test.tsx apps/web/package.json
git commit -m "feat: add routing, login, and register pages"
```

---

### Task 9: Frontend — workspaces UI

**Files:**
- Create: `apps/web/src/services/workspacesApi.ts`, `apps/web/src/features/workspaces/WorkspacesPage.tsx`, `apps/web/src/features/workspaces/WorkspacesPage.test.tsx`
- Modify: `apps/web/src/App.tsx` (add `/workspaces` route, protected)

**Interfaces:**
- Consumes: `apiClient` (Task 7).
- Produces: `workspacesApi` — RTK Query endpoints `listWorkspaces`, `createWorkspace`, `updateWorkspace`, `deleteWorkspace`. `WorkspacesPage` — lists the current user's workspaces, a create form (name + optional description), and per-row rename/delete actions. No workspace switcher chrome yet (that's a Phase 3+ concern once notes exist to switch between) — this task is "manage your workspaces," per the plan's Phase 2 deliverable, not yet "work inside one."

- [ ] **Step 1: Write the failing test** in `WorkspacesPage.test.tsx` (mock `workspacesApi`'s hooks or use MSW against a fake `/api/v1/workspaces` — match whichever mocking approach Task 7 settled on):

```tsx
test("lists workspaces returned by the API and creates a new one", async () => {
  // render WorkspacesPage with a mocked API returning one existing workspace
  // assert it's displayed
  // fill the create form, submit, assert the new workspace appears (via the mocked create response)
});

test("deleting a workspace removes it from the list", async () => {
  // render with two workspaces, click delete on one, assert only the other remains
});
```

- [ ] **Step 2: Run test to verify it fails.**
- [ ] **Step 3: Implement `workspacesApi.ts` and `WorkspacesPage.tsx`** per the Interfaces block, using shadcn/ui primitives themed per ADR 0007.
- [ ] **Step 4: Run test to verify it passes.**
- [ ] **Step 5: Add the `/workspaces` route in `App.tsx`, wrapped in `<ProtectedRoute>`.**
- [ ] **Step 6: Verify manually** through the real running stack: log in, create a workspace, rename it, delete it, confirm each action reflects immediately in the UI and survives a page refresh (i.e. actually round-trips through the API, not just local state).
- [ ] **Step 7: Run the full verification sweep**: `npm run lint`/`typecheck`/`test`/`build` at root; confirm `docker compose up -d --wait` still brings everything up healthy with the new routes/middleware in place; `docker compose down -v` clean teardown.
- [ ] **Step 8: Commit**

```bash
git add apps/web/src/services/workspacesApi.ts apps/web/src/features/workspaces apps/web/src/App.tsx
git commit -m "feat: add workspaces management UI"
```

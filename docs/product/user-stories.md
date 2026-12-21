# User stories and acceptance criteria

Derived from `plan.md` §3 (user journeys) and §4 (modules). Scoped to the first complete release (`plan.md` §17); anything in §18 (Future Enhancements) is explicitly out.

## Auth & workspaces

**As a new user, I can register, log in, and log out**, so that my notes and documents are private to me.
- Registering with an email already in use is rejected with a clear error, no account created.
- Passwords are hashed (Argon2id/bcrypt); a DB dump never reveals a usable password.
- A valid access token is required on every non-auth endpoint; a missing/expired one returns 401, not a 500 or silent empty result.
- Refresh rotates the refresh token; a reused, already-rotated refresh token revokes the session.

**As a user, I can create and switch between personal workspaces**, so that I can separate e.g. "Work" from "Personal".
- A workspace is always owned by exactly one user in this release.
- Deleting a workspace requires confirming it cascades to its notes/documents/collections, or is blocked while it still has content — one behavior, chosen before Phase 2, not discovered during it.

## Notes

**As a user, I can create a page, optionally nested under another page, and write rich text in it.**
- TipTap JSON round-trips exactly (no structural data loss) across save/reload.
- A page's `parentId` must belong to the same owner and workspace; cycles are rejected at write time.
- Autosave shows Saving → Saved within the debounce window; a failed save shows Error and does not silently discard the draft.

**As a user, I can tag, favorite, archive, and trash notes, and they stay organized.**
- Trashed notes are excluded from normal lists/search but recoverable until a future purge step.
- Favoriting/tagging never changes `contentVersion` (it's metadata, not content).

## Documents

**As a user, I can upload a PDF/DOCX/TXT and know when it's ready to use.**
- Upload responds in well under a second with a `queued` document record; extraction/embedding happen after the response, never blocking it.
- An oversized file or disallowed type is rejected before anything is written to storage.
- UI reflects `queued → processing → completed|failed` without a manual refresh (poll or push).
- A `failed` document shows an actionable reason, not a raw provider/stack-trace error.

**As a user, deleting a document removes it from search and chat.**
- A deleted document's vectors stop being retrievable immediately from the user's perspective (cleanup may be scheduled, but retrieval must already exclude it).

## Knowledge assistant

**As a user, I can ask a question across my notes and documents and get a cited answer.**
- Retrieval never returns another user's chunks, even if a malicious client supplies someone else's workspace/source ID directly.
- Every citation resolves to a real note/document and section/page that actually exists and was actually retrieved — no invented titles or page numbers.
- When retrieved evidence is insufficient, the answer says so instead of guessing.

**As a user, I can scope a question to one workspace, collection, or specific sources.**
- Scope selection is enforced server-side against the user's real access, not merely hidden in the UI.

## AI learning tools

**As a user, I can generate a summary/flashcards/questions from a note or document and choose whether to keep them.**
- Generated content is shown as a preview; nothing overwrites the original note until the user explicitly accepts.
- A configured usage/cost limit being hit produces a clear message, not a silent empty response.

## Cross-cutting acceptance criteria (every module)

- No endpoint trusts a client-supplied `userId`/`workspaceId`/`ownerId` for authorization — only the authenticated session's identity.
- Every list endpoint is paginated.
- No secret, stack trace, or internal storage path ever reaches an API response or a browser console.

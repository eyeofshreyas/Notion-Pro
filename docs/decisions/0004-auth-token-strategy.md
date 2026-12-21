# ADR 0004: Authentication token strategy

## Context
`plan.md` §5/§11 asks for short-lived access tokens with refresh-token rotation, secure cookies where appropriate, and CSRF protection depending on the cookie/auth design. This has to be settled before any auth code is written.

## Decision
- **Access token:** short-lived JWT (15 min), returned in the response body, held in memory on the client (not localStorage) and sent as `Authorization: Bearer`.
- **Refresh token:** opaque random token, stored hashed in MongoDB per session/device, set as an `httpOnly`, `secure`, `sameSite=strict` cookie scoped to `/api/v1/auth/refresh`. Rotated on every refresh; reuse of a rotated-out token revokes the whole session family (replay detection).
- **CSRF:** because the only cookie is scoped to the refresh endpoint and `sameSite=strict`, a double-submit CSRF token is added specifically on `/auth/refresh` and `/auth/logout`. Bearer-token requests elsewhere are not cookie-authenticated, so they're not CSRF-exposed.

## Consequences
- No access token ever touches `localStorage` or a cookie, limiting XSS blast radius to the current tab's memory.
- Logout/device-management maps directly to "delete this session's refresh-token record."
- Slightly more moving parts than a single long-lived JWT, but this is the one piece of the auth design that's expensive to change after real users exist.

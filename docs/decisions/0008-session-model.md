# ADR 0008: Session (refresh token) data model

## Context
ADR 0004 decided the auth token strategy — a short-lived JWT access token plus an opaque refresh token "stored hashed in MongoDB per session/device... rotated on every refresh; reuse of a rotated-out token revokes the whole session family" — but `plan.md` §7's data model section never defined the collection this lives in. Phase 2 needs one before registration/login/refresh/logout can be implemented.

## Decision
Add a `Session` collection:

```ts
{
  _id: ObjectId;
  userId: ObjectId;
  familyId: ObjectId;        // shared across every rotation of one logical login; the unit of revocation
  refreshTokenHash: string;  // sha256 of the raw refresh token; the raw token is never stored
  revoked: boolean;
  userAgent?: string;
  ip?: string;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}
```

- **Login** creates a session with a fresh `familyId` and a hash of a newly-issued refresh token.
- **Refresh** looks up the session by hashing the presented token. If it matches a non-revoked, non-expired session: mark that session `revoked`, insert a new session row with a new token hash but the **same `familyId`**, and return new access + refresh tokens. If it matches a session that is *already* `revoked` (someone replaying an old token after rotation), revoke every session sharing that `familyId` — the whole device/session is killed, per ADR 0004's reuse-detection requirement.
- **Logout** revokes the session matching the presented refresh token (not the whole family — only the current device signs out).
- Indexes: `{ userId: 1, familyId: 1 }` for logout/device-management listing, `{ expiresAt: 1 }` as a TTL index so expired sessions self-clean without a cron job.

## Consequences
- "Device/session management" (`plan.md` §4.1) is just "list sessions where `userId` matches and `revoked: false`," no extra modeling needed later.
- The refresh token itself is never queryable in the database (only its hash), so a database read alone can't be used to forge a session.
- A compromised/stolen refresh token is contained to one `familyId`; revoking it doesn't log out the user's other devices.

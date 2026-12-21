# ADR 0003: File storage adapter

## Context
`plan.md` §4.4/§11 requires private storage for uploaded documents with no permanent public URLs, and `STORAGE_PROVIDER` is already a configured env var (`local` by default). Phase 9 deployment will need real object storage.

## Decision
Define a `StorageAdapter` interface (`save`, `read`, `getSignedUrl`, `delete`) in the Express app. Ship one implementation now: local filesystem under a private, non-web-served directory, keyed by generated storage keys (never the user's original filename). An S3-compatible adapter (AWS S3, R2, etc.) implements the same interface later for Phase 9 and is selected via `STORAGE_PROVIDER`.

## Consequences
- Local dev and tests need no cloud credentials.
- Switching providers in production is a config change plus one new adapter file, not a rewrite of upload/download routes.
- Local adapter is not multi-instance safe (ponytail: single-node filesystem, fine for dev/single-instance deploys; move to S3 adapter before scaling the API horizontally).

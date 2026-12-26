# Backups and restore

`scripts/backup.sh` and `scripts/restore.sh` cover the three pieces of state
the app can't regenerate on its own: Mongo, Qdrant's `knowledge_chunks`
collection, and the local document-upload directory.

## What's backed up, and why

- **Mongo** (`mongo.archive.gz`) — users, sessions, workspaces, notes,
  documents, conversations, and every other collection in `knowledge_app`.
  This is the source of truth for almost everything in the product; losing
  it loses accounts and content outright.
- **Qdrant `knowledge_chunks`** (`qdrant-snapshot.snapshot`) — the embedded
  chunks backing semantic search and the AI chat/flashcard/quiz features.
  It's derived data (re-ingestible from the documents still in Mongo/
  storage), but re-embedding everything means re-paying OpenAI embedding
  costs and waiting on the ingestion queue, so it's worth snapshotting
  directly instead.
- **Uploads** (`uploads.tar.gz`, from `apps/api/data/uploads`) — the raw
  files behind document uploads (`STORAGE_LOCAL_DIR`, local-disk storage
  provider). Without these, Mongo's `documents` records point at files that
  no longer exist.

## What's deliberately excluded

- **Redis** — holds only job-queue state (BullMQ) for the ingestion worker.
  A lost job is just re-enqueued by the next upload or retried manually;
  nothing here is data anyone would notice missing after a restore.

## Cadence

Manual/on-demand only for this phase — there's no cron job or scheduled
task running these scripts. Run `scripts/backup.sh` yourself before a risky
operation (a migration, a bulk delete, upgrading Mongo/Qdrant) or whenever
you want a snapshot to roll back to.

## Running a backup

The scripts shell out to `docker compose exec`/`docker compose run`, so the
Compose stack's `mongo` and `qdrant` services need to be up, and they read
`MONGODB_URI`/`QDRANT_URL` from the shell environment rather than loading
`.env` themselves:

```bash
docker compose up -d mongo qdrant
export $(grep -v '^#' .env | xargs -d '\n')
export QDRANT_URL=http://localhost:6333   # .env's QDRANT_URL is the in-network "http://qdrant:6333"; running the script from the host needs the published port instead
./scripts/backup.sh                       # writes to $HOME/notion-pro-backups/<timestamp>/
```

Pass an explicit output directory as `$1` to override the default
(`$HOME/notion-pro-backups/$(date +%Y%m%dT%H%M%S)`). The default is
deliberately outside the repo: the repo root is bind-mounted into the `web`
container and served by Vite's dev server, which in an npm-workspaces
monorepo commonly treats the whole workspace root as servable, and a backup
archive contains a raw Mongo dump (password hashes, full note/document
content) — not something that should sit anywhere a dev server could
potentially serve it. `backup.sh` also runs under `umask 077` and
`chmod 700`s the output directory, so the archives are only readable by
whoever ran the script. (Encrypting them at rest is a deployment-time
concern for a later phase, not implemented here.)

## Restore procedure

1. **Stop `api`, `worker`, and `ai` first** so nothing writes to Mongo,
   Qdrant, or the uploads directory while the restore is in flight:
   ```bash
   docker compose stop api worker ai
   ```
2. Export the same environment variables as for a backup (`MONGODB_URI`,
   and `QDRANT_URL=http://localhost:6333` if running from the host).
3. Run the restore:
   ```bash
   ./scripts/restore.sh "$HOME/notion-pro-backups/<timestamp>"
   ```
   `restore.sh` first validates the backup dir (exists, and all three of
   `mongo.archive.gz`/`qdrant-snapshot.snapshot`/`uploads.tar.gz` are
   present) *before* touching Mongo or Qdrant at all — a restore from a
   bad path should fail outright, not partially roll back some systems and
   leave others untouched. Once validated, it `mongorestore --drop`s every
   collection in the archive back into Mongo, uploads the Qdrant snapshot
   and recovers `knowledge_chunks` from it (also a full replace of that
   collection), and re-extracts `uploads.tar.gz` into
   `apps/api/data/uploads`.
4. Start the stack back up:
   ```bash
   docker compose start api worker ai
   ```

### Why uploads restore goes through a container

Files under `apps/api/data/uploads` are written by the `api` container,
which runs as root inside the container; on the host bind mount they end up
owned by root. A non-root host user can read them (`tar -czf` during
backup only needs read+execute on the directory) but can't delete or
overwrite them, so a plain host-side `rm -rf`/`tar -xzf` fails with
`Permission denied`. `restore.sh` instead runs the extraction with
`docker compose run --rm --no-deps -v "$ABS_BACKUP_DIR:/backup:ro" api
sh -c '...'` — a throwaway container running as root, with the actual
backup directory bind-mounted explicitly (rather than relying on the
repo's own `.:/app` mount), so this works for a backup dir anywhere on the
host — including the default location outside the repo.

## End-to-end verification (what was actually run)

Two rounds of real verification: the original one below (first version of
the scripts, backups defaulting under the repo), and a second round after
the security/review fixes (out-of-repo default, bind-mounted uploads
restore, umask/chmod, and the ordering fix) — see "Re-verification after
the security fixes" further down for that one.

Verified against the real local stack on 2026-12-26, using a note (not a
document upload, which needs a working OpenAI key to ingest) as test data:

```bash
docker compose up -d mongo mongo-init redis qdrant api

# register + log in
curl -s -X POST http://localhost:4000/api/v1/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"name":"Backup Test","email":"backup-test@example.com","password":"correcthorse123"}'

curl -s -X POST http://localhost:4000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"backup-test@example.com","password":"correcthorse123"}'
# -> accessToken eyJhbGci...

# create a workspace and a note (using the access token above)
curl -s -X POST http://localhost:4000/api/v1/workspaces \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"Phase 8 Backup Test Workspace","description":"backup/restore verification"}'
# -> workspace id 6b2fd5b0a8620bf2c069472e

curl -s -X POST http://localhost:4000/api/v1/notes \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H 'Content-Type: application/json' \
  -d '{"workspaceId":"6b2fd5b0a8620bf2c069472e","title":"Backup round-trip note","content":{"type":"doc","text":"this note must survive a backup/restore cycle"}}'
# -> note id 6b2fd5b6a8620bf2c069472f

# also proved the Qdrant snapshot/restore mechanics directly, by writing a
# point straight into knowledge_chunks via Qdrant's HTTP API (no OpenAI call
# needed) rather than going through the full AI-service ingestion pipeline
curl -s -X PUT "http://localhost:6333/collections/knowledge_chunks/points?wait=true" \
  -H 'Content-Type: application/json' \
  -d '{"points": [{"id": 999001, "vector": [0.01, 0.01, ..., 0.01], "payload": {"note": "backup-test-point"}}]}'
# -> collection had 2 points total (1 pre-existing + this one)

export $(grep -v '^#' .env | xargs -d '\n')
export QDRANT_URL=http://localhost:6333
./scripts/backup.sh backups/20261226T150000
# Backing up Mongo...
# ...done dumping knowledge_app.notes (2 documents) / workspaces (2) / users (2) / documents (1) ...
# Backing up Qdrant collection 'knowledge_chunks'...
# Backing up uploads...
# Backup written to backups/20261226T150000

# simulate real data loss: delete the test account through the app's own
# "delete my account" endpoint, which cascades to delete its workspace and
# notes (there's no hard-delete-workspace route while it still has notes,
# so this is the actual sanctioned way to destroy this data through the API)
curl -s -X DELETE http://localhost:4000/api/v1/auth/me \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H 'Content-Type: application/json' \
  -d '{"currentPassword":"correcthorse123"}'
# -> {"success":true,"data":null}

# confirmed gone: logging in again with the same credentials now fails
curl -s -X POST http://localhost:4000/api/v1/auth/login ... # -> INVALID_CREDENTIALS

docker compose stop api
export $(grep -v '^#' .env | xargs -d '\n')
export QDRANT_URL=http://localhost:6333
./scripts/restore.sh backups/20261226T150000
# Restoring Mongo...
# ...13 document(s) restored successfully. 0 document(s) failed to restore.
# Restoring Qdrant collection 'knowledge_chunks'...
# Restoring uploads...
#  Container notionpro-api-run-7e40f2a19f72  Creating
#  Container notionpro-api-run-7e40f2a19f72  Created
# Restore complete from backups/20261226T150000

docker compose start api

# confirm it's all back
curl -s -X POST http://localhost:4000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"backup-test@example.com","password":"correcthorse123"}'
# -> success, same user id 6b2fd5a7a8620bf2c069472b, new accessToken

curl -s http://localhost:4000/api/v1/workspaces/6b2fd5b0a8620bf2c069472e -H "Authorization: Bearer $ACCESS_TOKEN"
# -> {"success":true,"data":{"id":"6b2fd5b0a8620bf2c069472e","name":"Phase 8 Backup Test Workspace",...}}

curl -s http://localhost:4000/api/v1/notes/6b2fd5b6a8620bf2c069472f -H "Authorization: Bearer $ACCESS_TOKEN"
# -> {"success":true,"data":{"id":"6b2fd5b6a8620bf2c069472f","title":"Backup round-trip note",
#     "content":{"type":"doc","text":"this note must survive a backup/restore cycle"},...}}
```

Also verified independently:
- `apps/api/data/uploads` had the identical sha256 checksum before and after
  the restore for the one file that was already in it.
- `knowledge_chunks`'s point count was 2 before the backup and 2 again
  after the restore (`POST /collections/knowledge_chunks/points/count`).

### A note on how the test exercised "delete the workspace"

`DELETE /api/v1/workspaces/:id` refuses to delete a workspace that still has
notes in it (`WorkspaceNotEmptyError`), and there's no "hard delete a note"
route — only trash/restore/archive. So the only way to actually destroy a
workspace+note through the running API is the user's own account deletion
(`DELETE /api/v1/auth/me`), which cascades through
`forceDeleteWorkspace`. That's what this verification used; it's a more
realistic simulation of data loss than directly dropping collections in
Mongo would have been, and it's exactly the kind of thing backups are for.

## Re-verification after the security fixes

Re-ran end-to-end against the real local stack on 2026-12-26 after three
fixes: moving validation in `restore.sh` to the top (before anything
touches Mongo/Qdrant), defaulting `backup.sh`'s output outside the repo,
and bind-mounting the actual backup dir into the uploads-restore container
instead of assuming it's reachable through the repo's own mount.

```bash
docker compose up -d mongo mongo-init redis qdrant api

# fresh test user/workspace/note
curl -s -X POST http://localhost:4000/api/v1/auth/register -H 'Content-Type: application/json' \
  -d '{"name":"Backup Test 2","email":"backup-test-2@example.com","password":"correcthorse123"}'
curl -s -X POST http://localhost:4000/api/v1/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"backup-test-2@example.com","password":"correcthorse123"}'
# -> user id 6b2fd8b72fca9f5925854523, accessToken eyJhbGci...

curl -s -X POST http://localhost:4000/api/v1/workspaces -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"name":"Phase 8 Verify-2 Workspace","description":"re-verification after security fixes"}'
# -> workspace id 6b2fd8c32fca9f5925854526

curl -s -X POST http://localhost:4000/api/v1/notes -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"workspaceId":"6b2fd8c32fca9f5925854526","title":"Re-verify note","content":{"type":"doc","text":"second round-trip after the security fixes"}}'
# -> note id 6b2fd8c82fca9f5925854527

# backup using the new default (no $1 given)
export $(grep -v '^#' .env | xargs -d '\n')
export QDRANT_URL=http://localhost:6333
./scripts/backup.sh
# Backing up Mongo... / Qdrant... / uploads...
# Backup written to /home/shreyas/notion-pro-backups/20261226T204009

$ ls -la "$HOME/notion-pro-backups/20261226T204009" && stat -c '%a %U' "$HOME/notion-pro-backups/20261226T204009"
drwx------ shreyas shreyas ... .
-rw------- ... mongo.archive.gz
-rw------- ... qdrant-snapshot.snapshot
-rw------- ... uploads.tar.gz
700 shreyas
# files are 600, directory is 700 - confirms umask 077 + chmod 700

# failure-path test 1: nonexistent path
$ ./scripts/restore.sh /tmp/this-path-does-not-exist-at-all; echo "exit code: $?"
Backup directory '/tmp/this-path-does-not-exist-at-all' does not exist
exit code: 1

# failure-path test 2: dir exists but is missing expected files
$ mkdir -p /tmp/phase8-bogus-backup && touch /tmp/phase8-bogus-backup/mongo.archive.gz
$ ./scripts/restore.sh /tmp/phase8-bogus-backup; echo "exit code: $?"
Backup directory '/tmp/phase8-bogus-backup' is missing qdrant-snapshot.snapshot - refusing to restore from a partial backup
exit code: 1

# confirmed neither failed attempt touched live data: workspace's updatedAt
# and Qdrant's point count are unchanged from before either attempt
$ curl -s http://localhost:4000/api/v1/workspaces/6b2fd8c32fca9f5925854526 -H "Authorization: Bearer $ACCESS_TOKEN"
{"success":true,"data":{"id":"6b2fd8c32fca9f5925854526", ..., "updatedAt":"2026-12-26T15:09:55.678Z"}}
$ curl -s "http://localhost:6333/collections/knowledge_chunks/points/count" -d '{}'
{"result":{"count":2},"status":"ok"}

# now the real destroy-and-restore cycle, from the out-of-repo backup
curl -s -X DELETE http://localhost:4000/api/v1/auth/me -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H 'Content-Type: application/json' -d '{"currentPassword":"correcthorse123"}'
# -> {"success":true,"data":null}
curl -s -X POST http://localhost:4000/api/v1/auth/login ... # -> INVALID_CREDENTIALS (confirmed gone)

docker compose stop api
export $(grep -v '^#' .env | xargs -d '\n')
export QDRANT_URL=http://localhost:6333
./scripts/restore.sh "$HOME/notion-pro-backups/20261226T204009"
# Restoring Mongo...
# ...18 document(s) restored successfully. 0 document(s) failed to restore.
# Restoring Qdrant collection 'knowledge_chunks'...
# Restoring uploads...
#  Container notionpro-api-run-6f091ad7a29c  Creating
#  Container notionpro-api-run-6f091ad7a29c  Created
# Restore complete from /home/shreyas/notion-pro-backups/20261226T204009

docker compose start api

# confirm it's all back
curl -s -X POST http://localhost:4000/api/v1/auth/login -H 'Content-Type: application/json' \
  -d '{"email":"backup-test-2@example.com","password":"correcthorse123"}'
# -> success, same user id, new accessToken

curl -s http://localhost:4000/api/v1/workspaces/6b2fd8c32fca9f5925854526 -H "Authorization: Bearer $ACCESS_TOKEN"
# -> {"success":true,"data":{"id":"6b2fd8c32fca9f5925854526","name":"Phase 8 Verify-2 Workspace",...}}

curl -s http://localhost:4000/api/v1/notes/6b2fd8c82fca9f5925854527 -H "Authorization: Bearer $ACCESS_TOKEN"
# -> {"success":true,"data":{"id":"6b2fd8c82fca9f5925854527","title":"Re-verify note",
#     "content":{"type":"doc","text":"second round-trip after the security fixes"},...}}

curl -s "http://localhost:6333/collections/knowledge_chunks/points/count" -d '{}'
# -> {"result":{"count":2},"status":"ok"} - unchanged

# cleanup
rm -rf "$HOME/notion-pro-backups"
docker compose down
docker ps   # empty
```

Confirms: the ordering fix means a bogus/missing backup dir is rejected
before Mongo or Qdrant are touched at all (checked directly — no change in
workspace `updatedAt` or Qdrant point count across either failed attempt);
the new default backup location lands outside the repo with `700`/`600`
permissions; and the bind-mounted uploads restore (`-v
"$ABS_BACKUP_DIR:/backup:ro"`) works for a backup dir that was never under
the repo, which the original implementation couldn't do.

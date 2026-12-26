#!/usr/bin/env bash
# Restores Mongo, the Qdrant knowledge_chunks collection, and the local
# uploads directory from a backup produced by scripts/backup.sh.
#
# Stop the api/worker/ai containers before running this so nothing writes
# to Mongo/Qdrant/uploads mid-restore. See docs/operations/backups.md.
#
# Usage: scripts/restore.sh <backup-dir>
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

# Every check below runs before anything touches Mongo or Qdrant. A restore
# is all-or-nothing: if the backup dir turns out to be bad partway through,
# we want to find that out before mongorestore --drop and the Qdrant
# recover have already overwritten live data, not after - a restore that
# dies mid-way and leaves Mongo/Qdrant rolled back but uploads untouched is
# a silent partial restore, which is worse than just refusing to start.
BACKUP_DIR="${1:-}"
if [ -z "$BACKUP_DIR" ]; then
  echo "Usage: scripts/restore.sh <backup-dir>" >&2
  exit 1
fi
if [ ! -d "$BACKUP_DIR" ]; then
  echo "Backup directory '$BACKUP_DIR' does not exist" >&2
  exit 1
fi
for f in mongo.archive.gz qdrant-snapshot.snapshot uploads.tar.gz; do
  if [ ! -f "$BACKUP_DIR/$f" ]; then
    echo "Backup directory '$BACKUP_DIR' is missing $f - refusing to restore from a partial backup" >&2
    exit 1
  fi
done

: "${MONGODB_URI:?MONGODB_URI must be set (export \$(grep -v '^#' .env | xargs) first)}"
QDRANT_URL="${QDRANT_URL:-http://localhost:6333}"
QDRANT_COLLECTION="${QDRANT_COLLECTION:-knowledge_chunks}"

# Resolved once, up front, so every step below references the same
# absolute path regardless of whether $BACKUP_DIR was given as relative or
# absolute, and regardless of where it lives on disk (it no longer needs
# to be inside the repo - see the uploads step).
ABS_BACKUP_DIR="$(cd "$BACKUP_DIR" && pwd)"

echo "Restoring Mongo..."
docker compose exec -T mongo mongorestore --archive --gzip --uri "$MONGODB_URI" --drop < "$ABS_BACKUP_DIR/mongo.archive.gz"

echo "Restoring Qdrant collection '$QDRANT_COLLECTION'..."
# The upload endpoint's response is just {"result": true, ...} - it doesn't
# hand back a location. Qdrant keeps the uploaded snapshot under its
# original filename, retrievable from the same snapshots collection the
# backup script downloaded from, so recover is pointed at that URL directly.
curl -sf -X POST "$QDRANT_URL/collections/$QDRANT_COLLECTION/snapshots/upload" \
  -F "snapshot=@$ABS_BACKUP_DIR/qdrant-snapshot.snapshot" > /dev/null
curl -sf -X PUT "$QDRANT_URL/collections/$QDRANT_COLLECTION/snapshots/recover" \
  -H 'Content-Type: application/json' \
  -d "{\"location\": \"$QDRANT_URL/collections/$QDRANT_COLLECTION/snapshots/qdrant-snapshot.snapshot\"}" > /dev/null

echo "Restoring uploads..."
# Uploaded files are written by the `api` container, which runs as root, so
# they land root-owned on the host bind mount - a non-root host user can
# read them (how backup.sh's tar works) but can't delete or overwrite
# them. Extracting through a throwaway container sharing the same bind
# mount (and therefore root) sidesteps that. $ABS_BACKUP_DIR is mounted
# explicitly here rather than relying on the repo's own `.:/app` mount, so
# this works for a backup dir anywhere on the host, including the default
# (intentionally outside the repo - see backup.sh).
docker compose run --rm -T --no-deps -v "$ABS_BACKUP_DIR:/backup:ro" api \
  sh -c "rm -rf data/uploads && mkdir -p data && tar -xzf /backup/uploads.tar.gz -C data"

echo "Restore complete from $ABS_BACKUP_DIR"

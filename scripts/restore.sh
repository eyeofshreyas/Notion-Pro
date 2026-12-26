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

BACKUP_DIR="${1:-}"
if [ -z "$BACKUP_DIR" ]; then
  echo "Usage: scripts/restore.sh <backup-dir>" >&2
  exit 1
fi
if [ ! -d "$BACKUP_DIR" ]; then
  echo "Backup directory '$BACKUP_DIR' does not exist" >&2
  exit 1
fi

: "${MONGODB_URI:?MONGODB_URI must be set (export \$(grep -v '^#' .env | xargs) first)}"
QDRANT_URL="${QDRANT_URL:-http://localhost:6333}"
QDRANT_COLLECTION="${QDRANT_COLLECTION:-knowledge_chunks}"

echo "Restoring Mongo..."
docker compose exec -T mongo mongorestore --archive --gzip --uri "$MONGODB_URI" --drop < "$BACKUP_DIR/mongo.archive.gz"

echo "Restoring Qdrant collection '$QDRANT_COLLECTION'..."
# The upload endpoint's response is just {"result": true, ...} - it doesn't
# hand back a location. Qdrant keeps the uploaded snapshot under its
# original filename, retrievable from the same snapshots collection the
# backup script downloaded from, so recover is pointed at that URL directly.
curl -sf -X POST "$QDRANT_URL/collections/$QDRANT_COLLECTION/snapshots/upload" \
  -F "snapshot=@$BACKUP_DIR/qdrant-snapshot.snapshot" > /dev/null
curl -sf -X PUT "$QDRANT_URL/collections/$QDRANT_COLLECTION/snapshots/recover" \
  -H 'Content-Type: application/json' \
  -d "{\"location\": \"$QDRANT_URL/collections/$QDRANT_COLLECTION/snapshots/qdrant-snapshot.snapshot\"}" > /dev/null

echo "Restoring uploads..."
# Uploaded files are written by the `api` container, which runs as root, so
# they land root-owned on the host bind mount - a non-root host user can
# read them (how backup.sh's tar works) but can't delete or overwrite them.
# Extracting through a throwaway container sharing the same bind mount (and
# therefore root) sidesteps that. This only works when $BACKUP_DIR lives
# inside the repo (e.g. the default backups/<timestamp>, which is also why
# that's the default), since that's what's mounted into the container at
# /app.
REPO_ROOT="$(pwd)"
case "$BACKUP_DIR" in
  /*)
    if [ "${BACKUP_DIR#"$REPO_ROOT"}" = "$BACKUP_DIR" ]; then
      echo "Backup dir '$BACKUP_DIR' is outside the repo - move it under $REPO_ROOT (e.g. backups/) so the api container can see it for the uploads restore" >&2
      exit 1
    fi
    IN_CONTAINER_DIR="/app${BACKUP_DIR#"$REPO_ROOT"}"
    ;;
  *)
    IN_CONTAINER_DIR="/app/$BACKUP_DIR"
    ;;
esac
docker compose run --rm -T --no-deps api \
  sh -c "rm -rf data/uploads && mkdir -p data && tar -xzf '$IN_CONTAINER_DIR/uploads.tar.gz' -C data"

echo "Restore complete from $BACKUP_DIR"

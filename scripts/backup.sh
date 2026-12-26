#!/usr/bin/env bash
# Backs up Mongo, the Qdrant knowledge_chunks collection, and the local
# uploads directory into a single timestamped directory.
#
# Requires MONGODB_URI in the environment (export it from .env first, see
# docs/operations/backups.md) and the Docker Compose stack's mongo/qdrant
# services running.
#
# Usage: scripts/backup.sh [output-dir]
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

OUT="${1:-backups/$(date +%Y%m%dT%H%M%S)}"
mkdir -p "$OUT"

: "${MONGODB_URI:?MONGODB_URI must be set (export \$(grep -v '^#' .env | xargs) first)}"
QDRANT_URL="${QDRANT_URL:-http://localhost:6333}"
QDRANT_COLLECTION="${QDRANT_COLLECTION:-knowledge_chunks}"

echo "Backing up Mongo..."
docker compose exec -T mongo mongodump --archive --gzip --uri "$MONGODB_URI" > "$OUT/mongo.archive.gz"

echo "Backing up Qdrant collection '$QDRANT_COLLECTION'..."
SNAPSHOT_NAME="$(
  curl -sf -X POST "$QDRANT_URL/collections/$QDRANT_COLLECTION/snapshots" \
    | grep -o '"name":"[^"]*"' | head -1 | cut -d'"' -f4
)"
if [ -z "$SNAPSHOT_NAME" ]; then
  echo "Failed to create or parse Qdrant snapshot" >&2
  exit 1
fi
curl -sf "$QDRANT_URL/collections/$QDRANT_COLLECTION/snapshots/$SNAPSHOT_NAME" \
  -o "$OUT/qdrant-snapshot.snapshot"

echo "Backing up uploads..."
tar -czf "$OUT/uploads.tar.gz" -C apps/api/data uploads

echo "Backup written to $OUT"

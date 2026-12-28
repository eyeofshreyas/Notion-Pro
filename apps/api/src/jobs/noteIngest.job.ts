import { Note } from '../modules/notes/note.model.js';
import { logger } from '../lib/logger.js';

export interface ProcessNoteIngestDeps {
  aiServiceUrl: string;
  internalServiceSecret: string;
  fetchImpl?: typeof fetch;
}

interface IngestErrorBody {
  detail?: unknown;
}

// Deletes a note's vectors — used both for a note missing mid-flight and for
// a trashed note. Inline rather than a call into vectorCleanup.ts: that
// module reads its AI-service config from process.env directly (it's called
// from service-layer code in a later task), while this job receives its
// config as injected deps the same way documentIngest.job.ts does.
async function deleteVectors(noteId: string, deps: ProcessNoteIngestDeps): Promise<void> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const res = await fetchImpl(`${deps.aiServiceUrl}/internal/notes/${noteId}/vectors`, {
    method: 'DELETE',
    headers: { 'X-Internal-Secret': deps.internalServiceSecret },
  });
  if (!res.ok) {
    throw new Error(`AI service returned ${res.status} deleting vectors`);
  }
}

export async function processNoteIngestJob(
  noteId: string,
  deps: ProcessNoteIngestDeps,
): Promise<void> {
  const note = await Note.findById(noteId);
  // Missing (deleted mid-flight) or trashed — nothing to index, and anything
  // already indexed needs cleaning up.
  if (!note || note.status === 'trashed') {
    await deleteVectors(noteId, deps);
    return;
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const response = await fetchImpl(`${deps.aiServiceUrl}/internal/notes/ingest`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Internal-Secret': deps.internalServiceSecret,
    },
    body: JSON.stringify({
      note_id: noteId,
      owner_id: note.ownerId,
      workspace_id: note.workspaceId,
      title: note.title,
      plain_text: note.plainText,
    }),
  });

  // 422 is the AI service's own terminal judgment — log and return so
  // BullMQ never retries a job the AI service has already judged
  // unrecoverable. Unlike documentIngest.job.ts, there's no Mongo field on
  // Note to persist a failure onto.
  if (response.status === 422) {
    const body = (await response.json().catch(() => ({}))) as IngestErrorBody;
    const detail = typeof body.detail === 'string' ? body.detail : 'note ingest failed';
    logger.error({ noteId, detail }, '[noteIngest] ingest request rejected');
    return;
  }

  // Anything else non-2xx (a 5xx, 408, 429, or other unexpected status) is
  // transient from the worker's point of view — throw so BullMQ's own
  // attempts/backoff retries it.
  if (!response.ok) {
    throw new Error(`note ingest request failed with status ${response.status}`);
  }

  // The row may have been deleted or trashed while this request was in
  // flight (a workspace/account delete, or the user trashing the note
  // mid-ingest) — the AI service has already upserted vectors for it by the
  // time this response lands, so re-check and clean those up rather than
  // leaving them orphaned. Mirrors documentIngest.job.ts's stillExists check.
  const current = await Note.findById(noteId);
  if (!current || current.status === 'trashed') {
    await deleteVectors(noteId, deps);
  }
}

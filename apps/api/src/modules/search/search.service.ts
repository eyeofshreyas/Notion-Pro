import { getWorkspace } from '../workspaces/workspace.service.js';
import { Note } from '../notes/note.model.js';
import { Document } from '../documents/document.model.js';
import { logger } from '../../lib/logger.js';

export interface SearchResultDTO {
  sourceType: 'note' | 'document';
  sourceId: string;
  title: string;
  excerpt: string;
  matchType: 'keyword' | 'semantic' | 'both';
  score: number | null;
  pageNumber: number | null;
}

interface SemanticHit {
  source_type: 'note' | 'document';
  source_id: string;
  chunk_id: string;
  title: string;
  page_number: number | null;
  content: string;
  score: number;
}

// ~160 chars, same "suggested, not load-bearing" length the design doc calls
// out — just enough to show the match in context in a results list.
const EXCERPT_LENGTH = 160;

function truncate(text: string): string {
  return text.length > EXCERPT_LENGTH ? text.slice(0, EXCERPT_LENGTH) : text;
}

// Same "log and continue" posture as fetchSemanticHits below, applied to
// each Mongo leg individually: this branch adds brand-new text indexes on
// Note/Document that Mongoose builds asynchronously (autoIndex) on model
// init, so a $text query arriving before that build finishes throws "text
// index required for $text query" - that must degrade this one leg to no
// hits, not 500 the whole request.
function logKeywordError(label: 'note' | 'document', err: unknown): void {
  const safeError = err instanceof Error ? { message: err.message } : { value: String(err) };
  logger.error(safeError, `[search] ${label} keyword query failed, degrading to no ${label} hits`);
}

// Isolated so a down/unreachable AI service degrades search to keyword-only
// results instead of failing the whole request — same "log and continue"
// posture the codebase already uses for other best-effort AI-service calls
// (e.g. document.service.ts's vector cleanup on delete).
async function fetchSemanticHits(
  ownerId: string,
  workspaceId: string,
  input: { query: string; sourceType?: 'note' | 'document'; limit: number },
  deps: { aiServiceUrl: string; internalServiceSecret: string; fetchImpl: typeof fetch },
): Promise<SemanticHit[]> {
  try {
    const response = await deps.fetchImpl(`${deps.aiServiceUrl}/internal/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Secret': deps.internalServiceSecret,
      },
      // Always the caller's own verified ownerId/workspaceId and the
      // request's own limit — never a client-supplied value passed through.
      body: JSON.stringify({
        query: input.query,
        owner_id: ownerId,
        workspace_id: workspaceId,
        limit: input.limit,
        ...(input.sourceType && { source_type: input.sourceType }),
      }),
      // Defensive timeout, not a tuned SLA - this call is awaited inline in
      // the search request path, and without it a hung (not down) AI
      // service would stall the request indefinitely.
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      throw new Error(`AI service returned ${response.status} searching`);
    }
    const { results } = (await response.json()) as { results: SemanticHit[] };
    return results;
  } catch (error) {
    const safeError =
      error instanceof Error ? { message: error.message } : { value: String(error) };
    logger.error(safeError, '[search] semantic search unavailable, falling back to keyword-only');
    return [];
  }
}

export async function search(
  ownerId: string,
  input: { workspaceId: string; query: string; sourceType?: 'note' | 'document'; limit: number },
  deps: { aiServiceUrl: string; internalServiceSecret: string; fetchImpl?: typeof fetch },
): Promise<SearchResultDTO[]> {
  const workspace = await getWorkspace(ownerId, input.workspaceId);
  const fetchImpl = deps.fetchImpl ?? fetch;

  // A sourceType filter means "only that type", not "also search the other
  // type's keyword index" — skip the Mongo query for the excluded type
  // entirely rather than fetching extra rows just to filter them out below.
  const [noteHits, documentHits, semanticHits] = await Promise.all([
    input.sourceType === 'document'
      ? Promise.resolve([])
      : Note.find({
          ownerId,
          workspaceId: workspace.id,
          status: { $in: ['active', 'archived'] },
          $text: { $search: input.query },
        })
          .limit(input.limit)
          .catch((error) => {
            logKeywordError('note', error);
            return [];
          }),
    input.sourceType === 'note'
      ? Promise.resolve([])
      : Document.find({
          ownerId,
          workspaceId: workspace.id,
          $text: { $search: input.query },
        })
          .limit(input.limit)
          .catch((error) => {
            logKeywordError('document', error);
            return [];
          }),
    fetchSemanticHits(ownerId, workspace.id, input, { ...deps, fetchImpl }),
  ]);

  // Keyed by `${sourceType}:${sourceId}` — semantic hits go in first so a
  // keyword hit on the same source can detect the collision and upgrade it
  // to 'both' instead of overwriting the semantic excerpt/score.
  const merged = new Map<string, SearchResultDTO>();

  for (const hit of semanticHits) {
    const key = `${hit.source_type}:${hit.source_id}`;
    // The AI service returns chunk-level hits ordered best-score-first — a
    // source with several matching chunks produces several hits sharing this
    // key, and only the first (highest-scoring) one should win. A later,
    // lower-scoring chunk must never overwrite it.
    if (merged.has(key)) continue;
    merged.set(key, {
      sourceType: hit.source_type,
      sourceId: hit.source_id,
      title: hit.title,
      excerpt: truncate(hit.content),
      matchType: 'semantic',
      score: hit.score,
      pageNumber: hit.page_number,
    });
  }

  for (const note of noteHits) {
    const sourceId = note._id.toString();
    const existing = merged.get(`note:${sourceId}`);
    if (existing) {
      existing.matchType = 'both';
      continue;
    }
    merged.set(`note:${sourceId}`, {
      sourceType: 'note',
      sourceId,
      title: note.title,
      excerpt: truncate(note.plainText),
      matchType: 'keyword',
      score: null,
      pageNumber: null,
    });
  }

  for (const doc of documentHits) {
    const sourceId = doc._id.toString();
    const existing = merged.get(`document:${sourceId}`);
    if (existing) {
      existing.matchType = 'both';
      continue;
    }
    merged.set(`document:${sourceId}`, {
      sourceType: 'document',
      sourceId,
      title: doc.title,
      // Document body text isn't stored in Mongo — the title is the only
      // text available for a keyword-only document hit's excerpt.
      excerpt: doc.title,
      matchType: 'keyword',
      score: null,
      pageNumber: null,
    });
  }

  // Scored (semantic/both) results, descending by score, and keyword-only
  // results, in the order Mongo returned them, kept as separate groups
  // rather than one combined sorted list - an oversized-but-low-relevance
  // scored group must not be able to evict every keyword-only hit once this
  // gets truncated to `limit` below.
  const scored = [...merged.values()]
    .filter((r) => r.score !== null)
    .sort((a, b) => b.score! - a.score!);
  const keywordOnly = [...merged.values()].filter((r) => r.score === null);

  // Reserve up to half of `limit` for the scored group, then fill the rest
  // from keyword-only; if either group comes up short, let the other group
  // fill the remainder instead of leaving the page under-full.
  const limit = input.limit;
  let scoredTake = Math.min(scored.length, Math.ceil(limit / 2));
  const keywordTake = Math.min(keywordOnly.length, limit - scoredTake);
  scoredTake = Math.min(scored.length, limit - keywordTake);

  return [...scored.slice(0, scoredTake), ...keywordOnly.slice(0, keywordTake)];
}

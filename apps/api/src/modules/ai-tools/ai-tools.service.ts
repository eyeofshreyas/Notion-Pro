import { getNote } from '../notes/note.service.js';
import { getDocument } from '../documents/document.service.js';

export class EmptySourceContentError extends Error {
  constructor() {
    super('The source has no extractable content');
    this.name = 'EmptySourceContentError';
  }
}

// Defined locally rather than imported from conversations — per the design
// doc, this module solving the same problem a second time doesn't justify a
// shared-errors module yet.
export class ChatServiceUnavailableError extends Error {
  constructor() {
    super('The AI service is unavailable');
    this.name = 'ChatServiceUnavailableError';
  }
}

// Deliberately longer than the AI service's own 60s OpenAI-call timeout, so
// Express never clips a response the AI service was still waiting on —
// mirrors conversation.service.ts's askQuestion.
const AI_TOOL_FETCH_TIMEOUT_MS = 65000;

// Resolves a note/document into the shape every AI tool (summarize,
// flashcards, quiz, key-concepts) needs: its title, workspace, and text
// content. Ownership resolution (and the NoteNotFoundError/
// DocumentNotFoundError it can throw) happens regardless of `requireContent`
// — only the EmptySourceContentError throw below is gated by it. generateX
// flows (Task 10+) pass true; createX/accept flows pass false, since
// accepting an already-generated result only needs to confirm the caller
// still owns the source, not that it still has extractable content right
// now.
export async function resolveSourceForAiTools(
  ownerId: string,
  sourceType: 'note' | 'document',
  sourceId: string,
  requireContent: boolean,
): Promise<{ title: string; workspaceId: string; content: string | null }> {
  if (sourceType === 'note') {
    const note = await getNote(ownerId, sourceId);
    if (requireContent && !note.plainText.trim()) {
      throw new EmptySourceContentError();
    }
    return { title: note.title, workspaceId: note.workspaceId, content: note.plainText };
  }

  const doc = await getDocument(ownerId, sourceId);
  if (requireContent && (doc.status !== 'completed' || doc.chunkCount === 0)) {
    throw new EmptySourceContentError();
  }
  return { title: doc.title, workspaceId: doc.workspaceId, content: null };
}

// Generalizes askQuestion's fetch-with-timeout pattern for reuse by every AI
// tool's generate/create call: a rejected fetch (network failure, timeout
// abort) and a non-2xx response both collapse to the same
// ChatServiceUnavailableError rather than propagating as a raw error.
export async function callAiTool(
  toolPath: string,
  body: Record<string, unknown>,
  deps: { aiServiceUrl: string; internalServiceSecret: string; fetchImpl?: typeof fetch },
): Promise<unknown> {
  const fetchImpl = deps.fetchImpl ?? fetch;

  let response: Response;
  try {
    response = await fetchImpl(`${deps.aiServiceUrl}/internal/${toolPath}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Secret': deps.internalServiceSecret,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(AI_TOOL_FETCH_TIMEOUT_MS),
    });
  } catch {
    throw new ChatServiceUnavailableError();
  }
  if (!response.ok) {
    throw new ChatServiceUnavailableError();
  }
  return response.json();
}

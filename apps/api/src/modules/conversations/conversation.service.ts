import { Types } from 'mongoose';
import { Conversation, type IConversation } from './conversation.model.js';
import { Message, type IMessage } from './message.model.js';
import { getWorkspace } from '../workspaces/workspace.service.js';
import { Note } from '../notes/note.model.js';
import { Document } from '../documents/document.model.js';

export interface ConversationDTO {
  id: string;
  ownerId: string;
  workspaceId: string;
  title: string;
  scope: { type: 'workspace' | 'selected_sources'; sourceIds: string[] };
  createdAt: Date;
  updatedAt: Date;
}

export interface MessageDTO {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  sources: Array<{
    sourceType: 'note' | 'document';
    sourceId: string;
    chunkId: string;
    title: string;
    pageNumber: number | null;
    excerpt: string;
  }>;
  createdAt: Date;
}

export class ConversationNotFoundError extends Error {
  constructor() {
    super('Conversation not found');
    this.name = 'ConversationNotFoundError';
  }
}

export class InvalidSourceScopeError extends Error {
  constructor() {
    super('One or more selected sources are invalid or not owned by the caller');
    this.name = 'InvalidSourceScopeError';
  }
}

export class ChatServiceUnavailableError extends Error {
  constructor() {
    super('The AI service is unavailable');
    this.name = 'ChatServiceUnavailableError';
  }
}

// The most recent messages a getConversation call returns — a fixed display
// cap, not pagination; an unbounded fetch would make a long-running
// conversation's read cost and payload size grow without limit.
const MAX_MESSAGES_RETURNED = 50;

// How many prior messages askQuestion sends to the AI service as chat
// history — a fixed, simple cap, not a tuned value.
const MAX_HISTORY_MESSAGES = 10;

// Deliberately longer than the AI service's own 60s OpenAI-call timeout, so
// Express never clips a response the AI service was still waiting on — the
// AI service's bound is what actually fires first on a hang.
const CHAT_FETCH_TIMEOUT_MS = 65000;

function toDTO(doc: IConversation & { _id: Types.ObjectId }): ConversationDTO {
  return {
    id: doc._id.toString(),
    ownerId: doc.ownerId,
    workspaceId: doc.workspaceId,
    title: doc.title,
    scope: { type: doc.scope.type, sourceIds: doc.scope.sourceIds },
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function toMessageDTO(doc: IMessage & { _id: Types.ObjectId }): MessageDTO {
  return {
    id: doc._id.toString(),
    conversationId: doc.conversationId,
    role: doc.role,
    content: doc.content,
    sources: doc.sources,
    createdAt: doc.createdAt,
  };
}

// A conversationId that isn't even a syntactically valid ObjectId can never
// match a document — short-circuit to the not-found error instead of
// letting Mongoose throw a CastError, mirroring note.service.ts.
function assertValidId(conversationId: string): void {
  if (!Types.ObjectId.isValid(conversationId)) {
    throw new ConversationNotFoundError();
  }
}

// Verifies every id in `sourceIds` is a Note or Document owned by `ownerId`
// in `workspaceId`. Throws InvalidSourceScopeError if any id is malformed
// or doesn't resolve to one the caller owns there.
async function verifySourceOwnership(
  ownerId: string,
  workspaceId: string,
  sourceIds: string[],
): Promise<void> {
  if (sourceIds.some((id) => !Types.ObjectId.isValid(id))) {
    throw new InvalidSourceScopeError();
  }

  const [noteIds, documentIds] = await Promise.all([
    Note.find({ _id: { $in: sourceIds }, ownerId, workspaceId }).distinct('_id'),
    Document.find({ _id: { $in: sourceIds }, ownerId, workspaceId }).distinct('_id'),
  ]);
  const found = new Set([...noteIds, ...documentIds].map((id) => id.toString()));
  if (sourceIds.some((id) => !found.has(id))) {
    throw new InvalidSourceScopeError();
  }
}

export async function createConversation(
  ownerId: string,
  input: {
    workspaceId: string;
    title?: string;
    scope?: { type: 'workspace' | 'selected_sources'; sourceIds?: string[] };
  },
): Promise<ConversationDTO> {
  const workspace = await getWorkspace(ownerId, input.workspaceId);

  let scope: { type: 'workspace' | 'selected_sources'; sourceIds: string[] };
  if (input.scope === undefined || input.scope.type === 'workspace') {
    scope = { type: 'workspace', sourceIds: [] };
  } else {
    const sourceIds = input.scope.sourceIds ?? [];
    if (sourceIds.length === 0) {
      throw new InvalidSourceScopeError();
    }
    await verifySourceOwnership(ownerId, workspace.id, sourceIds);
    scope = { type: 'selected_sources', sourceIds };
  }

  const doc = await Conversation.create({
    ownerId,
    workspaceId: workspace.id,
    title: input.title ?? 'New conversation',
    scope,
  });
  return toDTO(doc);
}

export async function listConversations(
  ownerId: string,
  filters: { workspaceId: string; limit: number; cursor?: string },
): Promise<{ items: ConversationDTO[]; nextCursor: string | null }> {
  const workspace = await getWorkspace(ownerId, filters.workspaceId);

  const filter: Record<string, unknown> = { ownerId, workspaceId: workspace.id };
  if (filters.cursor) {
    // An unparseable cursor must degrade to "end of the list", same as
    // every other module's own cursor guard (listNotes, listWorkspaces,
    // listDocuments) — not a CastError thrown straight out of Mongoose.
    const cursorDate = new Date(filters.cursor);
    if (Number.isNaN(cursorDate.getTime())) {
      return { items: [], nextCursor: null };
    }
    filter.updatedAt = { $lt: cursorDate };
  }

  // Fetch one extra row to know whether another page exists, without a
  // separate count query. Keyed on updatedAt, not _id — recency (bumped on
  // every new message, not just on rename) is the point of this list.
  const docs = await Conversation.find(filter)
    .sort({ updatedAt: -1 })
    .limit(filters.limit + 1);

  const hasMore = docs.length > filters.limit;
  const items = docs.slice(0, filters.limit).map(toDTO);
  const nextCursor = hasMore ? items[items.length - 1].updatedAt.toISOString() : null;

  return { items, nextCursor };
}

export async function getConversation(
  ownerId: string,
  conversationId: string,
): Promise<{ conversation: ConversationDTO; messages: MessageDTO[] }> {
  assertValidId(conversationId);
  const conv = await Conversation.findOne({ _id: conversationId, ownerId });
  if (!conv) throw new ConversationNotFoundError();

  // Fetch newest-first to get the right 50, then reverse for oldest-first
  // display.
  const recent = await Message.find({ conversationId: conv._id.toString() })
    .sort({ createdAt: -1 })
    .limit(MAX_MESSAGES_RETURNED);

  return {
    conversation: toDTO(conv),
    messages: recent.reverse().map(toMessageDTO),
  };
}

export async function deleteConversation(ownerId: string, conversationId: string): Promise<void> {
  assertValidId(conversationId);
  const doc = await Conversation.findOneAndDelete({ _id: conversationId, ownerId });
  if (!doc) throw new ConversationNotFoundError();
  await Message.deleteMany({ conversationId: doc._id.toString() });
}

export async function askQuestion(
  ownerId: string,
  conversationId: string,
  input: { content: string },
  deps: { aiServiceUrl: string; internalServiceSecret: string; fetchImpl?: typeof fetch },
): Promise<{ userMessage: MessageDTO; assistantMessage: MessageDTO }> {
  assertValidId(conversationId);
  const conv = await Conversation.findOne({ _id: conversationId, ownerId });
  if (!conv) throw new ConversationNotFoundError();

  // Oldest-of-the-last-10 first, matching chat-turn order.
  const recentMessages = await Message.find({ conversationId: conv._id.toString() })
    .sort({ createdAt: -1 })
    .limit(MAX_HISTORY_MESSAGES);
  const history = recentMessages.reverse().map((m) => ({ role: m.role, content: m.content }));

  const fetchImpl = deps.fetchImpl ?? fetch;
  // A non-2xx response is only one way this call can fail — a
  // connection-level problem (service down, DNS failure, timeout abort)
  // makes fetch itself reject instead of resolving with a bad status, and
  // that must collapse to the same ChatServiceUnavailableError rather than
  // propagate as a raw, uncategorized error. Nothing is written yet at
  // this point, so there's nothing to roll back on failure either way — a
  // failed exchange must never leave a half-saved question with no answer.
  let response: Response;
  try {
    response = await fetchImpl(`${deps.aiServiceUrl}/internal/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Secret': deps.internalServiceSecret,
      },
      body: JSON.stringify({
        query: input.content,
        owner_id: ownerId,
        workspace_id: conv.workspaceId,
        scope: { type: conv.scope.type, source_ids: conv.scope.sourceIds },
        history,
      }),
      signal: AbortSignal.timeout(CHAT_FETCH_TIMEOUT_MS),
    });
  } catch {
    throw new ChatServiceUnavailableError();
  }
  if (!response.ok) {
    throw new ChatServiceUnavailableError();
  }

  // A malformed body (not JSON, or an unusable `answer`) is the AI service
  // giving us garbage - same failure class as a non-2xx response, and it
  // must be caught here, before any write, not left to reject uncaught out
  // of response.json() or to pass a bad value into the writes below.
  let answer: string;
  let citations: Array<{
    source_type: 'note' | 'document';
    source_id: string;
    chunk_id: string;
    title: string;
    page_number: number | null;
    content: string;
  }>;
  try {
    ({ answer, citations } = (await response.json()) as {
      answer: string;
      citations: typeof citations;
    });
  } catch {
    throw new ChatServiceUnavailableError();
  }
  if (typeof answer !== 'string' || answer.trim().length === 0) {
    throw new ChatServiceUnavailableError();
  }

  // A cited source's own title/content can legitimately be blank (e.g. an
  // untitled note) - that's a cosmetic data issue on the cited source, not
  // a reason to fail the whole exchange, so it gets a fallback instead of
  // tripping Message's required-field validation after the user message
  // is already written.
  const sources = citations.map((c) => ({
    sourceType: c.source_type,
    sourceId: c.source_id,
    chunkId: c.chunk_id,
    title: c.title || 'Untitled',
    pageNumber: c.page_number,
    excerpt: c.content || '(no excerpt available)',
  }));

  // insertMany validates every document before writing any of them, so an
  // unanticipated validation failure here still leaves nothing persisted -
  // the same "nothing on failure" guarantee as the checks above, as a
  // backstop rather than the primary mechanism.
  let inserted: Array<IMessage & { _id: Types.ObjectId }>;
  try {
    inserted = (await Message.insertMany([
      {
        conversationId: conv._id.toString(),
        ownerId,
        role: 'user',
        content: input.content,
      },
      {
        conversationId: conv._id.toString(),
        ownerId,
        role: 'assistant',
        content: answer,
        sources,
      },
    ])) as unknown as Array<IMessage & { _id: Types.ObjectId }>;
  } catch {
    throw new ChatServiceUnavailableError();
  }
  const [userMsg, assistantMsg] = inserted;

  // Bumps the conversation's recency position in listConversations — only
  // activity (a new message), not just a rename, should move it.
  await Conversation.findByIdAndUpdate(conv._id, { updatedAt: new Date() });

  return {
    userMessage: toMessageDTO(userMsg),
    assistantMessage: toMessageDTO(assistantMsg),
  };
}

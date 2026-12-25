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

// The most recent messages a getConversation call returns — a fixed display
// cap, not pagination; an unbounded fetch would make a long-running
// conversation's read cost and payload size grow without limit.
const MAX_MESSAGES_RETURNED = 50;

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
    filter.updatedAt = { $lt: new Date(filters.cursor) };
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

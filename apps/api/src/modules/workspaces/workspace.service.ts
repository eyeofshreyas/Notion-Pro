import { Types } from 'mongoose';
import { Workspace, type IWorkspace } from './workspace.model.js';
import { Note } from '../notes/note.model.js';

export interface WorkspaceDTO {
  id: string;
  ownerId: string;
  name: string;
  description?: string;
  createdAt: Date;
  updatedAt: Date;
}

export class WorkspaceNotFoundError extends Error {
  constructor() {
    super('Workspace not found');
    this.name = 'WorkspaceNotFoundError';
  }
}

export class WorkspaceNotEmptyError extends Error {
  constructor() {
    super('Workspace still has notes in it');
    this.name = 'WorkspaceNotEmptyError';
  }
}

function toDTO(doc: IWorkspace & { _id: Types.ObjectId }): WorkspaceDTO {
  return {
    id: doc._id.toString(),
    ownerId: doc.ownerId,
    name: doc.name,
    description: doc.description,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

// A workspaceId that isn't even a syntactically valid ObjectId can never
// match a document — short-circuit to the same not-found error instead of
// letting Mongoose throw a CastError (which would otherwise surface as a 500
// and, worse, behave differently from the "wrong owner" case).
function assertValidId(workspaceId: string): void {
  if (!Types.ObjectId.isValid(workspaceId)) {
    throw new WorkspaceNotFoundError();
  }
}

export async function createWorkspace(
  ownerId: string,
  input: { name: string; description?: string },
): Promise<WorkspaceDTO> {
  const doc = await Workspace.create({
    ownerId,
    name: input.name,
    description: input.description,
  });
  return toDTO(doc);
}

export async function listWorkspaces(
  ownerId: string,
  pagination: { limit: number; cursor?: string },
): Promise<{ items: WorkspaceDTO[]; nextCursor: string | null }> {
  // Always scoped to ownerId — no exceptions.
  const filter: Record<string, unknown> = { ownerId };

  if (pagination.cursor) {
    if (!Types.ObjectId.isValid(pagination.cursor)) {
      return { items: [], nextCursor: null };
    }
    filter._id = { $lt: new Types.ObjectId(pagination.cursor) };
  }

  // Fetch one extra row to know whether another page exists, without a
  // separate count query.
  const docs = await Workspace.find(filter)
    .sort({ _id: -1 })
    .limit(pagination.limit + 1);

  const hasMore = docs.length > pagination.limit;
  const items = docs.slice(0, pagination.limit).map(toDTO);
  const nextCursor = hasMore ? items[items.length - 1].id : null;

  return { items, nextCursor };
}

export async function getWorkspace(ownerId: string, workspaceId: string): Promise<WorkspaceDTO> {
  assertValidId(workspaceId);
  const doc = await Workspace.findOne({ _id: workspaceId, ownerId });
  if (!doc) throw new WorkspaceNotFoundError();
  return toDTO(doc);
}

export async function updateWorkspace(
  ownerId: string,
  workspaceId: string,
  input: { name?: string; description?: string },
): Promise<WorkspaceDTO> {
  assertValidId(workspaceId);

  const update: Record<string, unknown> = {};
  if (input.name !== undefined) update.name = input.name;
  if (input.description !== undefined) update.description = input.description;

  const doc = await Workspace.findOneAndUpdate(
    { _id: workspaceId, ownerId },
    { $set: update },
    { returnDocument: 'after' },
  );
  if (!doc) throw new WorkspaceNotFoundError();
  return toDTO(doc);
}

export async function deleteWorkspace(ownerId: string, workspaceId: string): Promise<void> {
  assertValidId(workspaceId);

  const noteCount = await Note.countDocuments({ ownerId, workspaceId });
  if (noteCount > 0) {
    throw new WorkspaceNotEmptyError();
  }

  const doc = await Workspace.findOneAndDelete({ _id: workspaceId, ownerId });
  if (!doc) throw new WorkspaceNotFoundError();
}

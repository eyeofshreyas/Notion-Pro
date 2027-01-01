import { Schema, model } from 'mongoose';

// ownerId, workspaceId, and parentId mirror req.userId's type (string, the JWT
// `sub` claim) rather than Schema.Types.ObjectId — the service layer treats
// them as opaque identifiers, never casts or interprets them, and every query
// filters on them as-is.
export interface INote {
  ownerId: string;
  workspaceId: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  content: Record<string, unknown>;
  plainText: string;
  tags: string[];
  isFavorite: boolean;
  status: 'active' | 'archived' | 'trashed';
  contentVersion: number;
  createdAt: Date;
  updatedAt: Date;
}

const noteSchema = new Schema<INote>(
  {
    ownerId: { type: String, required: true },
    workspaceId: { type: String, required: true },
    parentId: { type: String, default: null },
    title: { type: String },
    icon: { type: String, default: null },
    content: { type: Schema.Types.Mixed, required: true },
    plainText: { type: String },
    tags: { type: [String], default: [] },
    isFavorite: { type: Boolean, default: false },
    status: { type: String, enum: ['active', 'archived', 'trashed'], default: 'active' },
    contentVersion: { type: Number, default: 1 },
  },
  { timestamps: true },
);

// List notes by workspace, newest first.
noteSchema.index({ ownerId: 1, workspaceId: 1, updatedAt: -1 });

// Find children of a note; also supports cycle detection walks.
noteSchema.index({ ownerId: 1, parentId: 1 });

// Backs full-text search over note content (Phase 5).
noteSchema.index({ title: 'text', plainText: 'text' });

export const Note = model<INote>('Note', noteSchema);

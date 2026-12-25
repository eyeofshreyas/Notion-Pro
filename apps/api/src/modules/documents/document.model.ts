import { Schema, model } from 'mongoose';

// ownerId and workspaceId mirror req.userId's type (string, the JWT
// `sub` claim) rather than Schema.Types.ObjectId — the service layer treats
// them as opaque identifiers, never casts or interprets them, and every query
// filters on them as-is.
export interface IDocument {
  ownerId: string;
  workspaceId: string;
  title: string;
  originalFileName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  pageCount?: number;
  chunkCount: number;
  processingError?: string;
  createdAt: Date;
  updatedAt: Date;
}

const documentSchema = new Schema<IDocument>(
  {
    ownerId: { type: String, required: true },
    workspaceId: { type: String, required: true },
    title: { type: String, required: true },
    originalFileName: { type: String, required: true },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true },
    storageKey: { type: String, required: true },
    status: {
      type: String,
      enum: ['queued', 'processing', 'completed', 'failed'],
      default: 'queued',
    },
    pageCount: { type: Number },
    chunkCount: { type: Number, required: true, default: 0 },
    processingError: { type: String },
  },
  { timestamps: true },
);

// List documents by workspace, newest first (matches Task 3's list query filter+sort)
documentSchema.index({ ownerId: 1, workspaceId: 1, status: 1, _id: -1 });

// Lookup by owner and workspace (supports list filtering)
documentSchema.index({ ownerId: 1, workspaceId: 1 });

// Backs full-text search over document titles (Phase 5) — body text isn't
// stored in Mongo, so title is the only field keyword search can cover.
documentSchema.index({ title: 'text' });

export const Document = model<IDocument>('Document', documentSchema);

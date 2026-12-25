import { Schema, model } from 'mongoose';

// ownerId, workspaceId, and sourceId mirror req.userId's type (string, the JWT
// `sub` claim) rather than Schema.Types.ObjectId — the service layer treats
// them as opaque identifiers, never casts or interprets them, and every query
// filters on them as-is.
export interface ISummary {
  ownerId: string;
  workspaceId: string;
  sourceType: 'note' | 'document';
  sourceId: string;
  content: string;
  createdAt: Date;
  updatedAt: Date;
}

const summarySchema = new Schema<ISummary>(
  {
    ownerId: { type: String, required: true },
    workspaceId: { type: String, required: true },
    sourceType: { type: String, enum: ['note', 'document'], required: true },
    sourceId: { type: String, required: true },
    content: { type: String, required: true },
  },
  { timestamps: true },
);

summarySchema.index({ ownerId: 1, sourceType: 1, sourceId: 1, createdAt: -1 });

export const Summary = model<ISummary>('Summary', summarySchema);

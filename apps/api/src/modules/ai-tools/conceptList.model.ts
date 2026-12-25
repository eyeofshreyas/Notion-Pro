import { Schema, model } from 'mongoose';

export interface IConcept {
  term: string;
  explanation: string;
}

// ownerId, workspaceId, and sourceId mirror req.userId's type (string, the JWT
// `sub` claim) rather than Schema.Types.ObjectId — the service layer treats
// them as opaque identifiers, never casts or interprets them, and every query
// filters on them as-is.
export interface IConceptList {
  ownerId: string;
  workspaceId: string;
  sourceType: 'note' | 'document';
  sourceId: string;
  concepts: IConcept[];
  createdAt: Date;
  updatedAt: Date;
}

const conceptSchema = new Schema<IConcept>(
  {
    term: { type: String, required: true },
    explanation: { type: String, required: true },
  },
  { _id: false },
);

const conceptListSchema = new Schema<IConceptList>(
  {
    ownerId: { type: String, required: true },
    workspaceId: { type: String, required: true },
    sourceType: { type: String, enum: ['note', 'document'], required: true },
    sourceId: { type: String, required: true },
    concepts: { type: [conceptSchema], default: [] },
  },
  { timestamps: true },
);

conceptListSchema.index({ ownerId: 1, sourceType: 1, sourceId: 1, createdAt: -1 });

export const ConceptList = model<IConceptList>('ConceptList', conceptListSchema);

import { Schema, model } from 'mongoose';

export interface ICard {
  front: string;
  back: string;
}

// ownerId, workspaceId, and sourceId mirror req.userId's type (string, the JWT
// `sub` claim) rather than Schema.Types.ObjectId — the service layer treats
// them as opaque identifiers, never casts or interprets them, and every query
// filters on them as-is.
export interface IFlashcardSet {
  ownerId: string;
  workspaceId: string;
  sourceType: 'note' | 'document';
  sourceId: string;
  cards: ICard[];
  createdAt: Date;
  updatedAt: Date;
}

const cardSchema = new Schema<ICard>(
  {
    front: { type: String, required: true },
    back: { type: String, required: true },
  },
  { _id: false },
);

const flashcardSetSchema = new Schema<IFlashcardSet>(
  {
    ownerId: { type: String, required: true },
    workspaceId: { type: String, required: true },
    sourceType: { type: String, enum: ['note', 'document'], required: true },
    sourceId: { type: String, required: true },
    cards: { type: [cardSchema], default: [] },
  },
  { timestamps: true },
);

flashcardSetSchema.index({ ownerId: 1, sourceType: 1, sourceId: 1, createdAt: -1 });

export const FlashcardSet = model<IFlashcardSet>('FlashcardSet', flashcardSetSchema);

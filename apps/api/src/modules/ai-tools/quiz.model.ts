import { Schema, model } from 'mongoose';

export interface IQuestion {
  question: string;
  answer: string;
}

// ownerId, workspaceId, and sourceId mirror req.userId's type (string, the JWT
// `sub` claim) rather than Schema.Types.ObjectId — the service layer treats
// them as opaque identifiers, never casts or interprets them, and every query
// filters on them as-is.
export interface IQuiz {
  ownerId: string;
  workspaceId: string;
  sourceType: 'note' | 'document';
  sourceId: string;
  questions: IQuestion[];
  createdAt: Date;
  updatedAt: Date;
}

const questionSchema = new Schema<IQuestion>(
  {
    question: { type: String, required: true },
    answer: { type: String, required: true },
  },
  { _id: false },
);

const quizSchema = new Schema<IQuiz>(
  {
    ownerId: { type: String, required: true },
    workspaceId: { type: String, required: true },
    sourceType: { type: String, enum: ['note', 'document'], required: true },
    sourceId: { type: String, required: true },
    questions: { type: [questionSchema], default: [] },
  },
  { timestamps: true },
);

quizSchema.index({ ownerId: 1, sourceType: 1, sourceId: 1, createdAt: -1 });

export const Quiz = model<IQuiz>('Quiz', quizSchema);

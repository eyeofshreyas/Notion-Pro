import { Schema, model } from 'mongoose';

export interface IMessageSource {
  sourceType: 'note' | 'document';
  sourceId: string;
  chunkId: string;
  title: string;
  pageNumber: number | null;
  excerpt: string;
}

export interface IMessage {
  conversationId: string;
  ownerId: string;
  role: 'user' | 'assistant';
  content: string;
  sources: IMessageSource[];
  createdAt: Date;
}

const messageSourceSchema = new Schema<IMessageSource>(
  {
    sourceType: { type: String, enum: ['note', 'document'], required: true },
    sourceId: { type: String, required: true },
    chunkId: { type: String, required: true },
    title: { type: String, required: true },
    pageNumber: { type: Number, default: null },
    excerpt: { type: String, required: true },
  },
  { _id: false },
);

const messageSchema = new Schema<IMessage>(
  {
    conversationId: { type: String, required: true },
    ownerId: { type: String, required: true },
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true },
    sources: { type: [messageSourceSchema], default: [] },
  },
  // Messages are never edited — only createdAt is meaningful.
  { timestamps: { createdAt: true, updatedAt: false } },
);

messageSchema.index({ conversationId: 1, createdAt: 1 });

export const Message = model<IMessage>('Message', messageSchema);

import { Schema, model } from 'mongoose';

// ownerId and workspaceId mirror req.userId's type (string, the JWT
// `sub` claim) rather than Schema.Types.ObjectId — the service layer treats
// them as opaque identifiers, never casts or interprets them, and every
// query filters on them as-is. Same convention Note/Document already use.
export interface IConversation {
  ownerId: string;
  workspaceId: string;
  title: string;
  scope: { type: 'workspace' | 'selected_sources'; sourceIds: string[] };
  createdAt: Date;
  updatedAt: Date;
}

const conversationScopeSchema = new Schema(
  {
    type: { type: String, enum: ['workspace', 'selected_sources'], required: true },
    sourceIds: { type: [String], default: [] },
  },
  { _id: false },
);

const conversationSchema = new Schema<IConversation>(
  {
    ownerId: { type: String, required: true },
    workspaceId: { type: String, required: true },
    title: { type: String, required: true, default: 'New conversation' },
    scope: { type: conversationScopeSchema, required: true },
  },
  { timestamps: true },
);

// Backs the recency-ordered conversation list — updatedAt is bumped on
// every new message (askQuestion), not just on rename.
conversationSchema.index({ ownerId: 1, workspaceId: 1, updatedAt: -1 });

export const Conversation = model<IConversation>('Conversation', conversationSchema);

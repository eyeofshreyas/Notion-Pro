import { Schema, model } from 'mongoose';

// ownerId mirrors req.userId's type (string, the JWT `sub` claim) rather than
// Schema.Types.ObjectId — the service layer treats it as an opaque owner
// identifier, never casts or interprets it, and every query filters on it
// as-is.
export interface IWorkspace {
  ownerId: string;
  name: string;
  description?: string;
  createdAt: Date;
  updatedAt: Date;
}

const workspaceSchema = new Schema<IWorkspace>(
  {
    ownerId: { type: String, required: true },
    name: { type: String, required: true },
    description: { type: String },
  },
  { timestamps: true },
);

// Every workspace query in workspace.service.ts filters by ownerId (and list
// also sorts/paginates by _id within that scope) — this index serves both.
workspaceSchema.index({ ownerId: 1, _id: -1 });

export const Workspace = model<IWorkspace>('Workspace', workspaceSchema);

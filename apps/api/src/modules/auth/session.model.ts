import { Schema, model, Types } from 'mongoose';

export interface ISession {
  userId: Types.ObjectId;
  familyId: Types.ObjectId;
  refreshTokenHash: string;
  revoked: boolean;
  userAgent?: string;
  ip?: string;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const sessionSchema = new Schema<ISession>(
  {
    userId: { type: Schema.Types.ObjectId, required: true },
    familyId: { type: Schema.Types.ObjectId, required: true },
    refreshTokenHash: { type: String, required: true, select: false },
    revoked: { type: Boolean, required: true, default: false },
    userAgent: { type: String },
    ip: { type: String },
    expiresAt: { type: Date, required: true },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        delete ret.refreshTokenHash;
        return ret;
      },
    },
  },
);

sessionSchema.index({ userId: 1, familyId: 1 });
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
sessionSchema.index({ refreshTokenHash: 1 }, { unique: true });
sessionSchema.index({ familyId: 1 });

export const Session = model<ISession>('Session', sessionSchema);

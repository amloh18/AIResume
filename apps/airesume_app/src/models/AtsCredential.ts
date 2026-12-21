import mongoose, { Document, Schema, Model } from 'mongoose';

export type AtsCredentialProvider = 'workday' | 'icims' | 'smartrecruiters' | 'other';
export type AtsCredentialStatus =
  | 'pending_verification'
  | 'active'
  | 'captcha_blocked'
  | 'invalid';

export interface IAtsCredential extends Document {
  userId: mongoose.Types.ObjectId | string;
  atsType: AtsCredentialProvider;
  tenantHost: string;
  company?: string;
  email: string;
  encryptedPassword: string;
  status: AtsCredentialStatus;
  verifiedAt?: Date;
  lastUsedAt?: Date;
  lastError?: string;
  createdAt: Date;
  updatedAt: Date;
}

const AtsCredentialSchema = new Schema<IAtsCredential>(
  {
    userId: {
      type: Schema.Types.Mixed,
      required: true,
      index: true,
    },
    atsType: {
      type: String,
      required: true,
      enum: ['workday', 'icims', 'smartrecruiters', 'other'],
      default: 'workday',
    },
    tenantHost: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    company: {
      type: String,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    encryptedPassword: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      required: true,
      enum: ['pending_verification', 'active', 'captcha_blocked', 'invalid'],
      default: 'pending_verification',
    },
    verifiedAt: {
      type: Date,
    },
    lastUsedAt: {
      type: Date,
    },
    lastError: {
      type: String,
    },
  },
  {
    timestamps: true,
  }
);

AtsCredentialSchema.index({ userId: 1, atsType: 1, tenantHost: 1 }, { unique: true });

export const AtsCredential: Model<IAtsCredential> =
  mongoose.models.AtsCredential ||
  mongoose.model<IAtsCredential>('AtsCredential', AtsCredentialSchema);

export default AtsCredential;

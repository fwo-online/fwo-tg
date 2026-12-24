import mongoose, { Schema } from 'mongoose';

export interface StartupChangelogMeta {
  _id: string;
  lastBuildId: string | null;
  lastAnnouncedVersion: string | null;
  lastAnnouncedAt: Date | null;
}

const serverMetaSchema = new Schema<StartupChangelogMeta>(
  {
    _id: { required: true, type: String },
    lastAnnouncedAt: { default: null, type: Date },
    lastAnnouncedVersion: { default: null, type: String },
    lastBuildId: { default: null, type: String },
  },
  {
    collection: 'server_meta',
    versionKey: false,
  },
);

export const ServerMetaModel = mongoose.model<StartupChangelogMeta>('ServerMeta', serverMetaSchema);

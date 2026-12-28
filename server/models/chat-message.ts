import type { ChatChannel } from '@fwo/shared';
import mongoose, { Schema, type Types } from 'mongoose';

export type ChatAuthorDocument = { id: string; nick: string; clan?: string };

export interface ChatMessageDoc {
  _id: Types.ObjectId;
  channel: ChatChannel;
  game?: Types.ObjectId;
  author: ChatAuthorDocument;
  text: string;
  createdAt: Date;
  expiresAt?: Date;
  deletedAt?: Date;
}

const chatAuthorSchema = new Schema<ChatAuthorDocument>(
  {
    id: { type: String, required: true },
    nick: { type: String, required: true },
    clan: { type: String },
  },
  { _id: false },
);

const chatMessageSchema = new Schema<ChatMessageDoc>(
  {
    channel: { type: String, required: true },
    game: { type: Schema.Types.ObjectId, ref: 'Game' },
    author: { type: chatAuthorSchema, required: true },
    text: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
    expiresAt: { type: Date },
    deletedAt: { type: Date },
  },
  {
    collection: 'chat_messages',
    versionKey: false,
  },
);

chatMessageSchema.index({ channel: 1, createdAt: -1 });
chatMessageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, sparse: true });

export const ChatMessageModel = mongoose.model<ChatMessageDoc>('ChatMessage', chatMessageSchema);

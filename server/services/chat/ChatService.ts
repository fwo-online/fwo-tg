import {
  CHAT_GLOBAL_CHANNEL,
  CHAT_HISTORY_PAGE_SIZE,
  CHAT_RATE_LIMIT_MAX,
  CHAT_RATE_LIMIT_WINDOW_MS,
  type ChatAuthor,
  type ChatChannel,
  type ChatHistoryPayload,
  type ChatMessage,
  isChatChannel,
  validateChatText,
} from '@fwo/shared';
import ValidationError from '@/arena/errors/ValidationError';
import { type ChatMessageDoc, ChatMessageModel } from '@/models/chat-message';
import { SlidingWindowRateLimiter } from './rateLimiter';

export type ChatMessageRecord = {
  id: string;
  channel: ChatChannel;
  author: ChatAuthor;
  text: string;
  createdAt: Date;
  expiresAt?: Date;
};

export interface ChatRepository {
  create(record: ChatMessageRecord): Promise<ChatMessageRecord>;
  findHistory(params: {
    channel: ChatChannel;
    before?: Date;
    limit: number;
  }): Promise<ChatMessageRecord[]>;
}

const SUPPORTED_CHANNELS: readonly ChatChannel[] = [CHAT_GLOBAL_CHANNEL];

const normalizeAuthor = (author: ChatAuthor): ChatAuthor => {
  if (author.clan === undefined) {
    return { id: author.id, nick: author.nick };
  }
  return { id: author.id, nick: author.nick, clan: author.clan };
};

export const toChatMessage = (record: ChatMessageRecord): ChatMessage => ({
  id: record.id,
  channel: record.channel,
  author: normalizeAuthor(record.author),
  text: record.text,
  createdAt: record.createdAt.toISOString(),
});

const resolveSupportedChannel = (raw: unknown): ChatChannel => {
  if (typeof raw === 'string' && isChatChannel(raw) && SUPPORTED_CHANNELS.includes(raw)) {
    return raw;
  }
  throw new ValidationError('Канал чата недоступен');
};

const toRecord = (doc: ChatMessageDoc): ChatMessageRecord => {
  const record: ChatMessageRecord = {
    id: doc._id.toString(),
    channel: doc.channel,
    author: {
      id: doc.author.id,
      nick: doc.author.nick,
      ...(doc.author.clan !== undefined ? { clan: doc.author.clan } : {}),
    },
    text: doc.text,
    createdAt: doc.createdAt,
  };

  if (doc.expiresAt !== undefined) {
    record.expiresAt = doc.expiresAt;
  }

  return record;
};

export const mongoChatRepository: ChatRepository = {
  async create(record) {
    const doc = await ChatMessageModel.create({
      channel: record.channel,
      author: normalizeAuthor(record.author),
      text: record.text,
      createdAt: record.createdAt,
      ...(record.expiresAt !== undefined ? { expiresAt: record.expiresAt } : {}),
    });

    return toRecord(doc);
  },

  async findHistory({ channel, before, limit }) {
    const docs = await ChatMessageModel.find({
      channel,
      deletedAt: { $exists: false },
      ...(before ? { createdAt: { $lt: before } } : {}),
    })
      .sort({ createdAt: -1 })
      .limit(limit)
      .exec();

    return docs.reverse().map(toRecord);
  },
};

export class ChatService {
  private readonly repository: ChatRepository;
  private readonly rateLimiter: SlidingWindowRateLimiter;
  private readonly now: () => Date;

  constructor(
    repository: ChatRepository,
    rateLimiter: SlidingWindowRateLimiter = new SlidingWindowRateLimiter(
      CHAT_RATE_LIMIT_MAX,
      CHAT_RATE_LIMIT_WINDOW_MS,
    ),
    now: () => Date = () => new Date(),
  ) {
    this.repository = repository;
    this.rateLimiter = rateLimiter;
    this.now = now;
  }

  async history(payload: { channel?: unknown; before?: unknown }): Promise<ChatHistoryPayload> {
    const channel = resolveSupportedChannel(payload.channel);

    let before: Date | undefined;
    if (payload.before !== undefined) {
      before = new Date(String(payload.before));
      if (Number.isNaN(before.getTime())) {
        throw new ValidationError('Некорректная дата истории');
      }
    }

    const records = await this.repository.findHistory({
      channel,
      before,
      limit: CHAT_HISTORY_PAGE_SIZE + 1,
    });

    const hasMore = records.length > CHAT_HISTORY_PAGE_SIZE;
    const page = hasMore ? records.slice(records.length - CHAT_HISTORY_PAGE_SIZE) : records;

    return {
      channel,
      messages: page.map(toChatMessage),
      hasMore,
    };
  }

  async send(params: {
    channel?: unknown;
    text?: unknown;
    author: ChatAuthor;
    rateLimitKey: string;
  }): Promise<ChatMessage> {
    const channel = resolveSupportedChannel(params.channel);

    const validation = validateChatText(params.text);
    if (!validation.ok) {
      throw new ValidationError(validation.error);
    }

    const now = this.now();
    const rateLimit = this.rateLimiter.consume(`${params.rateLimitKey}:${channel}`, now.getTime());
    if (!rateLimit.allowed) {
      const seconds = Math.max(1, Math.ceil(rateLimit.retryAfterMs / 1000));
      throw new ValidationError(`Слишком часто! Попробуйте через ${seconds} с.`);
    }

    const created = await this.repository.create({
      id: '',
      channel,
      author: normalizeAuthor(params.author),
      text: validation.text,
      createdAt: now,
    });

    return toChatMessage(created);
  }
}

export const chatService = new ChatService(mongoChatRepository);

import type { ChatAuthor, ChatMessage } from '@fwo/shared';

export const MAX_CACHED_MESSAGES = 200;
export const SWIPE_CLOSE_THRESHOLD_PX = 80;
export const CHAT_BOTTOM_THRESHOLD_PX = 40;
export const CHAT_PREVIEW_EMPTY = 'Чат';

const compareChatMessages = (a: ChatMessage, b: ChatMessage): number => {
  const timeDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
  if (!Number.isNaN(timeDiff) && timeDiff !== 0) {
    return timeDiff;
  }
  return a.id.localeCompare(b.id);
};

// Dedup by id (later entry wins), sort ascending by createdAt (tie-break by id).
export const mergeChatMessages = (
  current: ChatMessage[],
  incoming: ChatMessage[],
): ChatMessage[] => {
  const byId = new Map<string, ChatMessage>();
  for (const message of current) {
    byId.set(message.id, message);
  }
  for (const message of incoming) {
    byId.set(message.id, message);
  }
  return [...byId.values()].sort(compareChatMessages);
};

// merge + keep only last MAX_CACHED_MESSAGES
export const appendChatMessage = (current: ChatMessage[], message: ChatMessage): ChatMessage[] =>
  mergeChatMessages(current, [message]).slice(-MAX_CACHED_MESSAGES);

export const getChatAuthorName = (author: ChatAuthor): string =>
  author.clan ? `[${author.clan}] ${author.nick}` : author.nick;

// Latest message preview for the peek ticker: if no messages -> CHAT_PREVIEW_EMPTY;
// otherwise `${latest.author.nick}: ${latest.text.replace(/\s+/g, ' ').trim()}`.
export const getChatPreviewText = (messages: ChatMessage[]): string => {
  const latest = messages.at(-1);
  if (!latest) {
    return CHAT_PREVIEW_EMPTY;
  }
  return `${latest.author.nick}: ${latest.text.replace(/\s+/g, ' ').trim()}`;
};

// Local time HH:MM zero-padded; returns '' for invalid date.
export const formatChatTime = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
};

// Peek ticker is hidden on battle screens. True for hash/path starting with /game or #/game
// followed by end of string or '/'; false otherwise.
export const isChatTickerHidden = (path: string): boolean => /^#?\/game(\/|$)/.test(path);

export const shouldCloseDrawerOnSwipe = (
  offsetPx: number,
  thresholdPx = SWIPE_CLOSE_THRESHOLD_PX,
): boolean => offsetPx >= thresholdPx;

// Do not start a header drag / pointer capture when pressing an interactive control
// (e.g. the close button), otherwise pointer capture steals the click from it.
export const shouldStartDrawerDrag = (target: EventTarget | null): boolean => {
  const element = target as { closest?: (selector: string) => unknown } | null;
  const button = element?.closest?.('button');
  return button === null || button === undefined;
};

export const isChatNearBottom = (
  {
    scrollHeight,
    scrollTop,
    clientHeight,
  }: { scrollHeight: number; scrollTop: number; clientHeight: number },
  thresholdPx = CHAT_BOTTOM_THRESHOLD_PX,
): boolean => scrollHeight - scrollTop - clientHeight <= thresholdPx;

export const wasChatTrimmed = (
  previousOldestId: string | undefined,
  nextOldestId: string | undefined,
): boolean =>
  previousOldestId !== undefined && nextOldestId !== undefined && previousOldestId !== nextOldestId;

import {
  CHAT_GLOBAL_CHANNEL,
  type ChatChannel,
  type ChatMessage,
  validateChatText,
} from '@fwo/shared';
import { onMount } from 'svelte';
import { getSocket } from '$lib/constext/socket';
import { createRequestRunner } from '$lib/utils/create-request.svelte';
import { onSocket } from '$lib/utils/on-socket';
import { appendChatMessage, MAX_CACHED_MESSAGES, mergeChatMessages, wasChatTrimmed } from './chat';

const HISTORY_LOAD_ERROR = 'Не удалось загрузить историю чата';
const SEND_ERROR = 'Не удалось отправить сообщение';

export const useChat = () => {
  const socket = getSocket();

  let channel = $state<ChatChannel>(CHAT_GLOBAL_CHANNEL);
  let messages = $state.raw<ChatMessage[]>([]);
  let isOpen = $state(false);
  let unreadCount = $state(0);
  let hasMore = $state(false);

  const appendMessage = (message: ChatMessage) => {
    const previousOldestId = messages[0]?.id;
    const nextMessages = appendChatMessage(messages, message);
    messages = nextMessages;
    if (wasChatTrimmed(previousOldestId, nextMessages[0]?.id)) {
      hasMore = true;
    }
  };

  const loadHistoryRequest = createRequestRunner(async () => {
    const res = await socket.emitWithAck('chat:history', { channel }).catch(() => {
      throw new Error(HISTORY_LOAD_ERROR);
    });

    if (res.error) {
      throw new Error(res.message ?? HISTORY_LOAD_ERROR);
    }

    messages = mergeChatMessages(messages, res.messages).slice(-MAX_CACHED_MESSAGES);
    hasMore = res.hasMore;
  });

  const loadOlderRequest = createRequestRunner(async (before: string) => {
    const res = await socket.emitWithAck('chat:history', { channel, before }).catch(() => {
      throw new Error(HISTORY_LOAD_ERROR);
    });

    if (res.error) {
      throw new Error(res.message ?? HISTORY_LOAD_ERROR);
    }

    messages = mergeChatMessages(res.messages, messages);
    hasMore = res.hasMore;
  });

  const sendRequest = createRequestRunner(async (rawText: string) => {
    const validation = validateChatText(rawText);
    if (!validation.ok) {
      throw new Error(validation.error);
    }

    const res = await socket
      .emitWithAck('chat:send', { channel, text: validation.text })
      .catch(() => {
        throw new Error(SEND_ERROR);
      });

    if (res.error) {
      throw new Error(res.message ?? SEND_ERROR);
    }

    appendMessage(res.message);
    return true;
  });

  const loadHistory = async () => {
    if (loadHistoryRequest.pending) {
      return;
    }

    await loadHistoryRequest.run();
  };

  const loadOlder = async () => {
    if (loadOlderRequest.pending || !hasMore) {
      return;
    }

    const oldest = messages[0];
    if (!oldest) {
      return;
    }

    await loadOlderRequest.run(oldest.createdAt);
  };

  const send = async (rawText: string): Promise<boolean> => {
    if (sendRequest.pending) {
      return false;
    }

    return (await sendRequest.run(rawText)) === true;
  };

  onSocket('chat:new', (message) => {
    if (message.channel !== channel) {
      return;
    }

    appendMessage(message);

    if (!isOpen) {
      unreadCount += 1;
    }
  });

  onMount(() => {
    void loadHistory();
  });

  const open = () => {
    isOpen = true;
    unreadCount = 0;
  };

  const close = () => {
    isOpen = false;
  };

  const toggle = () => {
    if (isOpen) {
      close();
    } else {
      open();
    }
  };

  return {
    loadHistory,
    loadOlder,
    send,
    open,
    close,
    toggle,
    get channel() {
      return channel;
    },
    get messages() {
      return messages;
    },
    get isOpen() {
      return isOpen;
    },
    get unreadCount() {
      return unreadCount;
    },
    get hasMore() {
      return hasMore;
    },
    get isLoading() {
      return loadHistoryRequest.pending;
    },
    get isLoadingOlder() {
      return loadOlderRequest.pending;
    },
    get isSending() {
      return sendRequest.pending;
    },
  };
};

export type ChatStore = ReturnType<typeof useChat>;

export default useChat;

import {
  CHAT_GLOBAL_CHANNEL,
  type ChatChannel,
  type ChatMessage,
  validateChatText,
} from '@fwo/shared';
import { onMount } from 'svelte';
import { popup } from '$lib/components/Popup/popup.svelte';
import { getSocket } from '$lib/constext/socket';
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
  let isLoading = $state(false);
  let isLoadingOlder = $state(false);
  let isSending = $state(false);

  const loadHistory = async () => {
    if (isLoading) {
      return;
    }

    isLoading = true;

    try {
      const res = await socket.emitWithAck('chat:history', { channel });

      if (res.error) {
        popup.info({ message: res.message ?? HISTORY_LOAD_ERROR });
        return;
      }

      messages = mergeChatMessages(messages, res.messages).slice(-MAX_CACHED_MESSAGES);
      hasMore = res.hasMore;
    } catch {
      popup.info({ message: HISTORY_LOAD_ERROR });
    } finally {
      isLoading = false;
    }
  };

  const loadOlder = async () => {
    if (isLoadingOlder || !hasMore) {
      return;
    }

    const oldest = messages[0];
    if (!oldest) {
      return;
    }

    isLoadingOlder = true;

    try {
      const res = await socket.emitWithAck('chat:history', {
        channel,
        before: oldest.createdAt,
      });

      if (res.error) {
        popup.info({ message: res.message ?? HISTORY_LOAD_ERROR });
        return;
      }

      messages = mergeChatMessages(res.messages, messages);
      hasMore = res.hasMore;
    } catch {
      popup.info({ message: HISTORY_LOAD_ERROR });
    } finally {
      isLoadingOlder = false;
    }
  };

  const appendMessage = (message: ChatMessage) => {
    const previousOldestId = messages[0]?.id;
    const nextMessages = appendChatMessage(messages, message);
    messages = nextMessages;
    if (wasChatTrimmed(previousOldestId, nextMessages[0]?.id)) {
      hasMore = true;
    }
  };

  const send = async (rawText: string): Promise<boolean> => {
    if (isSending) {
      return false;
    }

    const validation = validateChatText(rawText);
    if (!validation.ok) {
      popup.info({ message: validation.error });
      return false;
    }

    isSending = true;

    try {
      const res = await socket.emitWithAck('chat:send', {
        channel,
        text: validation.text,
      });

      if (res.error) {
        popup.info({ message: res.message ?? SEND_ERROR });
        return false;
      }

      appendMessage(res.message);
      return true;
    } catch {
      popup.info({ message: SEND_ERROR });
      return false;
    } finally {
      isSending = false;
    }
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
      return isLoading;
    },
    get isLoadingOlder() {
      return isLoadingOlder;
    },
    get isSending() {
      return isSending;
    },
  };
};

export type ChatStore = ReturnType<typeof useChat>;

export default useChat;

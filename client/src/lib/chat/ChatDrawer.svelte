<script lang="ts">
  import { CHAT_MESSAGE_MAX_LENGTH } from "@fwo/shared";
  import { tick } from "svelte";
  import * as BottomSheet from "svelte-bottom-sheet";
  import {
    formatChatTime,
    getChatAuthorName,
    getChatPreviewText,
    getMsUntilNextLocalMidnight,
    isChatNearBottom,
  } from "./chat";
  import type { ChatStore } from "./chat.svelte";

  let { chat }: { chat: ChatStore } = $props();

  let draft = $state("");
  let sheetOpen = $state(false);
  let listElement: HTMLDivElement | undefined = $state();
  let previousTailId: string | undefined;
  let isAtBottom = true;
  let now = $state(new Date());

  $effect(() => {
    sheetOpen = chat.isOpen;
  });

  // Keep date labels in sync with the local calendar: refresh on open and at each local midnight.
  $effect(() => {
    if (!chat.isOpen) {
      return;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleMidnightRefresh = () => {
      const current = new Date();
      now = current;
      timer = setTimeout(scheduleMidnightRefresh, getMsUntilNextLocalMidnight(current));
    };
    scheduleMidnightRefresh();

    return () => clearTimeout(timer);
  });

  const handleScroll = (event: Event) => {
    isAtBottom = isChatNearBottom(event.currentTarget as HTMLDivElement);
  };

  const loadOlder = async () => {
    if (chat.isLoadingOlder || !chat.hasMore) {
      return;
    }

    const element = listElement;
    const previousHeight = element?.scrollHeight ?? 0;
    const previousTop = element?.scrollTop ?? 0;

    await chat.loadOlder();
    await tick();

    if (!element) {
      return;
    }

    const delta = element.scrollHeight - previousHeight;
    if (delta !== 0) {
      element.scrollTop = Math.max(0, previousTop + delta);
    }
  };

  const submit = async () => {
    const text = draft;
    const ok = await chat.send(text);
    if (ok && draft === text) {
      draft = "";
    }
  };

  const handleSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    void submit();
  };

  const handleKeydown = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (!draft.trim() || chat.isSending) {
        return;
      }
      void submit();
    }
  };

  $effect(() => {
    if (!chat.isOpen) {
      previousTailId = undefined;
      isAtBottom = true;
      return;
    }

    const tailId = chat.messages.at(-1)?.id;
    if (tailId === previousTailId) {
      return;
    }

    const isInitial = previousTailId === undefined;
    const shouldScroll = isInitial || isAtBottom;
    previousTailId = tailId;

    if (!shouldScroll) {
      return;
    }

    void tick().then(() => {
      if (listElement) {
        listElement.scrollTop = listElement.scrollHeight;
      }
    });
  });
</script>

<BottomSheet.Root
  bind:isSheetOpen={sheetOpen}
  maxHeight={0.65}
  onopen={() => chat.open()}
  onclose={() => chat.close()}
>
  <BottomSheet.Trigger
    class="w-full shrink-0 flex items-center gap-2 border-t border-black/10 px-3 py-1.5 text-xs"
    style="background-color: var(--tg-theme-bg-color); color: var(--tg-theme-text-color)"
    aria-label="Открыть чат"
  >
    <span aria-hidden="true">💬</span>
    <span class="flex-1 truncate text-left">{getChatPreviewText(chat.messages)}</span>
    {#if chat.unreadCount > 0}
      <span
        class="rounded-full px-1.5 py-0.5 text-[10px] font-bold text-white"
        style="background-color: var(--tg-theme-button-color, #2481cc)"
      >
        {chat.unreadCount > 99 ? "99+" : chat.unreadCount}
      </span>
    {/if}
  </BottomSheet.Trigger>

  <BottomSheet.Overlay class="z-40 bg-black/40" />

  <BottomSheet.Sheet
    class="z-50 flex flex-col rounded-t-2xl shadow-2xl"
    style="background-color: var(--tg-theme-bg-color); color: var(--tg-theme-text-color)"
  >
    <BottomSheet.Handle class="mx-auto mt-2 h-1 w-10 rounded-full bg-current opacity-30" />
    <header class="flex items-center justify-between px-4 py-2">
      <BottomSheet.Title class="text-sm font-bold">Общий чат</BottomSheet.Title>
      <button
        type="button"
        class="px-2 text-lg leading-none opacity-70"
        aria-label="Закрыть чат"
        onclick={() => chat.close()}
      >
        ✕
      </button>
    </header>
    <BottomSheet.Description class="sr-only">Общий чат</BottomSheet.Description>

    <BottomSheet.Content
      class="flex-1 min-h-0 overflow-y-auto px-3 py-1.5 flex flex-col gap-1"
      onscroll={handleScroll}
    >
      {#snippet child({ props })}
        <div {...props} bind:this={listElement}>
          {#if chat.isLoading && chat.messages.length === 0}
            <p class="py-4 text-center text-xs opacity-60">Загрузка истории...</p>
          {:else}
            {#if chat.hasMore}
              <div class="flex justify-center">
                <button
                  type="button"
                  class="rounded px-3 py-1 text-xs disabled:opacity-50"
                  style="background-color: var(--tg-theme-secondary-bg-color)"
                  disabled={chat.isLoadingOlder}
                  onclick={() => void loadOlder()}
                >
                  {chat.isLoadingOlder ? "Загрузка..." : "Загрузить ещё"}
                </button>
              </div>
            {/if}
            {#if chat.messages.length === 0}
              <p class="py-4 text-center text-xs opacity-60">Сообщений пока нет</p>
            {/if}
            {#each chat.messages as message (message.id)}
              <div class="flex flex-col">
                <div class="flex items-baseline gap-1.5">
                  <span class="text-xs font-bold">{getChatAuthorName(message.author)}</span>
                  <span class="text-[10px] opacity-50 whitespace-nowrap">
                    {formatChatTime(message.createdAt, now)}
                  </span>
                </div>
                <p class="whitespace-pre-wrap break-words text-sm leading-snug">{message.text}</p>
              </div>
            {/each}
          {/if}
        </div>
      {/snippet}
    </BottomSheet.Content>

    <form
      class="flex items-end gap-2 border-t px-3 pt-2 pb-content-safe-bottom"
      style="border-color: var(--tg-theme-secondary-bg-color)"
      onsubmit={handleSubmit}
    >
      <textarea
        bind:value={draft}
        rows="1"
        maxlength={CHAT_MESSAGE_MAX_LENGTH}
        placeholder="Сообщение..."
        class="min-h-0 flex-1 resize-none rounded-lg px-3 py-2 outline-none"
        style="background-color: var(--tg-theme-secondary-bg-color); color: var(--tg-theme-text-color)"
        onkeydown={handleKeydown}
      ></textarea>
      <button
        type="submit"
        class="nes-btn is-primary shrink-0 px-3 py-2 text-sm"
        aria-label="Отправить сообщение"
        disabled={chat.isSending || !draft.trim()}
      >
        ➤
      </button>
    </form>
  </BottomSheet.Sheet>
</BottomSheet.Root>

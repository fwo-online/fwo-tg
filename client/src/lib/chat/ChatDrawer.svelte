<script lang="ts">
  import { CHAT_MESSAGE_MAX_LENGTH } from "@fwo/shared";
  import { tick } from "svelte";
  import {
    formatChatTime,
    getChatAuthorName,
    getChatPreviewText,
    isChatNearBottom,
    shouldCloseDrawerOnSwipe,
    shouldStartDrawerDrag,
  } from "./chat";
  import type { ChatStore } from "./chat.svelte";

  let { chat }: { chat: ChatStore } = $props();

  let draft = $state("");
  let dragOffset = $state(0);
  let dragStartY: number | null = null;
  let isDragging = $state(false);
  let listElement: HTMLDivElement | undefined = $state();
  let previousTailId: string | undefined;
  let isAtBottom = true;

  const startDrag = (event: PointerEvent) => {
    if (!shouldStartDrawerDrag(event.target)) {
      return;
    }
    dragStartY = event.clientY;
    isDragging = true;
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
  };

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

  const moveDrag = (event: PointerEvent) => {
    if (dragStartY === null) {
      return;
    }
    dragOffset = Math.max(0, event.clientY - dragStartY);
  };

  const finishDrag = () => {
    const shouldClose = shouldCloseDrawerOnSwipe(dragOffset);
    dragOffset = 0;
    dragStartY = null;
    isDragging = false;
    if (shouldClose) {
      chat.close();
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

{#if chat.isOpen}
  <button
    type="button"
    class="fixed inset-0 z-40 bg-black/40"
    aria-label="Закрыть чат"
    onclick={() => chat.close()}
  ></button>
  <div
    role="dialog"
    aria-modal="true"
    aria-label="Общий чат"
    class={[
      "fixed left-0 right-0 bottom-0 z-50 flex h-[65%] max-h-[70vh] flex-col rounded-t-2xl shadow-2xl",
      !isDragging && "transition-transform duration-200",
    ]}
    style:background-color="var(--tg-theme-bg-color)"
    style:color="var(--tg-theme-text-color)"
    style:transform={`translateY(${dragOffset}px)`}
  >
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <header
      class="touch-none select-none"
      onpointerdown={startDrag}
      onpointermove={moveDrag}
      onpointerup={finishDrag}
      onpointercancel={finishDrag}
    >
      <div class="mx-auto mt-2 h-1 w-10 rounded-full bg-current opacity-30"></div>
      <div class="flex items-center justify-between px-4 py-2">
        <span class="text-sm font-bold">Общий чат</span>
        <button
          type="button"
          class="px-2 text-lg leading-none opacity-70"
          aria-label="Закрыть чат"
          onclick={() => chat.close()}
        >
          ✕
        </button>
      </div>
    </header>

    <div
      bind:this={listElement}
      class="flex-1 min-h-0 overflow-y-auto px-3 py-2 flex flex-col gap-2"
      onscroll={handleScroll}
    >
      {#if chat.isLoading && chat.messages.length === 0}
        <p class="py-4 text-center text-xs opacity-60">Загрузка истории...</p>
      {:else}
        {#if chat.hasMore}
          <div class="flex justify-center">
            <button
              type="button"
              class="rounded px-3 py-1 text-xs disabled:opacity-50"
              style:background-color="var(--tg-theme-secondary-bg-color)"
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
          <div class="flex flex-col gap-0.5">
            <div class="flex items-baseline gap-2">
              <span class="text-xs font-bold">{getChatAuthorName(message.author)}</span>
              <span class="text-[10px] opacity-50">{formatChatTime(message.createdAt)}</span>
            </div>
            <p class="whitespace-pre-wrap break-words text-sm">{message.text}</p>
          </div>
        {/each}
      {/if}
    </div>

    <form
      class="flex items-end gap-2 border-t px-3 pt-2 pb-content-safe-bottom"
      style:border-color="var(--tg-theme-secondary-bg-color)"
      onsubmit={handleSubmit}
    >
      <textarea
        bind:value={draft}
        rows="1"
        maxlength={CHAT_MESSAGE_MAX_LENGTH}
        placeholder="Сообщение..."
        class="min-h-0 flex-1 resize-none rounded-lg px-3 py-2 text-sm outline-none"
        style:background-color="var(--tg-theme-secondary-bg-color)"
        style:color="var(--tg-theme-text-color)"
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
  </div>
{:else}
  <button
    type="button"
    class="w-full shrink-0 flex items-center gap-2 border-t border-black/10 px-3 py-1.5 text-xs"
    style:background-color="var(--tg-theme-bg-color)"
    style:color="var(--tg-theme-text-color)"
    aria-label="Открыть чат"
    onclick={() => chat.open()}
  >
    <span aria-hidden="true">💬</span>
    <span class="flex-1 truncate text-left">{getChatPreviewText(chat.messages)}</span>
    {#if chat.unreadCount > 0}
      <span
        class="rounded-full px-1.5 py-0.5 text-[10px] font-bold text-white"
        style:background-color="var(--tg-theme-button-color, #2481cc)"
      >
        {chat.unreadCount > 99 ? "99+" : chat.unreadCount}
      </span>
    {/if}
  </button>
{/if}

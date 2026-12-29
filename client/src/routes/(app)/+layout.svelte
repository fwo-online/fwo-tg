<script lang="ts">
  import { page } from "$app/state";
  import ChatDrawer from "$lib/chat/ChatDrawer.svelte";
  import { isChatTickerHidden } from "$lib/chat/chat";
  import useChat from "$lib/chat/chat.svelte";
  import Button from "$lib/components/Button.svelte";
  import { useBackButton } from "$lib/hooks/useBackButton.svelte";
  import { useForestGuard } from "$lib/hooks/useForestGuard.svelte";
  import { useGameGuard } from "$lib/hooks/useGameGuard.svelte";
  import { useSettingsButton } from "$lib/hooks/useSettingsButton.svelte";
  import { useTowerGuard } from "$lib/hooks/useTowerGuard.svelte";

  let { children } = $props();

  const tabs = [
    {
      path: "#/character",
      text: "Персонаж",
    },
    {
      path: "#/lobby",
      text: "Мир",
    },
    {
      path: "#/agora",
      text: "Рынок",
    },
  ];

  const chat = useChat();

  useBackButton("#/character", {
    isForcedVisible: () => chat.isOpen,
    onBack: () => {
      if (chat.isOpen) {
        chat.close();
        return true;
      }
      return false;
    },
  });
  useSettingsButton();
  useGameGuard();
  useForestGuard();
  useTowerGuard();
</script>

<div class="h-full overflow-hidden flex flex-col flex-1">
  <div class="flex-1 m-4 min-h-0 flex flex-col">
    {@render children()}
  </div>
  {#if !isChatTickerHidden(page.url.hash)}
    <ChatDrawer {chat} />
  {/if}
  <div class="gap-4 px-2 w-full flex">
    {#each tabs as tab (tab.path)}
      <Button
        href={tab.path}
        class={[
          "flex-1",
          {
            "is-primary": page.url.pathname.startsWith(tab.path),
          },
        ]}
        replace
      >
        {tab.text}
      </Button>
    {/each}
  </div>
</div>

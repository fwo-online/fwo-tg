<script lang="ts">
  import type { Snippet } from "svelte";

  type Props = { error?: string | Error; action?: Snippet };

  let { error, action }: Props = $props();

  const description = $derived(error instanceof Error ? error.message : error);
</script>

<div class="flex flex-col justify-between h-screen">
  <div class="flex flex-col items-center justify-center flex-1 gap-2">
    <h2 class="text-lg font-semibold">Ошибка</h2>
    {#if description}
      <p class="text-sm opacity-70">{description}</p>
    {/if}
  </div>
  <div class="fixed bottom-4 left-2 right-2 flex flex-col pb-content-safe-bottom">
    {#if action}
      {@render action()}
    {:else}
      <button class="nes-btn" onclick={() => window.location.reload()}>Перезагрузить</button>
    {/if}
  </div>
</div>

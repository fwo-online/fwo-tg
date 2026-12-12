<script lang="ts">
  import type { GuideInline } from "@fwo/shared";
  import { goto } from "$app/navigation";
  import Button from "$lib/components/Button.svelte";
  import Card from "$lib/components/Card.svelte";
  import { guides } from "$lib/help/guides";
  import { useBackButton } from "$lib/hooks/useBackButton.svelte";
  import type { PageProps } from "./$types";

  const { data }: PageProps = $props();
  const fallbackPath = $derived(data.character ? "#/character" : "#/create");

  // svelte-ignore state_referenced_locally
  useBackButton(fallbackPath);

  let activeId = $state(guides[0].id);
  const activeGuide = $derived(
    guides.find((guide) => guide.id === activeId) ?? guides[0],
  );

  function handleBack() {
    if (history.length > 1) {
      history.back();
    } else {
      goto(data.character ? "#/character" : "#/create", { replaceState: true });
    }
  }
</script>

{#snippet InlineContent(parts: GuideInline[])}
  {#each parts as part, idx (idx)}
    {#if part.type === "bold"}
      <strong>{part.text}</strong>
    {:else if part.type === "code"}
      <code class="px-1 rounded bg-black/10 dark:bg-white/15 text-xs">
        {part.text}
      </code>
    {:else}
      {part.text}
    {/if}
  {/each}
{/snippet}

<div class="flex flex-col h-full overflow-hidden p-4 gap-3">
  <div class="flex flex-wrap gap-1.5 shrink-0">
    {#each guides as guide (guide.id)}
      <Button
        class={["p-1.5 text-xs", { "is-primary": guide.id === activeGuide.id }]}
        onclick={() => (activeId = guide.id)}
      >
        {guide.shortTitle}
      </Button>
    {/each}
  </div>

  <div class="flex-1 min-h-0 overflow-y-auto">
    <Card header={activeGuide.title}>
      <div class="flex flex-col gap-2 text-sm">
        {#each activeGuide.blocks as block, idx (idx)}
          {#if block.type === "heading"}
            <h5 class="font-bold text-sm mt-2 mb-0">{block.text}</h5>
          {:else if block.type === "paragraph"}
            <p class="mb-0 leading-snug">
              {@render InlineContent(block.content)}
            </p>
          {:else if block.type === "list"}
            <ul class="list-disc list-inside flex flex-col gap-1 mb-0 text-xs leading-snug">
              {#each block.items as item, itemIdx (itemIdx)}
                <li>{@render InlineContent(item)}</li>
              {/each}
            </ul>
          {/if}
        {/each}
      </div>
    </Card>
  </div>

  <div class="shrink-0">
    <Button class="w-full" onclick={handleBack}>Назад</Button>
  </div>
</div>

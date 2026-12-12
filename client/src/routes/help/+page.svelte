<script lang="ts">
  import SvelteMarkdown from "@humanspeak/svelte-markdown";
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
      <div class="guide-markdown text-sm">
        <SvelteMarkdown source={activeGuide.source} />
      </div>
    </Card>
  </div>

  <div class="shrink-0">
    <Button class="w-full" onclick={handleBack}>Назад</Button>
  </div>
</div>

<style>
  .guide-markdown :global(h2) {
    font-weight: 700;
    font-size: 0.9rem;
    margin-top: 0.75rem;
    margin-bottom: 0.35rem;
  }

  .guide-markdown :global(h3) {
    font-weight: 700;
    font-size: 0.85rem;
    margin-top: 0.5rem;
    margin-bottom: 0.25rem;
  }

  .guide-markdown :global(p) {
    margin-bottom: 0.5rem;
    line-height: 1.4;
  }

  .guide-markdown :global(ul),
  .guide-markdown :global(ol) {
    padding-left: 1.25rem;
    margin-bottom: 0.5rem;
    font-size: 0.8rem;
    line-height: 1.4;
  }

  .guide-markdown :global(ul) {
    list-style-type: disc;
  }

  .guide-markdown :global(ol) {
    list-style-type: decimal;
  }

  .guide-markdown :global(li) {
    margin-bottom: 0.25rem;
  }

  .guide-markdown :global(code) {
    padding: 0.1rem 0.25rem;
    border-radius: 0.25rem;
    background-color: rgb(0 0 0 / 0.1);
    font-size: 0.75rem;
  }
</style>

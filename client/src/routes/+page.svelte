<script lang="ts">
  import { goto } from "$app/navigation";

  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();

  const initialPage =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("page")
      : null;

  // svelte-ignore state_referenced_locally
  if (initialPage === "help") {
    goto("#/help", { replaceState: true });
  } else if (data.character) {
    goto("#/character");
  }
</script>

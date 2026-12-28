<script lang="ts">
  import { clanLvlCost } from "@fwo/shared";
  import { createClan } from "$lib/clan/clan.svelte";
  import Button from "$lib/components/Button.svelte";
  import Card from "$lib/components/Card.svelte";

  let name = $state("");
</script>

<Card header="Создание клана">
  <input
    class="nes-input"
    bind:value={name}
    placeholder="Введите название клана"
  />
  <p class="mt-2 text-xs opacity-60">
    От 3 до 16 символов, только буквы и цифры
  </p>

  <div class="mt-4 flex flex-col">
    <Button
      {@attach createClan.attach({ disabled: () => !name.trim() }, name)}
      class="is-primary"
    >
      Создать клан за {clanLvlCost[0]}💰
    </Button>
  </div>
</Card>

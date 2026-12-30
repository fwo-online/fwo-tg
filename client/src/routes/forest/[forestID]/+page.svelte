<script lang="ts">
  import {
    ForestEventAction,
    ForestEventType,
    ForestPhase,
    ForestState,
    type ForestStatus,
    type ItemComponent,
  } from "@fwo/shared";
  import { useInterval } from "runed";
  import { onMount } from "svelte";
  import { goto, invalidate } from "$app/navigation";
  import Button from "$lib/components/Button.svelte";
  import Card from "$lib/components/Card.svelte";
  import { componentsImageMap } from "$lib/constants/components";
  import { getCharacterContext } from "$lib/constext/character";
  import { getSocket } from "$lib/constext/socket";
  import Player from "$lib/lobby/components/Player.svelte";
  import { onSocket } from "$lib/utils/on-socket";

  const EVENT_TITLES: Record<ForestEventType, string> = {
    [ForestEventType.Wolf]: "🐺 Волк!",
    [ForestEventType.FallenTree]: "🌳 Упавшее дерево",
    [ForestEventType.Chest]: "📦 Сундук",
    [ForestEventType.Campfire]: "🔥 Костёр",
    [ForestEventType.AbandonedCamp]: "⛺ Заброшенный лагерь",
    [ForestEventType.OldTrap]: "🪤 Старый капкан",
    [ForestEventType.AbandonedSword]: "⚔️ Заброшенный меч",
    [ForestEventType.OtherPlayer]: "⚔️ Другой игрок",
  };

  const EVENT_DESCRIPTIONS: Record<ForestEventType, string> = {
    [ForestEventType.Wolf]: "Ты заметил волка впереди. Что будешь делать?",
    [ForestEventType.FallenTree]:
      "Перед тобой упавшее дерево. Можно разрубить на доски.",
    [ForestEventType.Chest]: "Ты нашёл спрятанный сундук!",
    [ForestEventType.Campfire]: "Ты нашёл тлеющий костёр. Можно отдохнуть.",
    [ForestEventType.AbandonedCamp]:
      "Заброшенный лагерь охотников. Можно поискать полезное.",
    [ForestEventType.OldTrap]: "Старый ржавый капкан. Осторожно!",
    [ForestEventType.AbandonedSword]: "В земле торчит старый меч.",
    [ForestEventType.OtherPlayer]: "Ты встретился с другим игроком",
  };

  const ACTION_LABELS: Record<ForestEventAction, string> = {
    [ForestEventAction.PassBy]: "Пройти мимо",
    [ForestEventAction.AttackWolf]: "Атаковать",
    [ForestEventAction.Sneak]: "Прокрасться",
    [ForestEventAction.ChopTree]: "Разрубить",
    [ForestEventAction.OpenChest]: "Открыть",
    [ForestEventAction.Rest]: "Отдохнуть",
    [ForestEventAction.ScavengeCamp]: "Обыскать",
    [ForestEventAction.DisarmTrap]: "Разобрать",
    [ForestEventAction.TakeSword]: "Взять",
    [ForestEventAction.TakeCrystal]: "Взять",
    [ForestEventAction.Attack]: "Атаковать",
  };

  const PHASE_LABELS: Record<ForestPhase, string> = {
    [ForestPhase.Edge]: "🌿 Опушка",
    [ForestPhase.Wilds]: "🌲 Чаща",
    [ForestPhase.Deep]: "🌑 Глушь",
  };

  const socket = getSocket();
  const character = getCharacterContext();
  const name = $derived(character().name);
  const characterClass = $derived(character().class);

  let status = $state.raw<ForestStatus | null>(null);
  let lastResult = $state.raw<any>(null);
  let loading = $state(false);
  let connectError = $state<string | null>(null);
  let remainingSeconds = $state(0);
  const isWaiting = $derived(status?.state === ForestState.Waiting);
  const isEvent = $derived(status?.state === ForestState.Event);
  const lootComponents = $derived(
    Object.entries(status?.loot?.components ?? {}).filter(
      ([, count]) => (count ?? 0) > 0,
    ) as [ItemComponent, number][],
  );
  const lootJunk = $derived(
    Object.entries(status?.loot?.junk ?? {}).filter(([, count]) => count > 0),
  );
  const hasLoot = $derived(
    Boolean(
      status?.loot?.gold ||
        status?.loot?.exp ||
        lootComponents.length > 0 ||
        lootJunk.length > 0,
    ),
  );
  const slowdownPercent = $derived(
    Math.round(((status?.searchSpeedModifier ?? 1) - 1) * 100),
  );

  const interval = useInterval(200, {
    immediate: false,
    callback: () => {
      if (status?.currentEvent?.expiresAt) {
        const expiresAt = new Date(status.currentEvent.expiresAt).getTime();
        remainingSeconds = Math.max(
          0,
          Math.ceil((expiresAt - Date.now()) / 1000),
        );
      }
    },
  });

  $effect(() => {
    if (isEvent) {
      interval.resume();
    } else {
      interval.pause();
    }
  });

  onSocket("forest:end", async (_reason, result) => {
    character().forest = undefined;
    try {
      await invalidate("app:character");
    } finally {
      goto("#/");
    }
    // game result handled by game guard
  });

  onSocket("forest:updateStatus", (s) => {
    status = s;
    connectError = null;
  });

  onSocket("forest:eventResolved", (result) => {
    lastResult = result;
    loading = false;
  });

  onSocket("forest:battleStart", (gameID) => {
    goto(`#/game/${gameID}`);
  });

  const handleAction = async (action: ForestEventAction) => {
    loading = true;
    lastResult = null;
    try {
      const res = await socket.timeout(10000).emitWithAck("forest:handleEvent", action);
      if (!res.error && res.result && !lastResult?.resolved) {
        lastResult = res.result;
      }
    } finally {
      loading = false;
    }
  };

  const handleExit = async () => {
    try {
      await socket.timeout(10000).emitWithAck("forest:exit");
    } catch {
      // ignore exit timeout
    }
  };

  const clearLastResult = () => {
    lastResult = null;
  };

  const connectToForest = async () => {
    connectError = null;
    try {
      const res = await socket.timeout(10000).emitWithAck("forest:connect");
      if (res.error) {
        character().forest = undefined;
        goto("#/");
      } else {
        status = res;
      }
    } catch {
      connectError = "Ошибка соединения";
    }
  };

  onMount(() => {
    if (socket.connected) {
      void connectToForest();
    }
    socket.on("connect", connectToForest);

    return () => {
      socket.off("connect", connectToForest);
    };
  });
</script>

{#if !status}
  <Card header="Лес" class="m-4">
    {#if connectError}
      <div class="flex flex-col items-center gap-2 text-center">
        <div class="text-red-500 text-sm">{connectError}</div>
        <Button onclick={connectToForest} class="is-primary">Повторить</Button>
      </div>
    {:else}
      <div class="text-center">Загрузка...</div>
    {/if}
  </Card>
{:else}
  <Card header="Лес" class="m-4">
    <div class="mb-4 p-2 border-2 border-dashed">
      <Player {name} {characterClass} />
      <div class="flex justify-between items-center">
        <span>❤️ HP:</span>
        <span>{status.status.hp} / {status.status.maxHP}</span>
      </div>
      <progress
        class="nes-progress is-error h-3"
        value={status.status.hp}
        max={status.status.maxHP}
      ></progress>
    </div>

    <div class="mb-4 p-2 border-2 border-dashed text-xs">
      <div class="flex justify-between items-center mb-1">
        <span>🎒 Добыча:</span>
        {#if slowdownPercent > 0}
          <span class="text-yellow-500">⏳ +{slowdownPercent}% к поиску</span>
        {/if}
      </div>
      {#if !hasLoot}
        <div class="opacity-60">Рюкзак пуст</div>
      {:else}
        <div class="flex flex-wrap items-center gap-3">
          {#if status.loot.gold > 0}
            <span>💰 {status.loot.gold}</span>
          {/if}
          {#if status.loot.exp > 0}
            <span>✨ {status.loot.exp}</span>
          {/if}
          {#each lootComponents as [component, amount] (component)}
            <span class="inline-flex items-center gap-1">
              <img
                src={componentsImageMap[component]}
                alt={component}
                width="18"
                height="18"
              />
              <span>×{amount}</span>
            </span>
          {/each}
          {#each lootJunk as [junkName, amount] (junkName)}
            <span class="inline-flex items-center gap-1 opacity-60">
              <span>🗑️ {junkName}</span>
              <span>×{amount}</span>
            </span>
          {/each}
        </div>
      {/if}
    </div>

    {#if lastResult}
      <div
        class={[
          "mb-4 p-2 border-2",
          {
            "border-green-500": lastResult.success,
            "border-red-500": !lastResult.success,
          },
        ]}
      >
        <p class="text-sm">{lastResult.message}</p>
        {#if lastResult.reward}
          <div class="text-xs mt-1">
            {#if lastResult.reward.gold}
              <span>+{lastResult.reward.gold} 💰</span>
            {/if}
            {#if lastResult.reward.hp > 0}
              <span class="ml-2">+{lastResult.reward.hp} ❤️</span>
            {/if}
            {#if lastResult.reward.hp < 0}
              <span class="ml-2 text-red-500">{lastResult.reward.hp} ❤️</span>
            {/if}
            {#if lastResult.reward.components}
              <span class="ml-2 inline-flex items-center gap-2">
                {#each Object.entries(lastResult.reward.components) as [k, v]}
                  <span class="inline-flex items-center gap-1">
                    +{v}
                    <img
                      src={componentsImageMap[k as ItemComponent]}
                      alt={k}
                      width="16"
                      height="16"
                    />
                  </span>
                {/each}
              </span>
            {/if}
            {#if lastResult.reward.junk}
              <span class="ml-2 opacity-60">🗑️ {lastResult.reward.junk}</span>
            {/if}
          </div>
        {/if}
        {#if lastResult.resolved}
          <Button class="mt-2 text-xs" onclick={clearLastResult}>OK</Button>
        {/if}
      </div>
    {/if}

    {#if isWaiting && !lastResult}
      <div class="text-center py-8">
        <div class="text-xl mb-4">{PHASE_LABELS[status.phase]}</div>
        {#if status.escaping}
          <p>Ты ищешь выход из леса...</p>
        {:else}
          <p>Ты идёшь по лесу...</p>
        {/if}
        <p class="text-xs mt-2">Ожидание события</p>
      </div>
    {/if}

    {#if isEvent && status.currentEvent}
      <div class="text-center">
        <h3 class="text-lg mb-2">{EVENT_TITLES[status.currentEvent.type]}</h3>
        <p class="text-sm mb-4">
          {EVENT_DESCRIPTIONS[status.currentEvent.type]}
        </p>
        <div class="text-xs mb-4">
          Осталось времени: {remainingSeconds} сек
        </div>
        <div class="flex flex-col gap-2">
          {#each status.currentEvent.availableActions as action (action)}
            <Button
              onclick={() => handleAction(action)}
              disabled={loading || remainingSeconds === 0}
              class={action === ForestEventAction.PassBy ? "" : "is-primary"}
            >
              {ACTION_LABELS[action]}
            </Button>
          {/each}
        </div>
      </div>
    {/if}

    {#if isWaiting && !status.escaping && (!lastResult || lastResult.resolved)}
      <div class="mt-4">
        <Button onclick={handleExit} disabled={loading} class="w-full">
          Выйти из леса
        </Button>
      </div>
    {/if}
  </Card>
{/if}

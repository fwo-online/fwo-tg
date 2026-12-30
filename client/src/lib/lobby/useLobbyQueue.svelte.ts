import type { CharacterPublic, GameType } from '@fwo/shared';
import { onMount } from 'svelte';
import { popup } from '$lib/components/Popup/popup.svelte';
import { getCharacterContext } from '$lib/constext/character';
import { getSocket } from '$lib/constext/socket';
import { onSocket } from '$lib/utils/on-socket';
import { subscribeOnSocketConnect } from '$lib/utils/socket-lifecycle';

export const useLobbyQueue = (queue: GameType) => {
  const socket = getSocket();
  const character = getCharacterContext();

  let searchers = $state.raw<CharacterPublic[]>([]);
  const characterID = $derived(character().id);
  const isSearching = $derived(searchers.some(({ id }) => id === characterID));

  const updateSearchers = (charactersByQueue: Record<GameType, CharacterPublic[]>) => {
    searchers = charactersByQueue[queue];
  };

  onSocket('lobby:list', updateSearchers);

  const enterLobby = () => {
    socket.emitWithAck('lobby:enter').then(updateSearchers);
  };

  onMount(() => {
    const unsubscribe = subscribeOnSocketConnect(socket, enterLobby);

    return () => {
      unsubscribe();
      socket.emit('lobby:leave');
    };
  });

  const toggleSearch = async () => {
    if (isSearching) {
      socket.emit('lobby:stop');
    } else {
      const res = await socket.emitWithAck('lobby:start', queue);
      if (res.error) {
        popup.info({ message: res.message });
      }
    }
  };

  return {
    toggleSearch,
    get searchers() {
      return searchers;
    },
    get isSearching() {
      return isSearching;
    },
  };
};

import type { Action, Player } from '@/shared';

type GetAvailableTargetsParams = {
  action?: Action;
  players: Record<string, Player>;
  characterID: string;
};

export const getAvailableTargets = ({
  action,
  players,
  characterID,
}: GetAvailableTargetsParams): Player[] => {
  const clanID = players[characterID]?.clan?.id;
  const alivePlayers = Object.values(players).filter(({ alive }) => alive);

  switch (action?.orderType) {
    case 'enemy':
      return !clanID
        ? alivePlayers.filter((player) => player.id !== characterID)
        : alivePlayers.filter((player) => player.clan?.id !== clanID);

    case 'self':
      return alivePlayers.filter((player) => player.id === characterID);

    case 'teamExceptSelf':
      return !clanID
        ? []
        : alivePlayers.filter((player) => player.clan?.id === clanID && player.id !== characterID);

    case 'team':
      return !clanID
        ? alivePlayers.filter((player) => player.id === characterID)
        : alivePlayers.filter((player) => player.clan?.id === clanID);

    default:
      return alivePlayers;
  }
};

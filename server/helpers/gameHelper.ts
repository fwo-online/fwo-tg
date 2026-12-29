import {
  componentsToString,
  type GameResult,
  MonsterType,
  monstersClanName,
  reservedClanName,
} from '@fwo/shared';
import { sleep } from 'bun';
import { Types } from 'mongoose';
import { createGame as createGameApi, setGameThreadId } from '@/api/game';
import arena from '@/arena';
import GameService, { type GameOptions } from '@/arena/GameService';
import { LadderService } from '@/arena/LadderService';
import { formatDead, formatMessage } from '@/arena/LogService/utils';
import { MonsterService } from '@/arena/MonsterService/MonsterService';
import type { Player } from '@/arena/PlayersService';
import {
  ForestRewardService,
  LadderRewardService,
  PracticeRewardService,
  TowerRewardService,
} from '@/arena/RewardService';
import { RoundStatus } from '@/arena/RoundService';
import type { TowerService } from '@/arena/TowerService/TowerService';
import { sendLevelUpCongratulations } from '@/bot';
import {
  BOT_CHAT_ID,
  broadcast,
  broadcastLevelUp,
  closeTopic,
  createTopic,
} from '@/helpers/channelHelper';
import { DonationHelper } from '@/helpers/donationHelper';
import { ClanModel } from '@/models/clan';
import { maintenanceService } from '@/services/maintenance/MaintenanceService';
import { NotificationService } from '@/services/NotificationService';
import { bold } from '@/utils/formatString';

class Broadcast {
  chat: string | number;
  thread?: number;

  private constructor(chat?: string | number, thread?: number) {
    this.chat = chat ?? BOT_CHAT_ID;
    this.thread = thread;
  }

  static async createBroadcast(chat?: string | number, gameId?: number) {
    if (!chat) {
      const thread = await createTopic(`Game #${gameId}`);
      return new Broadcast(chat, thread);
    }

    return new Broadcast(chat);
  }

  async close() {
    if (this.thread) {
      await closeTopic(this.chat, this.thread);
    }
  }

  async send(data: string | string[]) {
    return broadcast(data, this.chat, this.thread);
  }
}

export async function createGame(players: string[], options?: GameOptions, chat?: string) {
  const gameDoc = await createGameApi(players);
  const game = new GameService(players, options);
  const broadcast = await Broadcast.createBroadcast(chat, gameDoc.gameId);

  if (broadcast.thread && broadcast.thread > 1) {
    await setGameThreadId(gameDoc._id.toString(), broadcast.thread).catch((e) =>
      console.error('Failed to save game threadId:', e),
    );
  }

  game.on('start', async () => {
    broadcast.send('Игра начинается');

    // Отправка уведомлений отключенным игрокам
    await Promise.all(
      game.players.nonBotPlayers.map(async (player) => {
        const character = arena.characters[player.id];
        if (character) {
          await NotificationService.sendGameStartNotification(character, game.info.id);
        }
      }),
    ).catch((e) => console.error('[GameHelper] Failed to send game start notifications:', e));
  });

  game.on('startOrders', () => {
    broadcast.send('Пришло время делать заказы');
  });

  game.on('startRound', ({ round }) => {
    broadcast.send(`⚡️ Раунд ${round} начинается ⚡`);
  });

  game.on('endRound', async ({ log, dead }) => {
    await broadcast.send(log.map((log) => formatMessage(log)));
    if (dead.length) {
      await broadcast.send(formatDead(dead));
    }
  });

  game.on('kick', ({ reason, player }) => {
    broadcast.send(
      reason === 'run'
        ? `Игрок ${bold(player.nick)} покинул игру`
        : `Игрок ${bold(player.nick)} был выброшен из игры`,
    );
  });

  game.on('preKick', async ({ player }) => {
    const character = arena.characters[player.id];
    if (character) {
      await NotificationService.sendAfkWarningNotification(character, game.info.id);
    }
  });

  game.on('end', async ({ results }) => {
    await maintenanceService.trackPendingWork(async () => {
      const resultsByClan = Object.groupBy(
        results,
        ({ player }) => player.clan?.name ?? reservedClanName,
      );

      await broadcast.send('Игра завершена');
      await broadcast.send(`${bold`Статистика игры`}
${Object.entries(resultsByClan)
  .map(
    ([clan, players]) =>
      `${bold(clan === reservedClanName ? 'Без клана' : clan)}:\n${players?.map(resultToString).join('\n')}`,
  )
  .join('\n\n')}`);

      try {
        const promises = results.map(async (result) => {
          const character = arena.characters[result.player.id];
          if (character) {
            await character.quests.updateQuestProgress(result);
            await character.performance.addGameStat(result);

            if (!result.levelUp) {
              return;
            }

            const { newLevel, freePoints } = result.levelUp;

            // Личное сообщение
            void sendLevelUpCongratulations(
              result.player.owner,
              result.player.name,
              newLevel,
              freePoints,
            ).catch((e) => console.error('Failed to send personal level up message:', e));

            // Сообщение в канал
            void broadcastLevelUp(
              result.player.name,
              newLevel,
              result.player.class,
              result.player.clan?.name,
            ).catch((e) => console.error('Failed to broadcast level up:', e));
          }
        });

        await Promise.all(promises);
      } catch (e) {
        console.error('Failed to updateQuestProgress or game stats:', e);
      }
    });

    await sleep(10000);

    if (DonationHelper.shouldAnnounce()) {
      const donators = await DonationHelper.getDonators();

      if (donators.length) {
        await broadcast.send(`${bold('Поддержавшие проект в этом месяце:')}
  ${donators.map((donator) => `⭐ ${bold(donator.nickname)}`).join('\n')}

  Спасибо за поддержку!`);
        DonationHelper.resetLastAnnouncement();
      }
    }

    await broadcast.close();
  });

  return game.createGame(gameDoc);
}

const resultToString = (result: GameResult) =>
  `\t${result.winner ? '🏆' : '👤'} ${result.player.name} получает ${[
    `${result.exp}📖`,
    `${result.gold}💰`,
    `${result.components ? `${componentsToString(result.components)}` : ''}`,
    `${result.item ? result.item.info.name : ''}`,
  ]
    .filter(Boolean)
    .join(', ')}`;

export async function createLadderGame(players: string[]) {
  const game = await createGame(players);

  if (!game) {
    return;
  }

  const reward = new LadderRewardService(game);
  const ladder = new LadderService(game);

  game.on('beforeEnd', async ({ draw }) => {
    const rewards = await reward.giveRewards(draw);
    await ladder.saveGameStats(rewards);

    game.end(rewards);
  });

  game.on('end', () => {
    arena.mm.reset('ladder');
  });

  return game;
}

export async function createTowerGame(tower: TowerService, isBoss: boolean) {
  const game = await createGame(tower.init);

  if (!game) {
    return;
  }

  game.on('startOrders', () => {
    game.players.aliveBotPlayers.filter(MonsterService.isMonster).forEach((bot) => {
      bot.ai.makeOrder(game);
    });
  });

  const reward = new TowerRewardService(game, tower, isBoss);

  game.on('beforeEnd', async ({ draw }) => {
    const rewards = await reward.giveRewards(draw);

    game.end(rewards);
  });

  return game;
}

export const createPracticeGame = async (player: string) => {
  const character = arena.characters[player];
  const game = await createGame(
    [player],
    {
      type: 'practice',
      round: { timeouts: { [RoundStatus.INIT]: 2000, [RoundStatus.START_ROUND]: 5000 } },
    },
    character.owner,
  );

  if (!game) {
    return;
  }

  const skeleton = MonsterService.createByType(MonsterType.Skeleton, character.lvl);

  game.addPlayers([skeleton]);

  const clan = new ClanModel({
    owner: new Types.ObjectId(),
    name: monstersClanName,
  });

  game.players.botPlayers.forEach((monster) => {
    monster.clan = clan;
    clan.players.push(arena.characters[monster.id].charObj);
  });
  game.emit('players', game.players.players);

  game.on('startOrders', () => skeleton.ai.makeOrder(game));

  const reward = new PracticeRewardService(game);

  game.on('beforeEnd', async ({ draw }) => {
    const rewards = await reward.giveRewards(draw);
    game.end(rewards);
  });
};

export async function createForestGame(player: Player, enemy: Player) {
  const game = await createGame(
    [],
    {
      round: { timeouts: { [RoundStatus.INIT]: 1000, [RoundStatus.START_ROUND]: 3000 } },
    },
    enemy.isBot ? player.owner : undefined,
  );

  if (!game) {
    return;
  }

  game.addPlayers([player, enemy]);

  // Создаём клан для монстра
  const clan = new ClanModel({
    owner: new Types.ObjectId(),
    name: monstersClanName,
  });

  game.players.botPlayers.forEach((bot) => {
    bot.clan = clan;
    clan.players.push(arena.characters[bot.id].charObj);
  });
  game.emit('players', game.players.players);

  // AI монстра делает ходы
  game.on('startOrders', () => {
    game.players.aliveBotPlayers.filter(MonsterService.isMonster).forEach((bot) => {
      bot.ai.makeOrder(game);
    });
  });

  const reward = new ForestRewardService(game);

  game.on('beforeEnd', async ({ draw }) => {
    const rewards = await reward.giveRewards(draw);
    game.end(rewards);
  });

  return game;
}

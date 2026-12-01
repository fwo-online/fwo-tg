import { sleep } from 'bun';
import type { Api } from 'grammy';
import { GrammyError } from 'grammy';
import { getMassMessageOptedOutOwners } from '@/api/character';
import arena from '@/arena';
import type { CharacterService } from '@/arena/CharacterService';
import { ClanService } from '@/arena/ClanService';
import type GameService from '@/arena/GameService';
import { profsData } from '@/data/profs';
import { bold, italic } from '@/utils/formatString';
import { createTTLCache } from '@/utils/ttlCache';

export const MASS_MESSAGE_BATCH_SIZE = 25;
export const MASS_MESSAGE_BATCH_DELAY_MS = 1100;

const MASS_MESSAGE_OPTED_OUT_CACHE_TTL_MS = 5 * 60 * 1000;

const massMessageOptedOutCache = createTTLCache(
  getMassMessageOptedOutOwners,
  MASS_MESSAGE_OPTED_OUT_CACHE_TTL_MS,
);

export const resetMassMessageOptedOutCache = massMessageOptedOutCache.reset;

/** Экранирование спецсимволов legacy Markdown в пользовательском тексте */
export function escapeMarkdownText(text: string): string {
  return text.replace(/([_*[`])/g, '\\$1');
}

function getProfIcon(prof: string): string {
  return (profsData as Record<string, { icon: string } | undefined>)[prof]?.icon ?? '⚔️';
}

export function formatMassMessage(prof: string, nickname: string, text: string): string {
  return `📢 ${bold(`${getProfIcon(prof)}${nickname}`)}: ${italic(escapeMarkdownText(text))}`;
}

export function formatBattleMessage(prof: string, nickname: string, text: string): string {
  return `⚔️ ${bold(`${getProfIcon(prof)}${nickname}`)}: ${italic(escapeMarkdownText(text))}`;
}

export function formatAnnouncement(text: string): string {
  return `📢 ${bold('Объявление')}:\n\n${italic(escapeMarkdownText(text))}`;
}

export type MassMessageAudience = 'clan' | 'game' | 'game-alive';

/** Текущий бой персонажа; у мёртвого `gameId` сброшен, поэтому ищем перебором */
export function resolveSenderGame(character: CharacterService): GameService | undefined {
  if (character.currentGame) {
    return character.currentGame;
  }

  return Object.values(arena.games).find((game) => game?.players.getById(character.id));
}

export async function resolveRecipients(
  audience: MassMessageAudience,
  opts: { includeOwner: string; clanId?: string; game?: GameService },
): Promise<string[]> {
  let owners: string[] = [];

  switch (audience) {
    case 'clan': {
      if (!opts.clanId) {
        owners = [];
        break;
      }

      const clan = arena.clans.get(opts.clanId) ?? (await ClanService.getClanById(opts.clanId));
      owners = clan.players.map((player) => player.owner);
      break;
    }
    case 'game':
      owners = opts.game?.players.nonBotPlayers.map((player) => player.owner) ?? [];
      break;
    case 'game-alive':
      owners = opts.game?.players.aliveNonBotPlayers.map((player) => player.owner) ?? [];
      break;
  }

  const recipients = new Set(owners);
  // Отправитель всегда получает свою копию
  recipients.add(opts.includeOwner);

  const optedOut = await massMessageOptedOutCache.get();
  for (const owner of optedOut) {
    if (owner !== opts.includeOwner) {
      recipients.delete(owner);
    }
  }

  return [...recipients];
}

async function sendMessageWithRetry(api: Api, owner: string, message: string): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await api.sendMessage(owner, message, { parse_mode: 'Markdown' });
      return true;
    } catch (e) {
      if (!(e instanceof GrammyError) || e.error_code !== 429) {
        console.error('Mass message delivery failed:', owner, e);
        return false;
      }

      if (attempt === 1) {
        console.error('Mass message delivery failed after retry:', owner, e);
        return false;
      }

      const retryAfter = e.parameters?.retry_after ?? 3;
      await sleep(retryAfter * 1000 + 500);
    }
  }

  return false;
}

export async function sendMassMessage(
  api: Api,
  opts: { message: string; recipients: string[] },
): Promise<void> {
  let sent = 0;

  for (const owner of opts.recipients) {
    const delivered = await sendMessageWithRetry(api, owner, opts.message);

    if (delivered) {
      sent += 1;

      if (sent % MASS_MESSAGE_BATCH_SIZE === 0) {
        await sleep(MASS_MESSAGE_BATCH_DELAY_MS);
      }
    }
  }
}

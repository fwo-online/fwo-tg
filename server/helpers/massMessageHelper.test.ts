import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import type { Api } from 'grammy';
import { GrammyError } from 'grammy';
import arena from '@/arena';
import type { CharacterService } from '@/arena/CharacterService';
import { ClanService } from '@/arena/ClanService';
import type GameService from '@/arena/GameService';
import { profsData } from '@/data/profs';
import { CharModel } from '@/models/character';
import type { Clan } from '@/models/clan';
import {
  escapeMarkdownText,
  formatAnnouncement,
  formatBattleMessage,
  formatMassMessage,
  MASS_MESSAGE_BATCH_DELAY_MS,
  MASS_MESSAGE_BATCH_SIZE,
  resetMassMessageOptedOutCache,
  resolveRecipients,
  resolveSenderGame,
  sendMassMessage,
} from './massMessageHelper';

type SendCall = {
  chatId: string | number;
  text: string;
  options?: { parse_mode?: string };
};

function createFakeApi(
  behavior: (
    chatId: string | number,
    callIndexForChat: number,
  ) => Promise<unknown> = async () => ({}),
) {
  const calls: SendCall[] = [];
  const perChatCount = new Map<string | number, number>();

  const api = {
    sendMessage: async (
      chatId: string | number,
      text: string,
      options?: { parse_mode?: string },
    ) => {
      calls.push({ chatId, text, options });
      const idx = (perChatCount.get(chatId) ?? 0) + 1;
      perChatCount.set(chatId, idx);
      return behavior(chatId, idx);
    },
  };

  return { api: api as unknown as Api, calls };
}

function createRateLimitError(retryAfter: number) {
  return new GrammyError(
    'Too Many Requests: retry later',
    {
      ok: false,
      error_code: 429,
      description: 'Too Many Requests: retry later',
      parameters: { retry_after: retryAfter },
    },
    'sendMessage',
    {},
  );
}

function createBadRequestError() {
  return new GrammyError(
    'Bad Request: chat not found',
    { ok: false, error_code: 400, description: 'Bad Request: chat not found' },
    'sendMessage',
    {},
  );
}

// Module-level кеш opt-out не должен переживать отдельный тест: иначе второй
// тест увидит список из предыдущего и не выполнит свой distinct-запрос.
afterEach(() => {
  resetMassMessageOptedOutCache();
});

describe('massMessageHelper', () => {
  const spies: { mockRestore: () => void }[] = [];

  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });

  it('escapeMarkdownText escapes legacy Markdown characters and keeps plain text', () => {
    expect(escapeMarkdownText('a_b*c`d[e')).toBe('a\\_b\\*c\\`d\\[e');
    expect(escapeMarkdownText('Привет всем')).toBe('Привет всем');
  });

  it('formatMassMessage returns "📢 *<icon><nick>*: _<escaped text>_"', () => {
    const icon = profsData.w.icon;
    expect(formatMassMessage('w', 'Ghost', 'Привет_всем')).toBe(
      `📢 *${icon}Ghost*: _Привет\\_всем_`,
    );
  });

  it('formatAnnouncement returns "📢 *Объявление*:\\n\\n_<escaped text>_"', () => {
    expect(formatAnnouncement('Текст *важно*')).toBe('📢 *Объявление*:\n\n_Текст \\*важно\\*_');
  });

  it('formatBattleMessage returns "⚔️ *<icon><nick>*: _<escaped text>_"', () => {
    const icon = profsData.w.icon;
    expect(formatBattleMessage('w', 'Ghost', 'Привет_всем')).toBe(
      `⚔️ *${icon}Ghost*: _Привет\\_всем_`,
    );
  });

  it('sendMassMessage delivers the message with parse_mode Markdown to every recipient', async () => {
    const { api, calls } = createFakeApi();

    await sendMassMessage(api, { message: 'hi', recipients: ['1', '2'] });

    expect(calls).toHaveLength(2);
    expect(calls.map((c) => c.chatId)).toEqual(['1', '2']);
    for (const call of calls) {
      expect(call.text).toBe('hi');
      expect(call.options).toEqual({ parse_mode: 'Markdown' });
    }
  });

  it('isolates a failing recipient (plain Error) and keeps delivering', async () => {
    spies.push(spyOn(console, 'error').mockImplementation(() => {}));
    const { api, calls } = createFakeApi(async (chatId) => {
      if (chatId === '2') throw new Error('Forbidden: bot was blocked by the user');
      return {};
    });

    await sendMassMessage(api, { message: 't', recipients: ['1', '2', '3'] });

    expect(calls.filter((c) => c.chatId === '1')).toHaveLength(1);
    expect(calls.filter((c) => c.chatId === '3')).toHaveLength(1);
  });

  it('retries once on 429 with parse_mode and delivers on the retry', async () => {
    const { api, calls } = createFakeApi(async (chatId, idx) => {
      if (chatId === '1' && idx === 1) throw createRateLimitError(0);
      return {};
    });

    await sendMassMessage(api, { message: 't', recipients: ['1', '2'] });

    const retried = calls.filter((c) => c.chatId === '1');
    expect(retried).toHaveLength(2);
    for (const call of retried) {
      expect(call.options).toEqual({ parse_mode: 'Markdown' });
    }
    expect(calls.filter((c) => c.chatId === '2')).toHaveLength(1);
  });

  it('retries 429 exactly once and gives up when the retry also fails', async () => {
    spies.push(spyOn(console, 'error').mockImplementation(() => {}));
    const { api, calls } = createFakeApi(async (chatId) => {
      if (chatId === '1') throw createRateLimitError(0);
      return {};
    });

    await sendMassMessage(api, { message: 't', recipients: ['1', '2'] });

    expect(calls.filter((c) => c.chatId === '1')).toHaveLength(2);
    expect(calls.filter((c) => c.chatId === '2')).toHaveLength(1);
  });

  it('does not retry a non-429 GrammyError', async () => {
    spies.push(spyOn(console, 'error').mockImplementation(() => {}));
    const { api, calls } = createFakeApi(async (chatId) => {
      if (chatId === '1') throw createBadRequestError();
      return {};
    });

    await sendMassMessage(api, { message: 't', recipients: ['1', '2'] });

    expect(calls.filter((c) => c.chatId === '1')).toHaveLength(1);
    expect(calls.filter((c) => c.chatId === '2')).toHaveLength(1);
  });

  it(
    'pauses after every batch of successful sends',
    async () => {
      const recipients = Array.from({ length: MASS_MESSAGE_BATCH_SIZE + 1 }, (_, i) => `u${i}`);
      const { api, calls } = createFakeApi();

      const started = performance.now();
      await sendMassMessage(api, { message: 't', recipients });
      const elapsed = performance.now() - started;

      expect(calls).toHaveLength(26);
      // Real pause (not mocked): at least one batch delay must have elapsed after the 25th send.
      expect(elapsed).toBeGreaterThanOrEqual(MASS_MESSAGE_BATCH_DELAY_MS - 50);
    },
    MASS_MESSAGE_BATCH_DELAY_MS + 5000,
  );
});

type PlayerStub = { owner: string; alive?: boolean; isBot?: boolean };

/** Фейковая игра: getters повторяют фильтрацию PlayersService (бот исключается, alive учитывается) */
function createGameStub(players: PlayerStub[], charIds: string[] = []): GameService {
  const normalized = players.map((p) => ({
    owner: p.owner,
    alive: p.alive ?? true,
    isBot: p.isBot ?? false,
  }));
  return {
    players: {
      getById: (id: string) => (charIds.includes(id) ? {} : undefined),
      nonBotPlayers: normalized.filter((p) => !p.isBot),
      aliveNonBotPlayers: normalized.filter((p) => !p.isBot && p.alive),
    },
  } as unknown as GameService;
}

/** Фейковый клан для `arena.clans`: важны только владельцы участников */
function createClanStub(players: Array<{ owner: string; active?: boolean }>): Clan {
  return { players } as unknown as Clan;
}

/** Мок CharModel.distinct: возвращает opt-out владельцев */
function mockDistinct(optedOutOwners: string[]) {
  return spyOn(CharModel, 'distinct').mockImplementation(((
    _field: string,
    filter: Record<string, unknown>,
  ) => {
    if ('notificationSettings.massMessages' in filter) return Promise.resolve(optedOutOwners);
    return Promise.resolve([]);
  }) as unknown as typeof CharModel.distinct);
}

/** Сколько раз мок distinct был вызван именно с opt-out фильтром */
function countOptOutQueries(spy: ReturnType<typeof mockDistinct>): number {
  return spy.mock.calls.filter(([, filter]) => {
    const f = filter as Record<string, unknown> | undefined;
    return Boolean(f && 'notificationSettings.massMessages' in f);
  }).length;
}

describe('resolveSenderGame', () => {
  afterEach(() => {
    arena.games = {};
  });

  it('returns character.currentGame without scanning arena.games', () => {
    const current = createGameStub([], ['c1']);
    const other = createGameStub([], ['c1']);
    arena.games.g2 = other;

    const character = { id: 'c1', currentGame: current } as unknown as CharacterService;

    expect(resolveSenderGame(character)).toBe(current);
  });

  it('finds the game containing the character when currentGame is unset (dead sender)', () => {
    const game = createGameStub([], ['c1']);
    arena.games.g1 = createGameStub([], ['x']);
    arena.games.g2 = game;

    const character = { id: 'c1', currentGame: undefined } as unknown as CharacterService;

    expect(resolveSenderGame(character)).toBe(game);
  });

  it('returns undefined when no game contains the character', () => {
    arena.games.g1 = createGameStub([], ['x']);

    const character = { id: 'c1', currentGame: undefined } as unknown as CharacterService;

    expect(resolveSenderGame(character)).toBeUndefined();
  });
});

describe('resolveRecipients', () => {
  let distinctSpy: ReturnType<typeof mockDistinct> | undefined;
  let clanServiceSpy: { mockRestore: () => void } | undefined;

  afterEach(() => {
    distinctSpy?.mockRestore();
    distinctSpy = undefined;
    clanServiceSpy?.mockRestore();
    clanServiceSpy = undefined;
    arena.games = {};
    arena.clans.clear();
  });

  it('clan: uses in-memory arena.clans owners, dedupes and adds includeOwner without a DB query', async () => {
    distinctSpy = mockDistinct([]);
    arena.clans.set('clan1', createClanStub([{ owner: 'o1' }, { owner: 'o2' }, { owner: 'o1' }]));

    const result = await resolveRecipients('clan', { includeOwner: 'me', clanId: 'clan1' });

    expect(result).toEqual(['o1', 'o2', 'me']);
    expect(distinctSpy.mock.calls.some(([, filter]) => 'clan' in (filter ?? {}))).toBe(false);
  });

  it('clan: falls back to ClanService.getClanById on cache miss and uses its owners', async () => {
    distinctSpy = mockDistinct([]);
    const clan = createClanStub([{ owner: 'o1' }]);
    const getClanSpy = spyOn(ClanService, 'getClanById').mockResolvedValue(clan);
    clanServiceSpy = getClanSpy;

    const result = await resolveRecipients('clan', { includeOwner: 'me', clanId: 'clan1' });

    expect(result).toEqual(['o1', 'me']);
    expect(getClanSpy).toHaveBeenCalledTimes(1);
    expect(getClanSpy).toHaveBeenCalledWith('clan1');
  });

  it('clan without clanId: returns only [includeOwner] and skips the clan query', async () => {
    distinctSpy = mockDistinct([]);

    const result = await resolveRecipients('clan', { includeOwner: 'me' });

    expect(result).toEqual(['me']);
    expect(distinctSpy.mock.calls.some(([, filter]) => 'clan' in (filter ?? {}))).toBe(false);
  });

  it('clan: members with an inactive character still receive the DM', async () => {
    distinctSpy = mockDistinct([]);
    arena.clans.set(
      'clan1',
      createClanStub([
        { owner: 'active-owner', active: true },
        { owner: 'inactive-owner', active: false },
      ]),
    );

    const result = await resolveRecipients('clan', { includeOwner: 'me', clanId: 'clan1' });

    expect(result).toEqual(['active-owner', 'inactive-owner', 'me']);
  });

  it('game: returns nonBot owners deduped plus includeOwner', async () => {
    distinctSpy = mockDistinct([]);
    const game = createGameStub([{ owner: 'a' }, { owner: 'a' }, { owner: 'b' }]);

    const result = await resolveRecipients('game', { includeOwner: 'me', game });

    expect(result.sort()).toEqual(['a', 'b', 'me']);
    expect(result).toHaveLength(3);
  });

  it('game-alive: returns only alive owners plus includeOwner even when sender is dead', async () => {
    distinctSpy = mockDistinct([]);
    const game = createGameStub([
      { owner: 'a', alive: true },
      { owner: 'b', alive: false },
      { owner: 'c', alive: true },
    ]);

    const result = await resolveRecipients('game-alive', {
      includeOwner: 'dead-sender',
      game,
    });

    expect(result.sort()).toEqual(['a', 'c', 'dead-sender']);
  });

  it('game and game-alive without a game: return only [includeOwner]', async () => {
    distinctSpy = mockDistinct([]);

    expect(await resolveRecipients('game', { includeOwner: 'me' })).toEqual(['me']);
    expect(await resolveRecipients('game-alive', { includeOwner: 'me' })).toEqual(['me']);
  });

  it('opt-out: removes opted-out owners from the base list', async () => {
    distinctSpy = mockDistinct(['o1', 'o2']);
    const game = createGameStub([{ owner: 'o1' }, { owner: 'o2' }, { owner: 'o3' }]);

    const result = await resolveRecipients('game', { includeOwner: 'me', game });

    expect(result.sort()).toEqual(['me', 'o3']);
    expect(distinctSpy).toHaveBeenCalledWith(
      'owner',
      expect.objectContaining({ 'notificationSettings.massMessages': false }),
    );
  });

  it('opt-out: the sender is exempt even when opted out', async () => {
    distinctSpy = mockDistinct(['me', 'o1']);
    const game = createGameStub([{ owner: 'me' }, { owner: 'o1' }, { owner: 'o2' }]);

    const result = await resolveRecipients('game', { includeOwner: 'me', game });

    expect(result.sort()).toEqual(['me', 'o2']);
  });

  it('bots are never recipients (faithful nonBot/alive filtering)', async () => {
    distinctSpy = mockDistinct([]);
    const game = createGameStub([
      { owner: 'human', alive: true },
      { owner: 'bot-owner', alive: true, isBot: true },
      { owner: 'dead-human', alive: false },
    ]);

    const gameResult = await resolveRecipients('game', { includeOwner: 'me', game });
    const aliveResult = await resolveRecipients('game-alive', { includeOwner: 'me', game });

    expect(gameResult).not.toContain('bot-owner');
    expect(aliveResult).not.toContain('bot-owner');
    expect(gameResult.sort()).toEqual(['dead-human', 'human', 'me']);
    expect(aliveResult.sort()).toEqual(['human', 'me']);
  });
});

describe('getMassMessageOptedOutOwners cache', () => {
  const spies: { mockRestore: () => void }[] = [];

  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
    resetMassMessageOptedOutCache();
  });

  it('runs the distinct query once and reuses the cached owners within TTL', async () => {
    const distinctSpy = mockDistinct(['o1']);
    spies.push(distinctSpy);
    const game = createGameStub([{ owner: 'o1' }, { owner: 'o2' }]);

    const first = await resolveRecipients('game', { includeOwner: 'me', game });
    const second = await resolveRecipients('game', { includeOwner: 'me', game });

    expect(first.sort()).toEqual(['me', 'o2']);
    expect(second.sort()).toEqual(['me', 'o2']);
    expect(countOptOutQueries(distinctSpy)).toBe(1);
  });

  it('re-queries after the cache is reset', async () => {
    const distinctSpy = mockDistinct(['o1']);
    spies.push(distinctSpy);
    const game = createGameStub([{ owner: 'o1' }, { owner: 'o2' }]);

    await resolveRecipients('game', { includeOwner: 'me', game });
    resetMassMessageOptedOutCache();
    await resolveRecipients('game', { includeOwner: 'me', game });

    expect(countOptOutQueries(distinctSpy)).toBe(2);
  });

  it('re-queries after the 5 minute TTL expires', async () => {
    const distinctSpy = mockDistinct(['o1']);
    spies.push(distinctSpy);
    const game = createGameStub([{ owner: 'o1' }, { owner: 'o2' }]);

    const t0 = 1_000_000;
    let now = t0;
    const nowSpy = spyOn(Date, 'now').mockImplementation(() => now);
    spies.push(nowSpy);

    await resolveRecipients('game', { includeOwner: 'me', game });
    now = t0 + 6 * 60 * 1000;
    await resolveRecipients('game', { includeOwner: 'me', game });

    expect(countOptOutQueries(distinctSpy)).toBe(2);
  });

  it('resolveRecipients hits the opt-out query only once across consecutive calls', async () => {
    const distinctSpy = mockDistinct(['o1']);
    spies.push(distinctSpy);
    const game = createGameStub([{ owner: 'a' }, { owner: 'o1' }]);

    await resolveRecipients('game', { includeOwner: 'me', game });
    await resolveRecipients('game', { includeOwner: 'me', game });

    expect(countOptOutQueries(distinctSpy)).toBe(1);
  });
});

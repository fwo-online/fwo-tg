import { afterEach, describe, expect, it } from 'bun:test';
import { ForestState } from '@fwo/shared';
import type { InlineKeyboard } from 'grammy';
import arena from '@/arena';
import type GameService from '@/arena/GameService';
import {
  createMaintenanceCallbackHandler,
  createMaintenanceCommandHandler,
  createReadyNotifier,
  type MaintenanceCallbackContext,
  type MaintenanceCommandContext,
  parseMaintenanceCallbackData,
} from '@/bot/maintenanceHandler';
import { MaintenanceService } from '@/services/maintenance/MaintenanceService';
import TestUtils from '@/utils/testUtils';

function createSilentLogger() {
  const warnings: unknown[][] = [];
  const errors: unknown[][] = [];
  return {
    logger: {
      warn: (...args: unknown[]) => warnings.push(args),
      error: (...args: unknown[]) => errors.push(args),
    },
    warnings,
    errors,
  };
}

function createCommandMock(overrides: {
  match?: string;
  userId?: number;
  chatId?: number;
  chatType?: string;
}) {
  const replies: Array<{ text: string; reply_markup?: InlineKeyboard }> = [];
  const ctx: MaintenanceCommandContext = {
    match: overrides.match ?? '',
    from: overrides.userId !== undefined ? { id: overrides.userId } : undefined,
    chat:
      overrides.chatType !== undefined || overrides.chatId !== undefined
        ? { id: overrides.chatId ?? 100, type: overrides.chatType }
        : undefined,
    async reply(text, options) {
      replies.push({ text, reply_markup: options?.reply_markup });
    },
  };
  return { ctx, replies };
}

function createCallbackMock(overrides: {
  data?: string;
  userId?: number;
  chatId?: number;
  chatType?: string;
  editError?: Error;
}) {
  const answers: Array<{ text?: string; show_alert?: boolean } | undefined> = [];
  const edits: Array<{ text: string; reply_markup?: InlineKeyboard }> = [];
  const replies: Array<{ text: string; reply_markup?: InlineKeyboard }> = [];

  const ctx: MaintenanceCallbackContext = {
    callbackQuery: { data: overrides.data },
    from: overrides.userId !== undefined ? { id: overrides.userId } : undefined,
    chat:
      overrides.chatType !== undefined || overrides.chatId !== undefined
        ? { id: overrides.chatId ?? 100, type: overrides.chatType }
        : undefined,
    async answerCallbackQuery(options) {
      answers.push(options);
    },
    async editMessageText(text, options) {
      if (overrides.editError) {
        throw overrides.editError;
      }
      edits.push({ text, reply_markup: options?.reply_markup });
    },
    async reply(text, options) {
      replies.push({ text, reply_markup: options?.reply_markup });
    },
  };
  return { ctx, answers, edits, replies };
}

function getCallbackDatas(keyboard?: InlineKeyboard): string[] {
  if (!keyboard) return [];
  return keyboard.inline_keyboard
    .flat()
    .map((btn) => ('callback_data' in btn ? btn.callback_data : ''))
    .filter(Boolean);
}

describe('maintenanceHandler helpers', () => {
  it('parses valid maintenance callback payloads only', () => {
    expect(parseMaintenanceCallbackData('maint:start')).toBe('start');
    expect(parseMaintenanceCallbackData('maint:refresh')).toBe('refresh');
    expect(parseMaintenanceCallbackData('maint:cancel')).toBe('cancel');
    expect(parseMaintenanceCallbackData('maint:evacuate_ask')).toBe('evacuate_ask');
    expect(parseMaintenanceCallbackData('maint:evacuate_run')).toBe('evacuate_run');
    expect(parseMaintenanceCallbackData('maint:unknown')).toBeNull();
    expect(parseMaintenanceCallbackData('deploy:ask:sha-1234567')).toBeNull();
  });
});

describe('createMaintenanceCommandHandler', () => {
  afterEach(() => {
    arena.games = {};
    arena.towers = {};
  });

  it('silently ignores /maintenance in group chats and rejects non-admins or failed checks', async () => {
    const { logger } = createSilentLogger();
    const service = new MaintenanceService({ settleDelayMs: 20 });
    const handler = createMaintenanceCommandHandler({
      isAdmin: async (userId) => userId === 12345,
      service,
      logger,
    });

    const groupMock = createCommandMock({ userId: 12345, chatId: -100, chatType: 'supergroup' });
    await handler(groupMock.ctx);
    expect(groupMock.replies).toHaveLength(0);

    const outsiderMock = createCommandMock({ userId: 99999, chatId: 99999, chatType: 'private' });
    await handler(outsiderMock.ctx);
    expect(outsiderMock.replies).toHaveLength(1);
    expect(outsiderMock.replies[0].text).toBe('Нет доступа');

    // Fail-closed when no predicate is injected
    const defaultHandler = createMaintenanceCommandHandler({ service, logger });
    const noPredicateMock = createCommandMock({
      userId: 12345,
      chatId: 12345,
      chatType: 'private',
    });
    await defaultHandler(noPredicateMock.ctx);
    expect(noPredicateMock.replies[0].text).toBe('Нет доступа');

    // Fail-closed when the admin check rejects
    const failingHandler = createMaintenanceCommandHandler({
      isAdmin: async () => {
        throw new Error('Telegram API unavailable');
      },
      service,
      logger,
    });
    const failingMock = createCommandMock({ userId: 12345, chatId: 12345, chatType: 'private' });
    await failingHandler(failingMock.ctx);
    expect(failingMock.replies).toHaveLength(1);
    expect(failingMock.replies[0].text).toBe('Нет доступа');
  });

  it('supports /maintenance status, start, and cancel for authorized admin', async () => {
    const { logger } = createSilentLogger();
    const service = new MaintenanceService({
      settleDelayMs: 20,
      clearAllQueues: () => 2,
    });
    const checkedUserIds: number[] = [];
    const handler = createMaintenanceCommandHandler({
      isAdmin: async (userId) => {
        checkedUserIds.push(userId);
        return true;
      },
      service,
      logger,
    });

    const statusMock = createCommandMock({ userId: 12345, chatId: 12345, chatType: 'private' });
    await handler(statusMock.ctx);
    expect(statusMock.replies[0].text).toContain('Сервер работает штатно');
    expect(getCallbackDatas(statusMock.replies[0].reply_markup)).toContain('maint:start');

    // With active game -> start enters draining
    arena.games.g1 = {
      info: { id: 'g1' },
      players: { nonBotPlayers: [{ nick: 'Hero' }], players: [{ nick: 'Hero' }] },
    } as unknown as GameService;

    const startMock = createCommandMock({
      match: 'start',
      userId: 12345,
      chatId: 12345,
      chatType: 'private',
    });
    await handler(startMock.ctx);
    expect(service.getState()).toBe('draining');
    expect(startMock.replies[0].text).toContain('Режим обновления включён');
    expect(startMock.replies[0].text).toContain('Сброшено из очередей: 2');
    // No forests -> evacuate button is hidden
    expect(getCallbackDatas(startMock.replies[0].reply_markup)).not.toContain('maint:evacuate_ask');

    const cancelMock = createCommandMock({
      match: 'cancel',
      userId: 12345,
      chatId: 12345,
      chatType: 'private',
    });
    await handler(cancelMock.ctx);
    expect(service.getState()).toBe('running');
    expect(cancelMock.replies[0].text).toContain('Режим обновления отменён');
    expect(checkedUserIds).toEqual([12345, 12345, 12345]);
  });
});

describe('createMaintenanceCallbackHandler', () => {
  afterEach(() => {
    arena.games = {};
    arena.towers = {};
  });

  it('rejects unauthorized callback queries and non-private chats with alert', async () => {
    const { logger } = createSilentLogger();
    const service = new MaintenanceService({ settleDelayMs: 20 });
    const handler = createMaintenanceCallbackHandler({
      isAdmin: async (userId) => userId === 12345,
      service,
      logger,
    });

    const wrongUser = createCallbackMock({
      data: 'maint:start',
      userId: 777,
      chatId: 777,
      chatType: 'private',
    });
    await handler(wrongUser.ctx);
    expect(wrongUser.answers).toEqual([{ text: 'Нет доступа', show_alert: true }]);
    expect(service.getState()).toBe('running');

    const groupChat = createCallbackMock({
      data: 'maint:start',
      userId: 12345,
      chatId: -100,
      chatType: 'group',
    });
    await handler(groupChat.ctx);
    expect(groupChat.answers).toEqual([{ text: 'Нет доступа', show_alert: true }]);
    expect(service.getState()).toBe('running');

    // Fail-closed when no predicate is injected
    const defaultHandler = createMaintenanceCallbackHandler({ service, logger });
    const noPredicate = createCallbackMock({
      data: 'maint:start',
      userId: 12345,
      chatId: 12345,
      chatType: 'private',
    });
    await defaultHandler(noPredicate.ctx);
    expect(noPredicate.answers).toEqual([{ text: 'Нет доступа', show_alert: true }]);
    expect(service.getState()).toBe('running');

    // Fail-closed when the admin check rejects
    const failingHandler = createMaintenanceCallbackHandler({
      isAdmin: async () => {
        throw new Error('Telegram API unavailable');
      },
      service,
      logger,
    });
    const failingCheck = createCallbackMock({
      data: 'maint:start',
      userId: 12345,
      chatId: 12345,
      chatType: 'private',
    });
    await failingHandler(failingCheck.ctx);
    expect(failingCheck.answers).toEqual([{ text: 'Нет доступа', show_alert: true }]);
    expect(service.getState()).toBe('running');
  });

  it('handles two-step forest evacuation flow and message-not-modified error gracefully', async () => {
    const { logger } = createSilentLogger();
    const service = new MaintenanceService({ settleDelayMs: 20 });
    const handler = createMaintenanceCallbackHandler({
      isAdmin: async (userId) => userId === 12345,
      service,
      logger,
    });

    const { forestService } = await TestUtils.createForest();
    forestService.forest.state = ForestState.Waiting;

    // Start drain via callback
    const startCb = createCallbackMock({
      data: 'maint:start',
      userId: 12345,
      chatId: 12345,
      chatType: 'private',
    });
    await handler(startCb.ctx);
    expect(service.getState()).toBe('draining');
    expect(getCallbackDatas(startCb.edits[0].reply_markup)).toContain('maint:evacuate_ask');

    // Step 1: ask confirmation
    const askCb = createCallbackMock({
      data: 'maint:evacuate_ask',
      userId: 12345,
      chatId: 12345,
      chatType: 'private',
    });
    await handler(askCb.ctx);
    expect(askCb.edits[0].text).toContain('Безопасно эвакуировать всех из леса (1)');
    expect(getCallbackDatas(askCb.edits[0].reply_markup)).toEqual([
      'maint:evacuate_run',
      'maint:refresh',
    ]);

    // Step 2: run evacuation
    const runCb = createCallbackMock({
      data: 'maint:evacuate_run',
      userId: 12345,
      chatId: 12345,
      chatType: 'private',
    });
    await handler(runCb.ctx);
    expect(runCb.edits[0].text).toContain('Эвакуировано из леса: 1');
    expect(arena.forests[forestService.id]).toBeUndefined();

    // Message not modified error on refresh
    const refreshCb = createCallbackMock({
      data: 'maint:refresh',
      userId: 12345,
      chatId: 12345,
      chatType: 'private',
      editError: new Error('Bad Request: message is not modified'),
    });
    await handler(refreshCb.ctx);
    expect(refreshCb.answers).toEqual([{ text: 'Статус актуален' }]);
  });
});

describe('createReadyNotifier', () => {
  it('sends ready notification to all subscribed admins even if one delivery fails', async () => {
    const { logger, errors } = createSilentLogger();
    const sent: Array<{ chatId: number; text: string; callbacks: string[] }> = [];

    const notifier = createReadyNotifier(async (chatId, text, options) => {
      if (chatId === 200) {
        throw new Error('Forbidden: bot was blocked by the user');
      }
      sent.push({ chatId, text, callbacks: getCallbackDatas(options?.reply_markup) });
    }, logger);

    const service = new MaintenanceService({ settleDelayMs: 20 });
    await notifier({ snapshot: service.getSnapshot(), notifyChatIds: [100, 200, 300] });

    expect(sent).toHaveLength(2);
    expect(sent.map((item) => item.chatId)).toEqual([100, 300]);
    expect(sent[0].text).toContain('Все бои и походы завершены');
    expect(sent[0].callbacks).toEqual(['maint:cancel']);
    expect(errors).toHaveLength(1);
  });
});

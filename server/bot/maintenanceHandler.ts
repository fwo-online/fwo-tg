import { type Bot, type Context, InlineKeyboard } from 'grammy';
import { BOT_CHAT_ID, checkUserIsChannelAdmin } from '@/helpers/channelHelper';
import {
  type MaintenanceService,
  type MaintenanceSnapshot,
  maintenanceService,
} from '@/services/maintenance/MaintenanceService';

export const MAINTENANCE_CALLBACK_PREFIX = 'maint:';
export type MaintenanceCallbackAction =
  | 'refresh'
  | 'start'
  | 'cancel'
  | 'evacuate_ask'
  | 'evacuate_run';

const VALID_ACTIONS = new Set<string>([
  'refresh',
  'start',
  'cancel',
  'evacuate_ask',
  'evacuate_run',
]);

export interface MaintenanceCommandContext {
  match?: string | RegExpMatchArray;
  from?: { id: number };
  chat?: { id: number; type?: string };
  reply: (text: string, options?: { reply_markup?: InlineKeyboard }) => Promise<unknown>;
}

export interface MaintenanceCallbackContext {
  callbackQuery?: {
    data?: string;
  };
  from?: { id: number };
  chat?: { id: number; type?: string };
  answerCallbackQuery: (options?: { text?: string; show_alert?: boolean }) => Promise<unknown>;
  editMessageText: (text: string, options?: { reply_markup?: InlineKeyboard }) => Promise<unknown>;
  reply: (text: string, options?: { reply_markup?: InlineKeyboard }) => Promise<unknown>;
}

export interface MaintenanceHandlerLogger {
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
}

export interface MaintenanceHandlerOptions {
  /** Проверка, является ли пользователь администратором основного канала. В `registerMaintenanceHandler` по умолчанию — `checkUserIsChannelAdmin`, в фабриках обработчиков — fail-closed. */
  isAdmin?: (userId: number) => Promise<boolean>;
  service?: MaintenanceService;
  logger?: MaintenanceHandlerLogger;
}

const failClosedAdminCheck = async () => false;

async function isMaintenanceAdmin(
  isAdmin: (userId: number) => Promise<boolean>,
  userId: number | undefined,
  logger: MaintenanceHandlerLogger,
): Promise<boolean> {
  if (userId === undefined) {
    return false;
  }
  try {
    return (await isAdmin(userId)) === true;
  } catch (error) {
    logger.warn(
      `Maintenance admin check failed: userId=${userId}`,
      error instanceof Error ? error.message : String(error),
    );
    return false;
  }
}

export function parseMaintenanceCallbackData(data: string): MaintenanceCallbackAction | null {
  if (!data.startsWith(MAINTENANCE_CALLBACK_PREFIX)) {
    return null;
  }
  const action = data.slice(MAINTENANCE_CALLBACK_PREFIX.length);
  return VALID_ACTIONS.has(action) ? (action as MaintenanceCallbackAction) : null;
}

export function buildRunningKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('🛑 Включить режим обновления', 'maint:start')
    .row()
    .text('🔄 Обновить', 'maint:refresh');
}

export function buildDrainingKeyboard(hasForests: boolean): InlineKeyboard {
  const keyboard = new InlineKeyboard().text('🔄 Обновить статус', 'maint:refresh');
  if (hasForests) {
    keyboard.row().text('🌲 Эвакуировать лес (с лутом)', 'maint:evacuate_ask');
  }
  keyboard.row().text('▶️ Отменить и открыть вход', 'maint:cancel');
  return keyboard;
}

export function buildReadyKeyboard(): InlineKeyboard {
  return new InlineKeyboard().text('▶️ Отменить и открыть вход', 'maint:cancel');
}

export function buildEvacuateConfirmKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text('✅ Да, эвакуировать', 'maint:evacuate_run')
    .text('❌ Назад', 'maint:refresh');
}

export function buildStatusKeyboard(snapshot: MaintenanceSnapshot): InlineKeyboard {
  if (snapshot.state === 'running') {
    return buildRunningKeyboard();
  }
  if (snapshot.state === 'draining') {
    return buildDrainingKeyboard(snapshot.forests.length > 0);
  }
  return buildReadyKeyboard();
}

function formatActiveLines(snapshot: MaintenanceSnapshot): string[] {
  const gameDetails =
    snapshot.standaloneGames.length > 0
      ? ` (${snapshot.standaloneGames.map((g) => g.players.join(', ') || g.id).join('; ')})`
      : '';

  const forestDetails =
    snapshot.forests.length > 0
      ? ` (${snapshot.forests
          .map((f) => {
            const tags: string[] = [];
            if (f.inBattle) tags.push('в бою');
            if (f.evacuateAfterBattle) tags.push('эвакуация');
            return tags.length > 0 ? `${f.playerName} [${tags.join(', ')}]` : f.playerName;
          })
          .join(', ')})`
      : '';

  const towerDetails =
    snapshot.towers.length > 0
      ? ` (${snapshot.towers
          .map((t) => {
            const suffix = t.inBattle ? ' [в бою]' : '';
            return `ур. ${t.lvl}: ${t.players.join(', ')}${suffix}`;
          })
          .join('; ')})`
      : '';

  const lines = [
    `⚔️ Бои (арена/тренировка): ${snapshot.standaloneGames.length}${gameDetails}`,
    `🌲 Походы в лес: ${snapshot.forests.length}${forestDetails}`,
    `🏰 Башня: ${snapshot.towers.length}${towerDetails}`,
  ];

  if (snapshot.state === 'running') {
    lines.push(`⏳ В очередях поиска: ${snapshot.queuedPlayers}`);
  } else if (
    snapshot.rawCounts.pendingWork > 0 &&
    snapshot.standaloneGames.length === 0 &&
    snapshot.forests.length === 0 &&
    snapshot.towers.length === 0
  ) {
    lines.push(`⏳ Завершаются сохранения: ${snapshot.rawCounts.pendingWork}`);
  }

  return lines;
}

export function formatReadyNotification(): string {
  return [
    '✅ Все бои и походы завершены!',
    'Сервер готов к перезапуску / обновлению контейнера.',
    'Вход в новые бои и лес остаётся закрытым до рестарта.',
  ].join('\n');
}

export function formatMaintenanceStatus(
  snapshot: MaintenanceSnapshot,
  extraLines: string[] = [],
): string {
  if (snapshot.state === 'running') {
    const header = extraLines.length > 0 ? extraLines.join('\n') : '🟢 Сервер работает штатно';
    return [header, '', ...formatActiveLines(snapshot)].join('\n');
  }

  if (snapshot.state === 'ready') {
    const lines = [formatReadyNotification()];
    if (extraLines.length > 0) {
      lines.push('', ...extraLines);
    }
    return lines.join('\n');
  }

  const lines = [
    '🟡 Режим обновления включён (ожидание завершения)',
    'Новые бои и походы в лес закрыты.',
  ];
  if (extraLines.length > 0) {
    lines.push(...extraLines);
  }
  lines.push(
    '',
    'Осталось дождаться:',
    ...formatActiveLines(snapshot),
    '',
    'Когда всё завершится, я пришлю уведомление.',
  );
  return lines.join('\n');
}

export function formatEvacuateConfirm(forestCount: number): string {
  return [
    `⚠️ Безопасно эвакуировать всех из леса (${forestCount})?`,
    'Игроки получат весь собранный лут и опыт без штрафа.',
    'Те, кто сейчас в бою, будут эвакуированы сразу после боя.',
  ].join('\n');
}

async function safeAnswerCallback(
  ctx: MaintenanceCallbackContext,
  options?: { text?: string; show_alert?: boolean },
): Promise<void> {
  try {
    await ctx.answerCallbackQuery(options);
  } catch {
    // Ignore expired callback query
  }
}

async function safeEditStatusMessage(
  ctx: MaintenanceCallbackContext,
  text: string,
  reply_markup: InlineKeyboard,
  ackText: string | undefined,
  logger: MaintenanceHandlerLogger,
): Promise<void> {
  try {
    await ctx.editMessageText(text, { reply_markup });
    await safeAnswerCallback(ctx, ackText ? { text: ackText } : undefined);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.toLowerCase().includes('message is not modified')) {
      await safeAnswerCallback(ctx, { text: 'Статус актуален' });
      return;
    }
    logger.warn('Failed to edit maintenance message:', message);
    await safeAnswerCallback(ctx, { text: 'Не удалось обновить сообщение' });
  }
}

export function createMaintenanceCommandHandler(options: MaintenanceHandlerOptions = {}) {
  const isAdmin = options.isAdmin ?? failClosedAdminCheck;
  const service = options.service ?? maintenanceService;
  const logger = options.logger ?? console;

  return async (ctx: MaintenanceCommandContext): Promise<void> => {
    // В групповых чатах и каналах команду игнорируем молча
    if (ctx.chat?.type !== 'private') {
      return;
    }

    const userId = ctx.from?.id;
    if (!(await isMaintenanceAdmin(isAdmin, userId, logger))) {
      logger.warn(
        `Unauthorized /maintenance command attempt: userId=${String(userId ?? 'unknown')}`,
      );
      await ctx.reply('Нет доступа');
      return;
    }

    const rawArg = typeof ctx.match === 'string' ? ctx.match.trim().toLowerCase() : '';
    const chatId = ctx.chat.id;

    if (rawArg === '' || rawArg === 'status') {
      service.subscribeReadyNotification(chatId);
      const snapshot = service.getSnapshot();
      await ctx.reply(formatMaintenanceStatus(snapshot), {
        reply_markup: buildStatusKeyboard(snapshot),
      });
      return;
    }

    if (rawArg === 'start') {
      const result = service.startDrain(chatId);
      const extraLines: string[] = [];
      if (!result.alreadyActive && result.clearedQueuedPlayers > 0) {
        extraLines.push(`Сброшено из очередей: ${result.clearedQueuedPlayers}.`);
      }
      await ctx.reply(formatMaintenanceStatus(result.snapshot, extraLines), {
        reply_markup: buildStatusKeyboard(result.snapshot),
      });
      return;
    }

    if (rawArg === 'cancel') {
      const snapshot = service.cancelDrain();
      await ctx.reply(
        formatMaintenanceStatus(snapshot, [
          '🟢 Режим обновления отменён. Вход в бои и лес снова открыт.',
        ]),
        { reply_markup: buildRunningKeyboard() },
      );
      return;
    }

    await ctx.reply('Использование: /maintenance [status|start|cancel]');
  };
}

export function createMaintenanceCallbackHandler(options: MaintenanceHandlerOptions = {}) {
  const isAdmin = options.isAdmin ?? failClosedAdminCheck;
  const service = options.service ?? maintenanceService;
  const logger = options.logger ?? console;

  return async (ctx: MaintenanceCallbackContext): Promise<void> => {
    const data = ctx.callbackQuery?.data;
    if (!data?.startsWith(MAINTENANCE_CALLBACK_PREFIX)) {
      return;
    }

    const userId = ctx.from?.id;
    const chatType = ctx.chat?.type;
    const isAllowed = chatType === 'private' && (await isMaintenanceAdmin(isAdmin, userId, logger));
    if (!isAllowed) {
      logger.warn(
        `Unauthorized maintenance callback attempt: userId=${String(userId ?? 'unknown')} chatType=${String(chatType ?? 'unknown')}`,
      );
      await safeAnswerCallback(ctx, { text: 'Нет доступа', show_alert: true });
      return;
    }

    const action = parseMaintenanceCallbackData(data);
    if (!action) {
      logger.warn(`Invalid maintenance callback payload from userId=${userId}`);
      await safeAnswerCallback(ctx, { text: 'Неизвестное действие', show_alert: true });
      return;
    }

    const chatId = ctx.chat?.id;

    if (action === 'refresh') {
      if (chatId !== undefined) {
        service.subscribeReadyNotification(chatId);
      }
      const snapshot = service.getSnapshot();
      await safeEditStatusMessage(
        ctx,
        formatMaintenanceStatus(snapshot),
        buildStatusKeyboard(snapshot),
        'Статус обновлён',
        logger,
      );
      return;
    }

    if (action === 'start') {
      const result = service.startDrain(chatId);
      const extraLines: string[] = [];
      if (!result.alreadyActive && result.clearedQueuedPlayers > 0) {
        extraLines.push(`Сброшено из очередей: ${result.clearedQueuedPlayers}.`);
      }
      const ack =
        result.state === 'ready'
          ? 'Сервер готов к перезапуску'
          : result.alreadyActive
            ? 'Режим обновления уже активен'
            : 'Режим обновления включён';
      await safeEditStatusMessage(
        ctx,
        formatMaintenanceStatus(result.snapshot, extraLines),
        buildStatusKeyboard(result.snapshot),
        ack,
        logger,
      );
      return;
    }

    if (action === 'cancel') {
      const snapshot = service.cancelDrain();
      await safeEditStatusMessage(
        ctx,
        formatMaintenanceStatus(snapshot, [
          '🟢 Режим обновления отменён. Вход в бои и лес снова открыт.',
        ]),
        buildRunningKeyboard(),
        'Режим обновления отменён',
        logger,
      );
      return;
    }

    if (action === 'evacuate_ask') {
      const snapshot = service.getSnapshot();
      if (snapshot.state !== 'draining' || snapshot.forests.length === 0) {
        await safeEditStatusMessage(
          ctx,
          formatMaintenanceStatus(snapshot),
          buildStatusKeyboard(snapshot),
          'Нет активных походов в лес',
          logger,
        );
        return;
      }

      await safeEditStatusMessage(
        ctx,
        formatEvacuateConfirm(snapshot.forests.length),
        buildEvacuateConfirmKeyboard(),
        undefined,
        logger,
      );
      return;
    }

    if (action === 'evacuate_run') {
      if (service.getState() !== 'draining') {
        const snapshot = service.getSnapshot();
        await safeEditStatusMessage(
          ctx,
          formatMaintenanceStatus(snapshot),
          buildStatusKeyboard(snapshot),
          'Режим обновления не в ожидании',
          logger,
        );
        return;
      }

      if (chatId !== undefined) {
        service.subscribeReadyNotification(chatId);
      }

      const result = await service.evacuateForests();
      if (result.inFlight) {
        await safeAnswerCallback(ctx, {
          text: '⏳ Эвакуация из леса уже выполняется',
          show_alert: true,
        });
        return;
      }

      const summaryParts = [`Эвакуировано из леса: ${result.evacuatedNow}`];
      if (result.deferredAfterBattle > 0) {
        summaryParts.push(`ожидают окончания боя: ${result.deferredAfterBattle}`);
      }
      if (result.failed > 0) {
        summaryParts.push(`ошибок: ${result.failed}`);
      }

      const snapshot = service.getSnapshot();
      await safeEditStatusMessage(
        ctx,
        formatMaintenanceStatus(snapshot, [`🌲 ${summaryParts.join(', ')}.`]),
        buildStatusKeyboard(snapshot),
        'Эвакуация выполнена',
        logger,
      );
    }
  };
}

export function createReadyNotifier(
  sendMessage: (
    chatId: number,
    text: string,
    options?: { reply_markup?: InlineKeyboard },
  ) => Promise<unknown>,
  logger: MaintenanceHandlerLogger = console,
) {
  return async ({ notifyChatIds }: { snapshot: MaintenanceSnapshot; notifyChatIds: number[] }) => {
    if (notifyChatIds.length === 0) {
      return;
    }

    const text = formatReadyNotification();
    const reply_markup = buildReadyKeyboard();

    for (const chatId of notifyChatIds) {
      try {
        await sendMessage(chatId, text, { reply_markup });
      } catch (error) {
        logger.error(
          `Failed to send maintenance ready notification to chatId=${chatId}:`,
          error instanceof Error ? error.message : String(error),
        );
      }
    }
  };
}

export function registerMaintenanceHandler<C extends Context>(
  bot: Bot<C>,
  options: MaintenanceHandlerOptions = {},
): void {
  const service = options.service ?? maintenanceService;
  const logger = options.logger ?? console;
  const isAdmin =
    options.isAdmin ?? ((userId: number) => checkUserIsChannelAdmin(bot, userId, BOT_CHAT_ID));
  const resolvedOptions: MaintenanceHandlerOptions = { ...options, isAdmin };
  const commandHandler = createMaintenanceCommandHandler(resolvedOptions);
  const callbackHandler = createMaintenanceCallbackHandler(resolvedOptions);
  const readyNotifier = createReadyNotifier(
    (chatId, text, opts) => bot.api.sendMessage(chatId, text, opts),
    logger,
  );

  bot.command('maintenance', async (ctx) => {
    await commandHandler(ctx);
  });

  bot.callbackQuery(/^maint:/, async (ctx) => {
    await callbackHandler(ctx);
  });

  service.on('ready', (payload) => {
    void readyNotifier(payload);
  });
}

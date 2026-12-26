import { type Bot, type Context, InlineKeyboard } from 'grammy';

export const IMAGE_TAG_REGEX = /^sha-[0-9a-f]{7,40}$/;
export const DEPLOY_CALLBACK_REGEX = /^deploy:(ask|cancel|run):(sha-[0-9a-f]{7,40})$/;
export const DEPLOY_WORKFLOW_FILE = 'deploy-prod.yml';
export const DEFAULT_DEPLOY_REPO = 'fwo-online/fwo-tg';
export const DEFAULT_DEPLOY_COOLDOWN_MS = 15_000;
const REQUEST_TIMEOUT_MS = 10_000;
const ACTIVE_RUN_STATUSES = new Set(['in_progress', 'queued', 'waiting']);

export type DeployAction = 'ask' | 'cancel' | 'run';

export interface ParsedDeployCallback {
  action: DeployAction;
  imageTag: string;
}

export interface DeployHandlerConfig {
  adminIds: Set<number>;
  githubToken: string;
  repo: string;
}

export interface DeployCallbackContext {
  callbackQuery?: {
    data?: string;
    message?: {
      text?: string;
    };
  };
  from?: {
    id: number;
  };
  chat?: {
    type?: string;
  };
  answerCallbackQuery: (options?: { text?: string; show_alert?: boolean }) => Promise<unknown>;
  editMessageReplyMarkup: (options?: { reply_markup?: InlineKeyboard }) => Promise<unknown>;
  editMessageText: (text: string, options?: { reply_markup?: InlineKeyboard }) => Promise<unknown>;
  reply: (text: string) => Promise<unknown>;
}

export interface DeployHandlerLogger {
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
}

export interface DeployHandlerOptions {
  getConfig?: () => DeployHandlerConfig;
  fetchImpl?: typeof fetch;
  now?: () => number;
  cooldownMs?: number;
  logger?: DeployHandlerLogger;
}

export function parseAdminIds(raw: string | undefined): Set<number> {
  if (!raw) {
    return new Set();
  }

  const ids = new Set<number>();
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isSafeInteger(parsed) && parsed > 0) {
        ids.add(parsed);
      }
    }
  }
  return ids;
}

export function readDeployConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): DeployHandlerConfig {
  return {
    adminIds: parseAdminIds(env.DEPLOY_ADMIN_IDS),
    githubToken: env.GITHUB_DEPLOY_TOKEN?.trim() ?? '',
    repo: env.GITHUB_DEPLOY_REPO?.trim() || DEFAULT_DEPLOY_REPO,
  };
}

export function parseDeployCallbackData(data: string): ParsedDeployCallback | null {
  const match = DEPLOY_CALLBACK_REGEX.exec(data);
  if (!match) {
    return null;
  }

  return {
    action: match[1] as DeployAction,
    imageTag: match[2],
  };
}

export function buildPromoteKeyboard(imageTag: string): InlineKeyboard {
  return new InlineKeyboard().text(`🚀 Выкатить в prod (${imageTag})`, `deploy:ask:${imageTag}`);
}

export function buildConfirmKeyboard(imageTag: string): InlineKeyboard {
  return new InlineKeyboard()
    .text(`✅ Да, выкатить ${imageTag}`, `deploy:run:${imageTag}`)
    .text('❌ Отмена', `deploy:cancel:${imageTag}`);
}

function buildGithubHeaders(token: string): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'fwo-tg-bot',
  };
}

async function safeRestorePromoteKeyboard(
  ctx: DeployCallbackContext,
  imageTag: string,
): Promise<void> {
  try {
    await ctx.editMessageReplyMarkup({ reply_markup: buildPromoteKeyboard(imageTag) });
  } catch {
    // Message might be unchanged or already edited
  }
}

export function createDeployCallbackHandler(options: DeployHandlerOptions = {}) {
  const getConfig = options.getConfig ?? readDeployConfigFromEnv;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => Date.now());
  const cooldownMs = options.cooldownMs ?? DEFAULT_DEPLOY_COOLDOWN_MS;
  const logger = options.logger ?? console;

  // Global in-memory serialization within a single prod-bot process
  let deployDispatchInFlight = false;
  let cooldownUntil = 0;

  return async (ctx: DeployCallbackContext): Promise<void> => {
    const data = ctx.callbackQuery?.data;
    if (!data?.startsWith('deploy:')) {
      return;
    }

    const config = getConfig();
    if (config.adminIds.size === 0 || !config.githubToken) {
      logger.warn('Deploy callback rejected: deploy handler is not configured');
      await ctx.answerCallbackQuery({ text: 'Нет доступа', show_alert: true });
      return;
    }

    const userId = ctx.from?.id;
    const chatType = ctx.chat?.type;
    if (!userId || !config.adminIds.has(userId) || chatType !== 'private') {
      logger.warn(
        `Unauthorized deploy callback attempt: userId=${String(userId ?? 'unknown')} chatType=${String(chatType ?? 'unknown')}`,
      );
      await ctx.answerCallbackQuery({ text: 'Нет доступа', show_alert: true });
      return;
    }

    const parsed = parseDeployCallbackData(data);
    if (!parsed) {
      logger.warn(`Invalid deploy callback payload received from userId=${userId}`);
      await ctx.answerCallbackQuery({ text: 'Некорректный формат тега', show_alert: true });
      return;
    }

    const { action, imageTag } = parsed;

    if (action === 'ask') {
      await ctx.editMessageReplyMarkup({ reply_markup: buildConfirmKeyboard(imageTag) });
      await ctx.answerCallbackQuery();
      return;
    }

    if (action === 'cancel') {
      await ctx.editMessageReplyMarkup({ reply_markup: buildPromoteKeyboard(imageTag) });
      await ctx.answerCallbackQuery({ text: 'Отменено' });
      return;
    }

    if (deployDispatchInFlight || now() < cooldownUntil) {
      await ctx.answerCallbackQuery({
        text: '⏳ Запуск прод-деплоя уже обрабатывается, попробуйте через несколько секунд',
        show_alert: true,
      });
      return;
    }

    deployDispatchInFlight = true;
    try {
      const runsUrl = `https://api.github.com/repos/${config.repo}/actions/workflows/${DEPLOY_WORKFLOW_FILE}/runs?per_page=5`;
      const runsResponse = await fetchImpl(runsUrl, {
        method: 'GET',
        headers: buildGithubHeaders(config.githubToken),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (!runsResponse.ok) {
        logger.error(`Failed to check active prod deploy runs: HTTP ${runsResponse.status}`);
        await safeRestorePromoteKeyboard(ctx, imageTag);
        await ctx.answerCallbackQuery({
          text: `❌ Ошибка проверки GitHub Actions (HTTP ${runsResponse.status})`,
          show_alert: true,
        });
        return;
      }

      const runsPayload = (await runsResponse.json()) as {
        workflow_runs?: Array<{ status?: string; html_url?: string }>;
      };
      const activeRun = runsPayload.workflow_runs?.find(
        (run) => typeof run.status === 'string' && ACTIVE_RUN_STATUSES.has(run.status),
      );

      if (activeRun) {
        await safeRestorePromoteKeyboard(ctx, imageTag);
        await ctx.answerCallbackQuery({
          text: '⚠️ Деплой на prod уже выполняется',
          show_alert: true,
        });
        const linkSuffix = activeRun.html_url ? `: ${activeRun.html_url}` : '';
        await ctx.reply(`⚠️ Уже выполняется деплой на prod${linkSuffix}. Дождитесь завершения.`);
        return;
      }

      try {
        await ctx.editMessageReplyMarkup({ reply_markup: undefined });
      } catch {
        // Ignore if markup was already cleared
      }

      const dispatchUrl = `https://api.github.com/repos/${config.repo}/actions/workflows/${DEPLOY_WORKFLOW_FILE}/dispatches`;
      const dispatchResponse = await fetchImpl(dispatchUrl, {
        method: 'POST',
        headers: {
          ...buildGithubHeaders(config.githubToken),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ref: 'master',
          inputs: {
            image_tag: imageTag,
          },
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if (dispatchResponse.status === 204 || dispatchResponse.ok) {
        cooldownUntil = now() + cooldownMs;
        const statusLine = `⏳ Деплой ${imageTag} поставлен в запуск в GitHub Actions`;
        const originalText = ctx.callbackQuery?.message?.text;
        try {
          if (originalText) {
            await ctx.editMessageText(`${originalText}\n\n${statusLine}`);
          } else {
            await ctx.reply(statusLine);
          }
        } catch (editError) {
          logger.warn(
            `Failed to update deploy message after dispatch for ${imageTag}:`,
            editError instanceof Error ? editError.message : String(editError),
          );
          try {
            await ctx.reply(statusLine);
          } catch (replyError) {
            logger.warn(
              `Failed to send fallback deploy reply for ${imageTag}:`,
              replyError instanceof Error ? replyError.message : String(replyError),
            );
          }
        }
        try {
          await ctx.answerCallbackQuery({ text: `Деплой ${imageTag} запущен` });
        } catch (callbackError) {
          logger.warn(
            `Failed to answer callback query after dispatch for ${imageTag}:`,
            callbackError instanceof Error ? callbackError.message : String(callbackError),
          );
        }
        return;
      }

      logger.error(
        `Failed to dispatch prod deploy for ${imageTag}: HTTP ${dispatchResponse.status}`,
      );
      await safeRestorePromoteKeyboard(ctx, imageTag);
      await ctx.answerCallbackQuery({
        text: `❌ Не удалось запустить деплой (HTTP ${dispatchResponse.status})`,
        show_alert: true,
      });
      await ctx.reply(
        `❌ Не удалось запустить деплой ${imageTag} (HTTP ${dispatchResponse.status}). Попробуйте позже или запустите вручную в GitHub Actions.`,
      );
    } catch (error) {
      logger.error(
        `Deploy dispatch failed for ${imageTag}:`,
        error instanceof Error ? error.message : String(error),
      );
      await safeRestorePromoteKeyboard(ctx, imageTag);
      try {
        await ctx.answerCallbackQuery({
          text: '❌ Ошибка при обращении к GitHub API',
          show_alert: true,
        });
      } catch {
        // Ignore expired callback query
      }
      try {
        await ctx.reply(
          `❌ Ошибка при обращении к GitHub API для ${imageTag}. Попробуйте позже или запустите вручную в GitHub Actions.`,
        );
      } catch {
        // Ignore reply error
      }
    } finally {
      deployDispatchInFlight = false;
    }
  };
}

export function registerDeployHandler<C extends Context>(bot: Bot<C>): void {
  const handler = createDeployCallbackHandler();
  bot.callbackQuery(/^deploy:/, async (ctx) => {
    await handler(ctx);
  });
}

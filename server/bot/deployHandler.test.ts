import { describe, expect, it } from 'bun:test';
import {
  createDeployCallbackHandler,
  type DeployCallbackContext,
  type DeployHandlerConfig,
  parseAdminIds,
  parseDeployCallbackData,
} from '@/bot/deployHandler';

function createMockContext(overrides: {
  data?: string;
  userId?: number;
  chatType?: string;
  messageText?: string;
}) {
  const answers: Array<{ text?: string; show_alert?: boolean } | undefined> = [];
  const markupEdits: unknown[] = [];
  const textEdits: string[] = [];
  const replies: string[] = [];

  const ctx: DeployCallbackContext = {
    callbackQuery: {
      data: overrides.data,
      message: overrides.messageText !== undefined ? { text: overrides.messageText } : undefined,
    },
    from: overrides.userId !== undefined ? { id: overrides.userId } : undefined,
    chat: overrides.chatType !== undefined ? { type: overrides.chatType } : undefined,
    async answerCallbackQuery(opts) {
      answers.push(opts);
    },
    async editMessageReplyMarkup(opts) {
      markupEdits.push(opts?.reply_markup);
    },
    async editMessageText(text) {
      textEdits.push(text);
    },
    async reply(text) {
      replies.push(text);
    },
  };

  return { ctx, answers, markupEdits, textEdits, replies };
}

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

const validConfig: DeployHandlerConfig = {
  adminIds: new Set([123456]),
  githubToken: 'ghp_secret_token_never_log',
  repo: 'fwo-online/fwo-tg',
};

describe('parseAdminIds & parseDeployCallbackData', () => {
  it('parses only positive numeric Telegram IDs and ignores usernames/garbage', () => {
    const ids = parseAdminIds('12345, @admin, -5, 0, abc, 67890 ');
    expect(Array.from(ids)).toEqual([12345, 67890]);
    expect(parseAdminIds(undefined).size).toBe(0);
  });

  it('validates action and strict sha-<hex> image tag format', () => {
    expect(parseDeployCallbackData('deploy:ask:sha-a1b2c3d')).toEqual({
      action: 'ask',
      imageTag: 'sha-a1b2c3d',
    });
    expect(parseDeployCallbackData('deploy:run:sha-0123456789abcdef')).toEqual({
      action: 'run',
      imageTag: 'sha-0123456789abcdef',
    });
    expect(parseDeployCallbackData('deploy:run:latest')).toBeNull();
    expect(parseDeployCallbackData('deploy:run:sha-123;rm -rf /')).toBeNull();
    expect(parseDeployCallbackData('deploy:unknown:sha-a1b2c3d')).toBeNull();
    expect(parseDeployCallbackData('deploy:run:sha-123456')).toBeNull();
  });
});

describe('createDeployCallbackHandler', () => {
  it('fails closed when DEPLOY_ADMIN_IDS or GITHUB_DEPLOY_TOKEN is not configured', async () => {
    const { logger } = createSilentLogger();
    const handler = createDeployCallbackHandler({
      getConfig: () => ({ adminIds: new Set(), githubToken: '', repo: 'fwo-online/fwo-tg' }),
      logger,
    });

    const mock = createMockContext({
      data: 'deploy:ask:sha-a1b2c3d',
      userId: 123456,
      chatType: 'private',
    });

    await handler(mock.ctx);
    expect(mock.answers).toEqual([{ text: 'Нет доступа', show_alert: true }]);
    expect(mock.markupEdits).toEqual([]);
  });

  it('rejects unauthorized user IDs and non-private chats', async () => {
    const { logger } = createSilentLogger();
    const handler = createDeployCallbackHandler({
      getConfig: () => validConfig,
      logger,
    });

    const wrongUser = createMockContext({
      data: 'deploy:run:sha-a1b2c3d',
      userId: 999999,
      chatType: 'private',
    });
    await handler(wrongUser.ctx);
    expect(wrongUser.answers).toEqual([{ text: 'Нет доступа', show_alert: true }]);

    const groupChat = createMockContext({
      data: 'deploy:run:sha-a1b2c3d',
      userId: 123456,
      chatType: 'supergroup',
    });
    await handler(groupChat.ctx);
    expect(groupChat.answers).toEqual([{ text: 'Нет доступа', show_alert: true }]);
  });

  it('rejects invalid image tags even from an authorized admin', async () => {
    const { logger } = createSilentLogger();
    const handler = createDeployCallbackHandler({
      getConfig: () => validConfig,
      logger,
    });

    const mock = createMockContext({
      data: 'deploy:run:latest',
      userId: 123456,
      chatType: 'private',
    });
    await handler(mock.ctx);
    expect(mock.answers).toEqual([{ text: 'Некорректный формат тега', show_alert: true }]);
  });

  it('handles two-step confirmation ask -> cancel flow', async () => {
    const { logger } = createSilentLogger();
    const handler = createDeployCallbackHandler({
      getConfig: () => validConfig,
      logger,
    });

    const askMock = createMockContext({
      data: 'deploy:ask:sha-a1b2c3d',
      userId: 123456,
      chatType: 'private',
    });
    await handler(askMock.ctx);
    expect(askMock.markupEdits).toHaveLength(1);
    expect(askMock.answers).toEqual([undefined]);

    const cancelMock = createMockContext({
      data: 'deploy:cancel:sha-a1b2c3d',
      userId: 123456,
      chatType: 'private',
    });
    await handler(cancelMock.ctx);
    expect(cancelMock.markupEdits).toHaveLength(1);
    expect(cancelMock.answers).toEqual([{ text: 'Отменено' }]);
  });

  it('checks active runs, dispatches workflow on 204, updates message, and enforces cooldown', async () => {
    const calls: Array<{ url: string; method?: string; body?: string }> = [];
    let currentTime = 100_000;
    const { logger } = createSilentLogger();

    const fetchMock = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push({ url, method: init?.method, body: init?.body as string | undefined });

      if (init?.method === 'GET') {
        return new Response(JSON.stringify({ workflow_runs: [{ status: 'completed' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response(null, { status: 204 });
    }) as typeof fetch;

    const handler = createDeployCallbackHandler({
      getConfig: () => validConfig,
      fetchImpl: fetchMock,
      now: () => currentTime,
      cooldownMs: 15_000,
      logger,
    });

    const first = createMockContext({
      data: 'deploy:run:sha-a1b2c3d',
      userId: 123456,
      chatType: 'private',
      messageText: '✅ Выкачено на test: sha-a1b2c3d',
    });
    await handler(first.ctx);

    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual({
      url: 'https://api.github.com/repos/fwo-online/fwo-tg/actions/workflows/deploy-prod.yml/runs?per_page=5',
      method: 'GET',
      body: undefined,
    });
    expect(calls[1].url).toBe(
      'https://api.github.com/repos/fwo-online/fwo-tg/actions/workflows/deploy-prod.yml/dispatches',
    );
    expect(calls[1].method).toBe('POST');
    expect(JSON.parse(calls[1].body ?? '{}')).toEqual({
      ref: 'master',
      inputs: { image_tag: 'sha-a1b2c3d' },
    });
    expect(first.markupEdits).toEqual([undefined]);
    expect(first.textEdits[0]).toContain('⏳ Деплой sha-a1b2c3d поставлен в запуск');

    // Within cooldown window: rejected without calling GitHub API
    currentTime += 5_000;
    const duringCooldown = createMockContext({
      data: 'deploy:run:sha-b2c3d4e',
      userId: 123456,
      chatType: 'private',
    });
    await handler(duringCooldown.ctx);
    expect(calls).toHaveLength(2);
    expect(duringCooldown.answers[0]?.show_alert).toBe(true);

    // After cooldown expires: allowed again
    currentTime += 11_000;
    const afterCooldown = createMockContext({
      data: 'deploy:run:sha-b2c3d4e',
      userId: 123456,
      chatType: 'private',
    });
    await handler(afterCooldown.ctx);
    expect(calls).toHaveLength(4);
  });

  it('refuses to dispatch when an active or queued prod deploy run exists', async () => {
    const calls: string[] = [];
    const { logger } = createSilentLogger();

    const fetchMock = (async (input: string | URL | Request) => {
      calls.push(typeof input === 'string' ? input : input.toString());
      return new Response(
        JSON.stringify({
          workflow_runs: [
            {
              status: 'in_progress',
              html_url: 'https://github.com/fwo-online/fwo-tg/actions/runs/999',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const handler = createDeployCallbackHandler({
      getConfig: () => validConfig,
      fetchImpl: fetchMock,
      logger,
    });

    const mock = createMockContext({
      data: 'deploy:run:sha-a1b2c3d',
      userId: 123456,
      chatType: 'private',
    });
    await handler(mock.ctx);

    expect(calls).toHaveLength(1);
    expect(mock.replies[0]).toContain('https://github.com/fwo-online/fwo-tg/actions/runs/999');
    expect(mock.markupEdits).toHaveLength(1);
  });

  it('serializes concurrent deploy:run requests across different messages via global mutex', async () => {
    let resolveRuns!: (res: Response) => void;
    const runsPromise = new Promise<Response>((resolve) => {
      resolveRuns = resolve;
    });
    let fetchCount = 0;
    const { logger } = createSilentLogger();

    const fetchMock = (async (_input: string | URL | Request, init?: RequestInit) => {
      fetchCount += 1;
      if (init?.method === 'GET') {
        return runsPromise;
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    const handler = createDeployCallbackHandler({
      getConfig: () => validConfig,
      fetchImpl: fetchMock,
      logger,
    });

    const first = createMockContext({
      data: 'deploy:run:sha-1111111',
      userId: 123456,
      chatType: 'private',
    });
    const second = createMockContext({
      data: 'deploy:run:sha-2222222',
      userId: 123456,
      chatType: 'private',
    });

    const firstPending = handler(first.ctx);
    await handler(second.ctx);

    expect(second.answers[0]?.show_alert).toBe(true);
    expect(fetchCount).toBe(1);

    resolveRuns(new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 }));
    await firstPending;
    expect(fetchCount).toBe(2);
  });

  it('restores button, releases mutex, and never leaks token when GitHub API fails', async () => {
    const { logger, errors } = createSilentLogger();

    const fetchMock = (async (_input: string | URL | Request, init?: RequestInit) => {
      if (init?.method === 'GET') {
        return new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });
      }
      return new Response('Internal Server Error', { status: 500 });
    }) as typeof fetch;

    const handler = createDeployCallbackHandler({
      getConfig: () => validConfig,
      fetchImpl: fetchMock,
      logger,
    });

    const first = createMockContext({
      data: 'deploy:run:sha-a1b2c3d',
      userId: 123456,
      chatType: 'private',
    });
    await handler(first.ctx);

    // Cleared markup before dispatch, then restored promote button after 500
    expect(first.markupEdits).toHaveLength(2);
    expect(first.markupEdits[0]).toBeUndefined();
    expect(first.markupEdits[1]).toBeDefined();
    expect(first.replies[0]).toContain('HTTP 500');
    expect(JSON.stringify(errors)).not.toContain(validConfig.githubToken);

    // Mutex was released and no cooldown was set on failure -> next attempt can run immediately
    const retry = createMockContext({
      data: 'deploy:run:sha-a1b2c3d',
      userId: 123456,
      chatType: 'private',
    });
    await handler(retry.ctx);
    expect(retry.replies[0]).toContain('HTTP 500');
  });

  it('does not restore button or report GitHub failure when Telegram fails after 204 dispatch', async () => {
    const { logger } = createSilentLogger();
    const calls: string[] = [];
    let currentTime = 50_000;

    const fetchMock = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push(typeof input === 'string' ? input : input.toString());
      if (init?.method === 'GET') {
        return new Response(JSON.stringify({ workflow_runs: [] }), { status: 200 });
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    const handler = createDeployCallbackHandler({
      getConfig: () => validConfig,
      fetchImpl: fetchMock,
      now: () => currentTime,
      cooldownMs: 15_000,
      logger,
    });

    const mock = createMockContext({
      data: 'deploy:run:sha-a1b2c3d',
      userId: 123456,
      chatType: 'private',
      messageText: '✅ Выкачено на test: sha-a1b2c3d',
    });
    mock.ctx.answerCallbackQuery = async () => {
      throw new Error('query is too old');
    };
    mock.ctx.editMessageText = async () => {
      throw new Error('message not modified');
    };

    await handler(mock.ctx);

    // Keyboard was cleared before dispatch and NOT restored after 204
    expect(mock.markupEdits).toEqual([undefined]);
    // Fallback status reply sent, NO false GitHub API error reported
    expect(mock.replies).toEqual(['⏳ Деплой sha-a1b2c3d поставлен в запуск в GitHub Actions']);

    // Cooldown is still active after 204
    currentTime += 5_000;
    const second = createMockContext({
      data: 'deploy:run:sha-b2c3d4e',
      userId: 123456,
      chatType: 'private',
    });
    await handler(second.ctx);
    expect(calls).toHaveLength(2);
    expect(second.answers[0]?.show_alert).toBe(true);
  });
});

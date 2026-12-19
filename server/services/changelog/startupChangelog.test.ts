import { describe, expect, it } from 'bun:test';
import { BOT_CHAT_ID } from '@/helpers/channelHelper';
import type { StartupChangelogMeta } from '@/models/server-meta';
import { FALLBACK_SERVER_LINE } from '@/services/changelog/parser';
import {
  announceStartupChangelog,
  resolveBuildId,
  resolveChangelogConfig,
  STARTUP_CHANGELOG_META_ID,
  type StartupChangelogStore,
} from '@/services/changelog/startupChangelog';

function createMemoryStore(initial: StartupChangelogMeta | null = null) {
  let state = initial ? { ...initial } : null;
  let saveCalls = 0;

  const store: StartupChangelogStore = {
    async findById(id) {
      if (!state || state._id !== id) {
        return null;
      }
      return { ...state };
    },
    async save(meta) {
      saveCalls += 1;
      state = { ...meta };
    },
  };

  return {
    getSaveCalls: () => saveCalls,
    getState: () => state,
    store,
  };
}

describe('resolveChangelogConfig', () => {
  it('disables announcements by default in test/development and enables in production', () => {
    expect(resolveChangelogConfig({ NODE_ENV: 'test' }, '/app').enabled).toBe(false);
    expect(resolveChangelogConfig({ NODE_ENV: 'development' }, '/app').enabled).toBe(false);
    expect(resolveChangelogConfig({ NODE_ENV: 'production' }, '/app').enabled).toBe(true);
    expect(
      resolveChangelogConfig({ CHANGELOG_ENABLED: 'false', NODE_ENV: 'production' }, '/app')
        .enabled,
    ).toBe(false);
    expect(
      resolveChangelogConfig({ CHANGELOG_ENABLED: 'true', NODE_ENV: 'development' }, '/app')
        .enabled,
    ).toBe(true);
  });

  it('uses CHANGELOG_CHAT_ID and valid CHANGELOG_THREAD_ID, falling back safely on invalid thread', () => {
    const warnings: string[] = [];
    const logger = { warn: (msg: string) => warnings.push(msg) };

    const valid = resolveChangelogConfig(
      {
        CHANGELOG_CHAT_ID: '-100999',
        CHANGELOG_THREAD_ID: '42',
        NODE_ENV: 'production',
      },
      '/app',
      logger,
    );
    expect(valid.chatId).toBe('-100999');
    expect(valid.threadId).toBe(42);
    expect(warnings).toHaveLength(0);

    const invalid = resolveChangelogConfig(
      {
        CHANGELOG_THREAD_ID: 'not-a-number',
        NODE_ENV: 'production',
      },
      '/app',
      logger,
    );
    expect(invalid.chatId).toBe(BOT_CHAT_ID);
    expect(invalid.threadId).toBeUndefined();
    expect(warnings).toHaveLength(1);
  });
});

describe('resolveBuildId', () => {
  it('normalizes 40-char git BUILD_SHA to 12 chars and keeps custom build ids intact', () => {
    expect(
      resolveBuildId({
        env: { BUILD_SHA: '0123456789abcdef0123456789abcdef01234567' },
      }),
    ).toBe('0123456789ab');
    expect(resolveBuildId({ env: { BUILD_SHA: 'release-0.9.0' } })).toBe('release-0.9.0');
  });

  it('falls back to deterministic sha256 of package version and changelog content', () => {
    const a = resolveBuildId({
      changelogContent: '# Changelog\n## [0.8.0]\n- A\n',
      env: {},
      packageJsonContent: '{"version":"0.8.0"}',
    });
    const b = resolveBuildId({
      changelogContent: '# Changelog\n## [0.8.0]\n- A\n',
      env: {},
      packageJsonContent: '{"version":"0.8.0"}',
    });
    const c = resolveBuildId({
      changelogContent: '# Changelog\n## [0.8.1]\n- B\n',
      env: {},
      packageJsonContent: '{"version":"0.8.0"}',
    });

    expect(a).toBe(b);
    expect(a).toHaveLength(12);
    expect(a).not.toBe(c);
  });
});

describe('announceStartupChangelog', () => {
  const sampleChangelog = `# Changelog

## [0.8.2] - 2026-12-19
### Новое
- Новая фича

## [0.8.1] - 2026-12-13
### Новое
- Старая фича
`;

  it('skips when disabled via env or non-production NODE_ENV', async () => {
    const mem = createMemoryStore();
    const sent: Array<{ html: string; chatId: number | string; threadId?: number }> = [];

    const announced = await announceStartupChangelog({
      env: { BUILD_SHA: 'abc1234', NODE_ENV: 'test' },
      readFile: () => sampleChangelog,
      sendHtml: async (html, chatId, threadId) => {
        sent.push({ chatId, html, threadId });
      },
      store: mem.store,
    });

    expect(announced).toBe(false);
    expect(sent).toHaveLength(0);
    expect(mem.getSaveCalls()).toBe(0);
  });

  it('announces only the top section on first run and saves baseline in DB', async () => {
    const mem = createMemoryStore();
    const sent: Array<{ html: string; chatId: number | string; threadId?: number }> = [];
    const fixedDate = new Date('2026-12-19T12:00:00Z');

    const announced = await announceStartupChangelog({
      env: {
        BUILD_SHA: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        CHANGELOG_CHAT_ID: '-10012345',
        CHANGELOG_THREAD_ID: '77',
        NODE_ENV: 'production',
      },
      now: () => fixedDate,
      readFile: () => sampleChangelog,
      sendHtml: async (html, chatId, threadId) => {
        sent.push({ chatId, html, threadId });
      },
      store: mem.store,
    });

    expect(announced).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].chatId).toBe('-10012345');
    expect(sent[0].threadId).toBe(77);
    expect(sent[0].html).toContain('Вышло обновление 0.8.2');
    expect(sent[0].html).toContain('Новая фича');
    expect(sent[0].html).not.toContain('Старая фича');

    expect(mem.getState()).toEqual({
      _id: STARTUP_CHANGELOG_META_ID,
      lastAnnouncedAt: fixedDate,
      lastAnnouncedVersion: '0.8.2',
      lastBuildId: 'aaaaaaaaaaaa',
    });
  });

  it('does not re-announce when restarted with the same buildId', async () => {
    const mem = createMemoryStore({
      _id: STARTUP_CHANGELOG_META_ID,
      lastAnnouncedAt: new Date('2026-12-19T11:00:00Z'),
      lastAnnouncedVersion: '0.8.2',
      lastBuildId: 'aaaaaaaaaaaa',
    });
    const sent: string[] = [];

    const announced = await announceStartupChangelog({
      env: {
        BUILD_SHA: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        NODE_ENV: 'production',
      },
      readFile: () => sampleChangelog,
      sendHtml: async (html) => {
        sent.push(html);
      },
      store: mem.store,
    });

    expect(announced).toBe(false);
    expect(sent).toHaveLength(0);
    expect(mem.getSaveCalls()).toBe(0);
  });

  it('sends technical fallback message when buildId changed without new changelog sections', async () => {
    const mem = createMemoryStore({
      _id: STARTUP_CHANGELOG_META_ID,
      lastAnnouncedAt: new Date('2026-12-19T11:00:00Z'),
      lastAnnouncedVersion: '0.8.2',
      lastBuildId: 'aaaaaaaaaaaa',
    });
    const sent: string[] = [];

    const announced = await announceStartupChangelog({
      env: {
        BUILD_SHA: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        NODE_ENV: 'production',
      },
      readFile: () => sampleChangelog,
      sendHtml: async (html) => {
        sent.push(html);
      },
      store: mem.store,
    });

    expect(announced).toBe(true);
    expect(sent).toEqual([`🛠 <b>Обновление сервера</b>\n\n• ${FALLBACK_SERVER_LINE}`]);
    expect(mem.getState()?.lastBuildId).toBe('bbbbbbbbbbbb');
    expect(mem.getState()?.lastAnnouncedVersion).toBe('0.8.2');
  });

  it('does not update DB state and does not throw when Telegram API fails', async () => {
    const mem = createMemoryStore({
      _id: STARTUP_CHANGELOG_META_ID,
      lastAnnouncedAt: new Date('2026-12-19T11:00:00Z'),
      lastAnnouncedVersion: '0.8.1',
      lastBuildId: 'oldbuild1234',
    });
    const errors: unknown[] = [];

    const announced = await announceStartupChangelog({
      env: {
        BUILD_SHA: 'newbuild5678',
        NODE_ENV: 'production',
      },
      logger: {
        error: (...args: unknown[]) => errors.push(args),
        warn: () => {},
      },
      readFile: () => sampleChangelog,
      sendHtml: async () => {
        throw new Error('Telegram 502 Bad Gateway');
      },
      store: mem.store,
    });

    expect(announced).toBe(false);
    expect(errors).toHaveLength(1);
    expect(mem.getSaveCalls()).toBe(0);
    expect(mem.getState()?.lastBuildId).toBe('oldbuild1234');
    expect(mem.getState()?.lastAnnouncedVersion).toBe('0.8.1');
  });
});

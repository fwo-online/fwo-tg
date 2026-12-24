import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as channelHelper from '@/helpers/channelHelper';
import { ServerMetaModel, type StartupChangelogMeta } from '@/models/server-meta';
import { FALLBACK_SERVER_LINE } from '@/services/changelog/parser';
import {
  announceStartupChangelog,
  DEFAULT_CHANGELOG_PATH,
  resolveBuildId,
  STARTUP_CHANGELOG_META_ID,
} from '@/services/changelog/startupChangelog';

const tempDirs: string[] = [];

function createTempChangelog(content: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'fwo-startup-changelog-'));
  tempDirs.push(dir);
  const filePath = path.join(dir, 'CHANGELOG.md');
  writeFileSync(filePath, content, 'utf8');
  return filePath;
}

function mockMetaStore(initial: StartupChangelogMeta | null = null) {
  let saved: Record<string, unknown> | null = null;
  spyOn(ServerMetaModel, 'findById').mockReturnValue({
    lean: async () => initial,
  } as any);
  const updateSpy = spyOn(ServerMetaModel, 'updateOne').mockImplementation((async (
    _filter: unknown,
    update: { $set?: Record<string, unknown> },
  ) => {
    saved = update.$set ?? null;
    return { acknowledged: true };
  }) as any);

  return {
    getSaved: () => saved,
    updateSpy,
  };
}

afterEach(() => {
  mock.restore();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { force: true, recursive: true });
  }
});

const sampleChangelog = `# Changelog

## [0.8.2] - 2026-12-19
### Новое
- Новая фича

## [0.8.1] - 2026-12-13
### Новое
- Старая фича
`;

describe('resolveBuildId', () => {
  it('uses BUILD_SHA truncated to 12 chars and falls back to .build-id file or content hash', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'fwo-build-id-'));
    tempDirs.push(dir);
    const buildIdFile = path.join(dir, '.build-id');
    writeFileSync(buildIdFile, 'deadbeef12345678\n', 'utf8');

    expect(
      resolveBuildId('', { BUILD_SHA: '0123456789abcdef0123456789abcdef01234567' }, buildIdFile),
    ).toBe('0123456789ab');
    expect(resolveBuildId('same-changelog', {}, buildIdFile)).toBe('deadbeef1234');

    writeFileSync(buildIdFile, 'cafebabe98765432\n', 'utf8');
    expect(resolveBuildId('same-changelog', {}, buildIdFile)).toBe('cafebabe9876');

    const missingFile = path.join(dir, 'missing-build-id');
    expect(resolveBuildId('A', {}, missingFile)).toBe(resolveBuildId('A', {}, missingFile));
    expect(resolveBuildId('A', {}, missingFile)).not.toBe(resolveBuildId('B', {}, missingFile));
  });

  it('resolves DEFAULT_CHANGELOG_PATH to repo root regardless of process.cwd()', () => {
    expect(DEFAULT_CHANGELOG_PATH).toBe(path.resolve(import.meta.dir, '../../../CHANGELOG.md'));
  });
});

describe('announceStartupChangelog', () => {
  it('skips when disabled via CHANGELOG_ENABLED or non-production NODE_ENV', async () => {
    const sendSpy = spyOn(channelHelper, 'broadcastRichMessage').mockResolvedValue();
    const { updateSpy } = mockMetaStore();
    const changelogPath = createTempChangelog(sampleChangelog);

    expect(
      await announceStartupChangelog({ CHANGELOG_PATH: changelogPath, NODE_ENV: 'test' }),
    ).toBe(false);
    expect(
      await announceStartupChangelog({
        CHANGELOG_ENABLED: 'false',
        CHANGELOG_PATH: changelogPath,
        NODE_ENV: 'production',
      }),
    ).toBe(false);
    expect(sendSpy).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('announces only the top section on first run using custom chat/thread and saves baseline', async () => {
    const sendSpy = spyOn(channelHelper, 'broadcastRichMessage').mockResolvedValue();
    const { getSaved } = mockMetaStore(null);
    const changelogPath = createTempChangelog(sampleChangelog);

    const ok = await announceStartupChangelog({
      BUILD_SHA: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      CHANGELOG_CHAT_ID: '-10012345',
      CHANGELOG_PATH: changelogPath,
      CHANGELOG_THREAD_ID: '77',
      NODE_ENV: 'production',
    });

    expect(ok).toBe(true);
    expect(sendSpy).toHaveBeenCalledTimes(1);
    const [richMessage, chatId, threadId] = sendSpy.mock.calls[0];
    expect(chatId).toBe('-10012345');
    expect(threadId).toBe(77);
    expect(richMessage.markdown).toContain('Вышло обновление 0.8.2');
    expect(richMessage.markdown).toContain('Новая фича');
    expect(richMessage.markdown).not.toContain('Старая фича');
    expect(getSaved()).toMatchObject({
      lastAnnouncedVersion: '0.8.2',
      lastBuildId: 'aaaaaaaaaaaa',
    });
  });

  it('falls back to BOT_CHAT_ID and warns when CHANGELOG_THREAD_ID is invalid', async () => {
    const sendSpy = spyOn(channelHelper, 'broadcastRichMessage').mockResolvedValue();
    const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
    mockMetaStore(null);
    const changelogPath = createTempChangelog(sampleChangelog);

    const ok = await announceStartupChangelog({
      BUILD_SHA: 'abc123456789',
      CHANGELOG_ENABLED: 'true',
      CHANGELOG_PATH: changelogPath,
      CHANGELOG_THREAD_ID: 'bad-id',
      NODE_ENV: 'development',
    });

    expect(ok).toBe(true);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(sendSpy.mock.calls[0][1]).toBe(channelHelper.BOT_CHAT_ID);
    expect(sendSpy.mock.calls[0][2]).toBeUndefined();
  });

  it('does not re-announce on restart with the same buildId', async () => {
    const sendSpy = spyOn(channelHelper, 'broadcastRichMessage').mockResolvedValue();
    const { updateSpy } = mockMetaStore({
      _id: STARTUP_CHANGELOG_META_ID,
      lastAnnouncedAt: new Date('2026-12-19T11:00:00Z'),
      lastAnnouncedVersion: '0.8.2',
      lastBuildId: 'aaaaaaaaaaaa',
    });
    const changelogPath = createTempChangelog(sampleChangelog);

    const ok = await announceStartupChangelog({
      BUILD_SHA: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      CHANGELOG_PATH: changelogPath,
      NODE_ENV: 'production',
    });

    expect(ok).toBe(false);
    expect(sendSpy).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('sends technical fallback when buildId changed without new changelog sections', async () => {
    const sendSpy = spyOn(channelHelper, 'broadcastRichMessage').mockResolvedValue();
    const { getSaved } = mockMetaStore({
      _id: STARTUP_CHANGELOG_META_ID,
      lastAnnouncedAt: new Date('2026-12-19T11:00:00Z'),
      lastAnnouncedVersion: '0.8.2',
      lastBuildId: 'aaaaaaaaaaaa',
    });
    const changelogPath = createTempChangelog(sampleChangelog);

    const ok = await announceStartupChangelog({
      BUILD_SHA: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      CHANGELOG_PATH: changelogPath,
      NODE_ENV: 'production',
    });

    expect(ok).toBe(true);
    expect(sendSpy.mock.calls[0][0]).toEqual({
      markdown: `## 🛠 Обновление сервера\n\n- ${FALLBACK_SERVER_LINE}`,
    });
    expect(getSaved()).toMatchObject({
      lastAnnouncedVersion: '0.8.2',
      lastBuildId: 'bbbbbbbbbbbb',
    });
  });

  it('does not update DB state and does not throw when Telegram API fails', async () => {
    spyOn(channelHelper, 'broadcastRichMessage').mockRejectedValue(new Error('Telegram 502'));
    const errorSpy = spyOn(console, 'error').mockImplementation(() => {});
    const { updateSpy } = mockMetaStore({
      _id: STARTUP_CHANGELOG_META_ID,
      lastAnnouncedAt: new Date('2026-12-19T11:00:00Z'),
      lastAnnouncedVersion: '0.8.1',
      lastBuildId: 'oldbuild1234',
    });
    const changelogPath = createTempChangelog(sampleChangelog);

    const ok = await announceStartupChangelog({
      BUILD_SHA: 'newbuild5678',
      CHANGELOG_PATH: changelogPath,
      NODE_ENV: 'production',
    });

    expect(ok).toBe(false);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy).not.toHaveBeenCalled();
  });
});

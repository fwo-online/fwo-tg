import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as channelHelper from '@/helpers/channelHelper';
import { ServerMetaModel, type StartupChangelogMeta } from '@/models/server-meta';
import { FALLBACK_SERVER_LINE } from '@/services/changelog/parser';
import {
  announceStartupChangelog,
  DEFAULT_CHANGELOG_DIR,
  readChangelogFragments,
  resolveBuildId,
  STARTUP_CHANGELOG_META_ID,
} from '@/services/changelog/startupChangelog';

const tempDirs: string[] = [];

function createTempChangelogDir(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'fwo-startup-changelog-'));
  tempDirs.push(dir);
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), content, 'utf8');
  }
  return dir;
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

const sampleFragments = {
  '2026-12-13-old.md': '### Новое\n- Старая фича\n',
  '2026-12-19-new.md': '### Новое\n- Новая фича\n',
};

describe('readChangelogFragments', () => {
  it('reads sorted .md files and ignores dotfiles, README.md, non-md files, and directories', () => {
    const dir = createTempChangelogDir({
      '.gitkeep': '',
      '2026-12-20-b.md': '### Баланс\n- B\n',
      '2026-12-10-a.md': '### Новое\n- A\n',
      'notes.txt': 'ignored',
      'README.md': '# Ignored',
    });
    mkdirSync(path.join(dir, 'subdir.md'));

    const fragments = readChangelogFragments(dir);
    expect(fragments.map((f) => f.name)).toEqual(['2026-12-10-a.md', '2026-12-20-b.md']);
    expect(fragments[0].body).toBe('### Новое\n- A');
  });
});

describe('resolveBuildId', () => {
  it('uses BUILD_SHA truncated to 12 chars and falls back to .build-id file or fragment hash', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'fwo-build-id-'));
    tempDirs.push(dir);
    const buildIdFile = path.join(dir, '.build-id');
    writeFileSync(buildIdFile, 'deadbeef12345678\n', 'utf8');

    expect(
      resolveBuildId([], { BUILD_SHA: '0123456789abcdef0123456789abcdef01234567' }, buildIdFile),
    ).toBe('0123456789ab');
    expect(resolveBuildId([{ body: 'A', name: 'a.md' }], {}, buildIdFile)).toBe('deadbeef1234');

    writeFileSync(buildIdFile, 'cafebabe98765432\n', 'utf8');
    expect(resolveBuildId([{ body: 'A', name: 'a.md' }], {}, buildIdFile)).toBe('cafebabe9876');

    const missingFile = path.join(dir, 'missing-build-id');
    const fragA = [{ body: 'A', name: 'a.md' }];
    const fragB = [{ body: 'B', name: 'b.md' }];
    expect(resolveBuildId(fragA, {}, missingFile)).toBe(resolveBuildId(fragA, {}, missingFile));
    expect(resolveBuildId(fragA, {}, missingFile)).not.toBe(resolveBuildId(fragB, {}, missingFile));
  });

  it('resolves DEFAULT_CHANGELOG_DIR to repo root regardless of process.cwd()', () => {
    expect(DEFAULT_CHANGELOG_DIR).toBe(path.resolve(import.meta.dir, '../../../changelog.d'));
  });
});

describe('announceStartupChangelog', () => {
  it('skips when disabled via CHANGELOG_ENABLED or non-production NODE_ENV', async () => {
    const sendSpy = spyOn(channelHelper, 'broadcastRichMessage').mockResolvedValue();
    const { updateSpy } = mockMetaStore();
    const changelogDir = createTempChangelogDir(sampleFragments);

    expect(await announceStartupChangelog({ CHANGELOG_DIR: changelogDir, NODE_ENV: 'test' })).toBe(
      false,
    );
    expect(
      await announceStartupChangelog({
        CHANGELOG_DIR: changelogDir,
        CHANGELOG_ENABLED: 'false',
        NODE_ENV: 'production',
      }),
    ).toBe(false);
    expect(sendSpy).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('announces only the latest fragment on first run and saves all files as baseline', async () => {
    const sendSpy = spyOn(channelHelper, 'broadcastRichMessage').mockResolvedValue();
    const { getSaved } = mockMetaStore(null);
    const changelogDir = createTempChangelogDir(sampleFragments);

    const ok = await announceStartupChangelog({
      BUILD_SHA: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      CHANGELOG_CHAT_ID: '-10012345',
      CHANGELOG_DIR: changelogDir,
      CHANGELOG_THREAD_ID: '77',
      NODE_ENV: 'production',
    });

    expect(ok).toBe(true);
    expect(sendSpy).toHaveBeenCalledTimes(1);
    const [richMessage, chatId, threadId] = sendSpy.mock.calls[0];
    expect(chatId).toBe('-10012345');
    expect(threadId).toBe(77);
    expect(richMessage.markdown).toContain('Вышло обновление');
    expect(richMessage.markdown).toContain('Новая фича');
    expect(richMessage.markdown).not.toContain('Старая фича');
    expect(getSaved()).toMatchObject({
      announcedFiles: ['2026-12-13-old.md', '2026-12-19-new.md'],
      lastBuildId: 'aaaaaaaaaaaa',
    });
  });

  it('announces only newly added fragments on subsequent deploys', async () => {
    const sendSpy = spyOn(channelHelper, 'broadcastRichMessage').mockResolvedValue();
    const { getSaved } = mockMetaStore({
      _id: STARTUP_CHANGELOG_META_ID,
      announcedFiles: ['2026-12-13-old.md'],
      lastAnnouncedAt: new Date('2026-12-13T11:00:00Z'),
      lastBuildId: 'oldbuild1234',
    });
    const changelogDir = createTempChangelogDir({
      ...sampleFragments,
      '2026-12-24-fix.md': '### Исправления\n- Починен баг\n',
    });

    const ok = await announceStartupChangelog({
      BUILD_SHA: 'newbuild5678',
      CHANGELOG_DIR: changelogDir,
      NODE_ENV: 'production',
    });

    expect(ok).toBe(true);
    const [richMessage] = sendSpy.mock.calls[0];
    expect(richMessage.markdown).toContain('Новая фича');
    expect(richMessage.markdown).toContain('Починен баг');
    expect(richMessage.markdown).not.toContain('Старая фича');
    expect(getSaved()).toMatchObject({
      announcedFiles: ['2026-12-13-old.md', '2026-12-19-new.md', '2026-12-24-fix.md'],
      lastBuildId: 'newbuild5678',
    });
  });

  it('sends technical fallback and saves baseline when upgrading from legacy meta without announcedFiles', async () => {
    const sendSpy = spyOn(channelHelper, 'broadcastRichMessage').mockResolvedValue();
    const { getSaved } = mockMetaStore({
      _id: STARTUP_CHANGELOG_META_ID,
      lastAnnouncedAt: new Date('2026-12-19T11:00:00Z'),
      lastBuildId: 'aaaaaaaaaaaa',
    });
    const changelogDir = createTempChangelogDir(sampleFragments);

    const ok = await announceStartupChangelog({
      BUILD_SHA: 'bbbbbbbbbbbb',
      CHANGELOG_DIR: changelogDir,
      NODE_ENV: 'production',
    });

    expect(ok).toBe(true);
    expect(sendSpy.mock.calls[0][0]).toEqual({
      markdown: `## 🛠 Обновление сервера\n\n- ${FALLBACK_SERVER_LINE}`,
    });
    expect(getSaved()).toMatchObject({
      announcedFiles: ['2026-12-13-old.md', '2026-12-19-new.md'],
      lastBuildId: 'bbbbbbbbbbbb',
    });
  });

  it('falls back to BOT_CHAT_ID and warns when CHANGELOG_THREAD_ID is invalid', async () => {
    const sendSpy = spyOn(channelHelper, 'broadcastRichMessage').mockResolvedValue();
    const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
    mockMetaStore(null);
    const changelogDir = createTempChangelogDir(sampleFragments);

    const ok = await announceStartupChangelog({
      BUILD_SHA: 'abc123456789',
      CHANGELOG_DIR: changelogDir,
      CHANGELOG_ENABLED: 'true',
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
      announcedFiles: ['2026-12-13-old.md', '2026-12-19-new.md'],
      lastAnnouncedAt: new Date('2026-12-19T11:00:00Z'),
      lastBuildId: 'aaaaaaaaaaaa',
    });
    const changelogDir = createTempChangelogDir(sampleFragments);

    const ok = await announceStartupChangelog({
      BUILD_SHA: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      CHANGELOG_DIR: changelogDir,
      NODE_ENV: 'production',
    });

    expect(ok).toBe(false);
    expect(sendSpy).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('sends technical fallback when buildId changed without new fragments', async () => {
    const sendSpy = spyOn(channelHelper, 'broadcastRichMessage').mockResolvedValue();
    const { getSaved } = mockMetaStore({
      _id: STARTUP_CHANGELOG_META_ID,
      announcedFiles: ['2026-12-13-old.md', '2026-12-19-new.md'],
      lastAnnouncedAt: new Date('2026-12-19T11:00:00Z'),
      lastBuildId: 'aaaaaaaaaaaa',
    });
    const changelogDir = createTempChangelogDir(sampleFragments);

    const ok = await announceStartupChangelog({
      BUILD_SHA: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
      CHANGELOG_DIR: changelogDir,
      NODE_ENV: 'production',
    });

    expect(ok).toBe(true);
    expect(sendSpy.mock.calls[0][0]).toEqual({
      markdown: `## 🛠 Обновление сервера\n\n- ${FALLBACK_SERVER_LINE}`,
    });
    expect(getSaved()).toMatchObject({
      announcedFiles: ['2026-12-13-old.md', '2026-12-19-new.md'],
      lastBuildId: 'bbbbbbbbbbbb',
    });
  });

  it('does not update DB state and does not throw when Telegram API fails', async () => {
    spyOn(channelHelper, 'broadcastRichMessage').mockRejectedValue(new Error('Telegram 502'));
    const errorSpy = spyOn(console, 'error').mockImplementation(() => {});
    const { updateSpy } = mockMetaStore({
      _id: STARTUP_CHANGELOG_META_ID,
      announcedFiles: ['2026-12-13-old.md'],
      lastAnnouncedAt: new Date('2026-12-19T11:00:00Z'),
      lastBuildId: 'oldbuild1234',
    });
    const changelogDir = createTempChangelogDir(sampleFragments);

    const ok = await announceStartupChangelog({
      BUILD_SHA: 'newbuild5678',
      CHANGELOG_DIR: changelogDir,
      NODE_ENV: 'production',
    });

    expect(ok).toBe(false);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy).not.toHaveBeenCalled();
  });
});

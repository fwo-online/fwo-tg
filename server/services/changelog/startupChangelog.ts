import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import * as channelHelper from '@/helpers/channelHelper';
import { ServerMetaModel, type StartupChangelogMeta } from '@/models/server-meta';
import {
  type ChangelogFragment,
  formatChangelogMarkdown,
  selectUnannouncedFragments,
} from '@/services/changelog/parser';

export const STARTUP_CHANGELOG_META_ID = 'startup_changelog';
const REPO_ROOT = path.resolve(import.meta.dir, '../../..');
export const DEFAULT_CHANGELOG_DIR = path.join(REPO_ROOT, 'changelog.d');
const DEFAULT_BUILD_ID_PATH = path.join(REPO_ROOT, '.build-id');

function isEnabled(env: NodeJS.ProcessEnv): boolean {
  const flag = env.CHANGELOG_ENABLED?.trim().toLowerCase();
  if (flag === 'true') return true;
  if (flag === 'false') return false;
  return env.NODE_ENV === 'production';
}

function parseThreadId(raw?: string): number | undefined {
  if (!raw?.trim()) return undefined;
  const num = Number(raw.trim());
  if (Number.isInteger(num) && num > 0) return num;
  console.warn(`Invalid CHANGELOG_THREAD_ID "${raw}", ignoring message_thread_id`);
  return undefined;
}

export function readChangelogFragments(dir: string): ChangelogFragment[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        !entry.name.startsWith('.') &&
        entry.name.toLowerCase() !== 'readme.md' &&
        entry.name.endsWith('.md'),
    )
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({
      body: readFileSync(path.join(dir, name), 'utf8').trim(),
      name,
    }));
}

export const resolveBuildId = (
  fragments: ChangelogFragment[],
  env = process.env,
  buildIdPath = DEFAULT_BUILD_ID_PATH,
): string => {
  const fromEnv = env.BUILD_SHA?.trim().slice(0, 12);
  if (fromEnv) return fromEnv;
  if (existsSync(buildIdPath)) {
    const fromFile = readFileSync(buildIdPath, 'utf8').trim().slice(0, 12);
    if (fromFile) return fromFile;
  }
  const payload = fragments.map((f) => `${f.name}\0${f.body}`).join('\0');
  return Bun.hash(payload).toString(16);
};

export async function announceStartupChangelog(env = process.env): Promise<boolean> {
  if (!isEnabled(env)) return false;

  try {
    const changelogDir =
      env.CHANGELOG_DIR?.trim() ||
      (existsSync(DEFAULT_CHANGELOG_DIR)
        ? DEFAULT_CHANGELOG_DIR
        : path.resolve(process.cwd(), 'changelog.d'));
    const fragments = readChangelogFragments(changelogDir);
    const buildId = resolveBuildId(fragments, env);

    const meta = await ServerMetaModel.findById(
      STARTUP_CHANGELOG_META_ID,
    ).lean<StartupChangelogMeta | null>();
    if (meta?.lastBuildId === buildId) return false;

    const unannounced = selectUnannouncedFragments(fragments, meta?.announcedFiles, Boolean(meta));
    const chatId =
      env.CHANGELOG_CHAT_ID?.trim() || env.BOT_CHATID?.trim() || channelHelper.BOT_CHAT_ID;

    await channelHelper.broadcastRichMessage(
      { markdown: formatChangelogMarkdown(unannounced) },
      chatId,
      parseThreadId(env.CHANGELOG_THREAD_ID),
    );

    const announcedFiles = [
      ...new Set([...(meta?.announcedFiles ?? []), ...fragments.map((f) => f.name)]),
    ];

    await ServerMetaModel.updateOne(
      { _id: STARTUP_CHANGELOG_META_ID },
      {
        $set: {
          announcedFiles,
          lastAnnouncedAt: new Date(),
          lastBuildId: buildId,
        },
      },
      { upsert: true },
    );

    return true;
  } catch (error) {
    console.error('Failed to announce startup changelog:', error);
    return false;
  }
}

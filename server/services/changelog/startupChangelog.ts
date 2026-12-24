import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import * as channelHelper from '@/helpers/channelHelper';
import { ServerMetaModel, type StartupChangelogMeta } from '@/models/server-meta';
import {
  formatChangelogMarkdown,
  parseChangelog,
  selectUnannouncedSections,
} from '@/services/changelog/parser';

export const STARTUP_CHANGELOG_META_ID = 'startup_changelog';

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

export const resolveBuildId = (content: string, env = process.env): string =>
  env.BUILD_SHA?.trim().slice(0, 12) || Bun.hash(content).toString(16);

export async function announceStartupChangelog(env = process.env): Promise<boolean> {
  if (!isEnabled(env)) return false;

  try {
    const changelogPath = env.CHANGELOG_PATH?.trim() || path.resolve(process.cwd(), 'CHANGELOG.md');
    const content = existsSync(changelogPath) ? readFileSync(changelogPath, 'utf8') : '';
    const buildId = resolveBuildId(content, env);

    const meta = await ServerMetaModel.findById(
      STARTUP_CHANGELOG_META_ID,
    ).lean<StartupChangelogMeta | null>();
    if (meta?.lastBuildId === buildId) return false;

    const sections = parseChangelog(content);
    const unannounced = selectUnannouncedSections(
      sections,
      meta?.lastAnnouncedVersion ?? null,
      !meta,
    );
    const chatId =
      env.CHANGELOG_CHAT_ID?.trim() || env.BOT_CHATID?.trim() || channelHelper.BOT_CHAT_ID;

    await channelHelper.broadcastRichMessage(
      { markdown: formatChangelogMarkdown(unannounced) },
      chatId,
      parseThreadId(env.CHANGELOG_THREAD_ID),
    );

    await ServerMetaModel.updateOne(
      { _id: STARTUP_CHANGELOG_META_ID },
      {
        $set: {
          lastAnnouncedAt: new Date(),
          lastAnnouncedVersion: sections[0]?.id ?? meta?.lastAnnouncedVersion ?? null,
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

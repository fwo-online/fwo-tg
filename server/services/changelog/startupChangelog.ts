import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { BOT_CHAT_ID, broadcastHtml } from '@/helpers/channelHelper';
import { ServerMetaModel, type StartupChangelogMeta } from '@/models/server-meta';
import {
  formatChangelogHtml,
  parseChangelog,
  selectUnannouncedSections,
} from '@/services/changelog/parser';

export const STARTUP_CHANGELOG_META_ID = 'startup_changelog';

const FULL_GIT_SHA_PATTERN = /^[0-9a-f]{40}$/i;
const POSITIVE_INT_PATTERN = /^\d+$/;

export interface ChangelogConfig {
  enabled: boolean;
  chatId: number | string;
  threadId?: number;
  changelogPath: string;
}

export interface StartupChangelogStore {
  findById(id: string): Promise<StartupChangelogMeta | null>;
  save(meta: StartupChangelogMeta): Promise<void>;
}

export interface StartupChangelogDeps {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  store?: StartupChangelogStore;
  sendHtml?: (html: string, chatId: number | string, threadId?: number) => Promise<void>;
  readFile?: (filePath: string) => string | null;
  now?: () => Date;
  logger?: Pick<Console, 'warn' | 'error'>;
}

const defaultStore: StartupChangelogStore = {
  async findById(id) {
    return ServerMetaModel.findById(id).lean<StartupChangelogMeta | null>();
  },
  async save(meta) {
    await ServerMetaModel.updateOne(
      { _id: meta._id },
      {
        $set: {
          lastAnnouncedAt: meta.lastAnnouncedAt,
          lastAnnouncedVersion: meta.lastAnnouncedVersion,
          lastBuildId: meta.lastBuildId,
        },
      },
      { upsert: true },
    );
  },
};

function defaultReadFile(filePath: string): string | null {
  if (!existsSync(filePath)) {
    return null;
  }
  return readFileSync(filePath, 'utf8');
}

function parseThreadId(
  rawValue: string | undefined,
  logger: Pick<Console, 'warn'>,
): number | undefined {
  const trimmed = rawValue?.trim();
  if (!trimmed) {
    return undefined;
  }

  if (POSITIVE_INT_PATTERN.test(trimmed)) {
    const parsed = Number(trimmed);
    if (Number.isSafeInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }

  logger.warn(
    `Invalid CHANGELOG_THREAD_ID "${rawValue}", falling back to main chat without message_thread_id`,
  );
  return undefined;
}

export function resolveChangelogConfig(
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
  logger: Pick<Console, 'warn'> = console,
): ChangelogConfig {
  const enabledFlag = env.CHANGELOG_ENABLED?.trim().toLowerCase();
  const enabled =
    enabledFlag === 'true' ? true : enabledFlag === 'false' ? false : env.NODE_ENV === 'production';

  const chatId = env.CHANGELOG_CHAT_ID?.trim() || env.BOT_CHATID?.trim() || BOT_CHAT_ID;
  const threadId = parseThreadId(env.CHANGELOG_THREAD_ID, logger);
  const changelogPath = env.CHANGELOG_PATH?.trim() || path.resolve(cwd, 'CHANGELOG.md');

  return {
    changelogPath,
    chatId,
    enabled,
    threadId,
  };
}

export function resolveBuildId(options: {
  env?: NodeJS.ProcessEnv;
  changelogContent?: string;
  packageJsonContent?: string | null;
}): string {
  const envSha = options.env?.BUILD_SHA?.trim();
  if (envSha) {
    return FULL_GIT_SHA_PATTERN.test(envSha) ? envSha.slice(0, 12) : envSha;
  }

  let packageVersion = '';
  if (options.packageJsonContent) {
    try {
      const parsed = JSON.parse(options.packageJsonContent) as { version?: unknown };
      if (typeof parsed.version === 'string') {
        packageVersion = parsed.version;
      }
    } catch {
      // Ignore malformed package.json and hash changelog content only
    }
  }

  return createHash('sha256')
    .update(`${packageVersion}\n${options.changelogContent ?? ''}`)
    .digest('hex')
    .slice(0, 12);
}

export async function announceStartupChangelog(deps: StartupChangelogDeps = {}): Promise<boolean> {
  const env = deps.env ?? process.env;
  const cwd = deps.cwd ?? process.cwd();
  const store = deps.store ?? defaultStore;
  const sendHtml = deps.sendHtml ?? broadcastHtml;
  const readFile = deps.readFile ?? defaultReadFile;
  const now = deps.now ?? (() => new Date());
  const logger = deps.logger ?? console;

  try {
    const config = resolveChangelogConfig(env, cwd, logger);
    if (!config.enabled) {
      return false;
    }

    const changelogContent = readFile(config.changelogPath) ?? '';
    const packageJsonContent = readFile(path.resolve(cwd, 'package.json'));
    const currentBuildId = resolveBuildId({
      changelogContent,
      env,
      packageJsonContent,
    });

    const meta = await store.findById(STARTUP_CHANGELOG_META_ID);
    if (meta?.lastBuildId === currentBuildId) {
      return false;
    }

    const sections = parseChangelog(changelogContent);
    const isFirstRun = meta === null;
    const unannouncedSections = selectUnannouncedSections(
      sections,
      meta?.lastAnnouncedVersion ?? null,
      isFirstRun,
    );

    const html = formatChangelogHtml(unannouncedSections);
    await sendHtml(html, config.chatId, config.threadId);

    const latestSectionId = sections[0]?.id ?? meta?.lastAnnouncedVersion ?? null;
    await store.save({
      _id: STARTUP_CHANGELOG_META_ID,
      lastAnnouncedAt: now(),
      lastAnnouncedVersion: latestSectionId,
      lastBuildId: currentBuildId,
    });

    return true;
  } catch (error) {
    logger.error('Failed to announce startup changelog:', error);
    return false;
  }
}

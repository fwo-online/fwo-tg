import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  CHANGELOG_CATEGORIES,
  countCategoryBullets,
  createEmptyCategories,
  parseFragment,
} from '../server/services/changelog/parser';

export interface MergeChangelogOptions {
  fragmentsDir: string;
  changelogPath: string;
  version?: string;
  sha?: string;
  date?: string;
}

export interface MergeChangelogResult {
  merged: boolean;
  sectionId?: string;
  filesRemoved: string[];
}

function buildSectionHeader(options: Pick<MergeChangelogOptions, 'version' | 'sha' | 'date'>): {
  sectionId: string;
  heading: string;
} {
  const date = options.date ?? new Date().toISOString().slice(0, 10);

  if (options.version?.trim()) {
    const version = options.version.trim();
    return {
      heading: `## [${version}] - ${date}`,
      sectionId: version,
    };
  }

  if (options.sha?.trim()) {
    const shortSha = options.sha.trim().slice(0, 7);
    const sectionId = `${date} (${shortSha})`;
    return {
      heading: `## [${sectionId}]`,
      sectionId,
    };
  }

  return {
    heading: `## [${date}]`,
    sectionId: date,
  };
}

function insertSectionIntoChangelog(existingContent: string, newSection: string): string {
  const normalized = existingContent.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return `# Changelog\n\n${newSection}\n`;
  }

  const lines = normalized.split('\n');
  if (lines[0]?.startsWith('# ')) {
    const title = lines[0];
    const rest = lines.slice(1).join('\n').trim();
    if (!rest) {
      return `${title}\n\n${newSection}\n`;
    }
    return `${title}\n\n${newSection}\n\n${rest}\n`;
  }

  return `# Changelog\n\n${newSection}\n\n${normalized}\n`;
}

export function mergeChangelogFragments(options: MergeChangelogOptions): MergeChangelogResult {
  const { fragmentsDir, changelogPath } = options;

  if (!existsSync(fragmentsDir)) {
    return { filesRemoved: [], merged: false };
  }

  const fragmentFiles = readdirSync(fragmentsDir)
    .filter((name) => {
      if (name.startsWith('.')) {
        return false;
      }
      if (name.toLowerCase() === 'readme.md') {
        return false;
      }
      return name.toLowerCase().endsWith('.md');
    })
    .sort((a, b) => a.localeCompare(b));

  if (fragmentFiles.length === 0) {
    return { filesRemoved: [], merged: false };
  }

  const mergedCategories = createEmptyCategories();
  const processedPaths: string[] = [];

  for (const filename of fragmentFiles) {
    const filePath = path.join(fragmentsDir, filename);
    const content = readFileSync(filePath, 'utf8');
    const parsed = parseFragment(content);

    for (const { key } of CHANGELOG_CATEGORIES) {
      for (const bullet of parsed[key]) {
        if (!mergedCategories[key].includes(bullet)) {
          mergedCategories[key].push(bullet);
        }
      }
    }

    processedPaths.push(filePath);
  }

  if (countCategoryBullets(mergedCategories) === 0) {
    return { filesRemoved: [], merged: false };
  }

  const { heading, sectionId } = buildSectionHeader(options);
  const sectionBlocks: string[] = [heading];

  for (const { key, markdownHeading } of CHANGELOG_CATEGORIES) {
    const bullets = mergedCategories[key];
    if (bullets.length === 0) {
      continue;
    }
    sectionBlocks.push(
      `### ${markdownHeading}\n${bullets.map((bullet) => `- ${bullet}`).join('\n')}`,
    );
  }

  const newSection = sectionBlocks.join('\n\n');
  const existingContent = existsSync(changelogPath) ? readFileSync(changelogPath, 'utf8') : '';
  const updatedContent = insertSectionIntoChangelog(existingContent, newSection);

  writeFileSync(changelogPath, updatedContent, 'utf8');

  for (const filePath of processedPaths) {
    unlinkSync(filePath);
  }

  return {
    filesRemoved: fragmentFiles,
    merged: true,
    sectionId,
  };
}

function parseCliArgs(argv: string[]): Partial<MergeChangelogOptions> {
  const options: Partial<MergeChangelogOptions> = {};

  for (const arg of argv) {
    if (arg.startsWith('--sha=')) {
      options.sha = arg.slice('--sha='.length);
    } else if (arg.startsWith('--version=')) {
      options.version = arg.slice('--version='.length);
    } else if (arg.startsWith('--date=')) {
      options.date = arg.slice('--date='.length);
    } else if (arg.startsWith('--fragments-dir=')) {
      options.fragmentsDir = path.resolve(arg.slice('--fragments-dir='.length));
    } else if (arg.startsWith('--changelog=')) {
      options.changelogPath = path.resolve(arg.slice('--changelog='.length));
    }
  }

  return options;
}

if (import.meta.main) {
  const cli = parseCliArgs(process.argv.slice(2));
  const result = mergeChangelogFragments({
    changelogPath: cli.changelogPath ?? path.resolve(process.cwd(), 'CHANGELOG.md'),
    date: cli.date,
    fragmentsDir: cli.fragmentsDir ?? path.resolve(process.cwd(), 'changelog.d'),
    sha: cli.sha,
    version: cli.version,
  });

  if (result.merged) {
    console.log(
      `Merged ${result.filesRemoved.length} fragment(s) into CHANGELOG.md under [${result.sectionId}]`,
    );
  } else {
    console.log('No changelog fragments to merge.');
  }
}

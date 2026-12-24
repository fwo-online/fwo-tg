import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

export interface MergeChangelogOptions {
  fragmentsDir: string;
  changelogPath: string;
  version?: string;
  sha?: string;
  date?: string;
}

export function mergeChangelogFragments({
  fragmentsDir,
  changelogPath,
  version,
  sha,
  date = new Date().toISOString().slice(0, 10),
}: MergeChangelogOptions) {
  if (!existsSync(fragmentsDir)) {
    return { filesRemoved: [] as string[], merged: false };
  }

  const files = readdirSync(fragmentsDir)
    .filter((f) => !f.startsWith('.') && f.toLowerCase() !== 'readme.md' && f.endsWith('.md'))
    .sort((a, b) => a.localeCompare(b));

  const chunks = files
    .map((f) => readFileSync(path.join(fragmentsDir, f), 'utf8').replace(/\r\n/g, '\n').trim())
    .filter(Boolean);

  if (chunks.length === 0) {
    return { filesRemoved: [] as string[], merged: false };
  }

  const trimmedVersion = version?.trim();
  const trimmedSha = sha?.trim();
  const sectionId = trimmedVersion
    ? trimmedVersion
    : trimmedSha
      ? `${date} (${trimmedSha.slice(0, 7)})`
      : date;
  const heading = trimmedVersion ? `## [${sectionId}] - ${date}` : `## [${sectionId}]`;
  const newSection = `${heading}\n\n${chunks.join('\n\n')}`;

  const existing = existsSync(changelogPath)
    ? readFileSync(changelogPath, 'utf8').replace(/\r\n/g, '\n').trim()
    : '';
  const body = existing.replace(/^# .*\n?/, '').trim();
  const updated = body
    ? `# Changelog\n\n${newSection}\n\n${body}\n`
    : `# Changelog\n\n${newSection}\n`;

  writeFileSync(changelogPath, updated, 'utf8');
  for (const file of files) {
    unlinkSync(path.join(fragmentsDir, file));
  }

  return { filesRemoved: files, merged: true, sectionId };
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      changelog: { type: 'string' },
      date: { type: 'string' },
      'fragments-dir': { type: 'string' },
      sha: { type: 'string' },
      version: { type: 'string' },
    },
  });

  const result = mergeChangelogFragments({
    changelogPath: path.resolve(values.changelog ?? 'CHANGELOG.md'),
    date: values.date,
    fragmentsDir: path.resolve(values['fragments-dir'] ?? 'changelog.d'),
    sha: values.sha,
    version: values.version,
  });

  console.log(
    result.merged
      ? `Merged ${result.filesRemoved.length} fragment(s) into CHANGELOG.md under [${result.sectionId}]`
      : 'No changelog fragments to merge.',
  );
}

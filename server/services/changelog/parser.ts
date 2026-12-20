export const FALLBACK_SERVER_LINE = 'Улучшена серверная часть и стабильность';
export const MAX_BULLETS = 12;
export type ChangelogSection = { id: string; body: string };

const HEADINGS = new Map([
  ['Новое', '✨ Новое'],
  ['Баланс', '⚖️ Баланс'],
  ['Интерфейс', '🎨 Интерфейс'],
  ['Исправления', '🐛 Исправления'],
  ['Серверная часть', '⚙️ Серверная часть'],
]);

const toHtml = (s: string) =>
  Bun.escapeHTML(s.length > 250 ? `${s.slice(0, 249)}…` : s).replace(
    /`([^`]+)`/g,
    '<code>$1</code>',
  );

export function parseChangelog(md: string): ChangelogSection[] {
  return md
    .split(/^## \[/m)
    .slice(1)
    .map((chunk) => {
      const [head, ...rest] = chunk.split(/\r?\n/);
      const id = head.includes(']') ? head.split(']')[0].trim() : '';
      return { body: rest.join('\n').trim(), id };
    })
    .filter((s) => s.id && s.id.toLowerCase() !== 'unreleased');
}

export function selectUnannouncedSections(
  sections: ChangelogSection[],
  last: string | null,
  firstRun: boolean,
) {
  if (!sections.length) return [];
  if (firstRun) return [sections[0]];
  const idx = last ? sections.findIndex((s) => s.id === last) : sections.length;
  return idx === -1 ? [sections[0]] : sections.slice(0, idx);
}

export function formatChangelogHtml(sections: ChangelogSection[]): string {
  const groups = new Map<string, Set<string>>();
  for (const { body } of sections) {
    let cat = 'Новое';
    for (const line of body.split(/\r?\n/).map((l) => l.trim())) {
      if (line.startsWith('### ')) {
        const name = line.slice(4).trim();
        cat = HEADINGS.has(name) ? name : 'Новое';
      } else if (line.startsWith('- ')) {
        groups.set(cat, (groups.get(cat) ?? new Set()).add(line.slice(2).trim()));
      }
    }
  }
  if (![...HEADINGS.keys()].some((k) => k !== 'Серверная часть' && groups.has(k))) {
    const items = [...(groups.get('Серверная часть') ?? [FALLBACK_SERVER_LINE])].slice(
      0,
      MAX_BULLETS,
    );
    return `🛠 <b>Обновление сервера</b>\n\n${items.map((b) => `• ${toHtml(b)}`).join('\n')}`;
  }
  const ver = /^v?(\d+\.\d+(?:\.\d+)?)$/.exec(sections[0]?.id ?? '')?.[1];
  const blocks = [`🚀 <b>Вышло обновление${ver ? ` ${ver}` : ''}</b>`];
  let shown = 0;
  for (const [key, title] of HEADINGS) {
    const slice = [...(groups.get(key) ?? [])].slice(0, Math.max(0, MAX_BULLETS - shown));
    if (!slice.length) continue;
    shown += slice.length;
    blocks.push(`<b>${title}</b>\n${slice.map((b) => `• ${toHtml(b)}`).join('\n')}`);
  }
  const total = [...groups.values()].reduce((n, s) => n + s.size, 0);
  if (total > shown) blocks.push(`…и ещё ${total - shown} изменений`);
  return blocks.join('\n\n');
}

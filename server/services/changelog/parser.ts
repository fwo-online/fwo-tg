export const FALLBACK_SERVER_LINE = 'Улучшена серверная часть и стабильность';
export const MAX_BULLETS = 12;
export type ChangelogFragment = { name: string; body: string };

const HEADINGS = new Map([
  ['Новое', '✨ Новое'],
  ['Баланс', '⚖️ Баланс'],
  ['Интерфейс', '🎨 Интерфейс'],
  ['Исправления', '🐛 Исправления'],
  ['Серверная часть', '⚙️ Серверная часть'],
]);

const capBullet = (s: string) => (s.length > 250 ? `${s.slice(0, 249)}…` : s);

export function selectUnannouncedFragments(
  fragments: ChangelogFragment[],
  announcedFiles: string[] | undefined,
  hasMeta: boolean,
): ChangelogFragment[] {
  if (!fragments.length) return [];
  if (!hasMeta) return [fragments[fragments.length - 1]];
  if (!Array.isArray(announcedFiles)) return [];
  const announced = new Set(announcedFiles);
  return fragments.filter((f) => !announced.has(f.name));
}

export function formatChangelogMarkdown(fragments: ChangelogFragment[]): string {
  const groups = new Map<string, Set<string>>();
  for (const { body } of fragments) {
    let cat = 'Новое';
    for (const line of body.split(/\r?\n/).map((l) => l.trim())) {
      if (line.startsWith('### ')) {
        const name = line.slice(4).trim();
        cat = HEADINGS.has(name) ? name : 'Новое';
      } else if (line.startsWith('- ') || line.startsWith('* ')) {
        const text = line.slice(2).trim();
        if (text) groups.set(cat, (groups.get(cat) ?? new Set()).add(text));
      }
    }
  }
  if (![...HEADINGS.keys()].some((k) => k !== 'Серверная часть' && groups.has(k))) {
    const items = [...(groups.get('Серверная часть') ?? [FALLBACK_SERVER_LINE])].slice(
      0,
      MAX_BULLETS,
    );
    return `## 🛠 Обновление сервера\n\n${items.map((b) => `- ${capBullet(b)}`).join('\n')}`;
  }
  const blocks = ['## 🚀 Вышло обновление'];
  let shown = 0;
  for (const [key, title] of HEADINGS) {
    const slice = [...(groups.get(key) ?? [])].slice(0, Math.max(0, MAX_BULLETS - shown));
    if (!slice.length) continue;
    shown += slice.length;
    blocks.push(`### ${title}\n${slice.map((b) => `- ${capBullet(b)}`).join('\n')}`);
  }
  const total = [...groups.values()].reduce((n, s) => n + s.size, 0);
  if (total > shown) blocks.push(`…и ещё ${total - shown} изменений`);
  return blocks.join('\n\n');
}

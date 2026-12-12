export type GuideInline =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'code'; text: string };

export type GuideBlock =
  | { type: 'heading'; text: string }
  | { type: 'paragraph'; content: GuideInline[] }
  | { type: 'list'; items: GuideInline[][] };

export interface GuideSection {
  id: string;
  title: string;
  blocks: GuideBlock[];
}

const INLINE_PATTERN = /\*\*([^*]+)\*\*|`([^`]+)`/g;

export const parseGuideInline = (text: string): GuideInline[] => {
  const result: GuideInline[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(INLINE_PATTERN)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      result.push({ type: 'text', text: text.slice(lastIndex, index) });
    }

    if (match[1] !== undefined) {
      result.push({ type: 'bold', text: match[1] });
    } else if (match[2] !== undefined) {
      result.push({ type: 'code', text: match[2] });
    }

    lastIndex = index + match[0].length;
  }

  if (lastIndex < text.length) {
    result.push({ type: 'text', text: text.slice(lastIndex) });
  }

  return result;
};

export const parseGuideMarkdown = (id: string, markdown: string): GuideSection => {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let title = '';
  const blocks: GuideBlock[] = [];
  let listItems: GuideInline[][] = [];
  let paragraphLines: string[] = [];

  const flushList = () => {
    if (listItems.length > 0) {
      blocks.push({ type: 'list', items: listItems });
      listItems = [];
    }
  };

  const flushParagraph = () => {
    if (paragraphLines.length > 0) {
      blocks.push({ type: 'paragraph', content: parseGuideInline(paragraphLines.join(' ')) });
      paragraphLines = [];
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();

    if (!line) {
      flushList();
      flushParagraph();
      continue;
    }

    if (line.startsWith('# ') && !title) {
      flushList();
      flushParagraph();
      title = line.slice(2).trim();
      continue;
    }

    if (line.startsWith('## ')) {
      flushList();
      flushParagraph();
      blocks.push({ type: 'heading', text: line.slice(3).trim() });
      continue;
    }

    if (line.startsWith('- ')) {
      flushParagraph();
      listItems.push(parseGuideInline(line.slice(2).trim()));
      continue;
    }

    flushList();
    paragraphLines.push(line);
  }

  flushList();
  flushParagraph();

  return { id, title, blocks };
};

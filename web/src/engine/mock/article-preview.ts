// The mock's stand-in for the engine's Markdown parser (crates/lava89-core): headings, paragraphs, lists, quotes,
// code, rules, pictures and **strong**/*emphasis*, enough to draw the editor's preview in captures and tests.
import type { ArticleBlock, Segment } from '../protocol.ts';

function inline(line: string): Segment[] {
  const out: Segment[] = [];
  for (const part of line.split(
    /(\*\*[^*]+\*\*|\*[^*]+\*|_[^_]+_|~~[^~]+~~|`[^`]+`|\[[^\]]+\]\(https?:[^)\s]+\)|https?:\/\/\S+|nostr:[a-z0-9]+)/,
  )) {
    if (!part) continue;
    const link = /^\[([^\]]+)\]\((https?:[^)\s]+)\)$/.exec(part);
    if (link) out.push({ k: 'link', url: link[2] ?? '', text: link[1] ?? '' });
    else if (part.startsWith('**') && part.endsWith('**') && part.length > 4)
      out.push({ k: 'text', text: part.slice(2, -2), mark: 2 });
    else if (part.startsWith('~~') && part.endsWith('~~') && part.length > 4)
      out.push({ k: 'text', text: part.slice(2, -2), strike: true });
    else if (/^(https?:\/\/|nostr:)/.test(part)) out.push({ k: 'link', url: part, text: part });
    else if (part.startsWith('`') && part.endsWith('`') && part.length > 2)
      out.push({ k: 'text', text: part.slice(1, -1), code: true });
    else if (
      ((part.startsWith('*') && part.endsWith('*')) ||
        (part.startsWith('_') && part.endsWith('_'))) &&
      part.length > 2
    )
      out.push({ k: 'text', text: part.slice(1, -1), mark: 1 });
    else out.push({ k: 'text', text: part });
  }
  return out;
}

export function mockArticle(markdown: string): { blocks: ArticleBlock[]; chars: number } {
  const blocks: ArticleBlock[] = [];
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let para: string[] = [];
  let paraLine = 1;
  const flush = (): void => {
    if (para.length)
      blocks.push({ k: 'paragraph', line: paraLine, inline: inline(para.join(' ')) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const firstLine = i + 1;
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const item = /^\s*(?:[-*+]|(\d+)[.)])\s+(.*)$/.exec(line);
    const image = /^!\[([^\]]*)\]\((https?:[^)\s]+|data:[^)\s]+)\)\s*$/.exec(line.trim());
    if (!line.trim()) flush();
    else if (heading) {
      flush();
      blocks.push({
        k: 'heading',
        line: firstLine,
        level: heading[1]?.length as 1,
        inline: inline(heading[2] ?? ''),
      });
    } else if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line.trim())) {
      flush();
      blocks.push({ k: 'rule', line: firstLine });
    } else if (line.startsWith('```')) {
      flush();
      const code: string[] = [];
      while (++i < lines.length && !(lines[i] ?? '').startsWith('```')) code.push(lines[i] ?? '');
      blocks.push({
        k: 'code',
        line: firstLine,
        lang: line.slice(3).trim() || undefined,
        text: code.join('\n'),
      });
    } else if (
      line.includes('|') &&
      /^\s*\|?[ :|-]+\|?\s*$/.test(lines[i + 1] ?? '') &&
      (lines[i + 1] ?? '').includes('-')
    ) {
      flush();
      const cells = (row: string): Segment[][] =>
        row
          .trim()
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((c) => inline(c.trim()));
      const head = cells(line);
      const rows: Segment[][][] = [];
      i++;
      while (i + 1 < lines.length && (lines[i + 1] ?? '').includes('|'))
        rows.push(cells(lines[++i] ?? ''));
      blocks.push({ k: 'table', line: firstLine, align: head.map(() => null), head, rows });
    } else if (image) {
      flush();
      blocks.push({
        k: 'media',
        line: firstLine,
        media: { type: 'image', url: image[2] ?? '', alt: image[1] },
      });
    } else if (line.startsWith('>')) {
      flush();
      blocks.push({
        k: 'quote',
        line: firstLine,
        blocks: [{ k: 'paragraph', inline: inline(line.replace(/^>\s?/, '')) }],
      });
    } else if (item) {
      flush();
      const ordered = item[1] !== undefined;
      const last = blocks.at(-1);
      const task = /^\[([ xX])\]\s+(.*)$/.exec(item[2] ?? '');
      const check = task ? task[1] !== ' ' : null;
      const entry: ArticleBlock[] = [
        { k: 'paragraph', inline: inline(task?.[2] ?? item[2] ?? '') },
      ];
      if (last?.k === 'list' && last.ordered === ordered && (lines[i - 1] ?? '').trim()) {
        const count = last.items.length;
        (last.items as ArticleBlock[][]).push(entry);
        const checks = last.checks ? [...last.checks, check] : [...Array(count).fill(null), check];
        blocks[blocks.length - 1] = { ...last, checks };
      } else blocks.push({ k: 'list', line: firstLine, ordered, items: [entry], checks: [check] });
    } else {
      if (!para.length) paraLine = firstLine;
      para.push(line.trim());
    }
  }
  flush();
  return { blocks, chars: articleChars(blocks) };
}

const textChars = (s: string): number => [...s].filter((c) => !/\s/u.test(c)).length;
const inlineChars = (parts: readonly Segment[]): number =>
  parts.reduce((n, s) => {
    switch (s.k) {
      case 'text':
        return n + textChars(s.text);
      case 'link':
        return n + (s.text === s.url ? 0 : textChars(s.text));
      case 'mention':
        return n + textChars(s.name);
      case 'hashtag':
        return n + textChars(s.tag);
      case 'ref':
        return n + (s.text.includes('…') ? 0 : textChars(s.text));
      case 'emoji':
        return n + 1;
    }
  }, 0);
export function articleChars(blocks: readonly ArticleBlock[]): number {
  return blocks.reduce((n, b) => {
    switch (b.k) {
      case 'heading':
      case 'paragraph':
        return n + inlineChars(b.inline);
      case 'quote':
        return n + articleChars(b.blocks);
      case 'list':
        return n + b.items.reduce((sum, item) => sum + articleChars(item), 0);
      case 'code':
        return n + textChars(b.text);
      case 'table':
        return n + [...b.head, ...b.rows.flat()].reduce((sum, cell) => sum + inlineChars(cell), 0);
      case 'media':
      case 'rule':
        return n;
    }
  }, 0);
}

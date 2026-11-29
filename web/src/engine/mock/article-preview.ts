// The mock's stand-in for the engine's Markdown parser (crates/lkjstr-core): headings, paragraphs, lists, quotes,
// code, rules, pictures and **strong**/*emphasis*, enough to draw the editor's preview in captures and tests.
import type { ArticleBlock, Segment } from '../protocol.ts';

function inline(line: string): Segment[] {
  const out: Segment[] = [];
  for (const part of line.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\(https?:[^)\s]+\))/)) {
    if (!part) continue;
    const link = /^\[([^\]]+)\]\((https?:[^)\s]+)\)$/.exec(part);
    if (link) out.push({ k: 'link', url: link[2] ?? '', text: link[1] ?? '' });
    else if (part.startsWith('**') && part.endsWith('**') && part.length > 4)
      out.push({ k: 'text', text: part.slice(2, -2), mark: 2 });
    else if (part.startsWith('`') && part.endsWith('`') && part.length > 2)
      out.push({ k: 'text', text: part.slice(1, -1), code: true });
    else if (part.startsWith('*') && part.endsWith('*') && part.length > 2)
      out.push({ k: 'text', text: part.slice(1, -1), mark: 1 });
    else out.push({ k: 'text', text: part });
  }
  return out;
}

export function mockArticle(markdown: string): { blocks: ArticleBlock[]; minutes: number } {
  const blocks: ArticleBlock[] = [];
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let para: string[] = [];
  const flush = (): void => {
    if (para.length) blocks.push({ k: 'paragraph', inline: inline(para.join(' ')) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const item = /^\s*(?:[-*+]|(\d+)[.)])\s+(.*)$/.exec(line);
    const image = /^!\[([^\]]*)\]\((https?:[^)\s]+|data:[^)\s]+)\)\s*$/.exec(line.trim());
    if (!line.trim()) flush();
    else if (heading) {
      flush();
      blocks.push({
        k: 'heading',
        level: heading[1]?.length as 1,
        inline: inline(heading[2] ?? ''),
      });
    } else if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line.trim())) {
      flush();
      blocks.push({ k: 'rule' });
    } else if (line.startsWith('```')) {
      flush();
      const code: string[] = [];
      while (++i < lines.length && !(lines[i] ?? '').startsWith('```')) code.push(lines[i] ?? '');
      blocks.push({ k: 'code', lang: line.slice(3).trim() || undefined, text: code.join('\n') });
    } else if (image) {
      flush();
      blocks.push({ k: 'media', media: { type: 'image', url: image[2] ?? '', alt: image[1] } });
    } else if (line.startsWith('>')) {
      flush();
      blocks.push({
        k: 'quote',
        blocks: [{ k: 'paragraph', inline: inline(line.replace(/^>\s?/, '')) }],
      });
    } else if (item) {
      flush();
      const ordered = item[1] !== undefined;
      const last = blocks.at(-1);
      const entry: ArticleBlock[] = [{ k: 'paragraph', inline: inline(item[2] ?? '') }];
      if (last?.k === 'list' && last.ordered === ordered)
        (last.items as ArticleBlock[][]).push(entry);
      else blocks.push({ k: 'list', ordered, items: [entry] });
    } else para.push(line.trim());
  }
  flush();
  const words = markdown.split(/\s+/).filter(Boolean).length;
  const cjk = (markdown.match(/[぀-ヿ㐀-鿿]/g) ?? []).length;
  return { blocks, minutes: Math.max(1, Math.ceil(words / 230 + cjk / 500)) };
}

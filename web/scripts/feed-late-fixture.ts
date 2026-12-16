// Late parts of a row mostly scrolled away above the reader: a quote that resolves and a link card that closes. The
// row below must not move, at rest and while the reader moves the list (docs/design.md, the reading position).
import type { Subscription } from '../src/engine/client.ts';
import type { FromEngine, NoteRow, Row } from '../src/engine/protocol.ts';

const nextFrame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));

export async function lateParts(
  view: HTMLElement,
  receive: (message: FromEngine) => void,
  sub: string,
  rows: readonly NoteRow[],
  moving: boolean,
): Promise<{ moving: boolean; moved: number; partial: number }> {
  void ({} as Subscription);
  const link = 'https://late.example.com/page';
  const quoteId = 'f'.repeat(64);
  const late = rows.map(
    (row, n): NoteRow =>
      n === 6
        ? {
            ...row,
            segments: [...row.segments, { k: 'link', url: link, text: link }],
            previews: [{ source: link, url: link, kind: 'loading' }],
            quotes: [{ state: 'loading', id: quoteId }],
          }
        : row,
  );
  receive({ t: 'rows', sub, rows: late as Row[], atTop: true, atBottom: true });
  await nextFrame();
  await nextFrame();
  const node = (n: number) =>
    view.querySelector<HTMLElement>(`.list > [data-key="${late[n]!.key}"]`)!;
  // Leave a sliver of the row on screen, as a reader does in the middle of a feed.
  const rect = node(6).getBoundingClientRect();
  view.scrollTop += rect.bottom - view.getBoundingClientRect().top - 40;
  view.dispatchEvent(new Event('scroll'));
  await new Promise((done) => setTimeout(done, 300));
  const before = node(7).getBoundingClientRect().top;
  const partial = node(6).getBoundingClientRect().top - view.getBoundingClientRect().top;
  if (moving) view.dispatchEvent(new Event('touchstart'));
  const row = late[6]!;
  const settled: NoteRow = {
    ...row,
    previews: [{ source: link, url: link, kind: 'link' }],
    quotes: [
      {
        state: 'ok',
        id: quoteId,
        author: row.author,
        at: row.at - 1000,
        segments: [{ k: 'text', text: 'A quoted note.\nWith a second line.\nAnd a third.' }],
        media: [],
      },
    ],
  };
  receive({ t: 'patch', sub, ops: [{ op: 'update', row: settled }] });
  for (let i = 0; i < 6; i++) await nextFrame();
  const moved = node(7).getBoundingClientRect().top - before;
  if (moving) view.dispatchEvent(new Event('touchend'));
  await new Promise((done) => setTimeout(done, 300));
  return { moving, moved, partial };
}

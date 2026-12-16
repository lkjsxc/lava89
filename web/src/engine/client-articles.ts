// The editor's preview (docs/articles.md): the engine parses a draft's Markdown exactly as it parses a published
// article, so what the writer sees is what readers will get. One answer per request; at most 4 in flight.
import type { Transport } from './client.ts';
import type { ArticleBlock, EngineStats, FromEngine } from './protocol.ts';

export type ArticlePreview = { readonly blocks: readonly ArticleBlock[]; readonly chars: number };
type Reply = Extract<FromEngine, { t: 'article.preview' }>;

export function createArticleClient(transport: Transport) {
  let serial = 0;
  const pending = new Map<string, (reply: ArticlePreview | undefined) => void>(); // bound: 4
  return {
    preview(markdown: string): Promise<ArticlePreview | undefined> {
      // The oldest waiting preview is answered as failed: only the newest text matters to the editor.
      if (pending.size >= 4) {
        const [oldest] = pending.keys();
        if (oldest) pending.get(oldest)?.(undefined);
      }
      const req = `ap${String(++serial)}`;
      return new Promise((done) => {
        const end = (reply: ArticlePreview | undefined): void => {
          clearTimeout(timer);
          if (pending.delete(req)) done(reply);
        };
        const timer = setTimeout(end, 8000, undefined);
        pending.set(req, end);
        transport.post({ t: 'article.preview', req, markdown });
      });
    },
    receive(message: Reply): void {
      pending.get(message.req)?.({ blocks: message.blocks, chars: message.chars });
    },
    dispose(): void {
      for (const end of [...pending.values()]) end(undefined);
    },
  };
}

/** `stats`: one answer per request, or nothing after four seconds. */
export function createStatsClient(
  transport: Transport,
  signer: () => EngineStats['extensionSigner'],
) {
  let serial = 0;
  const asked = new Map<string, (s: EngineStats | undefined) => void>(); // bound: `stats` requests in flight
  return {
    stats(): Promise<EngineStats | undefined> {
      const req = `q${++serial}`;
      return new Promise((done) => {
        const end = (s: EngineStats | undefined): void => {
          clearTimeout(timer);
          if (asked.delete(req)) done(s);
        };
        const timer = setTimeout(end, 4000, undefined);
        asked.set(req, end);
        transport.post({ t: 'stats', req });
      });
    },
    dispose(): void {
      for (const end of [...asked.values()]) end(undefined);
    },
    receive(message: Extract<FromEngine, { t: 'stats' }>): void {
      asked.get(message.req)?.({ ...message.stats, extensionSigner: signer() });
    },
  };
}

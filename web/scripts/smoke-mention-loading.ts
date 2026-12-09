import type { Page } from 'playwright-core';

/** Delay only people-subscription messages, leaving the rest of the mock application responsive. */
export function delayMentions(ms: number): void {
  const Base = window.Worker;
  window.Worker = class extends Base {
    constructor(...args: ConstructorParameters<typeof Worker>) {
      super(...args);
      // Only the engine: the translation Worker (Settings lists stored models) must not take its place.
      if (args[1]?.name !== 'lava89-engine') return;
      const people = new Set<string>();
      const post = this.postMessage.bind(this);
      this.postMessage = ((
        message: { t: string; sub: string; query?: { source: string } },
        transfer?: Transferable[],
      ) => {
        if (message.t === 'open' && message.query?.source === 'people') people.add(message.sub);
        post(message, transfer ?? []);
      }) as Worker['postMessage'];
      const descriptor = Object.getOwnPropertyDescriptor(Base.prototype, 'onmessage')!;
      Object.defineProperty(this, 'onmessage', {
        get: () => descriptor.get?.call(this),
        set: (fn: (event: MessageEvent) => void) =>
          descriptor.set?.call(this, (event: MessageEvent) => {
            if (people.has(event.data?.sub)) setTimeout(() => fn.call(this, event), ms);
            else fn.call(this, event);
          }),
      });
    }
  };
}

type Open = (
  path: string,
  given: Record<string, unknown>,
  size: { width: number; height: number },
  touch: boolean,
) => Promise<Page>;
type Check = (name: string, ok: boolean, detail?: unknown) => void;
export async function mentionLoadingChecks(open: Open, fact: Check): Promise<void> {
  for (const width of [1440, 390]) {
    const page = await open(
      '/',
      { mock: { live: false }, mentionDelay: 2000 },
      { width, height: 900 },
      width === 390,
    );
    await page.locator('.tab[data-view="compose"]').first().click();
    const field = page.locator('.view[data-kind="compose"]:visible textarea').first();
    const menu = page.locator('.mention-menu:not([hidden])');
    const line = menu.locator('.mention-quiet');
    // Measure the input handler and actual DOM mutation in the same browser clock.
    await field.evaluate((area) => {
      const sample = { start: 0, loading: 0, candidate: 0 };
      area.addEventListener(
        'input',
        () => {
          sample.start = performance.now();
        },
        { capture: true, once: true },
      );
      const host = area.parentElement!;
      const observer = new MutationObserver(() => {
        if (
          host.querySelector('.mention-menu:not([hidden]) .mention-quiet')?.textContent ===
            'Loading…' &&
          !sample.loading
        )
          sample.loading = performance.now();
        if (
          host.querySelector('.mention-menu:not([hidden]) [role="option"]') &&
          !sample.candidate
        ) {
          sample.candidate = performance.now();
          observer.disconnect();
        }
      });
      observer.observe(host, { childList: true, subtree: true, attributes: true });
      Object.assign(window, { mentionSample: sample });
    });
    await field.fill('@fischer');
    await line.getByText('Loading…', { exact: true }).waitFor();
    if (process.env.MENTION_SHOTS)
      await page.screenshot({ path: `../tmp/mentions/loading-${width}.png` });
    await menu.getByRole('option', { name: /Lena Fischer/ }).waitFor();
    const sample = await page.evaluate(
      () =>
        (
          window as unknown as {
            mentionSample: { start: number; loading: number; candidate: number };
          }
        ).mentionSample,
    );
    const loading = sample.loading - sample.start;
    const candidates = sample.candidate - sample.start;
    fact(
      `mention loading ${width}: immediately visible then delayed candidate`,
      loading >= 0 && loading < 150 && candidates >= 1900 && sample.candidate > sample.loading,
      { loading, candidates },
    );
    console.log(
      `mention timing ${width}: loading=${loading.toFixed(1)}ms candidate=${candidates.toFixed(1)}ms (2000ms injected)`,
    );
    await field.fill('');
    await field.fill('@fischer');
    await page.waitForTimeout(300);
    await field.fill('@zzzznomatchzzzz');
    await page.waitForTimeout(1750);
    fact(
      `mention loading ${width}: superseded response cannot show old candidate`,
      (await menu.getByRole('option').count()) === 0,
    );
    await line.getByText(/zzzznomatchzzzz/).waitFor();
    fact(
      `mention loading ${width}: empty response clears loading`,
      !(await line.innerText()).includes('Loading'),
    );
    await field.fill('');
    await field.fill('@fischer');
    await field.fill('');
    await page.waitForTimeout(2100);
    fact(
      `mention loading ${width}: deletion stays dismissed after late response`,
      (await menu.count()) === 0,
    );
    await page.context().close();
  }
}

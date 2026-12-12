import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { schnorr } from '@noble/curves/secp256k1.js';
import { configureAccount, openContext, startRelay } from './react-now-fixture.mjs';
import { installSoundProbe, soundProbe } from './sounds-audio-hook.mjs';

const repo = resolve(import.meta.dirname, '../..');
const publicKey = (key) => Buffer.from(schnorr.getPublicKey(key)).toString('hex');
function sign(key, { kind, created_at, tags, content }) {
  const pubkey = publicKey(key);
  const id = createHash('sha256')
    .update(JSON.stringify([0, pubkey, created_at, kind, tags, content]))
    .digest('hex');
  const sig = Buffer.from(schnorr.sign(Buffer.from(id, 'hex'), key)).toString('hex');
  return { id, pubkey, kind, created_at, tags, content, sig };
}

export async function fixture(browser, { baseline, width = 1440, theme = 'light', locale } = {}) {
  const relay = await startRelay(repo, baseline ?? join(repo, 'dist'), { holdAll: true });
  try {
    const ctx = await openContext(browser, { width, theme, ...relay, locale });
    const key = schnorr.utils.randomSecretKey();
    const author = schnorr.utils.randomSecretKey();
    const pubkey = publicKey(key);
    const tabs = ['global', 'napplets', 'settings'];
    const created_at = Math.floor(Date.now() / 1000) - 60;
    const notes = Array.from({ length: 8 }, (_, i) =>
      sign(author, { kind: 1, content: `Sound check note ${i + 1}`, tags: [], created_at }),
    );
    notes.forEach(relay.add);
    await configureAccount(ctx, { pubkey, relayUrl: relay.relayUrl, tabs }, (e) => sign(key, e));
    await ctx.addInitScript(installSoundProbe, soundProbe(true));
    const page = await ctx.newPage();
    const errors = [];
    page.setDefaultTimeout(12_000);
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.goto(relay.base);
    return {
      ...relay,
      ctx,
      page,
      notes,
      pubkey,
      errors,
      async dispose() {
        await ctx.close();
        await relay.close();
      },
    };
  } catch (error) {
    await relay.close();
    throw error;
  }
}

export function controls(page) {
  const view = (kind) => page.locator(`.view[data-kind="${kind}"]:visible`);
  async function front(kind) {
    if (!(await view(kind).isVisible())) await page.locator(`.tab[data-view="${kind}"]`).click();
    await view(kind).waitFor();
    return view(kind);
  }
  const settings = (key) => view('settings').locator(`[data-entry="${key}"]`);
  async function search(text) {
    const pane = await front('settings');
    await pane.locator('input[type=search]').fill(text);
    await pane.locator('input[type=search]').blur();
  }
  return { view, front, settings, search };
}

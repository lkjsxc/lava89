import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { chromium, devices, webkit } from 'playwright-core';

// Two frames, each held for 270 ms: a red then a blue image, looping forever.
const gif = Buffer.from(
  'R0lGODlh4AFAAfAAAOE1NQAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAGwAAACH/C0ltYWdlTWFnaWNrDmdhbW1hPTAuNDU0NTQ1ACwAAAAA4AFAAQAC/4SPqcvtD6OctNqLs968+w+G4kiW5omm6sq27gvH8kzX9o3n+s73/g8MCofEovGITCqXzKbzCY1Kp9Sq9YrNarfcrvcLDovH5LL5jE6r1+y2+w2Py+f0uv2Oz+v3/L7/DxgoOEhYaHiImKi4yNjo+AgZKTlJWWl5iZmpucnZ6fkJGio6SlpqeoqaqrrK2ur6ChsrO0tba3uLm6u7y9vr+wscLDxMXGx8jJysvMzc7PwMHS09TV1tfY2drb3N3e39DR4uPk5ebn6Onq6+zt7u/g4fLz9PX29/j5+vv8/f7/8PMKDAgQQLGjyIMKHChQwbOnwIMaLEiRQrWryIMaPGjf8cO3r8CDKkyJEkS5o8iTKlypUsW7p8CTOmzJk0a9q8iTOnzp08e/r8CTSo0KFEixo9ijSp0qVMmzp9CjWq1KlUq1q9ijWr1q1cu3r9Cjas2LFky5o9izat2rVs27p9Czeu3Ll069q9izev3r18+/r9Cziw4MGECxs+jDix4sWMGzt+DDmy5MmUK1u+jDmz5s2cO3v+DDq06NGkS5s+jTq16tWsW7t+DTu27Nm0a9u+jTu37t28e/v+DTy48OHEixs/jjy58uXMmzt/Dj269OnUq1u/jj279u3cu3v/Dj68+PHky5s/jz69+vXs27t/Dz++/Pn069u/jz+//v38+/s+/w9ggAIOSGCBBh6IYIIKLshggw4+CGGEEk5IYYUWXohhhhpuyGGHHn4IYogijkhiiSaeiGKKKq7IYounFQAAIfkEABsAAAAh/wtJbWFnZU1hZ2ljaw5nYW1tYT0wLjQ1NDU0NQAsAAAAAOABQAGAI5nlAAAAAv+Ej6nL7Q+jnLTai7PevPsPhuJIluaJpurKtu4Lx/JM1/aN5/rO9/4PDAqHxKLxiEwql8ym8wmNSqfUqvWKzWq33K73Cw6Lx+Sy+YxOq9fstvsNj8vn9Lr9js/r9/y+/w8YKDhIWGh4iJiouMjY6PgIGSk5SVlpeYmZqbnJ2en5CRoqOkpaanqKmqq6ytrq+gobKztLW2t7i5uru8vb6/sLHCw8TFxsfIycrLzM3Oz8DB0tPU1dbX2Nna29zd3t/Q0eLj5OXm5+jp6uvs7e7v4OHy8/T19vf4+fr7/P3+//DzCgwIEECxo8iDChwoUMGzp8CDGixIkUK1q8iDGjxo3/HDt6/AgypMiRJEuaPIkypcqVLFu6fAkzpsyZNGvavIkzp86dPHv6/Ak0qNChRIsaPYo0qdKlTJs6fQo1qtSpVKtavYo1q9atXLt6/Qo2rNixZMuaPYs2rdq1bNu6fQs3rty5dOvavYs3r969fPv6/Qs4sODBhAsbPow4seLFjBs7fgw5suTJlCtbvow5s+bNnDt7/gw6tOjRpEubPo06terVrFu7fg07tuzZtGvbvo07t+7dvHv7/g08uPDhxIsbP448ufLlzJs7fw49uvTp1Ktbv449u/bt3Lt7/w4+vPjx5MubP48+vfr17Nu7fw8/vvz59Ovbv48/v/79/Pv7Pv8PYIACDkhggQYeiGCCCi7IYIMOPghhhBJOSGGFFl6IYYYabshhhx5+CGKIIo5IYokmnohiiiquyGKLpxUAADs=',
  'base64',
);
const formats = {
  gif: { bytes: gif, type: 'image/gif', w: 480, h: 320 },
  webp: {
    bytes: Buffer.from(
      'UklGRogAAABXRUJQVlA4WAoAAAACAAAA3wEAPwEAQU5JTQYAAAAAAAAAAABBTk1GKgAAAAAAAAAAAN8BAD8BAA4BAAJWUDhMEQAAAC/fwU8AB9Cahrem/4GI6H8AAEFOTUYqAAAAAAAAAAAA3wEAPwEADgEAAFZQOEwRAAAAL9/BTwAH0MyOtLz/gYjofwAA',
      'base64',
    ),
    type: 'image/webp',
    w: 480,
    h: 320,
  },
  png: {
    bytes: Buffer.from(
      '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gCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogCiDBogyaIAogwaIMmiAKIMGiDJogKgD1sMEITr9O2sAAAAASUVORK5CYII=',
      'base64',
    ),
    type: 'image/png',
    w: 480,
    h: 320,
  },
};
const host = 'https://animation-fixture.example/';
const shots = process.env.GIF_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const server = spawn(process.execPath, ['scripts/serve.ts', '--port=0'], { stdio: 'pipe' });
const [data] = await once(server.stdout, 'data');
const base = String(data).trim();

async function pixels(page, image) {
  const bounds = await image.boundingBox();
  assert(bounds, 'image is not visible');
  const clip = {
    x: Math.floor(bounds.x + bounds.width / 2),
    y: Math.floor(bounds.y + bounds.height / 2),
    width: 2,
    height: 2,
  };
  const png = await page.screenshot({ clip, scale: 'css' });
  return page.evaluate(
    async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 2;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0, 2, 2);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      if (r > 175 && g < 100 && b < 100) return 'red';
      if (b > 175 && r < 100 && g > 100) return 'blue';
      return [r, g, b].join(',');
    },
    `data:image/png;base64,${png.toString('base64')}`,
  );
}

async function frames(page, image, moving, label) {
  const samples = new Set();
  for (let n = 0; n < 5; n++) {
    samples.add(await pixels(page, image));
    await page.waitForTimeout(140);
  }
  assert.deepEqual([...samples].sort(), moving ? ['blue', 'red'] : ['red'], label);
}

async function run(browser, name, width, theme, format = 'gif') {
  const fixture = formats[format];
  const context = await browser.newContext({
    ...(name === 'webkit' ? devices['iPhone 13'] : {}),
    viewport: { width, height: 844 },
    colorScheme: theme,
    locale: 'en-US',
    serviceWorkers: 'block',
  });
  let requests = 0;
  try {
    await context.route('**/*', (r) => {
      const url = r.request().url();
      if (url.startsWith(host)) {
        requests++;
        const asset = url.includes('/media.') ? fixture : formats.gif;
        return r.fulfill({ body: asset.bytes, contentType: asset.type });
      }
      return url.startsWith(base) ? r.continue() : r.fulfill({ status: 204 });
    });
    await context.routeWebSocket('**/*', (s) => s.close());
    await context.addInitScript(
      ({ host, theme, format, w, h }) => {
        const put = (key, value) => localStorage.setItem(`lkjstr:${key}`, JSON.stringify(value));
        if (!localStorage.getItem('lkjstr:layout:main')) {
          put('mock', { live: false });
          put('settings', { theme, language: 'en' });
          put('layout:main', {
            type: 'pane',
            id: 'gif-test',
            tabs: ['home', 'settings'],
            active: 'home',
          });
        }
        // Keep the actual mock engine and replace one projected row's pictures only.
        const Native = window.Worker;
        window.Worker = class extends Native {
          constructor(...args) {
            super(...args);
            // Only the engine: the translation Worker (Settings lists stored models) must not take its place.
            if (args[1]?.name !== 'lava89-engine') return;
            this.addEventListener('message', (event) => {
              const m = event.data;
              if (m.t !== 'rows' || !Array.isArray(m.rows)) return;
              const row = m.rows.find(
                (r) => r.kind === 'note' && r.media?.some((x) => x.type === 'image'),
              );
              if (!row) return;
              row.media = [
                { type: 'image', url: `${host}media.${format}`, w, h, alt: 'Animation fixture' },
              ];
              row.segments = [
                { k: 'text', text: 'Animation fixture ' },
                { k: 'emoji', code: 'moving', url: `${host}emoji.gif` },
              ];
              row.author = {
                ...row.author,
                pubkey: 'b'.repeat(64),
                npub: 'npub-animation',
                picture: `${host}avatar.gif`,
                name: 'Animation fixture',
              };
              row.previews = [];
            });
          }
        };
      },
      { host, theme, format, w: fixture.w, h: fixture.h },
    );
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', (e) => console.error(name, width, theme, e.message));
    await page.goto(base);
    const feed = page.locator('.view[data-kind="home"]:visible');
    const image = feed.locator('img[src*="media."]').first();
    const row = feed.locator('.note:has(img[src*="media."])').first();
    const emoji = row.locator('img[src*="emoji.gif"]').first();
    const avatar = row.locator('img[src*="avatar.gif"]').first();
    await image.waitFor();
    await image.scrollIntoViewIfNeeded();
    await image.evaluate((img) => img.decode());
    await emoji.evaluate((img) => img.decode());
    await avatar.evaluate((img) => img.decode());
    await frames(page, image, true, 'default on');
    assert.equal(await row.locator('.animation-play').count(), 0);
    if (shots && format === 'gif')
      await page.screenshot({ path: `${shots}/${name}-${width}-${theme}-on.png` });
    // A second same-origin document exercises the actual browser storage event.
    const peer = await context.newPage();
    await peer.goto(`${base}/docs/privacy/`);
    const toggle = (on) =>
      peer.evaluate((on) => {
        const key = 'lkjstr:settings';
        const settings = JSON.parse(localStorage.getItem(key));
        settings.autoplayAnimatedImages = on;
        localStorage.setItem(key, JSON.stringify(settings));
      }, on);
    const before = requests;
    await toggle(false);
    const pill = row.getByRole('button', { name: 'Play animation' });
    await pill.waitFor();
    await frames(page, image, false, 'off still first frame');
    await frames(page, emoji, false, 'custom emoji still');
    await frames(page, avatar, false, 'avatar still');
    assert.equal(await pill.count(), 1, 'only the media has a pill');
    assert.equal(requests, before, 'off did not refetch media');
    if (shots && format === 'gif')
      await page.screenshot({ path: `${shots}/${name}-${width}-${theme}-off.png` });
    await pill.focus();
    await pill.press('Enter');
    await frames(page, image, true, 'play this image');
    assert.equal(await pill.count(), 0);
    assert.equal(requests, before, 'play did not refetch media');
    await toggle(true);
    await frames(page, image, true, 'turn on again');
    assert.equal(requests, before, 'on did not refetch images');
    if (format !== 'gif') {
      console.log('ok', name, format, 'default/off/play/no-refetch');
      return;
    }
    await toggle(false);
    await pill.waitFor();
    await pill.click();
    await feed.evaluate((el) => {
      el.scrollTop += el.clientHeight * 1.5;
    });
    await page.waitForTimeout(400);
    await feed.evaluate((el) => {
      el.scrollTop = 0;
    });
    await image.scrollIntoViewIfNeeded();
    await pill.waitFor();
    await frames(page, image, false, 'scroll-away resets play');
    await toggle(false);
    await pill.waitFor();
    await image.click();
    const zoom = page.locator('.mstage img[src*="media."]:visible');
    await zoom.waitFor();
    await frames(page, zoom, true, 'zoom deliberately plays');
    await page.locator('.tab[data-view="settings"]').click();
    const settings = page.locator('.view[data-kind="settings"]:visible');
    await settings.locator('input[type="search"]').first().fill('Autoplay animated images');
    const checkbox = settings.getByRole('checkbox', { name: 'Autoplay animated images' });
    assert.equal(await checkbox.isChecked(), false);
    if (shots && format === 'gif')
      await page.screenshot({ path: `${shots}/${name}-${width}-${theme}-settings.png` });
    await checkbox.check();
    await checkbox.uncheck();
    await page.reload();
    await checkbox.waitFor();
    assert.equal(await checkbox.isChecked(), false, 'preference survived reload');
    console.log('ok', name, width, theme, 'default/off/play/zoom/quiet/persist/no-refetch');
  } finally {
    await context.close();
  }
}
try {
  for (const [name, type] of [
    ['chromium', chromium],
    ['webkit', webkit],
  ]) {
    const browser = await type.launch(name === 'chromium' ? { args: ['--no-sandbox'] } : {});
    try {
      for (const width of name === 'chromium' ? [390, 1440] : [390])
        for (const theme of name === 'chromium' ? ['light', 'dark'] : ['light'])
          await run(browser, name, width, theme);
      for (const format of ['webp', 'png']) await run(browser, name, 390, 'light', format);
    } finally {
      await browser.close();
    }
  }
} finally {
  server.kill();
}

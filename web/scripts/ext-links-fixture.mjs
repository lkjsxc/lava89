import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { build } from 'esbuild';

const runner = readdirSync('../dist').find((path) =>
  /^napplet-frame-[a-f0-9]{16}\.html$/.test(path),
);
assert.ok(runner, 'build the mock distribution first');
export const fixture = (
  await build({
    bundle: true,
    write: false,
    define: { __NAPPLET_RUNNER__: JSON.stringify(`/${runner}`) },
    stdin: {
      resolveDir: process.cwd(),
      contents: `
      import { segments } from './src/views/parts.ts';
      import { createNappletFrame } from './src/napplets/napplet-frame.ts';
      import { showNappletAbout } from './src/napplets/napplet-about.ts';
      import { addressQuote } from './src/views/note-address.ts';
      window.linkFixture = {
        inline(owner, url) {
          owner.append(...segments([{ k: 'link', text: 'Mobile Twitter', url }], {}));
        },
        napplet(owner, artifact) {
          createNappletFrame(owner, artifact, 'Link fixture', (fault) => {
            owner.dataset.fault = fault;
          });
        },
        address(owner, bech32) {
          const env = { settings: { get: () => ({ showSensitive: true }) } };
          owner.append(addressQuote({ state: 'ok' }, { bech32, kind: 'item', title: 'Unknown address' }, env));
        },
        about(owner, source) {
          const engine = { open: () => ({ visible() {}, window() {}, close() {} }) };
          const manifest = { source, description: '', hash: 'fixture', author: '',
            required: [], optional: [] };
          return showNappletAbout({ engine, layer: owner }, manifest, 'Fixture', owner);
        },
      };
    `,
    },
  })
).outputFiles[0].text;

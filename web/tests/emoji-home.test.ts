// The Custom emoji home on the mock engine through the real client: Following shows only followed creators' sets,
// and a set is created, saved, edited and deleted from the Create and Mine parts.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEngine, type Engine } from '../src/engine/client.ts';
import { createMockEngine, type MockEngine } from '../src/engine/mock/engine.ts';
import type { FromEngine } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { createSettings } from '../src/shared/settings.ts';
import { createSignal } from '../src/shared/signal.ts';
import { mountEmojiTab } from '../src/views/emoji-tab.ts';
import type { ViewEnv } from '../src/views/registry.ts';

let mock: MockEngine;
let engine: Engine;
let el: HTMLElement;
let dispose: () => void;
let settings: ReturnType<typeof createSettings>;
beforeEach(() => {
  vi.useFakeTimers();
  setLang('en');
  localStorage.clear();
  let receive: (m: FromEngine) => void = () => {};
  mock = createMockEngine((m) => receive(structuredClone(m)));
  engine = createEngine({
    post: (m) => mock.handle(m),
    listen: (fn) => void (receive = fn),
    close() {},
  });
  mock.handle({
    t: 'configure',
    config: { language: 'en', heuristics: true, prefetch: true, mock: { live: false } },
  });
  settings = createSettings();
  el = document.createElement('div');
  const layer = document.createElement('div');
  document.body.append(el, layer);
  const env: ViewEnv = {
    engine,
    settings,
    layer,
    visible: createSignal(true),
    instance: 'emoji-home-test',
    open: vi.fn(),
    close() {},
    setTitle() {},
    menu() {},
    resetLayouts() {},
  };
  dispose = mountEmojiTab(el, env);
});
afterEach(() => {
  dispose();
  engine.dispose();
  mock.dispose();
  settings.dispose();
  document.body.replaceChildren();
  vi.useRealTimers();
});
const wait = (ms = 3500) => vi.advanceTimersByTimeAsync(ms);
const press = (selector: string, text?: string) => {
  const all = [...el.querySelectorAll<HTMLElement>(selector)];
  const found = text ? all.find((b) => b.textContent?.includes(text)) : all[0];
  if (!found) throw new Error(`no ${selector} ${text ?? ''}`);
  found.click();
};
const titles = () =>
  [...el.querySelectorAll('.ecat-card .ecat-title > b')].map((b) => b.textContent);
const fill = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
};

it('Following shows sets by followed creators only, and By creator opens one creator', async () => {
  await wait(200);
  expect(titles()).toEqual(expect.arrayContaining(['Cats', 'More cats', 'Garden']));
  press('[data-mode="following"]');
  await wait(200);
  expect(titles().sort()).toEqual(['Cats', 'More cats']);
  press('[data-mode="creators"]');
  await wait(200);
  press('[data-f="creator"]', 'ゆき');
  await wait(200);
  expect(titles()).toEqual(['Garden']);
});

it('creates, saves, edits and deletes an own set from Create and Mine', async () => {
  await wait(200);
  press('[data-section="create"]');
  fill(el.querySelector<HTMLInputElement>('[data-f="title"]')!, 'Home test');
  press('[data-f="address"]');
  press('[data-f="address"]');
  const rows = [...el.querySelectorAll('.emk-item')];
  expect(rows).toHaveLength(2);
  expect(el.querySelector('.emk-problem')?.textContent).toMatch(/https address/);
  rows.forEach((row, i) => {
    fill(row.querySelector<HTMLInputElement>('[data-f="code"]')!, `home-${i}`);
    fill(row.querySelector<HTMLInputElement>('[data-f="url"]')!, `https://images.test/${i}.png`);
  });
  expect(el.querySelectorAll('.emk-preview .ecat-cell')).toHaveLength(2);
  press('[data-f="publish"]');
  expect(el.querySelector('[data-step="ecat.make.stepSet"]')?.textContent).toMatch(
    /Signing|Sending/,
  );
  await wait();
  expect(el.querySelector('[data-step="ecat.make.stepSet"]')?.textContent).toMatch(/Accepted by/);
  expect(el.querySelector('[data-step="ecat.make.stepKeep"]')?.textContent).toMatch(/Accepted by/);

  press('[data-section="mine"]');
  await wait(200);
  const made = () =>
    [...el.querySelectorAll<HTMLElement>('.ecat-card')].find((c) =>
      c.textContent?.includes('Home test'),
    );
  expect(made()?.querySelector('.ecat-chip')?.textContent).toBe('Saved');
  made()!.querySelector<HTMLElement>('[data-f="edit"]')!.click();
  expect(el.dataset.section).toBe('create');
  expect(el.querySelectorAll('.emk-item')).toHaveLength(2);
  fill(el.querySelector<HTMLInputElement>('[data-f="title"]')!, 'Home test edited');
  press('[data-f="publish"]');
  await wait();
  expect(el.querySelector('[data-step="ecat.make.stepSet"]')?.textContent).toMatch(/Accepted by/);
  press('[data-f="open"]');
  await wait(200);
  expect(el.querySelector('.ecat-detail .ecat-name')?.textContent).toBe('Home test edited');
  expect(el.querySelectorAll('.ecat-detail .ecat-cell')).toHaveLength(2);

  press('.ecat-detail [data-f="edit"]');
  press('[data-f="delete"]');
  press('[data-f="confirm"]');
  await wait();
  await wait();
  expect(el.dataset.section).toBe('mine');
  await wait(200);
  expect(made()).toBeUndefined();
});

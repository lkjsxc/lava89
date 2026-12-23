// Two devices of one account: an edit made on one never undoes what the other did.
import type { LayoutNode } from 'lava89-tiles';
import { expect, it, vi } from 'vitest';
import {
  device,
  main,
  memory,
  pane,
  published,
  row,
  start,
  tabsOf,
  useDevices,
} from './sync-device.ts';

useDevices();

it('keeps a tab moved on one device when another open device then edits its older copy', async () => {
  const desk = device();
  await desk.settle();
  const laptop = device();
  await laptop.settle();
  // Desk moves docs to the right tile and publishes. The laptop stays open and is not told.
  await desk.edit(row([0.5, 0.5], pane('l', 'home'), pane('r', 'search', 'stats', 'docs')));
  await desk.quiet();
  await laptop.edit(pane('x', 'global', 'zaps'), `${main}:2`);
  await laptop.quiet();
  expect(tabsOf(published()[0])).toEqual([['home'], ['search', 'stats', 'docs']]);
  expect(tabsOf(published()[1])).toEqual([['global', 'zaps']]);
  expect(laptop.tabs()).toEqual([['home'], ['search', 'stats', 'docs']]);
});

it('merges two moves in the same workspace', async () => {
  const desk = device();
  await desk.settle();
  const laptop = device();
  await laptop.settle();
  await desk.edit(row([0.5, 0.5], pane('l', 'home'), pane('r', 'search', 'stats', 'docs')));
  await desk.quiet();
  await laptop.edit(row([0.5, 0.5], pane('l', 'home', 'docs', 'stats'), pane('r', 'search')));
  await laptop.quiet();
  expect(tabsOf(published()[0])).toEqual([
    ['home', 'stats'],
    ['search', 'docs'],
  ]);
});

it('does not let an edit left unsent on a closed device undo newer work', async () => {
  const laptop = device();
  await laptop.settle();
  laptop.offline(true);
  await laptop.edit(row([0.5, 0.5], pane('l', 'docs', 'home'), pane('r', 'search', 'stats')));
  await laptop.quiet();
  laptop.close();
  const desk = device();
  await desk.settle();
  await vi.advanceTimersByTimeAsync(3_600_000);
  await desk.edit(row([0.3, 0.7], pane('l', 'home'), pane('r', 'docs', 'search', 'stats')));
  await desk.quiet();
  const again = device(laptop.disk);
  await again.settle();
  await again.quiet();
  expect(tabsOf(published()[0])).toEqual([['home'], ['docs', 'search', 'stats']]);
});

it('does not replace the account layout with a new device default touched before the first read', async () => {
  const fresh = device();
  await fresh.edit(pane('preset', 'home', 'global'));
  await fresh.settle();
  await fresh.quiet();
  expect(tabsOf(published()[0]).flat()).toEqual(
    expect.arrayContaining(['home', 'docs', 'search', 'stats']),
  );
});

it('keeps a tab closed after a send whose OK was lost', async () => {
  const desk = device();
  await desk.settle();
  await desk.edit(pane('x', 'global', 'zaps'), `${main}:2`);
  desk.loseOk();
  await desk.quiet();
  expect(tabsOf(published()[1])).toEqual([['global', 'zaps']]);
  await desk.edit(pane('x', 'global'), `${main}:2`);
  await desk.quiet();
  expect(desk.tabs(`${main}:2`)).toEqual([['global']]);
  expect(tabsOf(published()[1])).toEqual([['global']]);
});

it('adds an edit to a sibling page tree this page had not shown yet', async () => {
  const a = device();
  await a.settle();
  const b = device(a.disk);
  await b.settle();
  await a.edit(row([0.5, 0.5], pane('l', 'home'), pane('r', 'search', 'stats', 'docs')));
  // No storage event reaches b, as for a page held in the browser's back cache.
  await b.edit(pane('x', 'global', 'zaps'), `${main}:2`);
  expect(b.tabs()).toEqual([['home'], ['search', 'stats', 'docs']]);
  expect(b.tabs(`${main}:2`)).toEqual([['global', 'zaps']]);
});

it('keeps the edit made here when both devices moved the same tab', async () => {
  const desk = device();
  await desk.settle();
  const laptop = device();
  await laptop.settle();
  await desk.edit(row([0.5, 0.5], pane('l', 'home'), pane('r', 'search', 'stats', 'docs')));
  await desk.quiet();
  const mine = row([0.5, 0.5], pane('l', 'home'), pane('n', 'docs'), pane('r', 'search', 'stats'));
  await laptop.edit({ ...mine, sizes: [0.3, 0.3, 0.4] });
  await laptop.quiet();
  expect(laptop.tabs()).toEqual([['home'], ['docs'], ['search', 'stats']]);
  expect(tabsOf(published()[0])).toEqual(laptop.tabs());
});

it('sends a later edit after the network was away for longer than the retries', async () => {
  const desk = device();
  await desk.settle();
  desk.offline(true);
  await desk.edit(pane('x', 'global', 'zaps'), `${main}:2`);
  for (let i = 0; i < 6; i++) await desk.quiet();
  expect(desk.sentReads()).toBeLessThanOrEqual(5);
  desk.offline(false);
  await desk.edit(pane('x', 'global', 'zaps', 'docs'), `${main}:2`);
  await desk.quiet();
  expect(tabsOf(published()[1])).toEqual([['global', 'zaps', 'docs']]);
});

const wide = (sizes: number[], ...right: string[]) =>
  row(sizes, pane('l', 'home', 'docs'), pane('r', 'search', 'stats', ...right));

it('keeps its own divider when another device moved it', async () => {
  const desk = device();
  await desk.settle();
  const laptop = device();
  await laptop.settle();
  await desk.edit(wide([0.8, 0.2]));
  await desk.quiet();
  await laptop.edit(pane('x', 'global', 'zaps'), `${main}:2`);
  await laptop.quiet();
  expect(laptop.sizes()).toEqual([0.5, 0.5]);
});

it('keeps an unsent resize through a reload and a newer record', async () => {
  const laptop = device();
  await laptop.settle();
  laptop.offline(true);
  await laptop.edit(wide([0.2, 0.8]));
  laptop.close();
  const desk = device();
  await desk.settle();
  await vi.advanceTimersByTimeAsync(3_600_000);
  await desk.edit(wide([0.5, 0.5], 'zaps'));
  await desk.quiet();
  const again = device(laptop.disk);
  await again.settle();
  expect(again.sizes()).toEqual([0.2, 0.8]);
  expect(again.tabs()).toEqual([
    ['home', 'docs'],
    ['search', 'stats', 'zaps'],
  ]);
});

it('takes a layout built in a workspace this device had only looked at', async () => {
  const desk = device();
  await desk.settle();
  const laptop = device();
  await laptop.settle();
  await desk.edit(row([0.5, 0.5], pane('p', 'home'), pane('q', 'docs')), `${main}:3`);
  await desk.quiet();
  await laptop.look(pane('blank', 'new'), `${main}:3`);
  await laptop.edit(pane('x', 'global', 'zaps'), `${main}:2`);
  await laptop.quiet();
  expect(tabsOf(published()[2])).toEqual([['home'], ['docs']]);
});

it('keeps an edit whose base did not fit in storage', async () => {
  const disk = memory();
  // Its own first layout, which the account's replaces.
  disk.setItem(`lkjstr:${main}`, JSON.stringify(pane('preset', 'home', 'docs')));
  const again = device(disk);
  await again.settle();
  const set = disk.setItem;
  disk.setItem = (k, v) => {
    if (k.startsWith('lkjstr:sync:') && JSON.parse(v).base) throw new Error('quota');
    set(k, v);
  };
  const moved = row([0.5, 0.5], pane('l', 'home'), pane('r', 'search', 'docs'));
  again.dropWrite();
  await again.edit(moved);
  await again.quiet();
  disk.setItem = set;
  await again.edit(pane('x', 'global', 'zaps'), `${main}:2`);
  await again.quiet();
  expect(again.tabs()).toEqual([['home'], ['search', 'docs']]);
  expect(tabsOf(published()[0])).toEqual([['home'], ['search', 'docs']]);
});

it('sends an edit after every first read failed', async () => {
  const desk = device();
  desk.offline(true);
  for (let i = 0; i < 5; i++) await desk.quiet();
  desk.offline(false);
  await desk.edit(pane('x', 'global', 'zaps'), `${main}:2`);
  await desk.quiet();
  expect(tabsOf(published()[1])).toEqual([['global', 'zaps']]);
  expect(tabsOf(published()[0])).toEqual(tabsOf(start as LayoutNode));
});

it('joins a sibling edit made after storage refused one here', async () => {
  const a = device();
  await a.settle();
  const b = device(a.disk);
  await b.settle();
  const set = a.disk.setItem;
  a.disk.setItem = () => {
    throw new Error('quota');
  };
  await a.edit(wide([0.5, 0.5], 'polls'));
  a.disk.setItem = set;
  await b.edit(pane('x', 'global', 'zaps'), `${main}:2`);
  await a.edit(pane('y', 'home'), `${main}:3`);
  expect(a.tabs(`${main}:2`)).toEqual([['global', 'zaps']]);
  expect(a.tabs()[1]).toContain('polls');
});

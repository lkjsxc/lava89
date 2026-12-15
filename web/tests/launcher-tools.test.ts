import { afterEach, expect, it } from 'vitest';
import { setServed } from '../src/views/registry.ts';
import { UTILITY_VIEWS } from '../src/views/utility-views.ts';
import { CHOICES } from '../src/wm/choices.ts';
import { type Choice, mountLauncher } from '../src/wm/launcher.ts';

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

const open = (choices: readonly Choice[]) => {
  const el = document.createElement('div');
  document.body.append(el);
  const launcher = mountLauncher(el, {
    choices: () => choices,
    typed: () => [],
    pick() {},
    close() {},
  });
  const filter = el.querySelector('input') as HTMLInputElement;
  const titles = () => [...el.querySelectorAll('.ncard > b')].map((b) => b.textContent);
  const type = (text: string) => {
    filter.value = text;
    filter.dispatchEvent(new Event('input'));
  };
  return { el, launcher, titles, type };
};

it('files every utility tab, Check among them, under Tools and leaves the everyday views alone', () => {
  setServed(99);
  const choices = CHOICES.choices();
  const tools = choices.filter((c) => c.section === 'tools').map((c) => c.kind);
  expect(tools).toContain('check');
  expect(tools).toContain('zaps');
  expect(new Set(tools)).toEqual(new Set(UTILITY_VIEWS.filter((v) => v.launch).map((v) => v.id)));
  expect(choices.map((c) => c.kind).slice(0, 4)).toEqual([
    'home',
    'global',
    'notifications',
    'activity',
  ]);
  // The tools come last in the registry, so tab search lists them after the everyday views too.
  expect(choices.slice(-tools.length).every((c) => c.section === 'tools')).toBe(true);
  setServed(0);
});

it('shows the Tools label on the unfiltered page and a single ranked list once text is typed', () => {
  const c = (kind: string, section?: 'tools'): Choice => ({
    kind,
    title: kind,
    hint: '',
    search: kind,
    ...(section ? { section } : {}),
  });
  const { el, launcher, titles, type } = open([
    c('home'),
    c('check', 'tools'),
    c('zaps', 'tools'),
    c('search'),
  ]);
  const grids = el.querySelectorAll('.ngrid');
  expect(grids).toHaveLength(2);
  expect(el.querySelector('.ngroup')?.textContent).toBe('Tools');
  expect(el.querySelector('.ngroup')?.previousElementSibling).toBe(grids[0]);
  expect(titles()).toEqual(['home', 'search', 'check', 'zaps']);
  type('che');
  expect(el.querySelector('.ngroup')).toBeNull();
  expect(titles()).toEqual(['check']);
  expect(el.querySelector('.ncard.first > b')?.textContent).toBe('check');
  launcher.dispose();
});

it('shows only the Tools grid when nothing else is offered', () => {
  const { el, launcher } = open([
    { kind: 'zaps', title: 'zaps', hint: '', search: 'zaps', section: 'tools' },
  ]);
  expect(el.querySelectorAll('.ngrid')).toHaveLength(1);
  expect(el.querySelector('.ngroup')).not.toBeNull();
  launcher.dispose();
});

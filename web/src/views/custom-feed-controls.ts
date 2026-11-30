import { applyOps } from '../engine/ops.ts';
import type { Author, Row } from '../engine/protocol.ts';
import { h } from '../shared/h.ts';
import { type Key, t } from '../shared/i18n.ts';
import { chips } from './custom-feed-chips.ts';
import { type Form, type Has, KINDS, PEOPLE, type People } from './custom-feed-form.ts';
import { plainName } from './parts.ts';
import type { ViewEnv } from './registry.ts';

export function field(key: Key, input: HTMLElement): HTMLElement {
  const label = t(key);
  input.setAttribute('aria-label', label);
  return h('label', { class: 'custom-field' }, h('span', null, label), input);
}

export function createCustomControls(
  env: ViewEnv,
  form: Form,
  has: Has | undefined,
  change: (has?: Has) => void,
): { el: HTMLElement; dispose(): void } {
  const id = `${env.instance}-custom-people`;
  const listId = `${env.instance}-custom-lists`;
  const people = h('datalist', { id });
  const lists = h('datalist', { id: listId });
  const names = new Map<string, Author>(); // Bounded by the current six results.
  let peopleSub: ReturnType<ViewEnv['engine']['open']> | undefined;
  let listsSub: ReturnType<ViewEnv['engine']['open']> | undefined;
  let listAccount = '';
  let timers: ReturnType<typeof setTimeout> | undefined;
  const close = (): void => {
    clearTimeout(timers);
    peopleSub?.close();
    peopleSub = undefined;
    listsSub?.close();
    listsSub = undefined;
    listAccount = '';
  };
  const hasField = h(
    'select',
    null,
    h('option', { value: '' }, t('filter.any')),
    ...(['image', 'video', 'link'] as const).map((value) =>
      h('option', { value }, t(`custom.${value}`)),
    ),
  );
  hasField.value = has ?? '';
  const update = (): void => change((hasField.value || undefined) as Has | undefined);
  hasField.addEventListener('change', update);
  const chosen = chips('custom.chosen', {
    values: () => form.authors,
    change: (values) => {
      form.authors = values;
      update();
    },
    parse: async (value) => {
      if (/^[0-9a-f]{64}$/i.test(value)) return value.toLowerCase();
      const found = [...names.values()].find(
        (author) => value === plainName(author) || value === author.npub,
      );
      if (found) return found.pubkey;
      const result = await env.engine.act({
        a: 'link.check',
        route: 'p',
        ref: value.replace(/^nostr:/i, ''),
      });
      return result.ok ? result.id : undefined;
    },
    label: (value) => {
      const author = names.get(value);
      return author ? plainName(author) : `${value.slice(0, 12)}…`;
    },
    list: id,
  });
  chosen.addEventListener('input', (event) => {
    const text = (event.target as HTMLInputElement).value.trim();
    clearTimeout(timers);
    peopleSub?.close();
    peopleSub = undefined;
    names.clear();
    people.replaceChildren();
    if (!text) return;
    timers = setTimeout(() => {
      if (!env.visible.get()) return;
      peopleSub = env.engine.open(
        { source: 'people', text, account: env.engine.me() || undefined },
        {
          rows(rows) {
            names.clear();
            for (const row of rows)
              if (row.kind === 'person') names.set(row.author.pubkey, row.author);
            people.replaceChildren(
              ...[...names.values()].map((author) =>
                h('option', { value: author.pubkey, label: plainName(author) }),
              ),
            );
          },
          patch: () => peopleSub?.window('top', 0, 6),
        },
      );
      peopleSub.visible(true);
      peopleSub.window('top', 0, 6);
    }, 180);
  });
  const address = h('input', { value: form.list, list: listId, size: 12 });
  address.addEventListener('input', () => {
    address.setCustomValidity('');
    form.list = address.value.trim();
    update();
  });
  address.addEventListener('change', async () => {
    const typed = address.value.trim();
    const ref = typed.replace(/^nostr:/i, '');
    if (!ref.startsWith('naddr')) return;
    const result = await env.engine.act({ a: 'link.check', route: 'a', ref });
    if (address.value.trim() !== typed || !address.isConnected) return;
    if (result.ok && result.id && /^(30000|30015|10015):/.test(result.id)) {
      address.value = form.list = result.id;
      update();
    } else {
      address.setCustomValidity(t('custom.inputInvalid'));
      address.reportValidity();
    }
  });
  const listField = field('custom.list', address);
  let listRows: readonly Row[] = [];
  const drawLists = (): void => {
    lists.replaceChildren(
      ...listRows.flatMap((row) =>
        row.kind === 'note' && row.eventKind === 30000 && row.copyLink?.startsWith('/a/')
          ? [
              h('option', {
                value: row.copyLink.slice(3),
                label:
                  row.face?.tags.find((tag) => tag.name === 'title' || tag.name === 'name')?.text ??
                  row.copyLink.slice(3),
              }),
            ]
          : [],
      ),
    );
  };
  const watchLists = (): void => {
    const account = env.visible.get() && form.people === 'list' ? env.engine.me() : '';
    if (account === listAccount) return;
    listAccount = account;
    listsSub?.close();
    listsSub = undefined;
    listRows = [];
    drawLists();
    if (!account) return;
    listsSub = env.engine.open(
      { source: 'profile', pubkey: account, account, show: 'lists' },
      {
        rows: (rows) => {
          listRows = rows;
          drawLists();
        },
        patch: (ops) => {
          listRows = applyOps(listRows, ops);
          drawLists();
        },
      },
    );
    listsSub.visible(true);
    listsSub.window('top', 0, 100);
  };
  const showPeople = (): void => {
    chosen.hidden = form.people !== 'chosen';
    listField.hidden = form.people !== 'list';
    watchLists();
  };
  const selector = h(
    'select',
    null,
    ...Object.entries(PEOPLE).map(([value, key]) => h('option', { value }, t(key))),
  );
  selector.value = form.people;
  selector.addEventListener('change', () => {
    form.people = selector.value as People;
    update();
    showPeople();
  });
  const kinds = h(
    'fieldset',
    { class: 'custom-kinds' },
    h('legend', null, t('custom.kinds')),
    ...KINDS.map(([value, key]) =>
      h(
        'label',
        null,
        h('input', {
          type: 'checkbox',
          checked: form.kinds.includes(value),
          onchange: (event) => {
            const kinds = new Set(form.kinds);
            if ((event.currentTarget as HTMLInputElement).checked) kinds.add(value);
            else kinds.delete(value);
            form.kinds = KINDS.map(([kind]) => kind).filter((kind) => kinds.has(kind));
            update();
          },
        }),
        t(key),
      ),
    ),
  );
  const words = h('input', {
    value: form.words,
    size: 12,
    oninput: (event) => {
      form.words = (event.currentTarget as HTMLInputElement).value;
      update();
    },
  });
  const el = h(
    'div',
    { class: 'custom-controls' },
    field('custom.people', selector),
    chosen,
    people,
    listField,
    lists,
    kinds,
    chips('custom.topics', {
      values: () => form.topics,
      change: (values) => {
        form.topics = [...new Set(values.map((topic) => topic.replace(/^#+/, '')).filter(Boolean))];
        update();
      },
      label: (text) => `#${text}`,
    }),
    field('custom.words', words),
    chips('custom.relays', {
      values: () => form.relays,
      change: (values) => {
        form.relays = values;
        update();
      },
    }),
    field('custom.has', hasField),
  );
  const offVisible = env.visible.subscribe((visible) => (visible ? watchLists() : close()));
  const offAccount = env.engine.accounts.subscribe(watchLists);
  showPeople();
  return {
    el,
    dispose: () => {
      offVisible();
      offAccount();
      close();
    },
  };
}

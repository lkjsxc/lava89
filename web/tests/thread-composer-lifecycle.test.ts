import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CommentTarget, NoteRow, SubState } from '../src/engine/protocol.ts';
import type { ViewEnv } from '../src/views/registry.ts';
import { mountThread } from '../src/views/thread.ts';
import { note } from './public-snapshots-support.ts';
import { setup } from './wishes-support.ts';

type OwnedComposer = {
  host: HTMLElement;
  field: HTMLTextAreaElement;
  upload: AbortController;
  disposals: number;
  target?: CommentTarget;
};
const ownership = vi.hoisted(() => ({ mounts: [] as OwnedComposer[] }));

// The real thread owns this composer boundary, including its in-flight upload resource.
vi.mock('../src/views/compose.ts', async () => {
  const { loadViewState, saveViewState } = await import('../src/shared/view-state.ts');
  return {
    mountCompose(
      host: HTMLElement,
      env: ViewEnv,
      _channel?: string,
      reply?: { commentTarget?: CommentTarget },
    ) {
      const field = document.createElement('textarea');
      field.value = loadViewState<{ text: string }>(env.instance).text ?? '';
      const owned = {
        host,
        field,
        upload: new AbortController(),
        disposals: 0,
        target: reply?.commentTarget,
      };
      ownership.mounts.push(owned);
      host.append(field);
      return () => {
        saveViewState(env.instance, { text: field.value, commentTarget: owned.target });
        owned.disposals++;
        owned.upload.abort();
      };
    },
  };
});

beforeEach(() => {
  vi.useFakeTimers();
  ownership.mounts.length = 0;
  localStorage.clear();
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  document.body.replaceChildren();
  localStorage.clear();
});

function fixture() {
  const x = setup();
  const thread = mountThread({
    el: x.el,
    env: x.env,
    state: {},
    save() {},
    redraw() {},
  });
  const focus: NoteRow = { ...note(), thread: { role: 'focus', depth: 0 } };
  const draw = (rows: NoteRow[], phase: SubState['phase'] = 'live') => {
    const planned = thread.plan(rows, {
      phase,
      relaysAsked: 1,
      relaysAnswered: phase === 'cache' ? 0 : 1,
    });
    x.el.replaceChildren(
      ...planned.flatMap((part) => (part.kind === 'thread-part' ? [thread.part(part)] : [])),
    );
    return planned;
  };
  return { ...x, thread, focus, draw };
}

it('preserves the mounted editor and upload while an ordinary thread temporarily has no focus', () => {
  const x = fixture();
  try {
    x.draw([x.focus]);
    expect(ownership.mounts).toHaveLength(1);
    const owned = ownership.mounts[0]!;
    owned.field.value = 'Unfinished reply';
    expect(owned.field.isConnected).toBe(true);
    expect(owned.upload.signal.aborted).toBe(false);

    x.draw([], 'cache');
    expect(owned.disposals).toBe(0);
    expect(owned.upload.signal.aborted).toBe(false);
    expect(owned.field.value).toBe('Unfinished reply');

    x.draw([x.focus]);
    expect(ownership.mounts).toHaveLength(1);
    expect(x.el.querySelector('textarea')).toBe(owned.field);
    expect(owned.field.value).toBe('Unfinished reply');
    expect(owned.upload.signal.aborted).toBe(false);
  } finally {
    x.thread.dispose();
  }
  expect(ownership.mounts[0]?.disposals).toBe(1);
  expect(ownership.mounts[0]?.upload.signal.aborted).toBe(true);
});

it('disposes the editor and upload when an ordinary focus becomes a non-note focus', () => {
  const x = fixture();
  try {
    x.draw([x.focus]);
    const owned = ownership.mounts[0]!;
    const generic = { ...x.focus, eventKind: 30311 };
    const planned = x.draw([generic]);
    expect(planned.some((part) => part.kind === 'thread-part' && part.part === 'say')).toBe(false);
    expect(owned.disposals).toBe(1);
    expect(owned.upload.signal.aborted).toBe(true);
    expect(owned.host.childElementCount).toBe(0);

    x.draw([generic]);
    expect(owned.disposals).toBe(1);
    x.draw([x.focus]);
    expect(ownership.mounts).toHaveLength(2);
    expect(ownership.mounts[1]?.upload.signal.aborted).toBe(false);
    expect(x.el.querySelector('textarea')).toBe(ownership.mounts[1]?.field);
  } finally {
    x.thread.dispose();
  }
  expect(ownership.mounts.map((owned) => owned.disposals)).toEqual([1, 1]);
});

it('never mounts a reply editor for a covered kind-30311 focus', () => {
  const x = fixture();
  try {
    const covered = {
      ...x.focus,
      eventKind: 30311,
      hidden: { reason: 'muted-person', revealable: true },
      segments: [],
    };
    const planned = x.draw([covered]);
    expect(planned.some((part) => part.kind === 'thread-part' && part.part === 'say')).toBe(false);
    expect(ownership.mounts).toHaveLength(0);
    expect(x.el.querySelector('textarea')).toBeNull();
  } finally {
    x.thread.dispose();
  }
});

it('requires a fresh reply action after a revision change and retains the draft', () => {
  const x = fixture();
  const revision = (id: string): NoteRow => ({
    ...x.focus,
    id,
    key: id,
    eventKind: 30023,
    replyCapability: { mode: 'comment', target: { parentId: id, contextToken: id } },
  });
  try {
    const first = revision('1'.repeat(64));
    const second = revision('2'.repeat(64));
    x.draw([first]);
    const current = ownership.mounts[0]!;
    current.field.value = 'Article draft';
    x.draw([second]);
    expect(current.disposals).toBe(1);
    expect(x.el.querySelector('textarea')).toBeNull();

    x.thread.env.reply(second);
    x.draw([second]);
    expect(ownership.mounts[1]?.target).toEqual({ parentId: second.id, contextToken: second.id });
    expect(ownership.mounts[1]?.field.value).toBe('Article draft');
  } finally {
    x.thread.dispose();
  }
});

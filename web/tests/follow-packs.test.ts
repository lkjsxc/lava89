import { describe, expect, it, vi } from 'vitest';
import { followPacks, packMembers } from '../src/engine/mock/follow-packs.ts';
import { byHandle } from '../src/engine/mock/people.ts';
import { createWorld } from '../src/engine/mock/world.ts';
import type { PersonRow } from '../src/engine/protocol.ts';
import { setLang } from '../src/shared/i18n.ts';
import { linkedView } from '../src/shared/incoming-link.ts';
import { packCounts } from '../src/views/follow-pack-card.ts';
import { isNew, type MemberEnv, memberRow } from '../src/views/follow-pack-row.ts';
import { other, person, setup } from './acts-fixture.ts';

const member = (over: Partial<PersonRow> = {}): PersonRow => ({
  kind: 'person',
  key: other.pubkey,
  author: other,
  about: 'Takes photos.',
  followed: false,
  followsYou: false,
  self: false,
  ...over,
});
const env = (can: MemberEnv['can'], picked = new Set<string>()): MemberEnv => ({
  env: setup().env,
  can,
  busy: false,
  selected: (p) => picked.has(p),
  select: (p, on) => void (on ? picked.add(p) : picked.delete(p)),
});

describe('Follow packs', () => {
  it('counts the people and how many the reader follows', () => {
    setLang('en');
    expect(packCounts({ members: 12, followed: 0 })).toBe('12 people');
    expect(packCounts({ members: 12, followed: 3 })).toBe('12 people · 3 you follow');
    expect(packCounts({ members: 12, followed: 12 })).toBe('12 people · you follow all');
  });

  it('scopes mock packs like the engine: follows only, one address, muted authors out', () => {
    const w = createWorld(1794000000000);
    const me = byHandle('komorebi').author.pubkey;
    const all = followPacks(w, { source: 'follow-packs', account: me });
    expect(all.length).toBeGreaterThan(1);
    const following = followPacks(w, { source: 'follow-packs', account: me, show: 'following' });
    expect(following.every((p) => w.state.following.has(p.author.pubkey))).toBe(true);
    const first = all[0];
    if (!first) throw new Error('no mock pack');
    expect(followPacks(w, { source: 'follow-packs', tag: first.address })).toHaveLength(1);
    expect(packMembers(w, { source: 'list', tag: first.address })).toHaveLength(first.members);
    w.state.mutes.push({ k: 'person', pubkey: first.author.pubkey } as never);
    const after = followPacks(w, { source: 'follow-packs', account: me });
    expect(after.some((p) => p.author.pubkey === first.author.pubkey)).toBe(false);
  });

  it('offers a pick only for people who can still be followed, and only with a key', () => {
    setLang('en');
    expect(isNew(member())).toBe(true);
    expect(isNew(member({ followed: true }))).toBe(false);
    expect(isNew(member({ self: true }))).toBe(false);
    expect(isNew(member({ author: { ...other, muted: true } }))).toBe(false);

    const picked = new Set<string>();
    const row = memberRow(member(), env('ok', picked));
    const box = row.querySelector<HTMLInputElement>('.fpack-pick');
    expect(box?.getAttribute('aria-label')).toBe('Select Bob');
    if (!box) throw new Error('no pick');
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    expect(picked.has(other.pubkey)).toBe(true);
    expect(row.querySelector('[data-f="follow"]')?.textContent).toBe('Follow');

    const visitor = memberRow(member(), env('signed-out'));
    expect(visitor.querySelector('.fpack-pick')).toBeNull();
    const followed = memberRow(member({ followed: true }), env('ok'));
    expect(followed.querySelector('.fpack-pick')).toBeNull();
    expect(followed.querySelector('.fpack-pick-gap')).not.toBeNull();
    const muted = memberRow(member({ author: { ...other, muted: true } }), env('ok'));
    expect(muted.querySelector('.fpack-muted')?.textContent).toBe('Muted');
    expect(muted.querySelector('[data-f="follow"]')).toBeNull();
    const me = memberRow(member({ self: true, author: person('Reader', 'a') }), env('ok'));
    expect(me.querySelector('.badge')?.textContent).toBe('You');
  });

  it('opens a pack link in the pack tab', async () => {
    const act = vi.fn(async () => ({ ok: true, id: `39089:${'b'.repeat(64)}:artists` }));
    const report = vi.fn();
    expect(await linkedView({ act } as never, { route: 'a', ref: 'naddr1x' }, report)).toBe(
      'follow-pack',
    );
    expect(report).not.toHaveBeenCalled();
  });
});

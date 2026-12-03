import assert from 'node:assert/strict';
import {
  cardAbout,
  chooseCustom,
  chooseQuickCustom,
  closeAbout,
  committedEvent,
  customLabel,
  decodedEmoji,
  dialog,
  emoji,
  guestChecks,
  openRunning,
  tabMenu,
} from './check-napplet-react-controls.mjs';

export async function checkReactions({
  width,
  base,
  digest,
  sign,
  pubkey,
  key,
  add,
  events,
  eventually,
  context,
  home,
  openHome,
  signIn,
  card,
  quick,
  pressed,
  reload,
  shot,
}) {
  const [a, b, author] = [key(), key(), key()];
  const now = Math.floor(Date.now() / 1000);
  const name = `Fixture Tool ${width}`;
  const revised = `${name} v2`;
  const manifest = (title, age) =>
    sign(author, {
      kind: 35129,
      created_at: now - age,
      content: 'A small tool for testing',
      tags: [
        ['d', 'reaction-fixture'],
        ['title', title],
        ['x', digest],
        ['server', 'https://blossom.fixture.example'],
      ],
    });
  const v1 = manifest(name, 60);
  const v2 = manifest(revised, 10);
  const coordinate = `35129:${pubkey(author)}:reaction-fixture`;
  const set = `30030:${pubkey(author)}:reaction-fixture`;
  const follow = (who, followed) =>
    sign(who, {
      kind: 3,
      created_at: now - 65,
      content: '',
      tags: [['p', pubkey(followed)]],
    });
  const profile = (who, name) =>
    sign(who, {
      kind: 0,
      created_at: now - 65,
      content: JSON.stringify({ name }),
      tags: [],
    });
  [
    v1,
    follow(a, author),
    follow(b, a),
    profile(a, 'Reader A'),
    profile(author, 'Fixture Author'),
    sign(a, { kind: 10030, created_at: now - 65, content: '', tags: [['a', set]] }),
    sign(author, {
      kind: 30030,
      created_at: now - 65,
      content: '',
      tags: [
        ['d', 'reaction-fixture'],
        ['title', 'Fixture set'],
        ['emoji', emoji.code, emoji.url],
      ],
    }),
  ].forEach(add);

  const [ca, cb] = await Promise.all([context(width, a), context(width, b)]);
  const [pa, pb] = await Promise.all([ca.newPage(), cb.newPage()]);
  pa.setDefaultTimeout(20_000);
  pb.setDefaultTimeout(20_000);
  const myCard = () => card(pa, revised);
  const myQuick = () => quick(pa, revised);
  const ownReactions = (kind) => events().filter((e) => e.kind === kind && e.pubkey === pubkey(a));
  const eventTag = (event, key, value) =>
    event.tags.some((tag) => tag[0] === key && tag[1] === value);
  const reaction = (target, content) =>
    eventually(
      () =>
        ownReactions(7).find(
          (event) => event.content === content && eventTag(event, 'e', target.id),
        ),
      `kind 7 ${content} on ${target.tags[1][1]}`,
    );
  const removal = (target) =>
    eventually(
      () => ownReactions(5).find((event) => eventTag(event, 'e', target.id)),
      `kind 5 for ${target.id}`,
    );
  const followed = (inView) =>
    inView.locator('.napplet-reactors').getByText('Reader A', { exact: true });
  const noPicks = (page) =>
    home(page).getByText('No reactions from people you follow yet.', { exact: true });

  await signIn(pa);
  await openHome(pa);
  await pressed(pa, name, false);
  await noPicks(pa).waitFor();
  await shot(pa, `${width}-unreacted`);
  await quick(pa, name).click();
  await pressed(pa, name, true);
  const heart = await reaction(v1, '❤️');
  for (const [key, value] of [
    ['a', coordinate],
    ['e', v1.id],
    ['p', v1.pubkey],
    ['k', '35129'],
  ])
    assert.ok(eventTag(heart, key, value), `missing ${key}`);
  await committedEvent(pa, heart.id);
  await reload(pa);
  await pressed(pa, name, true);
  await noPicks(pa).waitFor();
  await shot(pa, `${width}-heart`);
  await cardAbout(card(pa, name));
  await dialog(pa).locator('.napplet-quick[aria-pressed="true"]').waitFor();
  assert.equal(await dialog(pa).locator('.napplet-own .rchip').count(), 0);
  await closeAbout(pa);

  await signIn(pb);
  await openHome(pb);
  await followed(card(pb, name)).waitFor();
  add(v2);
  await reload(pb);
  await followed(card(pb, revised)).waitFor();
  assert.equal(await card(pb, name).count(), 0);
  assert.equal(await card(pb, revised).locator('.napplet-reactors .muted').innerText(), 'Reader A');
  await openRunning(pb, card(pb, revised));
  await (await tabMenu(pb))('About').click();
  await followed(dialog(pb)).waitFor();
  await closeAbout(pb);

  await reload(pa);
  await pressed(pa, revised, true);
  await myQuick().click();
  const deletion = await removal(heart);
  await committedEvent(pa, deletion.id);
  await reload(pa);
  await pressed(pa, revised, false);
  await reload(pb);
  await noPicks(pb).waitFor();

  await openRunning(pa, myCard());
  const menu = await tabMenu(pa);
  await shot(pa, `${width}-tab-menu`);
  await menu('About').click();
  await dialog(pa).locator('.napplet-quick').click();
  const tabHeart = await reaction(v2, '❤️');
  assert.ok(eventTag(tabHeart, 'a', coordinate));
  await dialog(pa).locator('.napplet-quick[aria-pressed="true"]').click();
  await committedEvent(pa, (await removal(tabHeart)).id);
  await dialog(pa).locator('.napplet-smile').click();
  await chooseCustom(pa, set);
  const custom = await reaction(v2, customLabel);
  assert.deepEqual(
    custom.tags.find(([tag]) => tag === 'emoji'),
    ['emoji', emoji.code, emoji.url, set],
  );
  await committedEvent(pa, custom.id);
  await closeAbout(pa);
  await reload(pa);
  await cardAbout(myCard());
  await decodedEmoji(dialog(pa).getByRole('button', { name: customLabel, exact: true }));
  assert.equal(await dialog(pa).locator('.napplet-quick').getAttribute('aria-pressed'), 'false');
  await shot(pa, `${width}-about`);
  await closeAbout(pa);
  await chooseQuickCustom(pa, myQuick(), set);
  await pressed(pa, revised, true);
  await noPicks(pa).waitFor();
  await shot(pa, `${width}-custom`);
  await cardAbout(myCard());
  await dialog(pa).locator('.napplet-quick[aria-pressed="true"] .qface img').waitFor();
  assert.equal(await dialog(pa).locator('.napplet-own .rchip').count(), 0);
  await closeAbout(pa);

  if (width === 390) {
    const dark = await context(width, a, 'dark');
    const pd = await dark.newPage();
    await signIn(pd);
    await openHome(pd);
    await chooseQuickCustom(pd, quick(pd, revised), set);
    // This fresh browser reads A's signed custom reaction back from the relay.
    await pressed(pd, revised, true);
    await noPicks(pd).waitFor();
    await shot(pd, `${width}-dark-custom`);
    await dark.close();
  }
  const guest = await context(width, null);
  const pg = await guest.newPage();
  await pg.goto(base);
  const beforeGuest = events().length;
  await guestChecks({ page: pg, width, card, openHome, shot });
  assert.equal(events().length, beforeGuest);
  console.log('ok', width, 'heart', heart.id, 'deletion', deletion.id, 'custom', custom.id);
  await Promise.all([ca.close(), cb.close(), guest.close()]);
}

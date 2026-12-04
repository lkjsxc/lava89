import assert from 'node:assert/strict';

export async function choose(page, field) {
  const option = page.locator('.mention-menu:not([hidden]) [role="option"]', {
    hasText: 'Ada Followed',
  });
  await field.pressSequentially('@', { delay: 40 });
  await option.waitFor();
  await field.pressSequentially('ada', { delay: 40 });
  await option.waitFor();
  await field.press('Enter');
}
export async function wire(fake, receipts, mark, field, expected, recipients, extra = []) {
  await field.press('Control+Enter');
  for (let i = 0; i < 300 && !fake.published.some((e) => e.content.startsWith(mark)); i++)
    await new Promise((resolve) => setTimeout(resolve, 50));
  const event = fake.published.find((e) => e.content.startsWith(mark));
  assert.ok(event, `no event for ${mark}`);
  assert.equal(event.content, expected);
  assert.deepEqual(
    event.tags
      .filter((t) => t[0] === 'p')
      .map((t) => t[1])
      .sort(),
    [...recipients].sort(),
  );
  for (const t of extra)
    assert.ok(
      event.tags.some((a) => JSON.stringify(a) === JSON.stringify(t)),
      JSON.stringify(t),
    );
  receipts.push({ case: mark, id: event.id, content: event.content, tags: event.tags });
  console.log('ok signed', mark);
  return event;
}

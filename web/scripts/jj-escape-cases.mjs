import assert from 'node:assert/strict';
export const value = (field) => field.evaluate((el) => el.value ?? el.textContent);
export const active = (field) => field.evaluate((el) => document.activeElement === el);
export async function expectField(field, text) {
  assert.equal(await value(field), text);
  assert.equal(await active(field), true, 'field keeps focus');
}
export async function expectExit(field, text) {
  assert.equal(await value(field), text);
  assert.equal(
    await field.evaluate((el) => document.activeElement === el.closest('.view')),
    true,
    'keyboard returned to tab',
  );
}
export async function clear(field) {
  await field.focus();
  await field.fill('');
}
export async function select(field, start, end = start) {
  await field.evaluate((el, [a, b]) => el.setSelectionRange(a, b), [start, end]);
}

// The browser may split the earlier text into more than one native undo transaction.
// A successful undo must remove some earlier text, never resurrect the canceled j.
export async function undoEarlier(field, before, why) {
  const after = await value(field);
  assert.ok(after !== before && before.startsWith(after), `${why}: ${JSON.stringify(after)}`);
}

export async function editCases(page, field, name, ctx) {
  const keyboard = page.keyboard;
  const type = (s) => keyboard.type(s);
  await clear(field);
  await type('draft text');
  await select(field, 5);
  await type('jj');
  await expectExit(field, 'draft text');
  await field.focus();
  await keyboard.press('Control+z');
  await undoEarlier(field, 'draft text', `${name} undo reaches an earlier edit, not the j`);
  console.log(name, 'textarea native undo:', JSON.stringify(await value(field)));
  await clear(field);
  await type('jj');
  await expectExit(field, '');
  await clear(field);
  await type('j');
  await expectField(field, 'j');
  await page.waitForTimeout(340);
  await type('j');
  await expectField(field, 'jj');

  await clear(field);
  await keyboard.down('j');
  await keyboard.down('j');
  await keyboard.up('j');
  await expectField(field, 'jj');

  await clear(field);
  await type('abcd');
  await select(field, 1, 3);
  await type('jj');
  await expectField(field, 'ajjd');

  await clear(field);
  await type('jJ');
  await expectField(field, 'jJ');
  await clear(field);
  await type('j');
  await keyboard.press('Control');
  await type('j');
  await expectField(field, 'jj');
  await clear(field);
  await type('j');
  await field.evaluate((el) => {
    el.addEventListener(
      'keydown',
      (e) => {
        e.stopPropagation();
        e.preventDefault();
      },
      { once: true },
    );
  });
  await keyboard.press('ArrowLeft');
  await type('j');
  await expectField(field, 'jj');
  await clear(field);
  await type('j');
  await keyboard.insertText('x');
  await type('j');
  await expectField(field, 'jxj');
  await clear(field);
  await type('j');
  await field.evaluate((el) => {
    el.value = 'x';
    el.setSelectionRange(1, 1);
  });
  await type('j');
  await expectField(field, 'xj');

  await clear(field);
  await type('j');
  // A press stopped within the view, without moving the caret.
  await field.evaluate((el) => {
    el.addEventListener(
      'pointerdown',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
      },
      { once: true },
    );
  });
  await field.click();
  await type('j');
  await expectField(field, 'jj');

  for (const options of [{ isComposing: true }, { keyCode: 229 }]) {
    await clear(field);
    await type('j');
    await field.dispatchEvent('keydown', { key: 'j', bubbles: true, ...options });
    await type('j');
    await expectField(field, 'jj');
  }
  await clear(field);
  if (name === 'chromium') {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Input.imeSetComposition', { text: 'jj', selectionStart: 2, selectionEnd: 2 });
    await expectField(field, 'jj');
    await cdp.send('Input.insertText', { text: 'っ' });
    await expectField(field, 'っ');
    await cdp.detach();
  } else {
    // Playwright WebKit has no CDP IME API. Exercise the composition boundary and native committed text.
    await field.dispatchEvent('compositionstart', { data: '' });
    await field.dispatchEvent('keydown', { key: 'j', keyCode: 229, isComposing: true });
    await keyboard.insertText('っ');
    await field.dispatchEvent('compositionend', { data: 'っ' });
    await expectField(field, 'っ');
  }
  await clear(field);
  await type('keep');
  await keyboard.press('Escape');
  await expectExit(field, 'keep');
  await field.focus();
  await select(field, 2);
  await type('jj');
  await expectExit(field, 'keep');
}

export async function editableCases(page, settings, name) {
  const editable = settings.locator('[data-jj-editable]');
  await settings.evaluate((el) => {
    const field = document.createElement('div');
    field.contentEditable = 'true';
    field.dataset.jjEditable = '';
    el.prepend(field);
  });
  await editable.focus();
  // Separate earlier native edits so the next undo need not empty the host.
  await page.keyboard.type('editab');
  await page.keyboard.press('Home');
  await page.keyboard.press('End');
  await page.keyboard.type('lejj');
  await expectExit(editable, 'editable');
  await editable.focus();
  await page.keyboard.press('Control+z');
  await undoEarlier(editable, 'editable', 'contenteditable native undo');
  console.log(name, 'contenteditable native undo:', JSON.stringify(await value(editable)));
  // The undo above may leave an earlier transaction's text. Start the empty-host case afresh.
  await clear(editable);
  await expectField(editable, '');
  await page.keyboard.type('jj');
  await expectExit(editable, '');
  // Rich editing hosts are deliberately not armed.
  await editable.evaluate((el) => {
    const b = document.createElement('b');
    b.textContent = 'rich';
    el.replaceChildren(b);
  });
  await editable.focus();
  await editable.evaluate((el) => {
    const text = el.firstChild.firstChild;
    document.getSelection().collapse(text, text.length);
  });
  await page.keyboard.type('jj');
  await expectField(editable, 'richjj');
  await editable.evaluate((el) => el.remove());
}

import { h } from '../shared/h.ts';
import { both, t } from '../shared/i18n.ts';
import type { SettingsStore } from '../shared/settings.ts';
import { previewSound, unlockSounds } from '../shared/sounds.ts';
import { type Entry, frame, searchText } from './settings-entry.ts';

export function soundVolumeEntry(store: SettingsStore): Entry {
  const [group = '', title = ''] = t('set.soundVolume').split(': ');
  const value = h('span', null, '');
  const slider = h('input', {
    type: 'range',
    min: 0,
    max: 100,
    step: 5,
    'aria-label': title,
    oninput: () => {
      value.textContent = `${slider.value}%`;
    },
    onchange: () => {
      unlockSounds();
      store.patch({ soundVolume: Number(slider.value) });
      previewSound('pop');
    },
  });
  const reset = h(
    'button',
    {
      class: 'sreset',
      title: t('settings.resetHint'),
      onclick: () => {
        store.patch({ soundVolume: 25 });
        slider.value = '25';
        value.textContent = '25%';
      },
    },
    t('settings.reset'),
  );
  const node = frame(
    group,
    title,
    reset,
    h('div', { class: 'actions sound-volume' }, slider, value),
  );
  node.dataset.entry = 'soundVolume';
  return {
    group,
    node,
    text: searchText(both('set.soundVolume'), both('set.soundVolume.d'), 'soundVolume'),
    sync(s, focused) {
      const changed = s.soundVolume !== 25;
      node.classList.toggle('changed', changed);
      node.classList.toggle('muted', !s.soundOn);
      reset.hidden = !changed;
      if (focused !== slider) slider.value = String(s.soundVolume);
      value.textContent = `${slider.value}%`;
      return changed;
    },
  };
}

export function soundPreviewEntry(): Entry {
  const [group = '', title = ''] = t('set.soundPreview').split(': ');
  const node = frame(
    group,
    title,
    null,
    h(
      'div',
      { class: 'actions' },
      h(
        'button',
        { class: 'btn', onclick: () => previewSound('bubble') },
        t('sound.previewBubble'),
      ),
      h('button', { class: 'btn', onclick: () => previewSound('pop') }, t('sound.previewPop')),
      h('button', { class: 'btn', onclick: () => previewSound('tink') }, t('sound.previewTink')),
      h('button', { class: 'btn', onclick: () => previewSound('react') }, t('sound.previewReact')),
      h(
        'button',
        { class: 'btn', onclick: () => previewSound('repost') },
        t('sound.previewRepost'),
      ),
    ),
  );
  node.dataset.entry = 'soundPreview';
  return {
    group,
    node,
    text: searchText(both('set.soundPreview'), both('set.soundPreview.d'), 'soundPreview'),
    sync: () => false,
  };
}

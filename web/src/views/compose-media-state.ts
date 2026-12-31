// Persist completed attachments while failed files keep their retry controls in memory.
import type { Uploaded } from '../engine/protocol.ts';
import type { ComposeState } from './compose-draft.ts';
import { createAttachments } from './compose-media.ts';
import { pastedFiles } from './compose-paste.ts';
import type { ViewEnv } from './registry.ts';

export function createComposeMedia(
  thumbs: HTMLElement,
  env: ViewEnv,
  state: Pick<ComposeState, 'draftId' | 'media' | 'attaching'>,
  save: () => void,
  changed: (removed?: boolean) => void,
  /** The reader edits a picture: as typing does, this ends a wait to post. */
  edited: () => void = () => {},
) {
  let restoring = true;
  const media = createAttachments(
    env,
    (removed, edit) => {
      if (restoring) return;
      state.media = media.media();
      state.attaching = media.count() > state.media.length || undefined;
      if (removed) state.draftId = crypto.randomUUID();
      save();
      if (edit) edited();
      changed(removed);
    },
    thumbs,
  );
  media.restore(state.media ?? []);
  restoring = false;
  // Files that were still uploading went with the page that held them.
  if (state.attaching) (state.attaching = undefined), save();
  return {
    failures: media.failures,
    add: media.add,
    status: media.status,
    count: media.count,
    uploaded: media.media,
    clear(persist = true) {
      media.clear();
      state.media = [];
      state.attaching = undefined;
      if (persist) save();
    },
    restore: (uploaded: readonly Uploaded[]) => media.restore(uploaded),
    dispose: media.dispose,
  };
}

/** Files reach a composer by the picker, a paste or a drop; each goes to `add`. */
export function takeFiles(
  el: HTMLElement,
  area: HTMLTextAreaElement,
  file: HTMLInputElement,
  add: (files: FileList | File[] | null | undefined) => void,
): void {
  area.addEventListener('paste', (e) => {
    if (!e.clipboardData) return;
    const files = pastedFiles(e.clipboardData);
    if (files.length) e.preventDefault(), add(files);
  });
  el.addEventListener('dragover', (e) => (e.preventDefault(), el.classList.add('drop-on')));
  el.addEventListener('dragleave', () => el.classList.remove('drop-on'));
  el.addEventListener(
    'drop',
    (e) => (e.preventDefault(), el.classList.remove('drop-on'), add(e.dataTransfer?.files)),
  );
  file.addEventListener('change', () => (add(file.files), (file.value = '')));
}

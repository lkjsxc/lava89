// One picture for an emoji, through the existing upload action: its progress words, its cancel, its failures.
// Nothing is returned when the upload was cancelled or the account changed meanwhile: that result belongs to no one.
import { hostOf } from '../shared/address.ts';
import { type Key, t } from '../shared/i18n.ts';
import { withoutLocation } from '../shared/image-location.ts';
import { uploadFailure } from './failure-words.ts';
import type { ViewEnv } from './registry.ts';

export async function uploadImage(
  env: ViewEnv,
  file: File,
  signal: AbortSignal,
  say: (note: string) => void,
): Promise<{ url: string } | { error: string } | undefined> {
  const who = env.engine.me();
  let server = '';
  const tell = (key: Key): void =>
    say(t(key, { server: server ? hostOf(server) : t('upload.server') }));
  const gone = (): boolean => signal.aborted || env.engine.me() !== who;
  tell('upload.discovering');
  try {
    const bytes = await file.arrayBuffer();
    if (gone()) return;
    const mime = file.type || 'application/octet-stream';
    const result = await env.engine.act(
      { a: 'upload', as: who, name: file.name, mime, bytes: withoutLocation(bytes).bytes },
      {
        uploadSignal: signal,
        progress(_sent, _total, detail) {
          if (signal.aborted) return;
          server = detail?.server ?? server;
          tell(`upload.${detail?.phase ?? 'uploading'}` as Key);
        },
      },
    );
    if (gone()) return;
    if (result.ok && result.uploaded?.type === 'image') return { url: result.uploaded.url };
    return { error: uploadFailure(result.error, 'servers.none') };
  } catch {
    return gone() ? undefined : { error: t('upload.readFailed') };
  }
}

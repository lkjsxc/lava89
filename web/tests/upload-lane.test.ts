import { expect, it, vi } from 'vitest';
import type { ActResult } from '../src/engine/client.ts';
import { createUploadLane } from '../src/engine/upload-lane.ts';

const ok: ActResult = { t: 'result', req: 'r', ok: true };
function setup() {
  const lane = createUploadLane(() => 'local');
  const ends: (() => void)[] = [];
  const send = vi.fn(() => new Promise<ActResult>((done) => ends.push(() => done(ok))));
  return { lane, ends, send };
}

it('starts four uploads and gives the fifth the first place that frees', async () => {
  const { lane, ends, send } = setup();
  const all = Array.from({ length: 6 }, () => lane.run(undefined, send));
  expect(send).toHaveBeenCalledTimes(4);
  ends[2]!();
  await all[2];
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(5));
  for (const end of ends) end();
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(6));
  ends[5]!();
  expect((await Promise.all(all)).every((r) => r.ok)).toBe(true);
});

it('a waiting upload that is removed never starts and takes no place', async () => {
  const { lane, ends, send } = setup();
  for (let n = 0; n < 4; n++) void lane.run(undefined, send);
  const abort = new AbortController();
  const gone = lane.run(abort.signal, send);
  const kept = lane.run(undefined, send);
  abort.abort();
  expect(await gone).toMatchObject({ ok: false, cancelled: true });
  ends[0]!();
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(5));
  ends[4]!();
  expect((await kept).ok).toBe(true);
});

it('closing answers what still waits and starts none of it', async () => {
  const { lane, ends, send } = setup();
  for (let n = 0; n < 4; n++) void lane.run(undefined, send);
  const waiting = lane.run(undefined, send);
  lane.close();
  expect(await waiting).toMatchObject({ ok: false, error: { code: 'offline' } });
  ends[0]!();
  await Promise.resolve();
  expect(send).toHaveBeenCalledTimes(4);
});

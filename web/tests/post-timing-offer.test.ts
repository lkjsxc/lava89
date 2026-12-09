import { beforeEach, describe, expect, it } from 'vitest';
import {
  forgetSends,
  type PostTiming,
  RECENT_SENDS,
  rememberSend,
  sendLogs,
} from '../src/views/post-timing.ts';

describe('the send records Copy for a report adds', () => {
  beforeEach(forgetSends);
  it('is empty before anything is sent', () => {
    expect(sendLogs()).toBe('');
  });
  it('keeps the last sends, newest last, a resend moved to the end', () => {
    const traces: PostTiming[] = Array.from({ length: RECENT_SENDS + 1 }, (_, n) => ({
      click: n,
      id: `id${n}`,
    }));
    for (const trace of traces) rememberSend(trace);
    rememberSend(traces[1]!);
    const ids = [...sendLogs().matchAll(/^id: (\w+)$/gm)].map((m) => m[1]);
    expect(ids).toEqual(['id2', 'id3', 'id4', 'id5', 'id1']);
  });
});

import { describe, expect, it } from 'vitest';
import { SLOW_SEND_MS, sendWorthReporting } from '../src/views/post-timing.ts';

describe('sendWorthReporting', () => {
  it('hides the send log for a quick accepted send', () => {
    expect(sendWorthReporting(true, 800)).toBe(false);
    expect(sendWorthReporting(true, SLOW_SEND_MS - 1)).toBe(false);
  });
  it('offers it for slow, pending, retrying or unmeasured sends', () => {
    expect(sendWorthReporting(true, SLOW_SEND_MS)).toBe(true);
    expect(sendWorthReporting(false, 300)).toBe(true);
    expect(sendWorthReporting(true, 300, 1)).toBe(true);
    expect(sendWorthReporting(true, undefined)).toBe(true);
  });
});

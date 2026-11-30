import { h } from '../shared/h.ts';
import type { Envelope } from './napplet-inner.ts';
import type { Runner, RunnerFault } from './napplet-runner.ts';

declare const __NAPPLET_RUNNER__: string;

export function createNappletFrame(
  owner: HTMLElement,
  artifact: string,
  title: string,
  failed: (fault: RunnerFault) => void,
) {
  const frame = h('iframe', { title, src: __NAPPLET_RUNNER__, class: 'napplet-frame' });
  let inner: ReturnType<Runner>;
  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    clearTimeout(deadline);
    inner?.close();
    inner = undefined;
    frame.removeEventListener('load', load);
    frame.remove();
  };
  const fail = (fault: RunnerFault): void => {
    if (closed) return;
    close();
    failed(fault);
  };
  function load(): void {
    try {
      const runner = frame.contentWindow;
      if (
        inner ||
        !runner?.lkjstrNappletRunner ||
        runner.location.origin !== location.origin ||
        runner.location.pathname !== __NAPPLET_RUNNER__
      )
        return fail('frame-navigation');
      const receive = (message: Envelope): void => {
        if (message.type === 'shell.ready') {
          inner?.send({ type: 'shell.init', capabilities: { domains: ['shell'] }, services: [] });
        }
      };
      inner = runner.lkjstrNappletRunner(artifact, title, receive, fail);
      clearTimeout(deadline);
    } catch {
      fail('frame-navigation');
    }
  }
  const deadline = setTimeout(() => fail('frame-timeout'), 5000);
  frame.addEventListener('load', load);
  owner.append(frame);
  return { close };
}

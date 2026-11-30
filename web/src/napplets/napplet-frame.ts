import { h } from '../shared/h.ts';
import type { Envelope } from './napplet-inner.ts';
import type { Runner, RunnerFault } from './napplet-runner.ts';

declare const __NAPPLET_RUNNER__: string;
type FrameHost = {
  domains: readonly string[];
  receive(message: Envelope, send: (reply: Envelope) => void): void;
  close(): void;
};

export function createNappletFrame(
  owner: HTMLElement,
  artifact: string,
  title: string,
  failed: (fault: RunnerFault) => void,
  host?: FrameHost,
) {
  const frame = h('iframe', { title, src: __NAPPLET_RUNNER__, class: 'napplet-frame' });
  let inner: ReturnType<Runner>;
  let closed = false;
  let ready = false;
  const domains = host?.domains ?? ['shell'];
  const send = (reply: Envelope): void => {
    inner?.send(reply);
  };
  const close = (): void => {
    if (closed) return;
    closed = true;
    clearTimeout(deadline);
    inner?.close();
    inner = undefined;
    host?.close();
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
          if (!ready && domains.includes('shell')) {
            ready = true;
            send({ type: 'shell.init', capabilities: { domains }, services: [] });
          }
          return;
        }
        const domain = message.type.split('.', 1)[0];
        if (domain && domains.includes(domain)) host?.receive(message, send);
      };
      inner = runner.lkjstrNappletRunner(artifact, title, domains, receive, fail);
      clearTimeout(deadline);
    } catch {
      fail('frame-navigation');
    }
  }
  const deadline = setTimeout(() => fail('frame-timeout'), 5000);
  frame.addEventListener('load', load);
  owner.append(frame);
  return { close, send };
}

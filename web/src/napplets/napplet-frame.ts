import { openExternal } from '../shared/external-links.ts';
import { h } from '../shared/h.ts';
import type { Envelope } from './napplet-inner.ts';
import type { Runner, RunnerFault } from './napplet-runner.ts';

declare const __NAPPLET_RUNNER__: string;
type FrameHost = {
  domains: readonly string[];
  connect(send: (message: Envelope) => void): void;
  receive(message: Envelope, send: (reply: Envelope) => void): void;
  close(): void;
  setPaused?(paused: boolean): void;
};

export function createNappletFrame(
  owner: HTMLElement,
  artifact: string,
  title: string,
  failed: (fault: RunnerFault) => void,
  createHost?: () => FrameHost,
  installed?: () => void,
) {
  const frame = h('iframe', { title, src: __NAPPLET_RUNNER__, class: 'napplet-frame' });
  let disposeSession: (() => void) | undefined;
  let closed = false;
  let paused = false;
  let pauseSession: ((paused: boolean) => void) | undefined;
  const close = (): void => {
    if (closed) return;
    closed = true;
    clearTimeout(deadline);
    disposeSession?.();
    disposeSession = undefined;
    pauseSession = undefined;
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
        !runner?.lava89NappletRunner ||
        runner.location.origin !== location.origin ||
        runner.location.pathname !== __NAPPLET_RUNNER__
      )
        return fail('frame-navigation');
      // A layout move can reload the trusted runner. The sandboxed napplet cannot
      // navigate this outer frame, and its own frame still rejects a second load.
      disposeSession?.();
      const runnerDocument = runner.document;
      const host = createHost?.();
      const domains = host?.domains ?? ['shell'];
      let inner: ReturnType<Runner>;
      let ready = false;
      let asked = false;
      const send = (reply: Envelope): void => inner?.send(reply);
      disposeSession = () => {
        inner?.close();
        inner = undefined;
        host?.close();
      };
      const init = (): void => {
        if (asked && !ready && !paused && domains.includes('shell')) {
          ready = true;
          send({ type: 'shell.init', capabilities: { domains }, services: [] });
        }
      };
      pauseSession = (value) => {
        if (!value) init();
        host?.setPaused?.(value);
      };
      const receive = (message: Envelope): void => {
        if (message.type === 'shell.ready') {
          asked = true;
          init();
          return;
        }
        if (message.type === 'shell.openExternal') {
          if (
            ready &&
            !closed &&
            !paused &&
            frame.isConnected &&
            navigator.userActivation.isActive &&
            typeof message.href === 'string' &&
            message.href.length <= 8192
          )
            openExternal(message.href, {
              middle: message.middle === true,
              ctrlKey: message.ctrl === true,
              metaKey: message.meta === true,
              shiftKey: message.shift === true,
              altKey: message.alt === true,
            });
          return;
        }
        const domain = message.type.split('.', 1)[0];
        if (domain && domains.includes(domain)) host?.receive(message, send);
      };
      inner = runner.lava89NappletRunner(
        artifact,
        title,
        domains,
        receive,
        (fault) => {
          if (frame.contentDocument === runnerDocument) fail(fault);
        },
        () => {
          if (!closed && frame.contentDocument === runnerDocument) installed?.();
        },
      );
      if (!inner) return fail('frame-navigation');
      host?.connect(send);
      host?.setPaused?.(paused);
      clearTimeout(deadline);
    } catch {
      fail('frame-navigation');
    }
  }
  const deadline = setTimeout(() => fail('frame-timeout'), 5000);
  frame.addEventListener('load', load);
  owner.append(frame);
  return {
    close,
    setPaused(value: boolean): void {
      if (closed || paused === value) return;
      paused = value;
      pauseSession?.(value);
    },
  };
}

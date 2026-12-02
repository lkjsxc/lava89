import { h } from '../shared/h.ts';

export type FrameFault = 'frame-message' | 'frame-navigation' | 'frame-port' | 'frame-timeout';
export type Envelope = Record<string, unknown> & { type: string };
const boundPorts = new WeakSet<MessagePort>();

export function createNappletEndpoint(
  owner: HTMLElement,
  srcdoc: string,
  title: string,
  receive: (message: Envelope) => void,
  failed: (fault: FrameFault) => void,
  ready?: () => void,
) {
  const frame = h('iframe', { sandbox: 'allow-scripts', title });
  let port: MessagePort | undefined;
  let closed = false;
  let loaded = false;

  const close = (): void => {
    if (closed) return;
    closed = true;
    clearTimeout(deadline);
    window.removeEventListener('message', windowMessage);
    frame.removeEventListener('load', load);
    port?.close();
    port = undefined;
    frame.remove();
  };
  const fail = (fault: FrameFault): void => {
    if (closed) return;
    close();
    failed(fault);
  };
  const childFrame = (): boolean => (frame.contentWindow?.length ?? 0) > 0;
  const installed = (): void => {
    clearTimeout(deadline);
    ready?.();
  };
  function load(): void {
    if (loaded || childFrame()) return fail('frame-navigation');
    loaded = true;
    if (port) installed();
  }
  function windowMessage(event: MessageEvent): void {
    if (event.source !== frame.contentWindow) return;
    const offered = event.ports[0];
    if (
      port ||
      event.data?.type !== 'napplet.hello' ||
      event.ports.length !== 1 ||
      !offered ||
      boundPorts.has(offered) ||
      childFrame()
    ) {
      for (const offered of event.ports) offered.close();
      return fail('frame-message');
    }
    boundPorts.add(offered);
    port = offered;
    if (loaded) installed();
    port.addEventListener('close', () => fail('frame-port'));
    port.addEventListener('messageerror', () => fail('frame-port'));
    port.onmessage = ({ data, ports }) => {
      if (ports.length) {
        for (const offered of ports) offered.close();
        return fail('frame-port');
      }
      if (childFrame()) return fail('frame-navigation');
      if (data && typeof data === 'object' && typeof data.type === 'string') receive(data);
    };
  }
  const deadline = setTimeout(() => fail('frame-timeout'), 5000);
  window.addEventListener('message', windowMessage);
  frame.addEventListener('load', load);
  frame.srcdoc = srcdoc;
  owner.append(frame);
  return {
    close,
    send(message: Envelope): void {
      if (childFrame()) fail('frame-navigation');
      else port?.postMessage(message);
    },
  };
}

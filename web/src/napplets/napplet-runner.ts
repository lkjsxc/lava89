import { nappletDocument } from './napplet-document.ts';
import { createNappletEndpoint, type Envelope, type FrameFault } from './napplet-inner.ts';

declare const __NAPPLET_BOOTSTRAP__: string;

export type RunnerFault = FrameFault | 'artifact-resource-hint';
export type Runner = (
  html: string,
  title: string,
  domains: readonly string[],
  receive: (message: Envelope) => void,
  failed: (fault: RunnerFault) => void,
  ready?: () => void,
) => { close(): void; send(message: Envelope): void } | undefined;

declare global {
  interface Window {
    lava89NappletRunner?: Runner;
  }
}

// The same-origin runner owns one iframe. Only the trusted workspace can call
// this entry point. The nested opaque origin cannot access this window's API.
if (window.parent !== window) {
  let started = false;
  window.lava89NappletRunner = (html, title, domains, receive, failed, ready) => {
    if (started) return;
    started = true;
    const srcdoc = nappletDocument(html, __NAPPLET_BOOTSTRAP__, domains);
    if (!srcdoc) {
      failed('artifact-resource-hint');
      return;
    }

    return createNappletEndpoint(document.body, srcdoc, title, receive, failed, ready);
  };
}

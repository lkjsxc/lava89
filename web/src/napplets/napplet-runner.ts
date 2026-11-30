import { nappletDocument } from './napplet-document.ts';
import { createNappletEndpoint, type Envelope, type FrameFault } from './napplet-inner.ts';

declare const __NAPPLET_BOOTSTRAP__: string;

export type RunnerFault = FrameFault | 'artifact-resource-hint';
export type Runner = (
  html: string,
  title: string,
  receive: (message: Envelope) => void,
  failed: (fault: RunnerFault) => void,
) => { close(): void; send(message: Envelope): void } | undefined;

declare global {
  interface Window {
    lkjstrNappletRunner?: Runner;
  }
}

// The same-origin runner owns one iframe. Only the trusted workspace can call
// this entry point. The nested opaque origin cannot access this window's API.
if (window.parent !== window) {
  let started = false;
  window.lkjstrNappletRunner = (html, title, receive, failed) => {
    if (started) return;
    started = true;
    const srcdoc = nappletDocument(html, __NAPPLET_BOOTSTRAP__);
    if (!srcdoc) {
      failed('artifact-resource-hint');
      return;
    }

    let ready = false;
    return createNappletEndpoint(
      document.body,
      srcdoc,
      title,
      (message) => {
        if (message.type === 'shell.ready' && !ready) {
          ready = true;
          receive(message);
        }
      },
      failed,
    );
  };
}

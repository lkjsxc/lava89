// Compiled into the trusted prefix. The retained port and its events stay in the closure.
import { createNappletBinding } from './napplet-binding.ts';
import { basicDomains } from './napplet-domains.ts';

(() => {
  const { port1, port2 } = new MessageChannel();
  const close = port1.close.bind(port1);
  const wire = createNappletBinding(port1);
  const domains = (document.currentScript as HTMLScriptElement).dataset.domains?.split(' ') ?? [];
  type Environment = { capabilities: { domains: string[] }; services: string[] };
  let environment: Environment | undefined;
  let complete: (value: Environment) => void = () => {};
  const readiness = new Promise<Environment>((resolve) => {
    complete = resolve;
  });
  const afterReady = readiness.then.bind(readiness);
  const shell = Object.freeze({
    supports: (domain: string) => domains.includes(domain),
    get services() {
      return environment?.services ?? [];
    },
    ready: () => readiness,
    onReady(handler: ((value: Environment) => void) | undefined) {
      void afterReady((value) => handler?.(value));
      return {
        close: () => {
          handler = undefined;
        },
      };
    },
  });

  wire.on('shell.init', (data) => {
    if (!environment) {
      environment = Object.freeze({
        capabilities: Object.freeze({ domains: Object.freeze(domains.slice()) }),
        services: Object.freeze(data.services),
      }) as Environment;
      complete(environment);
    }
  });
  const bindings = { shell, ...basicDomains(wire) };
  const granted = Object.fromEntries(
    Object.entries(bindings).filter(([name]) => domains.includes(name)),
  );
  Object.defineProperty(window, 'napplet', { value: Object.freeze(granted) });
  window.addEventListener('pagehide', close, { capture: true, once: true });
  // A srcdoc child can be placed in the document without a CSP-controlled fetch.
  const watch = new MutationObserver(() => {
    if (window.length === 0) return;
    watch.disconnect();
    close();
  });
  watch.observe(document, { childList: true, subtree: true });

  window.parent.postMessage({ type: 'napplet.hello' }, '*', [port2]);
  if (domains.includes('shell')) wire.send({ type: 'shell.ready' });
})();

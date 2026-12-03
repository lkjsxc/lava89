// Compiled into the trusted prefix. The retained port and its events stay in the closure.
import { createNappletBinding } from './napplet-binding.ts';
import { basicDomains } from './napplet-domains.ts';

(() => {
  const { port1, port2 } = new MessageChannel();
  const close = port1.close.bind(port1);
  const post = port1.postMessage.bind(port1);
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
  const closest = Function.prototype.call.bind(Element.prototype.closest);
  const attribute = Function.prototype.call.bind(Element.prototype.getAttribute);
  const prevent = Function.prototype.call.bind(Event.prototype.preventDefault);
  const stop = Function.prototype.call.bind(Event.prototype.stopImmediatePropagation);
  const element = Element;
  const urlParser = URL;
  const openLink = (event: MouseEvent): void => {
    const middle = event.type === 'auxclick';
    if (!event.isTrusted || event.defaultPrevented || event.button !== (middle ? 1 : 0)) return;
    if (!(event.target instanceof element)) return;
    const anchor = closest(event.target, 'a[href]');
    if (!anchor || attribute(anchor, 'download') !== null) return;
    const href = attribute(anchor, 'href');
    if (typeof href !== 'string' || href.length > 8192 || !urlParser.canParse(href)) return;
    const url = new urlParser(href);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
    prevent(event);
    stop(event);
    post({
      type: 'shell.openExternal',
      href,
      middle,
      ctrl: event.ctrlKey,
      meta: event.metaKey,
      shift: event.shiftKey,
      alt: event.altKey,
    });
  };
  window.addEventListener('click', openLink, true);
  window.addEventListener('auxclick', openLink, true);
  // A srcdoc child can be placed in the document without a CSP-controlled fetch.
  const watch = new MutationObserver(() => {
    if (window.length === 0) return;
    watch.disconnect();
    close();
  });
  watch.observe(document, { childList: true, subtree: true });

  window.parent.postMessage({ type: 'napplet.hello' }, '*', [port2]);
  if (domains.includes('shell')) post({ type: 'shell.ready' });
})();

// Compiled into the trusted prefix. The retained port and its events stay in the closure.
(() => {
  const { port1, port2 } = new MessageChannel();
  const send = port1.postMessage.bind(port1);
  const close = port1.close.bind(port1);
  const domains = ['shell'];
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

  port1.addEventListener('message', ({ data }) => {
    if (data?.type === 'shell.init' && !environment) {
      environment = Object.freeze({
        capabilities: Object.freeze({ domains: Object.freeze(data.capabilities.domains) }),
        services: Object.freeze(data.services),
      }) as Environment;
      complete(environment);
    }
  });
  port1.start();
  Object.defineProperty(window, 'napplet', { value: Object.freeze({ shell }) });
  window.addEventListener('pagehide', close, { capture: true, once: true });
  // A srcdoc child can be placed in the document without a CSP-controlled fetch.
  const watch = new MutationObserver(() => {
    if (window.length === 0) return;
    watch.disconnect();
    close();
  });
  watch.observe(document, { childList: true, subtree: true });

  window.parent.postMessage({ type: 'napplet.hello' }, '*', [port2]);
  send({ type: 'shell.ready' });
})();

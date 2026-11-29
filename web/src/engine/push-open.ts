// Accept click routing only from this site's active shell worker.
export function listenPushOpen(open: (path: string) => void): void {
  navigator.serviceWorker?.addEventListener('message', (event: MessageEvent) => {
    const data = event.data;
    if (
      data?.k !== 'lkjstr-push-open' ||
      typeof data.path !== 'string' ||
      !(
        data.path === '/notifications' ||
        data.path === '/messages' ||
        /^\/n\/nevent1[a-z0-9]{1,1000}$/.test(data.path)
      )
    )
      return;
    const path: string = data.path;
    const port = event.ports[0];
    if (!port) return;
    void navigator.serviceWorker
      .getRegistration('/')
      .then((registration) => {
        if (!registration?.active || event.source !== registration.active) return;
        open(path);
        port.postMessage(true);
      })
      .catch(() => {})
      .finally(() => port.close());
  });
}

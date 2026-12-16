// Generated service-worker glue. Push payloads never enter a cache.
export const shellPush = String.raw`
function pushPath(value) {
  return typeof value === 'string' && (value === '/notifications' || value === '/messages' ||
    /^\/n\/nevent1[a-z0-9]{1,1000}$/.test(value)) ? value : '/notifications';
}
self.addEventListener('push', (event) => {
  let data;
  try { data = event.data?.json(); } catch {}
  const text = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : '';
  const tag = text(data?.tag, 40);
  event.waitUntil(self.registration.showNotification(text(data?.title, 160) || 'lava89', {
    body: text(data?.body, 320),
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: /^lkjstr-push-(?:test|[0-9]+)$/.test(tag) ? tag : 'lkjstr-push',
    data: { path: pushPath(data?.url) },
  }));
});
function routePush(client, path) {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const finish = (ok) => {
      clearTimeout(timer);
      channel.port1.close();
      channel.port2.close();
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), 1000);
    channel.port1.onmessage = ({ data }) => finish(data === true);
    try {
      client.postMessage({ k: 'lkjstr-push-open', path }, [channel.port2]);
    } catch { finish(false); }
  });
}
self.addEventListener('notificationclick', (event) => {
  if (!event.notification.tag.startsWith('lkjstr-push')) return;
  event.notification.close();
  const path = pushPath(event.notification.data?.path);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const app = windows.find((client) => {
      const url = new URL(client.url);
      return url.origin === self.location.origin && (
        ['/', '/notifications', '/messages', '/post', '/share'].includes(url.pathname) ||
        /^\/(?:n|p|a)\/[a-z0-9]{1,5000}\/?$/i.test(url.pathname)
      );
    });
    if (app) {
      let target = app;
      try { target = await app.focus(); } catch {}
      if (await routePush(target, path)) return;
      // A suspended page may still hold a draft. Never navigate it away on a missing reply.
    }
    await self.clients.openWindow(path);
  })());
});
`;

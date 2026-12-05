export async function createFollowingContext(browser, base, fixture) {
  const context = await browser.newContext({
    viewport: { width: 1200, height: 840 },
    locale: 'en-US',
    serviceWorkers: 'block',
  });
  const errors = [];
  context.on('page', (page) => page.on('pageerror', (error) => errors.push(String(error))));
  const origins = [base, fixture.origin.replace('ws:', 'http:')];
  await context.route('**/*', (route) =>
    origins.includes(new URL(route.request().url()).origin) ? route.continue() : route.abort(),
  );
  await context.addInitScript(
    ({ pubkey, urls }) => {
      if (location.protocol !== 'http:' || !window.SharedWorker) return;
      const put = (key, value) => {
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value));
      };
      const layout = (kind) => ({ type: 'pane', id: kind, tabs: [kind], active: kind });
      put('lkjstr:migration', 'owner-audit-1');
      put('lkjstr:layout:guest', layout('global'));
      put('lkjstr:layout:main', layout('home'));
      put('lkjstr:relays:', []);
      put(
        `lkjstr:relays:${pubkey}`,
        urls.map((url) => ({ url, read: true, write: false, search: false })),
      );
      window.nostr = {
        getPublicKey: async () => pubkey,
        signEvent: async () => {
          throw new Error('read-only fixture received a signing request');
        },
      };
      window.followingProbe = [];
      const Native = window.SharedWorker;
      window.SharedWorker = class extends Native {
        constructor(url, options) {
          const observing = String(url).includes('engine-shared-');
          const reload = new URLSearchParams(location.search).has('following-reload');
          if (observing && reload)
            options = { ...options, name: options?.name + '-following-reload' };
          super(url, options);
          if (!observing) return;
          window.followingWorkerName = options?.name;
          const post = this.port.postMessage.bind(this.port);
          const visible = new Set();
          this.port.postMessage = (data, ...tail) => {
            if (data.t === 'hint' && window.followingProbeOpen) {
              const hint = data.hint;
              for (const sub of hint.visibleSubs) visible.add(sub);
              data = {
                ...data,
                hint: { ...hint, visibleSubs: [...hint.visibleSubs, 'following-probe'] },
              };
            }
            return post(data, ...tail);
          };
          this.port.addEventListener('message', ({ data }) => {
            if (data.sub !== 'following-probe' || !['rows', 'patch'].includes(data.t)) return;
            if (window.followingProbe.length >= 300) throw new Error('fixture row-message limit');
            window.followingProbe.push(data);
          });
          window.openFollowingProbe = () => {
            window.followingProbeOpen = true;
            const sub = 'following-probe';
            post({ t: 'open', sub, query: { source: 'home', account: pubkey } });
            post({ t: 'window', sub, anchor: 'top', before: 0, after: 80, liveAbove: true });
            post({
              t: 'hint',
              hint: {
                visibleSubs: [...visible, sub],
                focusedSub: sub,
                pageHidden: false,
                idle: false,
                saveData: false,
              },
            });
          };
        }
      };
    },
    { pubkey: fixture.pubkey, urls: fixture.urls },
  );
  return { context, errors };
}

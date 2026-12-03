// Real Worker page protocol; no application shell or public network.
export async function startPage(browser, relay, fixture, worker) {
  const context = await browser.newContext();
  try {
    await context.route('**/*', (route) =>
      route.request().url().startsWith(`${fixture.base}/`) ? route.continue() : route.abort(),
    );
    const page = await context.newPage();
    await page.goto(`${fixture.base}/LICENSE.txt`);
    await page.evaluate(
      async ({ worker, relay }) => {
        const port = new SharedWorker(`/${worker}`, { type: 'module' }).port;
        const send = (message) => port.postMessage(message);
        const visible = [];
        window.messages = [];
        window.activityMessages = [];
        window.requestActivity = (query) => send({ t: "activity", req: "resume-activity", query });
        window.openRead = (sub, query, focus) => {
          visible.push(sub);
          const at = Date.now();
          send({ t: 'open', sub, query });
          send({ t: 'window', sub, anchor: 'top', before: 0, after: 20, liveAbove: true });
          send({
            t: 'hint',
            hint: {
              visibleSubs: visible,
              focusedSub: focus,
              pageHidden: false,
              idle: false,
              saveData: false,
            },
          });
          return at;
        };
        window.closeRead = (sub) => {
          visible.splice(visible.indexOf(sub), 1);
          send({ t: 'close', sub });
          return Date.now();
        };
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error('Worker readiness timed out')), 10000);
          port.onmessage = ({ data }) => {
            if (data.t === 'ready') {
              clearTimeout(timer);
              resolve();
            }
            if (data.t === "activity") window.activityMessages.push({ at: Date.now(), data });
            if (data.t === 'rows' || data.t === 'patch')
              window.messages.push({ at: Date.now(), data });
          };
        });
        send({ t: 'relays', relays: [{ url: relay, read: true, write: false, search: false }] });
      },
      { worker, relay },
    );
    return { context, page };
  } catch (error) {
    await context.close();
    throw error;
  }
}

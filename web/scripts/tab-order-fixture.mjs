// Hold replies at the Worker boundary while the shipped coordinator and napplet view run normally.
export function holdTabOrderReplies(mode) {
  const post = Worker.prototype.postMessage;
  Worker.prototype.postMessage = function (msg, ...args) {
    if (mode === 'sync' && msg.t === 'sync.request' && msg.operation.op === 'read') {
      const tag = msg.operation.tags.find((tag) => tag.startsWith('lava89:wm:'));
      window.deliverLayout = (layout) => {
        const record = {
          tag,
          at: 1,
          id: '2'.repeat(64),
          content: { version: 1, layouts: [layout, ...Array(8).fill(null)] },
        };
        this.dispatchEvent(
          new MessageEvent('message', {
            data: { t: 'sync.result', req: msg.req, status: 'ok', records: [record] },
          }),
        );
      };
      return;
    }
    if (mode === 'title' && msg.t === 'napplet.artifact') {
      const { id, pubkey, created_at, kind } = msg.event;
      window.deliverNappletTitle = () =>
        this.dispatchEvent(
          new MessageEvent('message', {
            data: {
              t: 'napplet.artifact',
              req: msg.req,
              html: '<!doctype html><p>Title fixture</p>',
              manifest: {
                id,
                createdAt: created_at,
                author: pubkey,
                kind,
                identifier: 'daily-note',
                hash: '0'.repeat(64),
                title: 'Daily note',
                description: '',
                servers: [],
                required: [],
                optional: [],
                reference: 'fixture',
                source: null,
              },
            },
          }),
        );
      return;
    }
    return post.call(this, msg, ...args);
  };
}

export async function scroller(pane, vertical, op, id) {
  return pane.evaluate(
    (el, { vertical, op, id }) => {
      const bar = el.querySelector('.strip');
      const row = el.querySelector('.tabrow');
      const scroll = vertical ? bar : row;
      const axis = vertical ? 'scrollTop' : 'scrollLeft';
      const max = vertical
        ? scroll.scrollHeight - scroll.clientHeight
        : scroll.scrollWidth - scroll.clientWidth;
      if (op === 'end') scroll[axis] = max;
      if (op === 'reveal') {
        const tab = row.querySelector(`[data-view="${id}"]`);
        const old = tab.getBoundingClientRect();
        const clip = scroll.getBoundingClientRect();
        const shift = (vertical ? old.top - clip.top : old.left - clip.left) / tab.currentCSSZoom;
        scroll[axis] = Math.min(max * 0.75, scroll[axis] + shift);
      }
      const box = scroll.getBoundingClientRect();
      return {
        left: box.left,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
        max,
        at: scroll[axis],
      };
    },
    { vertical, op, id },
  );
}

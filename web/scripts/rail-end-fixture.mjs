// Runs in Chromium's page before the app boots. The mock Worker still handles account and UI setup.
export function installRailEndFixture({ tab, state }) {
  const [kind] = tab.split('~');
  const pane = { type: 'pane', id: 'rail-end', tabs: [tab], active: tab };
  const guest = { ...pane, tabs: ['docs'], active: 'docs' };
  localStorage.setItem('lkjstr:layout:main', JSON.stringify(pane));
  localStorage.setItem('lkjstr:layout:guest', JSON.stringify(guest));
  localStorage.setItem(`lkjstr:view:main1:${tab}`, JSON.stringify(state));
  localStorage.setItem('lkjstr:mock', '{"live":false}');
  const inbox = kind === 'messages';
  const dm = inbox || kind === 'message';
  const pageSize = dm ? 12 : 60;
  const total = 14 * pageSize;
  const day = 86_400_000;
  const newest = Date.UTC(2025, 5, 27, 12);
  const id = (i) => (i + 1).toString(16).padStart(64, '0');
  const index = (key) => Number.parseInt(key ?? '', 16) - 1;
  const author = { pubkey: 'a'.repeat(64), npub: 'npub-rail-end', name: 'Rail history' };
  const at = (i) => newest - i * day;
  const text = (i) => `Rail history ${i + 1}`;
  const room = 'b'.repeat(64);
  const message = (i, account) => ({
    id: id(i),
    conversation: inbox ? id(i) : room,
    author: author.pubkey,
    participants: [author.pubkey, account],
    at: at(i),
    text: text(i),
    replyTo: null,
    subject: null,
    legacy: false,
    unread: false,
  });
  const note = (i) => ({
    kind: 'note',
    id: id(i),
    key: id(i),
    at: at(i),
    bech32: 'note-rail-end',
    author,
    segments: [{ k: 'text', text: text(i) }],
    media: [],
    quotes: [],
    counts: { replies: 0, reposts: 0, likes: 0, zaps: 0 },
    reactions: [],
    mine: { own: false, reposted: false, bookmarked: false },
  });
  const row = (i) => {
    if (kind === 'activity')
      return {
        kind: 'following',
        id: id(i),
        key: id(i),
        actor: author,
        actors: [author],
        at: at(i),
        type: 'reaction',
        others: 0,
        note: note(i),
        emoji: { emoji: '+' },
      };
    if (kind === 'notifications')
      return {
        kind: 'notification',
        key: id(i),
        at: at(i),
        type: 'mention',
        actors: [author],
        others: 0,
        unread: false,
        note: note(i),
      };
    return note(i);
  };
  const dates = new Map();
  const positions = Array.from({ length: total }, (_, i) => {
    const date = new Date(at(i));
    const month = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
    const offset = dates.get(month) ?? 0;
    dates.set(month, offset + 1);
    return { key: id(i), at: at(i), month, offset };
  });
  const find = (anchor) => {
    if (anchor === 'top') return 0;
    if ('key' in anchor) return index(anchor.key);
    return positions.findIndex(
      ({ month, offset }) => month === anchor.month && offset === anchor.offset,
    );
  };
  const viewport = (anchor, before, after, retained, headThrough) => {
    const pivot = Math.max(0, find(anchor));
    const start = Math.max(0, pivot - before);
    const end = Math.min(retained, Math.max(pivot + after, (index(headThrough) || 0) + 1));
    const counts = new Map();
    for (const { month, offset } of positions.slice(0, retained)) counts.set(month, offset + 1);
    const placed = positions.slice(start, end);
    if (anchor.returnKey && !placed.some((p) => p.key === anchor.returnKey))
      placed.push(positions[index(anchor.returnKey)]);
    return {
      rows: Array.from({ length: end - start }, (_, i) => row(start + i)),
      atTop: start === 0,
      cachedEnd: end === retained,
      retained,
      above: start,
      timeline: {
        anchor: anchor === 'top' ? undefined : id(pivot),
        older: retained < total,
        supported: true,
        newest,
        oldest: at(retained - 1),
        months: [...counts].map(([at, count]) => ({ at, count })),
        positions: placed,
      },
    };
  };

  let retained = pageSize;
  let current;
  let readPending = false;
  let activityRequests = 0;
  const subjects = new Set();
  const records = { frames: [], replies: [], keys: [], total };
  Object.defineProperty(window, 'railEndRecords', { value: records });
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'End') records.keys.push({ repeat: e.repeat, trusted: e.isTrusted });
    },
    true,
  );

  const WorkerImpl = window.Worker;
  window.Worker = class extends WorkerImpl {
    emit(data) {
      this.dispatchEvent(new MessageEvent('message', { data }));
    }
    publish(
      { rows, atTop, cachedEnd, retained, timeline, above },
      msg,
      timelineDelay = 0,
      pending = false,
    ) {
      const frame = { rows: rows.map((r) => index(r.key)), retained, timeline };
      const publishFrame = () => {
        records.frames.push(frame);
        if (msg.t === 'activity') {
          this.emit({
            t: 'activity',
            req: msg.req,
            rows,
            next: null,
            pending,
            cursor: retained < total ? { at: at(retained - 1), key: id(retained - 1) } : undefined,
            window: { atTop, cachedEnd, above, timeline },
          });
        } else this.emit({ t: 'timeline', sub: msg.sub, timeline });
      };
      if (msg.t !== 'activity')
        this.emit({
          t: 'rows',
          sub: msg.sub,
          rows,
          atTop,
          atBottom: cachedEnd && retained === total,
        });
      if (timelineDelay) setTimeout(publishFrame, timelineDelay);
      else publishFrame();
    }
    postMessage(msg, transfer) {
      if (
        dm &&
        ((msg.t === 'dm.open' && !msg.query.unreadOnly) ||
          (msg.t === 'dm.more' && subjects.has(msg.sub)))
      ) {
        const query = msg.query ?? current.query;
        if (msg.t === 'dm.open') {
          current = msg;
          subjects.add(msg.sub);
        }
        const pivot = query.before ? index(query.before) + 1 : 0;
        const extend = msg.t === 'dm.more' || pivot > 0;
        const start = inbox ? 0 : pivot;
        const limit = extend ? Math.min(total, retained + pageSize) : retained;
        setTimeout(
          () => {
            retained = Math.max(retained, limit);
            const messages = Array.from({ length: limit - start }, (_, i) =>
              message(start + i, query.account),
            );
            const conversations = messages.map((last) => ({
              key: last.conversation,
              participants: last.participants,
              last,
              unread: 0,
            }));
            const frame = viewport('top', 0, retained, retained);
            records.frames.push({
              rows: frame.rows.map((r) => index(r.key)),
              retained,
              timeline: frame.timeline,
            });
            this.emit({
              t: 'dm',
              sub: msg.sub,
              snapshot: {
                account: query.account,
                conversation: inbox ? undefined : room,
                conversations: inbox ? conversations : [],
                messages: inbox ? [] : messages,
                people: [author],
                more: limit < total,
                undecryptable: 0,
                phase: 'live',
              },
            });
          },
          extend ? 155 : 45,
        );
        return;
      }
      if (msg.t === 'dm.close') subjects.delete(msg.sub);
      if (msg.t === 'open' && msg.query.source === kind) {
        subjects.add(msg.sub);
        this.emit({
          t: 'state',
          sub: msg.sub,
          state: { phase: 'live', relaysAsked: 1, relaysAnswered: 1 },
        });
        return;
      }
      if (msg.t === 'activity' && kind === 'activity' && msg.query.kind === 'following') {
        const { fetch, window: w } = msg.query;
        if (!w) return super.postMessage(msg, transfer);
        const snapshot = retained;
        const extend = fetch && w.anchor !== 'top' && retained < total;
        const sequence = ++activityRequests;
        const publish = (limit, pending) =>
          this.publish(
            viewport(w.anchor, w.before, w.after, limit, w.headThrough),
            msg,
            0,
            pending,
          );
        // The eleventh relay page first reveals retained rows and later settles its older request.
        // End can open a newer cache window while that older request is still on its way.
        if (extend && retained === 10 * pageSize) {
          setTimeout(() => {
            retained += pageSize;
            publish(retained, true);
          }, 30);
          setTimeout(() => {
            records.replies.push(sequence);
            publish(snapshot + pageSize, false);
          }, 490);
          return;
        }
        setTimeout(
          () => {
            if (extend) retained = Math.min(total, retained + pageSize);
            records.replies.push(sequence);
            publish(extend ? retained : snapshot, false);
          },
          extend ? 155 : fetch ? 72 : w.anchor !== 'top' && 'month' in w.anchor ? 190 : 24,
        );
        return;
      }
      if (msg.t === 'window' && subjects.has(msg.sub)) {
        current = msg;
        const pivot = find(msg.anchor);
        const extend = msg.anchor !== 'top' && pivot + msg.after > retained && retained < total;
        const render = (want, limit, delay) =>
          this.publish(
            viewport(want.anchor, want.before, want.after, limit, want.headThrough),
            want,
            delay,
          );
        setTimeout(
          () => {
            if (msg !== current) return;
            render(msg, retained, 30);
            if (extend && !readPending) {
              readPending = true;
              setTimeout(() => {
                readPending = false;
                retained = Math.min(total, retained + pageSize);
                render(current, retained, 35);
              }, 155);
            }
          },
          msg.anchor !== 'top' && 'month' in msg.anchor ? 110 : 24,
        );
        return;
      }
      if (msg.t === 'close') subjects.delete(msg.sub);
      super.postMessage(msg, transfer);
    }
  };
}

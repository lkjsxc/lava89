// The iOS keyboard covers the layout viewport. Only the active editor's scrollport and actions
// adapt to the visible part; the workspace and the Post layer keep their pre-keyboard geometry.
export function isAppleMobile(): boolean {
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

type Seat = {
  width: number;
  height: number;
  appHeight: number;
  appPaddingTop: string;
  appPaddingBottom: string;
  postHeight: number;
  postTop: number;
};
type Saved = { el: HTMLElement; property: string; value: string; priority: string };

export function createKeyboardSeat(app: HTMLElement, port: VisualViewport) {
  let seat: Seat | undefined;
  let field: HTMLElement | undefined;
  let scrollport: HTMLElement | undefined;
  let open = false;
  let geometry = '';
  const styles: Saved[] = [];
  // The editing session owns only its touched scrollports, released on keyboard dismissal.
  const scrolls = new Map<HTMLElement, number>();
  let frame = 0;
  const observer = new ResizeObserver(() => {
    // Feed reading-anchor corrections also run in ResizeObserver; reveal after they settle.
    if (!open || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (open && field?.isConnected) reveal();
    });
  });

  function style(el: HTMLElement, property: string, value: string) {
    styles.push({
      el,
      property,
      value: el.style.getPropertyValue(property),
      priority: el.style.getPropertyPriority(property),
    });
    el.style.setProperty(property, value);
  }

  function clearStyles() {
    for (const { el, property, value, priority } of styles.reverse()) {
      if (value) el.style.setProperty(property, value, priority);
      else el.style.removeProperty(property);
    }
    styles.length = 0;
  }

  function remember(el: HTMLElement) {
    for (const old of scrolls.keys()) if (!old.isConnected) scrolls.delete(old);
    if (!scrolls.has(el)) scrolls.set(el, el.scrollTop);
  }

  function scroller(el: HTMLElement): HTMLElement | undefined {
    for (let parent = el.parentElement; parent && parent !== app; parent = parent.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
    }
    return undefined;
  }

  function capture() {
    const layer = app.querySelector<HTMLElement>('.post-layer');
    const css = getComputedStyle(app);
    seat = {
      width: port.width,
      height: port.height,
      appHeight: app.getBoundingClientRect().height,
      appPaddingTop: css.paddingTop,
      appPaddingBottom: css.paddingBottom,
      postHeight: layer?.getBoundingClientRect().height ?? port.height,
      postTop: port.offsetTop,
    };
  }

  function claimScrollport(next: HTMLElement | undefined) {
    if (next === scrollport) return;
    scrollport?.removeAttribute('data-ios-keyboard-scrollport');
    scrollport = next;
    scrollport?.setAttribute('data-ios-keyboard-scrollport', '');
  }

  function restore() {
    observer.disconnect();
    cancelAnimationFrame(frame);
    frame = 0;
    clearStyles();
    if (open) for (const [el, top] of scrolls) if (el.isConnected) el.scrollTop = top;
    scrolls.clear();
    claimScrollport(undefined);
    open = false;
    geometry = '';
    seat = undefined;
    field = undefined;
  }

  function reveal() {
    if (!seat || !field?.isConnected) return;
    const area = scroller(field);
    claimScrollport(area);
    const composer = field.closest<HTMLElement>('.compose');
    const bar = composer?.querySelector<HTMLElement>('.cbar');
    const layer = field.closest('.post-layer');
    const floor = Math.min(seat.height, port.offsetTop + port.height);
    const ceiling = Math.max(0, port.offsetTop);
    const overlap = Math.max(0, seat.height - floor);
    clearStyles();
    style(app, '--ios-app-height', `${seat.appHeight}px`);
    style(app, 'padding-top', seat.appPaddingTop);
    style(app, 'padding-bottom', seat.appPaddingBottom);
    style(app, '--ios-post-height', `${seat.postHeight}px`);
    style(app, '--ios-post-top', `${seat.postTop}px`);
    if (area) {
      remember(area);
      const rect = area.getBoundingClientRect();
      const inset = Math.max(0, rect.bottom - floor);
      style(area, 'scroll-padding-bottom', `${inset}px`);
      // Adding padding to a flex composer would resize its children. Its editor has a separate scrollport.
      if (getComputedStyle(area).display !== 'flex') {
        const padding = Number.parseFloat(getComputedStyle(area).paddingBottom) || 0;
        style(area, 'padding-bottom', `${padding + inset}px`);
      }
    }
    remember(field);
    if (layer && bar && composer) {
      // The composer wrapper retains its full flex allocation. Limit the textarea's own scrollport
      // to the visible space so the native caret stays above the translated action row.
      const editor = composer.querySelector<HTMLElement>('textarea');
      const row = bar.getBoundingClientRect();
      const shift = Math.max(0, row.bottom - floor);
      if (shift) style(bar, 'translate', `0 -${shift}px`);
      if (editor) {
        remember(editor);
        const available = Math.max(
          40,
          Math.min(row.top - shift, floor) - editor.getBoundingClientRect().top - 6,
        );
        style(editor, 'min-height', '0px');
        style(editor, 'max-height', `${available}px`);
      }
    }
    if (
      area &&
      !layer &&
      bar?.getBoundingClientRect().height &&
      field instanceof HTMLTextAreaElement
    ) {
      // A growing inline reply can scroll internally instead of pushing its send row below the keyboard.
      const bounds = area.getBoundingClientRect();
      const row = bar.getBoundingClientRect();
      const rect = field.getBoundingClientRect();
      const available = Math.min(bounds.bottom, floor) - Math.max(bounds.top, ceiling);
      const cap = Math.max(40, available - Math.max(0, row.bottom - rect.bottom) - 8);
      const normalMax = Number.parseFloat(getComputedStyle(field).maxHeight);
      style(
        field,
        'max-height',
        `${Number.isFinite(normalMax) ? Math.min(cap, normalMax) : cap}px`,
      );
    }
    if (area) {
      const bounds = area.getBoundingClientRect();
      const top = Math.max(bounds.top, ceiling);
      const bottom = Math.min(bounds.bottom, floor);
      const rect = field.getBoundingClientRect();
      const row = bar?.getBoundingClientRect();
      // Reveal the field and the adjacent inline reply actions together where they fit, without
      // scrollIntoView's traversal of the document and Safari's resulting page pan.
      const end = !layer && row?.height ? Math.max(rect.bottom, row.bottom) : rect.bottom;
      const delta =
        end - rect.top > bottom - top || rect.top < top
          ? rect.top - top
          : Math.max(0, end - bottom);
      if (delta) area.scrollTop += delta;
    } else {
      // Floating search/picker fields have no scrollable view ancestor. Their choices sit under the field, so the
      // whole panel goes above the keyboard (owner Post 231559: a short tab search list hid behind it); a list too
      // long for the room scrolls in what is left, and the field itself never goes above the visible top.
      const panel = field.closest<HTMLElement>('.tsearch, .epick');
      if (panel) {
        const list = panel.querySelector<HTMLElement>('.tlist, .egrid');
        const over = panel.getBoundingClientRect().height - (floor - ceiling - 8);
        if (list && over > 0)
          style(
            list,
            'max-height',
            `${Math.max(44, list.getBoundingClientRect().height - over)}px`,
          );
        const rect = panel.getBoundingClientRect();
        const lift = Math.max(0, rect.bottom - (floor - 4));
        const drop = Math.max(0, ceiling + 4 - rect.top);
        const shift = Math.max(drop || -lift, ceiling + 4 - field.getBoundingClientRect().top);
        if (shift) style(panel, 'translate', `0 ${shift}px`);
      }
    }
    if (!layer && bar) {
      const row = bar.getBoundingClientRect();
      const shift = Math.min(overlap, Math.max(0, row.bottom - floor));
      if (row.height && shift) {
        style(bar, 'translate', `0 -${shift}px`);
        style(bar, 'position', 'relative');
        style(bar, 'z-index', '2');
        style(bar, 'background', 'var(--bg)');
      }
    }
  }

  return {
    begin(next: HTMLElement) {
      if (!seat) capture();
      const changed = next !== field;
      field = next;
      if (changed) {
        observer.disconnect();
        observer.observe(next);
        const bar = next.closest('.compose')?.querySelector('.cbar');
        if (bar) observer.observe(bar);
        // A floating list changes height as the reader types; its panel is placed again each time.
        const panel = next.closest('.tsearch, .epick');
        if (panel) observer.observe(panel);
      }
      const area = scroller(next);
      if (area) remember(area);
      remember(next);
      if (open && changed) {
        geometry = '';
        this.update();
      }
    },
    update() {
      if (!seat) return false;
      if (Math.abs(port.width - seat.width) > 1 || Math.abs(port.scale - 1) > 0.01) {
        restore();
        return false;
      }
      const loss = seat.height - port.height;
      if (!open && loss < 120) return false;
      if (open && loss < 80) {
        restore();
        return false;
      }
      open = true;
      if (scrollX || scrollY) scrollTo(0, 0);
      const key = `${port.height}:${port.offsetTop}`;
      if (geometry !== key) {
        geometry = key;
        reveal();
      }
      return true;
    },
    blur() {
      if (!open) restore();
    },
    dispose: restore,
  };
}

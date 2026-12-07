// The app subtree owns faces, including portalled menus. Detached render candidates never acquire.
import type { AvatarClient } from '../engine/client-avatars.ts';
import { onPerson } from '../shared/people.ts';
import { createAvatarDraw } from './avatar-draw.ts';
import { AVATAR_MARGIN, type AvatarRank, rankAvatars } from './avatar-visible.ts';
import { avatarModel, refreshAvatar, updateAvatar } from './avatars.ts';
import { rowsInBand } from './row-band.ts';

const FACE = '[data-face]';
const LIST = '[data-feed-rows]';

function collect(node: Element, selector: string, into: Set<HTMLElement>): void {
  if (node instanceof HTMLElement && node.matches(selector)) into.add(node);
  for (const el of node.querySelectorAll<HTMLElement>(selector)) into.add(el);
}

export function createAvatarOwner(root: HTMLElement, client: AvatarClient) {
  // The mounted subtree owns these collections. Rank is -1 until the face is admitted.
  const faces = new Map<
    HTMLElement,
    { draw: ReturnType<typeof createAvatarDraw>; rank: AvatarRank | -1 }
  >();
  const lists = new Set<HTMLElement>();
  const outsideLists = new Set<HTMLElement>();
  const near = new Set<HTMLElement>();
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const sparing = (): boolean =>
    (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true;
  const margin = (): number => Math.max(AVATAR_MARGIN, innerHeight);
  let disposed = false;
  let frame: number | undefined;
  const scopes = new Set<Element>(); // Only targets changed before the next animation frame.

  const candidates = (regions: ReadonlySet<Element>): Set<HTMLElement> => {
    const found = new Set<HTMLElement>();
    const inRegion = (node: HTMLElement): boolean => {
      for (const region of regions) if (region.contains(node)) return true;
      return false;
    };
    for (const face of outsideLists) if (inRegion(face)) found.add(face);
    // Leaving the near band must still lower rank and cancel any queued original.
    for (const face of near) if (inRegion(face)) found.add(face);
    for (const list of lists) {
      if (!inRegion(list)) {
        for (const region of regions) if (list.contains(region)) collect(region, FACE, found);
        continue;
      }
      if (!list.getBoundingClientRect().height) continue;
      const clip = list.closest('.view')?.getBoundingClientRect();
      if (clip && !clip.height) continue;
      const top = (clip?.top ?? 0) - margin();
      const bottom = (clip?.bottom ?? innerHeight) + margin();
      for (const row of rowsInBand(list, top, bottom)) {
        for (const face of row.querySelectorAll<HTMLElement>(FACE))
          if (face.closest(LIST) === list) found.add(face);
      }
    }
    return found;
  };

  const applyRanks = (wanted: Iterable<HTMLElement>, mounted?: ReadonlySet<HTMLElement>): void => {
    if (disposed || document.visibilityState === 'hidden') return;
    const rank = rankAvatars(root, margin());
    const ranked: HTMLElement[][] = [[], [], []];
    for (const face of wanted) {
      if (!faces.has(face)) continue;
      const next = rank(face);
      if (next < 2) near.add(face);
      else near.delete(face);
      ranked[next]!.push(face);
    }
    const spare = sparing();
    ranked.forEach((band, next) => {
      for (const face of band) {
        const held = faces.get(face)!;
        if (next === 2 && spare && held.rank < 0) continue;
        if (held.rank === next && !mounted?.has(face)) continue;
        held.rank = next as AvatarRank;
        held.draw.active(true, next);
      }
    });
  };

  const syncGeometry = (region: Element): void => {
    if (disposed) return;
    scopes.add(region);
    if (frame !== undefined) return;
    frame = requestAnimationFrame(() => {
      frame = undefined;
      if (!disposed && document.visibilityState !== 'hidden') applyRanks(candidates(scopes));
      scopes.clear();
    });
  };
  const onScroll = (event: Event): void =>
    syncGeometry(event.target instanceof Element ? event.target : root);
  const resize = (): void => syncGeometry(root);
  // IO supplies just the crossings. The current geometry still decides each rank, including nested clips.
  const intersection = new IntersectionObserver(
    (entries) => {
      const changed: HTMLElement[] = [];
      for (const { target, isIntersecting } of entries) {
        if (!(target instanceof HTMLElement)) continue;
        if (isIntersecting || near.has(target) || outsideLists.has(target)) changed.push(target);
      }
      applyRanks(changed);
    },
    {
      rootMargin: `${AVATAR_MARGIN}px 0px`,
      threshold: [0, Number.EPSILON],
    },
  );
  const sizes = new ResizeObserver((entries) => {
    for (const { target } of entries) syncGeometry(target.closest('.view') ?? target);
  });
  const syncMounted = (changed: ReadonlySet<HTMLElement>): void => {
    const added = new Set<HTMLElement>();
    const ports = new Set<Element>();
    for (const face of changed) {
      const held = faces.get(face);
      if (!root.contains(face)) {
        if (held) {
          intersection.unobserve(face);
          held.draw.dispose();
          faces.delete(face);
          outsideLists.delete(face);
          near.delete(face);
        }
        continue;
      }
      if (!avatarModel(face)) continue;
      const list = face.closest(LIST);
      if (list) {
        outsideLists.delete(face);
        ports.add(list.closest('.view') ?? list);
      } else outsideLists.add(face);
      if (!held) {
        faces.set(face, { draw: createAvatarDraw(face, client, () => motion.matches), rank: -1 });
        intersection.observe(face);
      }
      added.add(face);
    }
    if (!added.size) return;
    // Mounts can receive a session-cached picture in the same turn, even when far from the screen.
    const found = candidates(ports);
    const nearby: HTMLElement[] = [];
    const far: HTMLElement[] = [];
    for (const face of added) {
      refreshAvatar(face);
      (outsideLists.has(face) || found.has(face) ? nearby : far).push(face);
    }
    applyRanks(nearby, added);
    if (document.visibilityState === 'hidden') return;
    const spare = sparing();
    for (const face of far) {
      near.delete(face);
      const held = faces.get(face)!;
      if (spare && held.rank < 0) continue;
      held.rank = 2;
      held.draw.active(true, 2);
    }
  };
  const mutations = new MutationObserver((entries) => {
    const changedFaces = new Set<HTMLElement>();
    const changedLists = new Set<HTMLElement>();
    for (const entry of entries) {
      if (entry.type === 'attributes' && entry.target instanceof Element) {
        const el = entry.target;
        if (el.matches(FACE) || el.querySelector(FACE)) syncGeometry(el.closest('.view') ?? el);
        continue;
      }
      for (const node of [...entry.removedNodes, ...entry.addedNodes]) {
        if (!(node instanceof Element)) continue;
        collect(node, FACE, changedFaces);
        collect(node, LIST, changedLists);
      }
    }
    for (const list of changedLists) {
      if (root.contains(list)) {
        lists.add(list);
        sizes.observe(list);
      } else {
        lists.delete(list);
        sizes.unobserve(list);
      }
    }
    syncMounted(changedFaces);
  });
  mutations.observe(root, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['hidden', 'class', 'style'],
  });
  const offPeople = onPerson((author) => {
    for (const face of faces.keys())
      if (face.dataset.face === author.pubkey) updateAvatar(face, author);
  });
  const offCapacity = client.onCapacity(() => {
    if (document.visibilityState === 'hidden') return;
    for (const rank of [0, 1, 2])
      for (const held of faces.values())
        if (held.rank === rank && held.draw.needsLease()) held.draw.refresh();
  });
  const changedMotion = (): void => {
    for (const held of faces.values()) held.draw.refresh();
  };
  const refresh = (): void => {
    applyRanks(candidates(new Set([root])));
  };
  // A page in the back/forward cache keeps its faces and pictures.
  const resume = (): void => {
    if (document.visibilityState !== 'hidden') syncMounted(new Set(faces.keys()));
  };
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    if (frame !== undefined) cancelAnimationFrame(frame);
    mutations.disconnect();
    intersection.disconnect();
    sizes.disconnect();
    for (const held of faces.values()) held.draw.dispose();
    faces.clear();
    lists.clear();
    outsideLists.clear();
    near.clear();
    scopes.clear();
    offPeople();
    offCapacity();
    motion.removeEventListener('change', changedMotion);
    document.removeEventListener('visibilitychange', resume);
    window.removeEventListener('pagehide', pagehide);
    window.removeEventListener('pageshow', resume);
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', resize);
  };
  const pagehide = (event: PageTransitionEvent): void => {
    if (!event.persisted) dispose();
  };
  motion.addEventListener('change', changedMotion);
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('pagehide', pagehide);
  window.addEventListener('pageshow', resume);
  // IO rootMargin does not expand nested scrollport clips. Their scrolls need fresh geometry too.
  window.addEventListener('scroll', onScroll, { capture: true, passive: true });
  window.addEventListener('resize', resize);
  collect(root, LIST, lists);
  for (const list of lists) sizes.observe(list);
  const initial = new Set<HTMLElement>();
  collect(root, FACE, initial);
  syncMounted(initial);
  return { refresh, dispose };
}

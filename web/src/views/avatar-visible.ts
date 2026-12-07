// Geometry is authoritative; queued observer entries can describe an older layout.
export const AVATAR_MARGIN = 192; // The least "next rows" distance; the owner widens it to one screen.
type Clip = { rect?: DOMRect; x: boolean; y: boolean; scroll: boolean };
export type AvatarRank = 0 | 1 | 2;
export function rankAvatars(root: HTMLElement, margin: number): (el: HTMLElement) => AvatarRank {
  const clips = new Map<HTMLElement, Clip>(); // Scratch, at most the current faces' ancestors.
  return (el) => {
    if (!el.isConnected || !root.contains(el)) return 2;
    const rect = el.getBoundingClientRect();
    // Most retained feed rows are far away; skip ancestor/style reads until they approach this frame.
    if (
      rect.right <= 0 ||
      rect.left >= innerWidth ||
      rect.bottom <= -margin ||
      rect.top >= innerHeight + margin ||
      rect.width <= 0 ||
      rect.height <= 0
    )
      return 2;
    if (getComputedStyle(el).visibility !== 'visible') return 2;
    let left = Math.max(0, rect.left),
      right = Math.min(innerWidth, rect.right);
    let top = rect.top,
      bottom = rect.bottom,
      portTop = 0,
      portBottom = innerHeight;
    let scroll = false;
    for (
      let node = el.parentElement;
      node && right > left && bottom > top;
      node = node.parentElement
    ) {
      let clip = clips.get(node);
      if (!clip) {
        const style = getComputedStyle(node);
        clip = {
          x: /^(auto|scroll|hidden|clip)$/.test(style.overflowX),
          y: /^(auto|scroll|hidden|clip)$/.test(style.overflowY),
          scroll: /^(auto|scroll)$/.test(style.overflowY),
        };
        if (clip.x || clip.y) {
          const border = node.getBoundingClientRect();
          const width = node.offsetWidth;
          const height = node.offsetHeight;
          const sx = width ? border.width / width : 1;
          const sy = height ? border.height / height : 1;
          // Exclude borders/scrollbars and preserve CSS zoom/scale.
          clip.rect = new DOMRect(
            border.left + node.clientLeft * sx,
            border.top + node.clientTop * sy,
            node.clientWidth * sx,
            node.clientHeight * sy,
          );
        }
        clips.set(node, clip);
      }
      const bounds = clip.rect;
      if (!bounds) {
        if (node === root) break;
        continue;
      }
      if (clip.x) {
        left = Math.max(left, bounds.left);
        right = Math.min(right, bounds.right);
      }
      scroll ||= clip.scroll;
      if (clip.y) {
        if (scroll) {
          // Form the real scrollport first, including its outer paint/overflow clip.
          // Expanding only the inner scroller would leave .body.own clipping the warm region away.
          portTop = Math.max(portTop, bounds.top);
          portBottom = Math.min(portBottom, bounds.bottom);
        } else {
          // Local masks/folds inside the scroller remain strict, even while warming.
          top = Math.max(top, bounds.top);
          bottom = Math.min(bottom, bounds.bottom);
        }
      }
      if (node === root) break;
    }
    if (right <= left || bottom <= top || portBottom <= portTop) return 2;
    if (bottom > portTop && top < portBottom) return 0;
    return bottom > portTop - margin && top < portBottom + margin ? 1 : 2;
  };
}

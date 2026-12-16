import {
  type LayoutNode, type Zone, pane, split, resize, resizePair, parseLayout, zoneAt,
} from 'lava89-tiles';
import { localPresentation, sharedLayout } from 'lava89-tiles/presentation';

const first = pane(['home', 'notes'], 'notes');
const layout = split('row', [first, pane(['inbox'])]);
const sizes = resizePair(layout.sizes, 0, 1, 300, 300, 60);
const changed: LayoutNode = resize(layout, layout, sizes);
const remote = parseLayout(JSON.parse(JSON.stringify(sharedLayout(changed))));
if (!remote || remote.type !== 'split' || remote.sizes[0] !== 0.6) throw Error('split weights');
const restored = localPresentation(remote, changed);
if (JSON.stringify(restored) !== JSON.stringify(changed)) throw Error('local presentation');
const zone: Zone = zoneAt({ left: 0, top: 0, width: 800, height: 600 }, 10, 250);
if (zone !== 'left') throw Error('drop zone');

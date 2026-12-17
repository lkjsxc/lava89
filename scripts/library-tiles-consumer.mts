import { type LayoutNode, pane, split, views } from 'lava89lib/tiles';
import { createClient } from 'lava89lib';

const layout: LayoutNode = split('row', [pane(['home']), pane(['inbox'])]);
if (views(layout).join(',') !== 'home,inbox') throw Error('Unexpected tiles layout');
if (typeof createClient !== 'function') throw Error('Missing client');
console.log('ok packed lava89lib/tiles and client imports');

# lava89-tiles

## Purpose

A dependency-free ESM library for tiled workspaces, with TypeScript declarations.
The application owns rendering, pointer handling, presets, storage and sync.
Creating a pane or split requires `crypto.randomUUID()`.

## Use

Install with `npm install lava89-tiles`. View IDs are strings chosen by your app.
Use one ID per tab. Edits return a new tree or the original tree on a no-op.

```ts
import { pane, split, resizePair, resize, parseLayout } from 'lava89-tiles';

const rendered = split('row', [pane(['home', 'inbox']), pane(['notes'])]);
const weights = resizePair(rendered.sizes, 0, 1, 400, 400, 80);
const next = resize(rendered, rendered, weights);
const restored = parseLayout(JSON.parse(JSON.stringify(next)));
```

- Build with `pane` and `split`. Query with `panes`, `views`, `paneOfView`,
  `beside` and `filled`. Empty layouts are `null`.
- Use `addView` for a fresh ID and `moveView` for an existing ID. A center
  drop accepts a strip index. `removeView` and `closePane` can empty a layout.
  `replaceView` expects a replacement ID unique outside the target pane.
- `front` reveals a view. `zoomPane` takes a pane ID and `'max'`, `'min'` or
  `undefined` to restore. `normalize` repairs ratios, selection and zoom.
- `resizePair` takes weights, two indices, their measured pixel sizes and
  a signed pixel delta. Pass the current root and the rendered split object
  to `resize`. A stale split cannot overwrite a newer layout.
- `zoneAt`, `previewRect`, `insertAt` and `insertAtColumn` take plain rectangles.
- `parseLayout` takes decoded JSON. `inspectLayout` also reports duplicate
  view IDs. `retainViews` takes a set or an object with a `has` method.
- `mergeLayouts(base, mine, theirs)` joins two trees edited apart. `mine`
  keeps its shape and wins where both changed the same tab or weights.

`lava89-tiles/presentation` exports `sharedLayout` and `localPresentation`
for separating shared structure from local selection, zoom and split ratios.

## Development

From the lava89 repository root, run `pnpm --dir tiles build` for `tiles/dist/`.
The workspace uses TypeScript source directly. Run `pnpm --dir tiles test`
to type-check, run the model tests, build, pack and install the archive offline
in a temporary project. The consumer compiles and runs both entry points,
and checks LICENSE and NOTICE. The tested archive stays in `tiles/dist/`.

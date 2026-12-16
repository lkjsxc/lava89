# lava89-tiles

This private workspace package exports TypeScript source. It has no runtime
dependencies. Creating a pane or split uses `crypto.randomUUID()`.

Import the layout tree, edits, parser, pair resizing and drop geometry from
`lava89-tiles`. Pass the rendered split itself to `resize` so that a stale
gesture cannot overwrite a newer layout. Geometry accepts plain rectangles.
`lava89-tiles/presentation` exports `sharedLayout` and `localPresentation`
for separating shared structure from local selection, zoom and split ratios.

The application owns rendering, gesture handling, presets, storage and sync.
Run `pnpm --dir tiles test` from the repository root to check types, run the
model tests and verify that the package includes LICENSE and NOTICE.

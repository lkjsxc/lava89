# Crates

## Purpose

Rust crates of lava89. The root Cargo.toml is a virtual workspace; web/ owns
the only interface. The Worker has no DOM or UI framework dependency.

## Table of Contents

- [lava89-nips/](lava89-nips/): independent Nostr codecs, cryptography, and policy.
- [lava89-protocol/](lava89-protocol/): Nostr protocol kernel.
- [lava89-core/](lava89-core/): layout, workspace, store, planner, scoring, timelines.
- [lava89-engine-worker/](lava89-engine-worker/): browser Worker and effects.
- [lava89-host/](lava89-host/): experimental native static server; product preview uses web/scripts/.
- [lava89-xtask/](lava89-xtask/): repository checks and quiet gates.

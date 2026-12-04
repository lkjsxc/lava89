# Napplet tab stability

## Purpose

Record the additions to the Napplet Worker contract for discovery and launch.

## Contents

- [Messages](#messages)

## Messages

- `napplet.manifests {events}` imports up to eight signed public manifests through the normal local event store without a relay receipt.
- `napplet.artifact.progress {req,host}` names the host of the active artifact attempt for the open status.

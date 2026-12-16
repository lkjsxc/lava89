# Workflows

## Purpose

This directory contains GitHub Actions workflows for repository checks.

## Table of Contents

- `ci.yml`: builds the Docker `verify` image and runs the full quiet gate in it.
- `lava89-tiles-publish.yml` publishes the [tested tiles archive](#tiles-release) on manual dispatch from main.
- `native-release.yml` builds the native installers and publishes a GitHub
  Release from the annotated installer tag. The
  [release train](../../docs/engine-shipping.md) creates that tag after the live
  website passes verification. Read [native distribution](../../docs/native.md)
  for the supported installer formats and architectures.

Keep workflow commands aligned with [docs/verification.md](../../docs/verification.md).

## Tiles release

Run `pnpm --dir tiles test` from a clean train release and record
`sha256sum tiles/dist/lava89-tiles-*.tgz`. The archive contains ESM,
declarations, LICENSE and NOTICE. The workspace itself stays private.

For the registered npm package, configure GitHub Actions trusted publishing for
`lkjsxc/lava89`, workflow `lava89-tiles-publish.yml`, environment `npm-publish`.
Restrict the GitHub environment to reviewed releases from main. Dispatch on main
with the exact version and tested SHA-256. The build repeats the offline
consumer check, then uploads the matching archive. Only the publish job can
request an OIDC token. It downloads that artifact by ID and checks the digest
before publishing. The read-only job checks the npm latest tag, bytes, hashes
and signed provenance against the workflow and source commit.

After an uncertain result, check the original run and verify the same archive
with Node 24.24.0 and its bundled npm 11.21.3 before retrying any write.

```sh
node tiles/verify-release.mjs "$version" "$sha256" "$workflow_commit"
```

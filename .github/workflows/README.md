# Workflows

## Purpose

This directory contains GitHub Actions workflows for repository checks.

## Table of Contents

- `ci.yml`: builds the Docker `verify` image and runs the full quiet gate in it.
- `native-release.yml` builds the native installers and publishes a GitHub
  Release from the annotated installer tag. The
  [release train](../../docs/engine-shipping.md) creates that tag after the live
  website passes verification. Read [native distribution](../../docs/native.md)
  for the supported installer formats and architectures.

Keep workflow commands aligned with [docs/verification.md](../../docs/verification.md).

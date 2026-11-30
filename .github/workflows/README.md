# Workflows

## Purpose

This directory contains GitHub Actions workflows for repository checks.

## Table of Contents

- `ci.yml`: builds the Docker `verify` image and runs the full quiet gate in it.
- `native-release.yml` builds the native installers and publishes a GitHub
  Release from a version tag. See [native distribution](../../docs/native.md).

Keep workflow commands aligned with [docs/verification.md](../../docs/verification.md).

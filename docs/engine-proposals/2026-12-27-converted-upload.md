# Hash of a converted upload (2026-12-27)

## Purpose

Let a post's picture be deleted from a NIP-96 server that converted it.

## Additions

- `Uploaded.ox` is the hash of the file as sent. It is present only when the server kept a different file, and becomes `ox` in imeta.

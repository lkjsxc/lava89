# Signed layout proposals

## Purpose

Save the signed revision before a relay can accept it.

- `sync.proposed` carries `req`, `at` and `id` to the initiating port before sending, without implying acceptance.
- `sync.persisted` confirms the `req` and signed `id` were journaled through `saved` before relay dispatch.

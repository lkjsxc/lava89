# Login and Welcome tab links

## Purpose

The owner asked (Post 258418, 2026-12-14) for lava89 tabs to open straight from the documentation. The app's
Documentation opens them itself; the public pages link to each tab's `/t/<kind>` address, which the Worker checks.

## Addition

- `link.check` with route `t` accepts `/t/login` and `/t/welcome` as own tabs, like `/t/account` and `/t/docs`:
  no sender state is carried (`tab_links.rs`, `own`; `tab_links_test.rs`, `own_views_never_accept_sender_state`).

No message, field or stored record changes. The interface lists the same kinds in `shared/tab-link.ts`.

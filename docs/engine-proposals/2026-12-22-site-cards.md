# Site cards

## Purpose
Additive `ExternalPostProvider` values `niconico` and `vimeo`; `bluesky` is now produced (owner Post 346460).

- `lava89-protocol` `site_links.rs` names one niconico or Vimeo video or one Bluesky post from a link.
- The card is `loading` until the preview host answers, then `ready`, `restricted` or `unavailable`.
- A host answer without `post` for a provider link leaves the plain link: the host does not know the provider.

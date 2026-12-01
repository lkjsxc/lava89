# Optional Blossom artifact host

## Purpose

The separate lkjstr-blossom Rust binary binds loopback, with an independent
persistent state directory. Deploy it behind HTTPS at blossom.lkjsxc.com,
never on the app origin. GET and HEAD /<sha256>[.ext] return immutable HTML
with CORS *, nosniff and a CSP sandbox that does not allow scripts or
same-origin execution. The trusted napplet runtime still verifies bytes and
runs them inside its own sandbox. The catalog at / contains no script.

PUT /upload and HEAD /upload require a valid kind 24242 upload authorization
scoped to one hash, from the owner or napplet publisher. HEAD checks
X-SHA-256, X-Content-Type and X-Content-Length. Only nonempty UTF-8 text/html
up to 2 MiB is accepted; no media or executable MIME types are needed.
Storage is content-addressed and atomically published, with at most 1024
blobs and 256 MiB total. It is independent of static deploys and rollbacks.
No public list/delete or mirror API is enabled. GitOps owns the route,
service unit, artifact deployment and backup.

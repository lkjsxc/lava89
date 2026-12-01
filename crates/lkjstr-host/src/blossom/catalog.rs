use super::{Failure, Store, UNAVAILABLE};
use axum::{
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};

const KNOWN: &[(&str, &str, &str)] = &[
    (
        "1447e87e94a8d2777749b6b97292422daea409e55f9ff3dac53c981a745ef4fc",
        "Lava lamp",
        "naddr1qqykcctkvykkcctdwqpzpgkx2w2y58g8awckra5sc9rr7ds9l03f7d2twqj2j0gxmpnutwuyqvzqqqyf8y5pgdsx",
    ),
    (
        "5e04c15409607ee6f7cb01844989071a85ae43faf24045c5ea859bac7d472824",
        "Rain pond",
        "naddr1qqyhyctfdckhqmmwvspzpgkx2w2y58g8awckra5sc9rr7ds9l03f7d2twqj2j0gxmpnutwuyqvzqqqyf8yv0z5ey",
    ),
    (
        "345ad24208e4c8d7ea2422e2334a2815d43e26ff622594cabbc869dd0ae40079",
        "Aurora",
        "naddr1qqrxzatjdaexzq3q5tr989z2r5r7hvtp76gvz33lxczlhc5lx49hqf9f85rdse79hwzqxpqqqzynjmn3xj2",
    ),
    (
        "247b2fd61e912433bfbe6f2e2819159261edad9460761a596e309a5b2948dd26",
        "Firefly garden",
        "naddr1qq8xv6tjv4nxc7fdvashyer9dcpzpgkx2w2y58g8awckra5sc9rr7ds9l03f7d2twqj2j0gxmpnutwuyqvzqqqyf8yg4sv22",
    ),
];
const PAGE_CSP: &str = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const PAGE: &str = r#"<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Blossom</title><style>
*{box-sizing:border-box}body{margin:0;background:#241c1b;color:#f1dfd0;font:16px/1.6 system-ui,sans-serif}main{max-width:750px;margin:0 auto;padding:64px 24px}h1{margin:0;font-size:36px;letter-spacing:-1.5px;font-weight:600}p{color:#c9aca0;margin:6px 0 32px}ol{list-style:none;padding:0;margin:0;border-top:1px solid #58403b}li{padding:20px 0;border-bottom:1px solid #58403b;display:grid;gap:5px}strong{font-weight:600;font-size:18px}code{font-size:12px;overflow-wrap:anywhere;color:#c9aca0}a{color:#f6b290;text-decoration:none;width:fit-content}a:hover{text-decoration:underline}small{color:#c9aca0}</style></head><body><main><h1>Blossom</h1><p>Napplet artifacts</p><ol>"#;

pub fn page(store: &Store) -> Result<Response, Failure> {
    let hashes = store.hashes().map_err(|_| UNAVAILABLE)?;
    let mut html = PAGE.to_owned();
    if hashes.is_empty() {
        html.push_str("<li>No stored napplets yet.</li>");
    }
    for hash in hashes {
        if let Some((_, title, reference)) = KNOWN.iter().find(|entry| entry.0 == hash) {
            html.push_str(&format!("<li><strong>{title}</strong><code>{hash}</code><a href=\"https://lava89.lkjsxc.com/open/{reference}\">Open in lkjstr</a></li>"));
        } else {
            let title = "Unregistered napplet";
            html.push_str(&format!("<li><strong>{title}</strong><code>{hash}</code><small>No published manifest registered.</small></li>"));
        }
    }
    html.push_str("</ol></main></body></html>");
    Ok((
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, "text/html; charset=utf-8"),
            (header::CONTENT_SECURITY_POLICY, PAGE_CSP),
        ],
        html,
    )
        .into_response())
}

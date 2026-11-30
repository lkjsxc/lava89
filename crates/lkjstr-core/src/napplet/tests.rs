use super::*;
use lkjstr_protocol::{EventTemplate, NostrTag, finalize_event, parse_secret_key_hex};

fn signed(kind: u64, tags: Vec<NostrTag>) -> Result<NostrEvent, String> {
    let fixture = parse_secret_key_hex(&"01".repeat(32)).ok_or("invalid test key")?;
    let unsigned = EventTemplate {
        kind,
        tags,
        pubkey: None,
        created_at: 1_800_000_000,
        content: "Fixture <b>description</b>".to_owned(),
    };
    finalize_event(&unsigned, &fixture).map_err(|fault| format!("{fault:?}"))
}

fn tag(key: &str, value: &str) -> NostrTag {
    vec![key.to_owned(), value.to_owned()]
}

#[test]
fn admits_each_manifest_kind_and_verifies_exact_artifact_bytes() -> Result<(), String> {
    let html = b"<!doctype html><p>Fixture";
    let hash = format!("{:x}", Sha256::digest(html));
    for kind in MANIFEST_KINDS {
        let mut tags = vec![tag("x", &hash), tag("R", "theme")];
        if kind == 35129 {
            tags.push(tag("d", "clock"));
        }
        let manifest =
            Manifest::verify(&signed(kind, tags)?).map_err(|fault| format!("{fault:?}"))?;
        assert_eq!(manifest.required, ["theme"]);
        assert_eq!(manifest.description, "Fixture <b>description</b>");
        assert_eq!(
            manifest.verify_artifact(html.to_vec()).as_deref(),
            Ok("<!doctype html><p>Fixture")
        );
        assert_eq!(
            manifest.verify_artifact(b"different".to_vec()),
            Err(Fault::ArtifactHash)
        );
        assert_eq!(
            manifest.verify_artifact(vec![b' '; MAX_ARTIFACT_BYTES + 1]),
            Err(Fault::ArtifactSize)
        );
    }
    Ok(())
}

#[test]
fn refuses_wrong_signature_and_manifest_cardinality() -> Result<(), String> {
    let hash = "a".repeat(64);
    let mut event = signed(15129, vec![tag("x", &hash)])?;
    event.sig = "0".repeat(128);
    assert_eq!(Manifest::verify(&event), Err(Fault::Signature));
    for (kind, tags) in [
        (15129, vec![tag("x", &hash), vec!["x".into()]]),
        (15129, vec![tag("x", &hash), tag("d", "unexpected")]),
        (35129, vec![tag("x", &hash)]),
        (
            35129,
            vec![tag("x", &hash), tag("d", "one"), tag("d", "two")],
        ),
        (35129, vec![tag("x", &hash.to_uppercase()), tag("d", "one")]),
        (1, vec![tag("x", &hash)]),
    ] {
        assert_eq!(Manifest::verify(&signed(kind, tags)?), Err(Fault::Manifest));
    }
    Ok(())
}

#[test]
fn blossom_urls_use_public_origins_in_manifest_then_configured_order() -> Result<(), String> {
    let hash = "a".repeat(64);
    let event = signed(
        15129,
        vec![
            tag("x", &hash),
            tag("server", "https://hint.example.org/"),
            tag("server", "https://unconfigured.example.org"),
            tag("server", "https://malicious.local"),
            tag("server", "https://127.0.0.1"),
            tag("server", "https://hint.example.org/query?ignored"),
        ],
    )?;
    let manifest = Manifest::verify(&event).map_err(|fault| format!("{fault:?}"))?;
    let configured = vec![
        "https://hint.example.org".into(),
        "https://fallback.example.org".into(),
    ];
    assert_eq!(
        manifest.blossom_sources(&configured),
        [
            BlossomSource {
                url: format!("https://hint.example.org/{hash}"),
                redirects: true
            },
            BlossomSource {
                url: format!("https://unconfigured.example.org/{hash}"),
                redirects: false
            },
            BlossomSource {
                url: format!("https://fallback.example.org/{hash}"),
                redirects: true
            },
        ]
    );
    assert!(manifest.accepts_redirect(&format!("https://cdn.example.org/uploads/{hash}.html")));
    assert!(!manifest.accepts_redirect(&format!("http://cdn.example.org/{hash}")));
    assert!(!manifest.accepts_redirect(&format!("https://127.0.0.1/{hash}")));
    assert!(!manifest.accepts_redirect(&format!("https://cdn.example.org/other.html?x={hash}")));
    Ok(())
}

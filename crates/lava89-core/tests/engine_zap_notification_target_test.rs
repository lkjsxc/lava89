//! A zap notification names what was zapped through the shared exact-context path (owner Post 352180): an article
//! or other public event is drawn from the store like any other reference, and a profile zap names no event.
#![allow(clippy::unwrap_used)]
#[path = "engine_zaps/common/mod.rs"]
mod common;
use common::*;
use lava89_core::engine::{
    Engine, protocol as p,
    wire::{Input, Session},
    zaps::*,
};
use serde_json::{Value, json};

/// The shared fixture receipt with its own preimage, so each receipt is a separate payment.
fn paid(prepared: &PreparedRequest, preimage: u8, at: u64) -> lava89_protocol::NostrEvent {
    let signed = signed(prepared);
    let description = signed.to_json().unwrap();
    let amount = format!("lnbc{}p", prepared.amount_msat * 10);
    let invoice = invoices::invoice_at_with_preimage(&description, &amount, 1, [preimage; 32]);
    let mut tags = vec![
        tag(&["p", &prepared.provider.binding.recipient]),
        tag(&["P", &key(1).public_key()]),
        tag(&["bolt11", &invoice]),
        tag(&["description", &description]),
        tag(&["preimage", &lava89_nips::hex(&[preimage; 32])]),
    ];
    tags.extend(
        signed
            .data
            .tags
            .iter()
            .filter(|t| matches!(t[0].as_str(), "e" | "a"))
            .cloned(),
    );
    event(4, 9735, tags, "", at)
}

fn rows(targets: &[Target], store: lava89_core::store::Store, providers: Providers) -> Vec<Value> {
    let mut store = store;
    let ids: Vec<_> = targets
        .iter()
        .enumerate()
        .map(|(i, target)| {
            // One payment is counted once: each receipt pays its own invoice.
            let mut plan = invoice_plan(
                &store,
                &providers,
                &InvoiceInput {
                    target: target.clone(),
                    amount_msat: 21_000 * (i as u64 + 1),
                    comment: String::new(),
                    recipient: None,
                },
                &key(1).public_key(),
                &["wss://relay.test".into()],
                100,
            )
            .unwrap();
            let raw = paid(&plan.remove(0), i as u8 + 10, 110 + i as u64);
            let id = raw.id.clone();
            store.insert(raw, None);
            id
        })
        .collect();
    listed(&ids, store, providers)
}

/// The zap rows Notifications draws for these receipts.
fn listed(ids: &[String], store: lava89_core::store::Store, providers: Providers) -> Vec<Value> {
    let mut receipts = Receipts::default();
    receipts.sync(&store, &providers, ids, 120).unwrap();
    while receipts.pending() > 0 {
        receipts.advance(&store, &providers, 120, 4);
    }
    let mut engine = Engine::new();
    engine.store = store;
    engine.zaps.providers = providers;
    engine.zaps.receipts = receipts;
    engine.network.now = 120_000;
    let mut session = Session::default();
    let query = json!({"source":"notifications","account":key(2).public_key()});
    session
        .input(
            serde_json::from_value::<Input>(json!({"t":"open","sub":"n","query":query})).unwrap(),
            &engine,
        )
        .unwrap();
    let out = session.output(
        p::Output::Rows {
            sub: "n".into(),
            items: vec![],
            at_top: true,
            at_bottom: false,
        },
        &engine,
    );
    out.into_iter()
        .map(|m| serde_json::to_value(m).unwrap())
        .flat_map(|m| m["rows"].as_array().cloned().unwrap_or_default())
        .filter(|row| row["type"] == "zap")
        .collect()
}

#[test]
fn an_article_zap_shows_the_article_and_a_profile_zap_names_no_event() {
    let (mut store, providers, note) = setup();
    let article = event(
        2,
        30023,
        vec![tag(&["d", "post"]), tag(&["title", "Fast timelines"])],
        "# Fast timelines\n\nbody",
        5,
    );
    let article_target = Target::Event {
        id: article.id.clone(),
    };
    store.insert(article.clone(), None);
    let profile = Target::Profile {
        pubkey: key(2).public_key(),
    };
    let rows = rows(&[note.clone(), article_target, profile], store, providers);
    assert_eq!(rows.len(), 3, "{rows:#?}");
    let by_target = |k: &str, id: &str| {
        rows.iter()
            .find(|row| {
                row["zapReceipt"]["target"]["k"] == k
                    && (id.is_empty() || row["zapReceipt"]["target"]["id"] == id)
            })
            .unwrap()
    };
    let Target::Event { id: note_id } = &note else {
        unreachable!()
    };
    let on_note = by_target("event", note_id);
    assert_eq!(on_note["sourceId"], json!(note_id));
    assert_eq!(on_note["source"]["id"], json!(note_id));
    let on_article = by_target("event", &article.id);
    assert_eq!(on_article["sourceId"], json!(article.id));
    let link = &on_article["eventContext"][0];
    assert_eq!(link["relation"], "zap", "{on_article:#}");
    assert_eq!(link["state"], "ok");
    assert_eq!(link["note"]["article"]["title"], "Fast timelines");
    // The zapped event is drawn in full, as the note zap is, with its own counters.
    assert_eq!(on_article["source"]["id"], json!(article.id));
    assert_eq!(on_article["source"]["article"]["title"], "Fast timelines");
    assert_eq!(on_note["source"]["counts"]["zaps"], 21);
    assert_eq!(on_article["source"]["counts"]["zaps"], 42);
    let on_profile = by_target("profile", "");
    assert!(on_profile.get("sourceId").is_none());
    assert!(on_profile.get("eventContext").is_none());
    assert!(on_profile.get("source").is_none());
}

/// Owner Post 422653: a zap whose post is not here, or that names it by address alone, was not listed at all.
#[test]
fn a_zap_is_listed_with_its_link_whatever_it_names_and_wherever_that_is() {
    let (mut store, providers, note) = setup();
    let article = event(
        2,
        30023,
        vec![tag(&["d", "post"]), tag(&["title", "Fast timelines"])],
        "body",
        5,
    );
    store.insert(article.clone(), None);
    let author = key(2).public_key();
    let gone = "11".repeat(32);
    let stream = format!("30311:{author}:live");
    let cases = [
        ("e", gone.clone(), gone, "loading"),
        ("a", stream.clone(), stream, "loading"),
        ("a", format!("30023:{author}:post"), article.id, "ok"),
    ];
    let ids: Vec<_> = cases
        .iter()
        .enumerate()
        .map(|(i, (name, value, ..))| {
            let mut request = prepared(&store, &providers, &note, 100);
            let tags = &mut request.event.tags;
            tags.retain(|t| !matches!(t[0].as_str(), "e" | "a" | "k"));
            tags.push(tag(&[name, value]));
            let raw = paid(&request, i as u8 + 40, 110 + i as u64);
            let id = raw.id.clone();
            store.insert(raw, None);
            id
        })
        .collect();
    let rows = listed(&ids, store, providers);
    assert_eq!(rows.len(), cases.len(), "{rows:#?}");
    for (id, (_, _, shown, state)) in ids.iter().zip(&cases) {
        let row = rows.iter().find(|row| row["key"] == json!(id)).unwrap();
        assert_eq!(row["sourceId"], json!(shown));
        let link = &row["eventContext"][0];
        assert_eq!(link["relation"], "zap", "{row:#}");
        assert_eq!(
            (&link["id"], &link["state"]),
            (&json!(shown), &json!(state))
        );
    }
}

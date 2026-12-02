//! Additive act display models; no counts ever move from an act to its note.
use crate::engine::{Engine, acts, query, rows};
use lava89_protocol::NostrEvent;
use serde_json::{Value, json};

fn act_ref(engine: &Engine, event: &NostrEvent) -> Option<Value> {
    let kind = match event.kind {
        7 => "reaction",
        6 | 16 => "repost",
        _ => return None,
    };
    let mut value = json!({"type":kind,"actor":super::note::author(&rows::author(&engine.store,&event.pubkey))});
    if event.kind == 7 {
        value["emoji"] = super::emoji::reaction(&engine.store, event);
    }
    Some(value)
}
fn lookup_state(engine: &Engine, id: &str) -> &'static str {
    if !engine.queue.is_empty() || engine.network.verifying {
        return "loading";
    }
    let requests: Vec<_> = engine
        .network
        .requests
        .values()
        .filter(|request| {
            request
                .filter
                .ids
                .as_ref()
                .is_some_and(|ids| ids.iter().any(|key| key == id))
        })
        .collect();
    if requests.is_empty()
        || requests
            .iter()
            .any(|request| !request.complete && !request.eose)
    {
        return "loading";
    }
    if requests.iter().all(|request| {
        request.asked
            && request.eose
            && request.received.len() < request.page_limit
            && !request.received.contains(id)
    }) {
        "missing"
    } else {
        "failed"
    }
}
pub(super) fn target(row: &mut Value, engine: &Engine, id: &str, account: Option<&str>) {
    let chain = acts::from_target(&engine.store, id);
    let context = chain
        .first
        .as_ref()
        .and_then(|first| act_ref(engine, first));
    let trusted = chain.trusted(engine);
    if let Some(note) = chain
        .note
        .as_ref()
        .filter(|note| trusted && !super::visibility::nested_hidden(engine, account, note))
    {
        let content = super::note::excerpt_content(note);
        let excerpt = content
            .unwrap_or_default()
            .chars()
            .take(160)
            .collect::<String>();
        let media = content.map_or(0, |_| {
            lava89_protocol::embedded_media_attachments(note).len()
        });
        let mut value = json!({"id":note.id,"excerpt":excerpt,"media":media});
        if let Some(context) = context {
            value["act"] = context;
        }
        row["target"] = value;
        if row["kind"] == "notification" && row["note"].is_null() {
            if let Some(source) = super::activity_rows::full_note(engine, &note.id, account) {
                row["source"] = source;
            }
        }
        if let Some(object) = row.as_object_mut() {
            object.remove("pendingAct");
        }
    } else if let Some(context) = context {
        if let Some(object) = row.as_object_mut() {
            object.remove("target");
        }
        let state = if trusted {
            chain
                .missing
                .as_deref()
                .map(|id| lookup_state(engine, id))
                .unwrap_or("failed")
        } else {
            "failed"
        };
        row["pendingAct"] = json!({"act":context,"state":state});
    } else if let Some(object) = row.as_object_mut() {
        object.remove("target");
        object.remove("pendingAct");
    }
}
/// EOSE/refusal can settle a chain without any newly admitted event.
pub(super) fn settle(row: &mut Value, engine: &Engine, account: Option<&str>) {
    if row["kind"] != "notification" {
        return;
    }
    if let Some(id) = row["reference"]["id"].as_str().map(str::to_owned) {
        let mut reference = json!({"id":id});
        if let Some(note) = super::activity_rows::full_note(engine, &id, account) {
            reference["note"] = note;
        }
        row["reference"] = reference;
    }
    let id = row["key"].as_str().and_then(|key| {
        if key.starts_with("notification:") {
            key.split(':')
                .nth(2)
                .filter(|id| lava89_protocol::is_event_id(id))
                .map(str::to_owned)
        } else {
            engine.store.get(key).and_then(|event| acts::target(&event))
        }
    });
    if let Some(id) = id {
        target(row, engine, &id, account);
        if row["note"].is_null() {
            if let Some(note_id) = row["target"]["id"].as_str().map(str::to_owned)
                && let Some(note) = super::activity_rows::full_note(engine, &note_id, account)
            {
                row["source"] = note;
            } else if let Some(fields) = row.as_object_mut() {
                fields.remove("source");
            }
        }
    }
}
pub(super) fn profile(
    session: &super::Session,
    sub: &str,
    query: &super::Query,
    engine: &Engine,
) -> Vec<Value> {
    let Some(converted) = query.convert() else {
        return vec![];
    };
    let candidates = query::select(&engine.store, &converted, false)
        .into_iter()
        .filter(|event| {
            let chain = acts::resolve(&engine.store, event);
            chain.trusted(engine) && chain.note.is_some()
        })
        .collect();
    acts::representatives(&engine.store, candidates).into_iter().filter_map(|event| {
        let chain = acts::resolve(&engine.store,&event);
        let note = chain.note.as_ref()?;
        let extra = crate::engine::visibility::reason(&engine.store, &converted, &event, &engine.private_lists);
        let mut value = session.project_event(sub, engine, &converted, note, extra);
        value["at"] = json!(event.created_at.saturating_mul(1000));
        if let Some(at) = engine.store.expires_at(&event.id) {
            let at = at.saturating_mul(1000).min(value["expiresAt"].as_u64().unwrap_or(u64::MAX));
            value["expiresAt"] = json!(at);
        }
        if value["hidden"].is_object() { return Some(value); }
        if let Some(own) = act_ref(engine,&event) { value["act"] = own; }
        if let Some(context) = chain.first.as_ref().and_then(|first| act_ref(engine,first)) {
            value["actOn"] = context;
        }
        if matches!(event.kind,6 | 16) {
            value["repostedBy"] = json!({"actors":[super::note::author(&rows::author(&engine.store,&event.pubkey))],
                "others":0,"at":event.created_at.saturating_mul(1000)});
        }
        super::quote_state::settle(&mut value, engine, query.account.as_deref());
        Some(value)
    }).collect()
}

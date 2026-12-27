//! A tree of exact event identities; nested note bodies are shallow and only
//! admitted through the same visibility checks as reply parents.
use crate::engine::{Engine, event_context as model, protocol::Query, rows};
use serde_json::{Value, json};
use std::collections::BTreeSet;

struct Resolve<'a> {
    engine: &'a Engine,
    account: Option<&'a str>,
    scope: Option<&'a Query>,
    left: usize,
    path: BTreeSet<String>,
}
impl Resolve<'_> {
    fn link(&mut self, relation: &str, id: &str, depth: usize) -> Value {
        if self.path.contains(id) {
            return json!({"id":id,"relation":relation,"state":"cycle"});
        }
        if depth == 0 || self.left == 0 {
            return json!({"id":id,"relation":relation,"state":"cut"});
        }
        self.left -= 1;
        let mut link =
            super::reply_parent::project(self.engine, id, self.account, self.scope, false);
        link["relation"] = json!(relation);
        if let Some(fields) = link.as_object_mut() {
            fields.remove("author");
            fields.remove("excerpt");
        }
        if link["state"] == "ok"
            && let Some(event) = self.engine.store.get(id)
        {
            let row = match self.scope {
                Some(q) => rows::row_with_query(
                    &self.engine.store,
                    &event,
                    q,
                    2,
                    &self.engine.private_lists,
                ),
                None => rows::row_with_lists(
                    &self.engine.store,
                    &event,
                    self.account,
                    2,
                    &self.engine.private_lists,
                ),
            };
            let mut note = super::note::note(&row, &self.engine.store, self.account);
            // These legacy projections would repeat or bypass the bounded tree.
            note["quotes"] = json!([]);
            if let Some(fields) = note.as_object_mut() {
                fields.remove("replyTo");
                fields.remove("repostedBy");
            }
            self.path.insert(id.to_owned());
            self.attach(&mut note, depth - 1);
            self.path.remove(id);
            link["note"] = note;
        }
        link
    }

    fn attach(&mut self, row: &mut Value, depth: usize) {
        if row["hidden"].is_object() {
            return;
        }
        let Some(event) = row["id"].as_str().and_then(|id| self.engine.store.get(id)) else {
            return;
        };
        if let Some(act) = super::acts::any_ref(self.engine, &event, self.account) {
            // A receipt's own author is a wallet server; its reader sees the zapper.
            if event.kind == 9735 {
                row["author"] = act["actor"].clone();
            }
            row["selfAct"] = act;
        }
        let links: Vec<_> = model::edges(&self.engine.store, &event)
            .into_iter()
            .map(|(relation, id)| self.link(relation, &id, depth))
            .collect();
        if !links.is_empty() {
            row["eventContext"] = json!(links);
        } else if let Some(fields) = row.as_object_mut() {
            fields.remove("eventContext");
        }
    }
}

pub(super) fn attach(
    row: &mut Value,
    engine: &Engine,
    account: Option<&str>,
    scope: Option<&Query>,
    depth: usize,
) {
    let Some(id) = row["id"].as_str().map(str::to_owned) else {
        return;
    };
    Resolve {
        engine,
        account,
        scope,
        left: model::NODES,
        path: BTreeSet::from([id]),
    }
    .attach(row, depth);
}

/// A listed zap (the Zaps tab, a profile's Zaps) names what it was for with the exact link its notification has. A zap
/// of a person has none.
pub(super) fn zapped(row: &mut Value, engine: &Engine, account: Option<&str>, scope: &Query) {
    let id = row["key"]
        .as_str()
        .filter(|_| row["kind"] == "zap" || row["type"] == "zap")
        .and_then(|key| engine.zaps.receipts.shown(&engine.store, key))
        .and_then(|zap| zap.receipt.target.reference(&engine.store));
    let Some(id) = id else {
        return;
    };
    let mut resolver = Resolve {
        engine,
        account,
        scope: Some(scope),
        left: model::NODES,
        path: BTreeSet::new(),
    };
    row["eventContext"] = json!([resolver.link("zap", &id, model::NOTIFICATION_DEPTH)]);
}

pub(super) fn settle(
    row: &mut Value,
    engine: &Engine,
    account: Option<&str>,
    scope: Option<&Query>,
    depth: usize,
) {
    if row["kind"] == "note" {
        attach(row, engine, account, scope, depth);
        // Profile activity retains its terminal-note key/order for compatibility.
        // Its separate tree is rooted at the selected act, not that terminal.
        if row["act"]["id"].is_string() && row["actOn"].is_object() {
            let mut root = json!({"id":row["act"]["id"]});
            attach(&mut root, engine, account, scope, depth);
            row["eventContextRoot"] = root["id"].clone();
            row["eventContext"] = root["eventContext"].clone();
        }
    } else if row["kind"] == "notification" {
        if row["note"].is_object() {
            attach(
                &mut row["note"],
                engine,
                account,
                scope,
                model::NOTIFICATION_DEPTH,
            );
            row["source"] = row["note"].clone();
        } else if let Some(id) = row["sourceId"].as_str().map(str::to_owned)
            && (row["acts"].is_array() || row["type"] == "zap")
        {
            // A grouped act's direct target is the source, never its terminal note. A zap's
            // target can be any zappable public event (an article, say), not only a note.
            let mut resolver = Resolve {
                engine,
                account,
                scope,
                left: model::NODES,
                path: BTreeSet::new(),
            };
            let relation = match row["type"].as_str() {
                Some("reaction") => "reaction",
                Some("zap") => "zap",
                _ => "repost",
            };
            let link = resolver.link(relation, &id, model::NOTIFICATION_DEPTH);
            if link["state"] == "ok" && row["type"] == "zap" {
                // The zapped event is the row's own subject, drawn in full with its own counters
                // and zap total; the shallow link note only carries the exact identity and state.
                if row["source"].is_null()
                    && let Some(source) = super::activity_rows::full_note(engine, &id, account)
                {
                    row["source"] = source;
                }
            } else if link["state"] == "ok" {
                // A direct note with its own quote already has the ordinary resolved
                // projection from acts::target. Do not spend its quote depth on the
                // enclosing notification. Act-on-act targets still use the exact tree.
                let keep_quote = row["source"]["id"] == id
                    && row["target"]["id"] == id
                    && row["source"]["quotes"]
                        .as_array()
                        .is_some_and(|quotes| quotes.iter().any(|q| q["address"].is_null()));
                if !keep_quote {
                    row["source"] = link["note"].clone();
                }
            } else if let Some(fields) = row.as_object_mut() {
                fields.remove("source");
                fields.remove("target");
                fields.remove("pendingAct");
            }
            row["eventContext"] = json!([link]);
        }
    }
}

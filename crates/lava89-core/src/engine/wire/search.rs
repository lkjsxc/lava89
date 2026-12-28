//! Search people are a bounded header; native windows and patch indexes stay note-only.
use super::{Output, Session, output_diff::diff};
use crate::engine::{Engine, protocol as p, rows, search_terms};
#[path = "../search_people.rs"]
mod policy;
use serde_json::{Value, json};
#[derive(Default)]
pub(super) struct Cached {
    top: bool,
    generation: Option<(u64, u64)>,
    people: Vec<Value>, // At most six rows per admitted subscription (at most 128).
}
pub(super) struct Context {
    sub: String,
    previous: Vec<Value>,
}
fn header(row: &Value) -> bool {
    row["kind"] == "person"
        && row["key"]
            .as_str()
            .is_some_and(|key| key.starts_with("search-person:"))
}
impl Session {
    pub(super) fn search_before(&mut self, output: &p::Output) -> Option<Context> {
        let (sub, top) = match output {
            p::Output::Rows { sub, at_top, .. } => (sub, Some(*at_top)),
            p::Output::Fresh { sub, count, .. } => (sub, Some(*count == 0)),
            p::Output::Patch { sub, .. } => (sub, None),
            _ => return None,
        };
        if self.queries.get(sub).is_none_or(|q| q.source != "search") {
            return None;
        }
        let cache = self.searches.entry(sub.clone()).or_default();
        let previous = if cache.top {
            cache.people.clone()
        } else {
            vec![]
        };
        if let Some(top) = top {
            cache.top = top;
        }
        if let Some(rows) = self.delivered.get_mut(sub) {
            rows.retain(|row| !header(row));
        }
        Some(Context {
            sub: sub.clone(),
            previous,
        })
    }
    pub(super) fn search_after(
        &mut self,
        context: Context,
        output: &mut Vec<Output>,
        engine: &Engine,
    ) {
        let Context { sub, mut previous } = context;
        let Some(query) = self.queries.get(&sub) else {
            return;
        };
        let cache = self.searches.entry(sub.clone()).or_default();
        let generation = (
            engine.store.snapshot_revision(),
            engine.private_reads.revision,
        );
        if cache.top && cache.generation != Some(generation) {
            let text = search_terms::positive_text(&query.terms)
                .collect::<Vec<_>>()
                .join(" ");
            cache.people = policy::select(&engine.store,&engine.private_lists,
                query.account.as_deref(),query.text.as_deref().unwrap_or(&text))
                .into_iter().map(|person| {
                    let key = person.pubkey;
                    json!({"kind":"person","key":format!("search-person:{key}"),
                        "weight":person.weight,"author":super::note::author(&rows::author_for(&engine.store,&key,query.account.as_deref())),
                        "about":engine.store.profile(&key).map(|p|p.about.lines().next().unwrap_or("").chars().take(160).collect::<String>()).unwrap_or_default(),
                        "followed":person.followed,"followsYou":person.follows_you,"self":person.own})
                }).collect();
            cache.generation = Some(generation);
        }
        let prefix = if cache.top {
            cache.people.clone()
        } else {
            vec![]
        };
        let mut notes = self.delivered.remove(&sub).unwrap_or_default();
        let mut replaced = false;
        for message in output.iter_mut() {
            if let Output::Rows {
                sub: row_sub, rows, ..
            } = message
                && row_sub == &sub
            {
                let mut next = prefix.clone();
                next.append(rows);
                *rows = next;
                replaced = true;
            }
        }
        if !replaced {
            let mut next = prefix.clone();
            // One identical sentinel keeps new headers before notes, without diffing
            // or copying the entire retained note window for a directory change.
            if let Some(first) = notes.first() {
                let sentinel = json!({"key":first["key"]});
                previous.push(sentinel.clone());
                next.push(sentinel);
            }
            let ops = diff(&previous, &next);
            if !ops.is_empty() {
                output.push(Output::Patch {
                    sub: sub.clone(),
                    ops,
                });
            }
        }
        let mut delivered = prefix;
        delivered.append(&mut notes);
        self.delivered.insert(sub, delivered);
    }
    /// Leaving the header holds the first note boundary; an empty note span stays at top.
    pub(super) fn search_header_anchor(&self, sub: &str, key: &str) -> Option<Option<String>> {
        let cache = self.searches.get(sub)?;
        if !cache.top || !cache.people.iter().any(|row| row["key"] == key) {
            return None;
        }
        let delivered = self.delivered.get(sub)?;
        if !delivered.iter().any(|row| header(row) && row["key"] == key) {
            return None;
        }
        Some(
            delivered
                .iter()
                .find(|row| row["kind"] == "note")
                .and_then(|row| row["key"].as_str())
                .map(str::to_owned),
        )
    }
}

#[cfg(test)]
#[path = "../search_people_workload.rs"]
mod workload;

impl Session {
    pub(super) fn search_state(&self, sub: Option<&str>, out: &mut Vec<Output>, engine: &Engine) {
        let Some(sub) = sub else { return };
        let Some(q) = self.queries.get(sub).filter(|q| q.source == "search") else {
            return;
        };
        let account = q.account.as_deref();
        // Same bound as identity_wants. Only six faces per value cross the wire.
        let people: Vec<_> = search_terms::people(&q.terms)
            .take(120)
            .map(|(key, value)| {
                let ids = search_terms::resolve(&engine.store, account, value);
                let authors: Vec<_> = ids
                    .iter()
                    .take(6)
                    .map(|id| super::note::author(&rows::author_for(&engine.store, id, account)))
                    .collect();
                json!({"key":key, "value":value, "authors":authors, "count":ids.len()})
            })
            .collect();
        if people.is_empty() {
            return;
        }
        let matches = Value::Array(people);
        for message in out.iter_mut() {
            if let Output::State { sub: owner, state } = message
                && owner == sub
            {
                state["searchPeople"] = matches;
                return;
            }
        }
        if let Some(previous) = self
            .visibility_states
            .get(sub)
            .and_then(|cached| cached.state.as_ref())
            && previous["searchPeople"] != matches
        {
            let mut state = previous.clone();
            state["searchPeople"] = matches;
            out.push(Output::State {
                sub: sub.into(),
                state,
            });
        }
    }
}

#[cfg(test)]
#[test]
fn search_state_keeps_unresolved_values_and_exclusions() -> Result<(), serde_json::Error> {
    let engine = Engine::new();
    let mut session = Session::default();
    let account = "a".repeat(64);
    session.queries.insert(
        "s".into(),
        serde_json::from_value(json!({
            "source":"search","account":account,"terms":[
              {"key":"from","values":["absent"],"not":false},
              {"key":"to","values":["me"],"not":true}
            ]
        }))?,
    );
    let output = session.output(
        p::Output::Status {
            sub: "s".into(),
            state: "pending".into(),
            asked_relays: 0,
            answered_relays: 0,
        },
        &engine,
    );
    let people = output
        .iter()
        .find_map(|message| match message {
            Output::State { state, .. } => state.get("searchPeople"),
            _ => None,
        })
        .unwrap_or(&Value::Null);
    assert_eq!(
        people[0],
        json!({"key":"from","value":"absent","authors":[],"count":0})
    );
    assert_eq!(people[1]["key"], "to");
    assert_eq!(people[1]["value"], "me");
    assert_eq!(people[1]["authors"][0]["pubkey"], account);
    Ok(())
}

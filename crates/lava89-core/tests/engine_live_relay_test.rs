#![allow(clippy::unwrap_used, clippy::expect_used)]
//! Streams read from a relay: later chat and revisions reach an open view, and older chat pages in.
mod engine_live_support;
use engine_live_support::*;
use lava89_core::engine::{Engine, wire};
use lava89_protocol::{NostrEvent, NostrFilter, matches_filter, parse_filter_value};
use serde_json::{Value, json};
use std::collections::BTreeMap;

/// One relay that answers each REQ from `held` and sends new events to open subscriptions only.
struct Reader {
    e: Engine,
    s: wire::Session,
    now: u64,
    held: Vec<NostrEvent>,
    subs: BTreeMap<String, Vec<NostrFilter>>,
}
impl Reader {
    fn open(held: Vec<NostrEvent>, views: &[(&str, Value)]) -> Self {
        let mut r = Self {
            e: Engine::new(),
            s: wire::Session::default(),
            now: NOW,
            held,
            subs: BTreeMap::new(),
        };
        r.e.network
            .configure(vec![review::RELAY.into()], NOW - 1000);
        for (sub, query) in views {
            let open = json!({"t":"open","sub":sub,"query":query});
            review::accept(&mut r.s, &mut r.e, open, NOW);
            let top = json!({"t":"window","sub":sub,"anchor":"top","before":0,"after":100});
            review::accept(&mut r.s, &mut r.e, top, NOW);
        }
        r.e.network.connected(review::RELAY, NOW);
        r.run(100);
        r
    }
    fn give(&mut self, id: &str, ev: &NostrEvent) {
        let text = json!(["EVENT", id, ev]).to_string();
        if let Some(ev) = self.e.network.message(review::RELAY, &text, self.now) {
            self.e.enqueue(review::RELAY.into(), ev);
        }
    }
    fn run(&mut self, steps: u64) {
        for _ in 0..steps {
            self.now += 100;
            self.e.tick(self.now);
            let _ = review::output(&mut self.s, &mut self.e);
            for f in review::frames(&mut self.e) {
                let id = f[1].as_str().unwrap_or_default().to_owned();
                if f[0] == "CLOSE" {
                    self.subs.remove(&id);
                }
                if f[0] != "REQ" {
                    continue;
                }
                let filters: Vec<_> = f.as_array().unwrap()[2..]
                    .iter()
                    .map(|raw| parse_filter_value(raw).unwrap())
                    .collect();
                for filter in &filters {
                    let mut page = self.held.clone();
                    page.retain(|ev| matches_filter(ev, filter));
                    page.sort_by_key(|ev| std::cmp::Reverse(ev.created_at));
                    page.truncate(filter.limit.unwrap_or(500) as usize);
                    page.iter().for_each(|ev| self.give(&id, ev));
                }
                let end = json!(["EOSE", id]).to_string();
                self.e.network.message(review::RELAY, &end, self.now);
                self.subs.insert(id, filters);
            }
        }
    }
    fn publish(&mut self, ev: NostrEvent) {
        let open: Vec<_> = self
            .subs
            .iter()
            .filter(|(_, filters)| filters.iter().any(|f| matches_filter(&ev, f)))
            .map(|(id, _)| id.clone())
            .collect();
        open.iter().for_each(|id| self.give(id, &ev));
        self.held.push(ev);
    }
}

#[test]
fn open_streams_get_later_chat_and_the_ended_revision() {
    let (a, b) = (address(1, "a"), address(1, "b"));
    let held = vec![
        activity(1, "a", "live", SEC - 100, &[]),
        activity(1, "b", "live", SEC - 90, &[]),
        chat(3, &a, "first in a", SEC - 50),
        chat(3, &b, "first in b", SEC - 40),
    ];
    let stream = |room: &str| json!({"source":"stream","id":room});
    let views = [("a", stream(&a)), ("b", stream(&b))];
    let mut r = Reader::open(held, &views);
    let later = chat(4, &a, "later in a", SEC + 15);
    r.publish(later.clone());
    r.publish(activity(1, "a", "ended", SEC + 16, &[]));
    r.run(600);
    let (in_a, in_b) = (rows(&mut r.e, stream(&a)), rows(&mut r.e, stream(&b)));
    assert_eq!((chat_ids(&in_a).len(), chat_ids(&in_b).len()), (2, 1));
    assert_eq!(chat_ids(&in_a)[0], later.id);
    assert_eq!(
        (&in_a[0]["state"], &in_b[0]["state"]),
        (&json!("ended"), &json!("live"))
    );
}

#[test]
fn a_page_of_muted_lines_does_not_hide_older_chat() {
    let room = address(1, "room");
    let mut held = vec![activity(1, "room", "live", SEC - 3000, &[]), mutes(9, &[4])];
    held.extend((0..30).map(|i| chat(3, &room, "shown", SEC - 2900 + i)));
    held.extend((0..220).map(|i| chat(4, &room, "noise", SEC - 2800 + i)));
    let query = json!({"source":"stream","id":room,"account":key(9).public_key()});
    let mut r = Reader::open(held.clone(), &[("room", query.clone())]);
    // The reader's mute list may come after the first page.
    r.e.store.insert(mutes(9, &[4]), None);
    r.run(300);
    assert_eq!(chat_ids(&rows(&mut r.e, query)).len(), 30);
}

#[test]
fn directory_gets_new_activities_after_the_initial_answer() {
    let query = json!({"source":"live"});
    let mut reader = Reader::open(
        vec![activity(1, "a", "live", SEC - 5, &[])],
        &[("s", query.clone())],
    );
    assert_eq!(rows(&mut reader.e, query.clone()).len(), 1);
    reader.publish(activity(1, "b", "live", SEC + 15, &[]));
    reader.run(600);
    assert_eq!(rows(&mut reader.e, query).len(), 2);
}

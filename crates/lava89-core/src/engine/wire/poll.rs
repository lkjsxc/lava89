//! A poll on its row (NIP-88): options in the author's order, the votes held, and how far they were read.
use crate::engine::{
    Engine,
    polls::{self, Read},
    rows::{self, Row},
};
use lava89_protocol::NostrEvent;
use serde_json::{Value, json};

pub(super) fn project(event: &NostrEvent, row: &Row) -> Option<Value> {
    let (poll, tally) = (polls::poll(event)?, row.tally.as_ref()?);
    let emoji = rows::event_emoji(event);
    let options: Vec<_> = poll
        .options
        .iter()
        .enumerate()
        .map(|(at, (id, label))| {
            let segments: Vec<_> = crate::reading::name_parts(label, &emoji)
                .into_iter()
                .filter_map(|part| match part {
                    crate::content::Segment::Text(text) => Some(json!({"k":"text","text":text})),
                    crate::content::Segment::Emoji { code, url } => {
                        Some(json!({"k":"emoji","code":code,"url":url}))
                    }
                    _ => None,
                })
                .collect();
            json!({"id":id,"segments":segments,"votes":tally.votes[at],"mine":tally.mine.contains(&at)})
        })
        .collect();
    let mut value =
        json!({"options":options,"multiple":poll.multiple,"voters":tally.voters,"read":"no"});
    if let Some(at) = poll.ends_at {
        value["endsAt"] = json!(at.saturating_mul(1000));
    }
    Some(value)
}

pub(in crate::engine::wire) fn settle(row: &mut Value, e: &Engine) {
    if row["poll"].is_object()
        && let Some(poll) = row["id"].as_str().and_then(|id| e.store.get(id))
    {
        let read = match e.network.votes_read(&poll) {
            Read::Unread => "no",
            Read::Done => "yes",
            Read::Partial => "partial",
        };
        row["poll"]["read"] = json!(read);
    }
}

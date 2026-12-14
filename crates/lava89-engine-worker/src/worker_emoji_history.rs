//! Public lazy emoji history transport; no signing permission is needed.
use super::*;
use lava89_core::engine::wire::{Input, Output};
pub(super) fn input(host: &mut Host, client: u64, input: &Input) -> bool {
    match input {
        Input::Activity { req, query } => {
            if host.sessions.contains_key(&client) {
                let now = host.time();
                let answer = host
                    .engine
                    .ask_activity(client, req.clone(), query.clone(), now);
                host.scope.direct(client, &Output::Activity(answer));
            }
        }
        Input::ActivityClose(close) => {
            let now = host.time();
            host.engine.close_activity(client, Some(&close.req), now);
        }
        Input::EmojiHistory { req, account } => {
            if host.sessions.contains_key(&client) {
                let now = host.time();
                let answer = host
                    .engine
                    .ask_emoji_history(client, req.clone(), account, now);
                host.scope.direct(client, &Output::EmojiHistory(answer));
            }
        }
        Input::EmojiHistoryClose(close) => {
            let now = host.time();
            host.engine
                .close_emoji_history(client, Some(&close.req), now);
        }
        _ => return false,
    }
    true
}
pub(super) fn pump(host: &mut Host) {
    for answer in host.engine.drain_activity() {
        host.scope.direct(answer.client, &Output::Activity(answer));
    }
    for answer in host.engine.drain_emoji_history() {
        host.scope
            .direct(answer.client, &Output::EmojiHistory(answer));
    }
}

//! Public lazy emoji history transport; no signing permission is needed.
use super::*;
use lkjstr_core::engine::wire::{Input, Output};
pub(super) fn input(host: &mut Host, client: u64, input: &Input) -> bool {
    match input {
        Input::EmojiHistory { req, account } => {
            if host.sessions.contains_key(&client) {
                let now = host.time();
                let answer = host
                    .engine
                    .ask_emoji_history(client, req.clone(), account, now);
                host.scope.direct(client, &Output::EmojiHistory(answer));
            }
        }
        Input::EmojiHistoryClose { req } => {
            let now = host.time();
            host.engine.close_emoji_history(client, Some(req), now);
        }
        _ => return false,
    }
    true
}
pub(super) fn pump(host: &mut Host) {
    for answer in host.engine.drain_emoji_history() {
        host.scope
            .direct(answer.client, &Output::EmojiHistory(answer));
    }
}

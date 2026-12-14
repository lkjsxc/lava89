//! A handoff is a reply to an earlier extension request, never a signing command.
use super::*;
use lava89_core::engine::wire::actions::Publish;
pub(super) fn receive(h: &mut Host, client: u64, input: &W) -> bool {
    let W::Act {
        req,
        action:
            Action::Publish {
                account,
                what:
                    Publish::Note {
                        draft,
                        note_key,
                        handoff: Some(body),
                    },
            },
    } = input
    else {
        return false;
    };
    let key = note_key.as_deref().unwrap_or_default();
    if draft.channel.is_some()
        || draft.long_form.is_some()
        || !h.sessions.contains_key(&client)
        || !h
            .accounts
            .entries
            .iter()
            .any(|a| a.pubkey == *account && a.signer == "extension")
    {
        h.scope
            .direct(client, &Session::failure(req.clone(), "rejected"));
        return true;
    }
    let scoped = if matches!(h.scope, Sink::Shared { .. }) {
        format!("{client}:{req}")
    } else {
        req.clone()
    };
    let now = h.time();
    match h
        .engine
        .resume_signed_note(scoped, account, key, draft, body, now)
    {
        Ok(false) => h.wake(),
        Ok(true) => {
            let keys = vec![key.to_owned()];
            h.scope.direct(
                client,
                &Session::note_outbox(account, keys, &h.engine.network.note_outbox),
            );
        }
        Err(code) => h.scope.direct(client, &Session::failure(req.clone(), code)),
    }
    true
}

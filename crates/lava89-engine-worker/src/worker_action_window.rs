//! Map account-owned action windows to the existing signing and delivery path.
use super::*;
use lava89_core::engine::{
    action_window::{
        Queue, Request,
        edit::{Change, Edit},
        wire::{Command, Update},
    },
    protocol::{Input, Output},
    wire::{Input as W, Output as O, Session, actions::Action},
};
fn direct(h: &Host, client: u64, update: Update) {
    h.scope.direct(client, &O::ActionWindow(update));
}

pub(super) fn snapshot(h: &mut Host, hold: bool) {
    if h.action_snapshot_hold == hold {
        return;
    }
    h.action_snapshot_hold = hold;
    for client in h.sessions.keys().copied() {
        direct(h, client, Update::Snapshot { hold });
    }
}

pub(super) fn attach_snapshot(h: &Host, client: u64) {
    if h.action_snapshot_hold {
        direct(h, client, Update::Snapshot { hold: true });
    }
}

fn supersede(h: &mut Host, old: Request) {
    h.engine.preview_action_window(old.clone(), None);
    direct(
        h,
        old.client,
        Update::Superseded {
            req: old.req.clone(),
        },
    );
    h.scope
        .direct(old.client, &Session::failure(old.req, "cancelled"));
}

pub(super) fn input(h: &mut Host, client: u64, input: W) -> Option<W> {
    let W::ActionWindow(command) = input else {
        return Some(input);
    };
    let now = h.time();
    match command {
        Command::Stage { req, action } => {
            let request = Request {
                client,
                req: req.clone(),
            };
            let edit = match Edit::read(&action) {
                Ok(Some(edit)) => edit,
                Ok(None) => return Some(W::Act { req, action }),
                Err(code) => {
                    h.scope.direct(client, &Session::failure(req, code));
                    return None;
                }
            };
            if matches!(
                action,
                Action::Bookmark { on: true, .. }
                    | Action::Pin { on: true, .. }
                    | Action::EmojiEdit { on: true, .. }
            ) {
                if let Some(old) = h.action_windows.supersede(&edit, now) {
                    supersede(h, old);
                }
                return Some(W::Act { req, action });
            }
            let result = h.accounts.require_signer(&edit.account).and_then(|_| {
                if let Change::FollowMany(selection) = &edit.change {
                    h.engine.check_follow_selection(&edit.account, selection)?;
                }
                if let Change::Delete(id) = &edit.change {
                    let event = h.engine.store.get(id).ok_or("target-unavailable")?;
                    if event.pubkey != edit.account {
                        return Err("not-author");
                    }
                }
                h.action_windows.stage(request.clone(), edit.clone(), now)
            });
            match result {
                Ok((deadline, old)) => {
                    snapshot(h, true);
                    if let Some(old) = old {
                        supersede(h, old);
                    }
                    let label = edit.label(|pubkey| {
                        h.engine
                            .store
                            .profile(pubkey)
                            .map(|profile| {
                                if profile.display_name.is_empty() {
                                    profile.name.clone()
                                } else {
                                    profile.display_name.clone()
                                }
                            })
                            .filter(|name| !name.is_empty())
                            .unwrap_or_else(|| pubkey.chars().take(12).collect())
                    });
                    let account = edit.account.clone();
                    h.engine.preview_action_window(request, Some(edit));
                    direct(
                        h,
                        client,
                        Update::Pending {
                            req,
                            account,
                            deadline,
                            label,
                        },
                    );
                    h.wake();
                }
                Err(code) => h.scope.direct(client, &Session::failure(req, code)),
            }
        }
        Command::Cancel { req } => {
            let request = Request {
                client,
                req: req.clone(),
            };
            if h.action_windows.cancel(&request, now) {
                h.engine.preview_action_window(request, None);
                direct(h, client, Update::Cancelled { req: req.clone() });
                h.scope.direct(client, &Session::failure(req, "cancelled"));
                h.wake();
            } else {
                dispatch(h);
            }
        }
        Command::Flush => hurry(h, client),
        Command::Retry { req, account, id } => {
            let namespace = if matches!(h.scope, Sink::Shared { .. }) {
                format!("{client}:{req}")
            } else {
                req.clone()
            };
            let result = h
                .accounts
                .require_signer(&account)
                .and_then(|_| h.engine.retry_action_window(namespace, &account, &id, now));
            if let Err(code) = result {
                h.scope.direct(client, &Session::failure(req, code));
            } else {
                h.wake();
            }
        }
    }
    None
}

pub(super) fn defer_detach(h: &mut Host, client: u64) -> bool {
    hurry(h, client);
    if !h.action_windows.has_client(client) {
        return false;
    }
    if h.action_detaches.insert(client) {
        if let Sink::Shared { clients, .. } = &mut h.scope {
            for sub in clients.park(client).into_iter().flatten() {
                h.engine.input(Input::Close { sub }, now());
            }
        }
        if let Some(session) = h.sessions.get(&client) {
            *session.borrow_mut() = Session::shared(client);
        }
    }
    true
}

/// A detached client's writes keep their original signer route while its reads are closed.
pub(super) fn reap(h: &mut Host) {
    let ready: Vec<_> = h
        .action_detaches
        .iter()
        .copied()
        .filter(|client| !h.action_windows.has_client(*client))
        .collect();
    for client in ready {
        h.action_detaches.remove(&client);
        shared::detach(h, client);
    }
}

fn hurry(h: &mut Host, client: u64) {
    let now = h.time();
    h.action_windows.hurry(client, now);
    dispatch(h);
}

pub(super) fn dispatch(h: &mut Host) {
    let now = h.time();
    for ticket in h.action_windows.due(now) {
        let Request { client, req } = ticket.request;
        direct(h, client, Update::Sending { req: req.clone() });
        if !h.sessions.contains_key(&client) {
            finish(h, client, &req);
            continue;
        }
        if let Err(code) = h.accounts.require_signer(&ticket.edit.account) {
            finish(h, client, &req);
            h.scope.direct(client, &Session::failure(req, code));
            continue;
        }
        h.receive(
            client,
            W::Act {
                req,
                action: ticket.edit.action(),
            },
            sign_trace::Stamp::default(),
        );
        h.wake();
    }
}

pub(super) fn finish(h: &mut Host, client: u64, req: &str) {
    let request = Request {
        client,
        req: req.into(),
    };
    if h.action_windows.finish(&request).is_some() {
        h.engine.preview_action_window(request, None);
    }
}

pub(super) fn output(h: &mut Host, output: &Output) {
    let (Output::Result { req, .. } | Output::Error { req: Some(req), .. }) = output else {
        return;
    };
    if matches!(h.scope, Sink::Shared { .. }) {
        if let Some((client, req)) = req.split_once(':')
            && let Ok(client) = client.parse()
        {
            finish(h, client, req);
        }
    } else {
        finish(h, 0, req);
    }
}

pub(super) fn deadline(book: &Queue) -> Option<u64> {
    book.deadline()
}

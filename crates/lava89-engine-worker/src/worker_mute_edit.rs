//! Explicit bounded list writes. No relay publication until a user edits.
use super::*;
use lava89_core::engine::{
    accounts::secret::SecretText,
    mute_edit::Edit,
    protocol::{Action, Input},
    wire::{Input as W, Session, actions::Action as A},
};
use std::collections::BTreeSet;

#[derive(Clone)]
struct Job {
    client: u64,
    req: String,
    account: String,
    authority: u64,
    edits: Vec<Edit>,
    /// Whether this job was prepared again after the engine found a newer list than its base.
    retried: bool,
}
#[derive(Default)]
pub(super) struct Jobs {
    queued: Vec<Job>,
    active: BTreeSet<String>, // <= 8; at most one per owner
    /// Prepared edits handed to the engine and not yet answered, by the engine's request key. Bound: 16.
    submitted: Vec<(String, Job)>,
}
fn authority(h: &Host, account: &str) -> Result<u64, &'static str> {
    h.accounts.require_signer(account)?;
    h.accounts
        .entries
        .iter()
        .find(|entry| entry.pubkey == account)
        .map(|entry| entry.authority())
        .ok_or("signed-out")
}
pub(super) fn input(h: &mut Host, client: u64, input: W) -> Option<W> {
    let (req, account, edits) = match input {
        W::Act {
            req,
            action:
                A::Mute {
                    account,
                    target,
                    on,
                    visibility,
                },
        } => (
            req,
            account,
            vec![Edit {
                target,
                on,
                visibility,
            }],
        ),
        W::Act {
            req,
            action: A::MuteEdit { account, edits },
        } => (req, account, edits),
        other => return Some(other),
    };
    let result = (|| {
        let authority = authority(h, &account)?;
        if h.mute_edits.active.len() >= 8 || edits.is_empty() || edits.len() > 64 {
            return Err("too-large");
        }
        if h.mute_edits.active.contains(&account) || h.engine.mute_signing(&account) {
            return Err("list-edit-pending");
        }
        h.mute_edits.active.insert(account.clone());
        h.mute_edits.queued.push(Job {
            client,
            req: req.clone(),
            account,
            authority,
            edits,
            retried: false,
        });
        h.wake();
        Ok(())
    })();
    if let Err(code) = result {
        action_windows::finish(h, client, &req);
        h.scope.direct(client, &Session::failure(req, code));
    }
    None
}
fn check(h: &Host, job: &Job) -> Result<(), &'static str> {
    if h.stopped || !h.sessions.contains_key(&job.client) {
        return Err("offline");
    }
    if authority(h, &job.account)? != job.authority {
        return Err("signer-missing");
    }
    Ok(())
}
async fn edit(host: &Rc<RefCell<Host>>, job: &Job) -> Result<Option<Action>, &'static str> {
    let (base, encrypted) = {
        let h = host.borrow();
        check(&h, job)?;
        let previous = h.engine.store.replaceable(&job.account, 10000);
        let encrypted = previous
            .as_ref()
            .filter(|e| !e.content.is_empty() && !h.engine.private_lists.contains_key(&e.id))
            .map(|e| e.content.clone());
        (previous.map(|e| e.id.clone()), encrypted)
    };
    let decrypted = if let Some(content) = encrypted {
        let format = lava89_nips::list_read::format(&content)
            .map_err(|_| "private-list-edit-unsupported")?
            .ok_or("private-list-edit-unsupported")?;
        let text = SecretText::new(
            direct_messages::mute_edit_crypto(
                host,
                job.client,
                &job.account,
                &job.req,
                format.operation(),
                content,
            )
            .await?,
        );
        Some(
            lava89_nips::list_read::entries(&text)
                .map_err(|_| "private-list-edit-unsupported")?
                .tags,
        )
    } else {
        None
    };
    let plan = {
        let h = host.borrow();
        check(&h, job)?;
        if h.engine
            .store
            .replaceable(&job.account, 10000)
            .map(|e| e.id.clone())
            != base
        {
            return Err("stale-list");
        }
        h.engine.mute_plan(&job.account, &job.edits, decrypted)?
    };
    if !plan.changed {
        return Ok(None);
    }
    let content = if !plan.encrypt {
        plan.content
    } else if plan.private.is_empty() {
        String::new()
    } else {
        let text = serde_json::to_string(&plan.private).map_err(|_| "too-large")?;
        let encrypted = direct_messages::mute_edit_crypto(
            host,
            job.client,
            &job.account,
            &job.req,
            "nip44.encrypt",
            text,
        )
        .await?;
        if lava89_nips::list_read::format(&encrypted).ok().flatten()
            != Some(lava89_nips::list_read::Format::Nip44)
        {
            return Err("signer-refused");
        }
        encrypted
    };
    Ok(Some(Action::MutePrepared {
        base: plan.base,
        tags: plan.public,
        content,
    }))
}
pub(super) fn pump(host: &Rc<RefCell<Host>>) {
    let jobs = std::mem::take(&mut host.borrow_mut().mute_edits.queued);
    for job in jobs {
        let weak = Rc::downgrade(host);
        wasm_bindgen_futures::spawn_local(async move {
            let Some(host) = weak.upgrade() else { return };
            let result = edit(&host, &job).await;
            let mut h = host.borrow_mut();
            h.mute_edits.active.remove(&job.account);
            if h.stopped || !h.sessions.contains_key(&job.client) {
                action_windows::finish(&mut h, job.client, &job.req);
                return;
            }
            let result = result.and_then(|action| {
                check(&h, &job)?;
                Ok(action)
            });
            match result {
                Ok(Some(action)) => {
                    let at = h.time();
                    if !job.retried {
                        let key = if matches!(h.scope, Sink::Shared { .. }) {
                            format!("{}:{}", job.client, job.req)
                        } else {
                            job.req.clone()
                        };
                        let submitted = &mut h.mute_edits.submitted;
                        submitted.retain(|(k, _)| *k != key);
                        if submitted.len() >= 16 {
                            submitted.remove(0);
                        }
                        submitted.push((key, job.clone()));
                    }
                    let input = Input::Action {
                        req: job.req,
                        account: job.account,
                        action,
                    };
                    let inputs = if let Sink::Shared { clients, .. } = &mut h.scope {
                        clients.input(job.client, input, at)
                    } else {
                        vec![input]
                    };
                    for input in inputs {
                        h.engine.input(input, at);
                    }
                    h.wake();
                }
                Ok(None) => {
                    action_windows::finish(&mut h, job.client, &job.req);
                    h.scope.direct(job.client, &Session::accepted(job.req));
                }
                Err(code) => {
                    action_windows::finish(&mut h, job.client, &job.req);
                    h.scope.direct(job.client, &Session::failure(job.req, code));
                }
            }
        });
    }
}

/// The engine reads the owner's mute list from its write relays before building a prepared edit, so a newer list
/// held by another device arrives after this Worker prepared its base and the edit is refused as `stale-list`. Such
/// a refusal is not shown: the edit is prepared once more from the list now held, inside the same action window. A
/// second refusal, or any other answer, reaches the client. Returns whether the output was taken.
pub(super) fn output(h: &mut Host, output: &Output) -> bool {
    let (Output::Result { req, .. } | Output::Error { req: Some(req), .. }) = output else {
        return false;
    };
    let Some(at) = h.mute_edits.submitted.iter().position(|(k, _)| k == req) else {
        return false;
    };
    let (_, mut job) = h.mute_edits.submitted.remove(at);
    if !matches!(output, Output::Error { code, .. } if code == "stale-list")
        || check(h, &job).is_err()
        || h.mute_edits.active.contains(&job.account)
    {
        return false;
    }
    job.retried = true;
    h.mute_edits.active.insert(job.account.clone());
    h.mute_edits.queued.push(job);
    h.wake();
    true
}

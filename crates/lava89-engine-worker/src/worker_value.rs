use super::*;
use lava89_core::engine::wire::{Input as W, Session, actions::Action as A};

impl Host {
    pub(super) fn receive_value(&mut self, id: u64, value: JsValue) {
        if self.stopped {
            return;
        }
        if let Ok(mut input) = serde_wasm_bindgen::from_value::<W>(value.clone()) {
            // Never retain pasted identifiers in startup or engage relay planning.
            match input {
                W::CheckStart(start) => return check::start(self, id, start),
                W::CheckClose(close) => return self.checks.close(id, &close.req),
                W::Hint { ref hint } if hint.page_hidden => self.checks.hide(id),
                _ => {}
            }
            // Local observations must not wake the baseline scheduler or enter startup queues.
            if let W::MediaObserved { observation } = input {
                if self.sessions.contains_key(&id) {
                    self.engine.network.fetches.plain_image(observation);
                }
                return;
            }
            if let W::Act {
                req,
                action: A::Upload { bytes, .. },
            } = &mut input
            {
                let raw = js_sys::Reflect::get(&value, &"action".into())
                    .and_then(|a| js_sys::Reflect::get(&a, &"bytes".into()));
                let Ok(raw) = raw else {
                    return;
                };
                if !raw.is_instance_of::<js_sys::ArrayBuffer>() {
                    self.scope
                        .direct(id, &Session::failure(req.clone(), "rejected"));
                    return;
                }
                let array = js_sys::Uint8Array::new(&raw);
                if array.length() > 20 * 1024 * 1024 {
                    self.scope
                        .direct(id, &Session::failure(req.clone(), "too-large"));
                    return;
                }
                *bytes = array.to_vec();
            }
            if let W::Act {
                req,
                action: A::LinkCheck { route, reference },
            } = input
            {
                self.scope
                    .direct(id, &Session::check_link(req, &route, &reference));
                return;
            }
            // A pure parse with store names: answered at once, before startup queues and account state.
            if let W::ArticlePreview { req, markdown } = input {
                let out = Session::article_preview(req, &markdown, &self.engine);
                self.scope.direct(id, &out);
                return;
            }
            match input {
                W::TrendingStart(start) => {
                    trending::start(self, id, start);
                    return;
                }
                W::TrendingCancel(cancel) => {
                    let replies = self.trending.cancel(id, &cancel.req);
                    trending::send(self, replies);
                    return;
                }
                W::NappletArtifact {
                    req,
                    event,
                    bundled,
                    account,
                } => {
                    napplet::load(self, id, req, event, bundled, account.as_deref());
                    return;
                }
                W::NappletArtifactClose { req } => {
                    self.napplets.cancel(id, &req);
                    return;
                }
                W::NappletManifests { events } => {
                    if self.sessions.contains_key(&id) && events.len() <= 8 {
                        for event in &events {
                            let _ = self.engine.admit_napplet_manifest(event);
                        }
                        self.wake();
                    }
                    return;
                }
                _ => {}
            }
            let stamp = if matches!(input, W::Act { .. }) {
                sign_trace::Stamp::read(&value, !self.loaded)
            } else {
                sign_trace::Stamp::default()
            };
            // Pages report what is on screen, what they read and what the signer answered
            // many times a minute without anybody touching them. Those get one prompt turn;
            // only a reader's command keeps the short cadence, so an open page can still
            // fall back to background planning and leave room for the next Send.
            let command = match input {
                W::Heartbeat { .. } | W::Stats { .. } | W::RowAtTime { .. } => false,
                W::Hint { .. }
                | W::References { .. }
                | W::Reading { .. }
                | W::AvatarWant { .. }
                | W::AvatarClose { .. }
                | W::CacheHold { .. }
                | W::Crypted { .. }
                | W::DmVisible { .. }
                | W::DmFlushed { .. }
                | W::NoteWake { .. }
                | W::MediaObserved { .. }
                | W::Preview { .. }
                | W::ArticlePreview { .. }
                | W::Signed { .. }
                // A page marks what its open notifications, messages or channel show as seen by
                // itself whenever more arrive there; with a busy notifications column at the top
                // that kept the Worker engaged for as long as the app stayed open.
                | W::Act {
                    action: A::Seen { .. } | A::DmSeen { .. } | A::ChannelSeen { .. },
                    ..
                } => {
                    self.wake();
                    false
                }
                // A feed at its head follows what arrives by asking for the head again. It is
                // answered at once like any window, but it is not the reader moving the page.
                W::Window { ref request, .. } if request.head_through.is_some() => {
                    self.wake();
                    false
                }
                _ => {
                    self.engage();
                    true
                }
            };
            // Plans this message asks for run once on a later turn: the next one for a
            // reader's command, the next background plan for anything else.
            self.engine.defer_plans(Some(command));
            self.receive(id, input, stamp);
            self.engine.defer_plans(None);
        }
    }
}

use super::*;
use lava89_core::engine::wire::{Input as W, Session, actions::Action as A};

impl Host {
    pub(super) fn receive_value(&mut self, id: u64, value: JsValue) {
        if self.stopped {
            return;
        }
        if let Ok(mut input) = serde_wasm_bindgen::from_value::<W>(value.clone()) {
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
            if !matches!(
                input,
                W::Heartbeat { .. } | W::Stats { .. } | W::RowAtTime { .. }
            ) {
                self.engage();
            }
            self.receive(id, input, stamp);
        }
    }
}

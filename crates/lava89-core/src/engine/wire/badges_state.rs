//! Badge claims the engine left out are counted beside the relay phase, so a
//! holder view can say so instead of drawing them (badges_check.rs: `held`).
use super::{Output, Session};
use crate::engine::{
    Engine,
    badges::{self, View},
};
use serde::Serialize;
use serde_json::{Value, json};

#[derive(Clone, Copy, Default, PartialEq, Eq, Serialize)]
struct Evidence {
    refused: usize,
    /// A holder the reader muted: their badges are left out, so the interface
    /// says why the view is empty instead of claiming none were found.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    muted: bool,
}

// One bounded record per open badges subscription, released on Open and Close.
#[derive(Default)]
pub(super) struct Cached {
    base: Option<Value>,
    evidence: Option<Evidence>,
}

impl Session {
    pub(super) fn badges_state(
        &mut self,
        sub: Option<&str>,
        out: &mut Vec<Output>,
        engine: &Engine,
    ) {
        let Some(sub) = sub else { return };
        let Some(q) = self
            .queries
            .get(sub)
            .filter(|q| q.source == "badges")
            .and_then(|q| q.convert())
        else {
            return;
        };
        let evidence = match badges::view(&q) {
            Some(View::Holder(holder)) => {
                let hidden =
                    crate::engine::zap_flow::muted_people(&engine.store, &q, &engine.private_lists);
                Evidence {
                    refused: badges::held(&engine.store, &holder, &hidden, |_| false).1,
                    muted: hidden.contains(&holder),
                }
            }
            _ => Evidence::default(),
        };
        let cached = self.badges_states.entry(sub.into()).or_default();
        let mut has_state = false;
        for message in out.iter_mut() {
            if let Output::State {
                sub: state_sub,
                state,
            } = message
                && state_sub == sub
            {
                cached.base = Some(Self::relay_state(state));
                state["badges"] = json!(evidence);
                has_state = true;
            }
        }
        // Keep the observed relay phase; a late award cannot invent one.
        if !has_state
            && cached.evidence != Some(evidence)
            && let Some(base) = &cached.base
        {
            let mut state = base.clone();
            state["badges"] = json!(evidence);
            out.push(Output::State {
                sub: sub.into(),
                state,
            });
        }
        cached.evidence = Some(evidence);
    }
}

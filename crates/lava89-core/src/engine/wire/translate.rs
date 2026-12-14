use super::*;
use crate::engine::{Engine, protocol as p};
impl Session {
    pub fn input(
        &mut self,
        input: Input,
        engine: &Engine,
    ) -> Result<Vec<p::Input>, (Option<String>, &'static str)> {
        Ok(match input {
            Input::RetryHistory(request) => vec![p::Input::RetryHistory { sub: request.sub }],
            Input::NoteAuthorize(_)
            | Input::NoteCancel(_)
            | Input::NoteOutbox(_)
            | Input::NoteDiscard(_)
            | Input::NoteWake(_) => vec![],
            Input::CacheHold { sub, rows } => {
                self.cache_hold(sub, rows, engine);
                vec![]
            }
            Input::Reading { sub, key } => self.reading(sub, key, engine),
            Input::References { sub, ids } => vec![p::Input::References { sub, ids }],
            Input::Preview { sub, ids } => {
                let selected = self.cache_read_inputs(&sub, &ids, engine);
                self.preview_near(sub, ids);
                selected
            }
            Input::CheckStart(start) => return Err((Some(start.req), "unsupported")),
            Input::CheckClose(_)
            | Input::ActionWindow(_)
            | Input::FollowCareStart(_)
            | Input::FollowCareCancel(_)
            | Input::TrendingStart(_)
            | Input::TrendingCancel(_)
            | Input::Activity { .. }
            | Input::ActivityClose(_)
            | Input::EmojiHistory { .. }
            | Input::SyncRequest(_)
            | Input::SyncPersisted(_)
            | Input::WalletWatch { .. }
            | Input::WalletClose { .. }
            | Input::WalletCommand { .. }
            | Input::SyncCancel
            | Input::SyncSignerReply { .. }
            | Input::EmojiHistoryClose(_)
            | Input::MediaObserved { .. }
            | Input::AvatarWant { .. }
            | Input::AvatarClose { .. }
            | Input::StorageInspect { .. }
            | Input::StorageClose { .. }
            | Input::SignerAuthCancel { .. }
            | Input::SignerPairingWatch
            | Input::ZapQuote { .. }
            | Input::ZapReceipts { .. }
            | Input::ZapClose { .. }
            | Input::DmFlushed { .. }
            | Input::DmOpen { .. }
            | Input::DmClose { .. }
            | Input::DmVisible { .. }
            | Input::DmMore { .. }
            | Input::Crypted { .. }
            | Input::UploadCancel { .. }
            | Input::Stats { .. }
            | Input::RowAtTime { .. }
            | Input::ArticlePreview { .. }
            | Input::NappletArtifact { .. }
            | Input::NappletArtifactClose { .. }
            | Input::NappletManifests { .. }
            | Input::Relays { .. }
            | Input::Heartbeat { .. }
            | Input::Detach
            | Input::PublicKey { .. } => {
                vec![]
            }
            Input::Configure { config } => {
                let enabled = config.signed_out_global_filter.unwrap_or(true);
                self.config = config;
                vec![p::Input::GlobalPolicy { enabled }]
            }
            Input::Hint { hint } => {
                let watches = hint.delivery_watches.clone();
                self.preview_visible = hint.visible_subs.clone();
                self.preview_save_data = hint.save_data;
                self.preview_hidden = hint.page_hidden;
                self.timeline_visible = Some(if hint.page_hidden {
                    Default::default()
                } else {
                    hint.visible_subs.iter().cloned().collect()
                });
                let interaction = crate::optimizer::features::Interaction::new(
                    hint.since_scroll_ms,
                    hint.since_input_ms,
                    hint.scroll_rows_per_s,
                );
                let mut inputs = vec![
                    p::Input::OptimizerHint(interaction),
                    p::Input::LinkHint {
                        hint: crate::optimizer::link::Hint::from_effective_type(
                            hint.effective_type.as_deref(),
                        ),
                    },
                    p::Input::Hint {
                        visible_subs: hint.visible_subs,
                        focused_sub: hint.focused_sub,
                        page_hidden: hint.page_hidden,
                        idle: hint.idle,
                        save_data: hint.save_data,
                    },
                ];
                if let Some(reqs) = watches {
                    inputs.push(p::Input::DeliveryWatch {
                        reqs: reqs.into_iter().take(128).collect(),
                    });
                }
                inputs
            }
            Input::Open {
                sub,
                query,
                visible,
                window,
                reference_viewport,
            } => {
                if self.queries.len() >= 128 && !self.queries.contains_key(&sub) {
                    return Err((None, "subscription-limit"));
                }
                let converted = query.convert().ok_or((
                    None,
                    if query.source == "emoji-sets" {
                        "invalid-emoji-set"
                    } else {
                        "unsupported"
                    },
                ))?;
                let visible = visible.unwrap_or(true) && !self.preview_hidden;
                let visible_subs = self
                    .timeline_visible
                    .get_or_insert_with(|| self.queries.keys().cloned().collect());
                if visible {
                    visible_subs.insert(sub.clone());
                } else {
                    visible_subs.remove(&sub);
                }
                self.timelines.remove(&sub);
                self.pins_states.remove(&sub);
                self.badges_states.remove(&sub);
                self.notification_states.remove(&sub);
                self.private_states.remove(&sub);
                self.cache_release(&sub);
                self.searches.remove(&sub);
                self.reveals.remove(&sub);
                self.visibility_states.remove(&sub);
                self.visibility_navigation.remove(&sub);
                self.head_tails.remove(&sub);
                self.delivered.remove(&sub);
                self.settle_cursors.remove(&sub);
                self.windows.remove(&sub);
                self.queries.insert(sub.clone(), *query);
                let window = self.initial_window(&sub, window.map(|request| *request), engine)?;
                vec![p::Input::OpenVisible {
                    sub,
                    query: converted,
                    visible,
                    window,
                    reference_viewport,
                }]
            }
            Input::Close { sub } => {
                self.pins_states.remove(&sub);
                self.badges_states.remove(&sub);
                self.notification_states.remove(&sub);
                self.queries.remove(&sub);
                self.private_states.remove(&sub);
                self.cache_release(&sub);
                self.searches.remove(&sub);
                self.reveals.remove(&sub);
                self.visibility_states.remove(&sub);
                self.visibility_navigation.remove(&sub);
                self.delivered.remove(&sub);
                self.settle_cursors.remove(&sub);
                self.windows.remove(&sub);
                self.head_tails.remove(&sub);
                self.preview_near.remove(&sub);
                self.timelines.remove(&sub);
                self.return_keys.remove(&sub);
                vec![p::Input::Close { sub }]
            }
            Input::Window { sub, request } => self.window(sub, request, engine)?,
            Input::Signed { req, event, error } => vec![p::Input::Signed {
                req,
                event: event.and_then(|e| lava89_protocol::parse_nostr_event_json(&e, None).ok()),
                error,
            }],
            Input::Act { req, action } => self.translated_action(req, action, engine)?,
        })
    }
}

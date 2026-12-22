use super::*;

const MAX_OUTPUT: usize = 6 * 1024 * 1024;
const CHUNK: usize = 128;

impl Owner {
    pub(super) fn state(&self, update: Update) -> State {
        State {
            req: self.req.clone(),
            generation: self.generation.to_string(),
            account_epoch: self.epoch.to_string(),
            sequence: self.sequence,
            as_of_ms: self.as_of,
            update,
        }
    }

    // Count actual serialized envelopes, including repeated headers. Always
    // reserve space for the terminal and twenty final relay observations.
    pub(super) fn emit(&mut self, out: &mut Vec<Output>, update: Update) -> bool {
        let reserve = if matches!(update, Update::RelayProgress { .. }) {
            2048
        } else {
            16 * 1024
        };
        let message = Output::FollowCareState(self.state(update));
        let Ok(bytes) = serde_json::to_vec(&message) else {
            return false;
        };
        if self.bytes + bytes.len() > MAX_OUTPUT - reserve {
            return false;
        }
        self.sequence += 1;
        self.bytes += bytes.len();
        out.push(message);
        true
    }

    pub(super) fn finish(&mut self, out: &mut Vec<Output>, outcome: Outcome) {
        out.push(Output::FollowCareState(self.state(Update::Finished {
            outcome,
            progress: self.progress,
        })));
        self.sequence += 1;
    }

    pub(super) fn chunks(
        &mut self,
        out: &mut Vec<Output>,
        list: &Candidate,
        source: Option<(&str, u64)>,
        muted: &HashSet<Id>,
    ) -> bool {
        let keys: Vec<_> = list
            .members
            .iter()
            .filter(|id| !muted.contains(*id))
            .collect();
        let snapshot = Snapshot {
            id: list.id.clone(),
            created_at_s: list.created_at,
            distinct_members: list.members.len() as u32,
            evidence: source.map_or(Evidence::CanonicalCache, |(_, received_at_ms)| {
                Evidence::VerifiedRelay { received_at_ms }
            }),
            redacted: keys.len() != list.members.len(),
        };
        // Roll the entire projection back on overflow. Never imply that a
        // truncated prefix is a signed list. A real empty list has one chunk.
        let mark = (out.len(), self.bytes, self.sequence);
        for offset in (0..keys.len().max(1)).step_by(CHUNK) {
            let end = (offset + CHUNK).min(keys.len());
            let chunk = Update::RecoveryChunk {
                relay: source.map(|(relay, _)| relay.to_owned()),
                snapshot: snapshot.clone(),
                offset: offset as u16,
                members: keys[offset..end].iter().map(|id| encode_id(id)).collect(),
                last: end == keys.len(),
            };
            if !self.emit(out, chunk) {
                out.truncate(mark.0);
                self.bytes = mark.1;
                self.sequence = mark.2;
                return false;
            }
        }
        true
    }
}

impl Probe {
    pub(super) fn report(
        &mut self,
        out: &mut Vec<Output>,
        store: &Store,
        muted: &HashSet<Id>,
        now: u64,
    ) -> bool {
        // Hold only packed keys until the whole bounded sample settles, so a
        // deletion during another relay's wait can still suppress a candidate.
        let final_pass = self.attempts.iter().all(Attempt::settled);
        for a in &mut self.attempts {
            if a.settled() && !final_pass {
                continue;
            }
            if final_pass {
                if let Some((list, received)) = &a.best {
                    if !list.allowed(store, &self.account, now / 1000) {
                        a.best = None;
                        a.issue = Some(Reason::DeletedOrExpired);
                    } else if !self
                        .owner
                        .chunks(out, list, Some((&a.relay, *received)), muted)
                    {
                        a.best = None;
                        a.issue = Some(Reason::Oversize);
                    }
                }
                self.owner.progress.terminal_filters += 1;
                self.owner.progress.verified_filters += u32::from(a.best.is_some());
            }
            let status = a.status();
            if a.reported != Some(status) {
                let observation = Observation {
                    relay: a.relay.clone(),
                    outside: a.outside,
                    status,
                    snapshot: a
                        .best
                        .as_ref()
                        .filter(|_| final_pass)
                        .map(|(c, _)| c.id.clone()),
                    verified_count: a.verified,
                };
                if !self.owner.emit(out, Update::RelayProgress { observation }) {
                    self.owner.finish(
                        out,
                        Outcome::Failed {
                            error: Error::TooLarge,
                        },
                    );
                    return true;
                }
                a.reported = Some(status);
            }
        }
        if final_pass {
            let complete = !self.cache_rejected
                && !self.attempts.is_empty()
                && self.owner.progress.omitted == 0
                && self.attempts.iter().all(|a| a.issue.is_none());
            self.owner.finish(
                out,
                if complete {
                    Outcome::CompleteBounded
                } else {
                    Outcome::Partial
                },
            );
        }
        final_pass
    }
}

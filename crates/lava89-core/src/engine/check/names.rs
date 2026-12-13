use super::{
    https::{Lookup, public_endpoint},
    *,
};
use crate::engine::zaps::MAX_RESPONSE_BYTES;
use lava89_nips::identity::{Identifier, resolve_response};

pub(super) struct Name {
    pub id: Identifier,
    expected: Option<String>,
    // Only known keys have a pre-request profile generation. A first-time mapping
    // always reads its current claim and policy after validating the document.
    generations: Vec<(String, Option<String>)>,
}

impl Reader<'_> {
    fn generation(&self, key: &str) -> Option<String> {
        self.engine
            .store
            .replaceable_lease(key, 0)
            .map(|e| e.id_hex())
    }

    fn claim(&self, id: &Identifier, key: &str) -> ClaimStatus {
        let Some(profile) = self.engine.store.profile(key).filter(|p| p.valid) else {
            return ClaimStatus::Unavailable;
        };
        if Identifier::parse(&profile.nip05).as_ref() == Ok(id) {
            ClaimStatus::MatchesCurrentProfile
        } else {
            ClaimStatus::Mismatch
        }
    }

    pub(super) fn name(
        &self,
        name: String,
        expected: Option<String>,
        mode: Mode,
    ) -> Result<Plan, Error> {
        if name.len() > 320 {
            return Err(Error::TooLarge);
        }
        let id = Identifier::parse(&name).map_err(|_| Error::Invalid)?;
        public_endpoint(&id.url())?;
        if let Some(key) = &expected {
            decode::key(key)?;
        }
        let store = &self.engine.store;
        let canonical = format!("{}@{}", id.name, id.domain);
        let cached = store
            .query_name(&name)
            .or_else(|| store.query_name(&canonical))
            .or_else(|| {
                expected
                    .as_ref()
                    .filter(|key| {
                        store.nip05_verified(key)
                            && matches!(self.claim(&id, key), ClaimStatus::MatchesCurrentProfile)
                    })
                    .cloned()
            })
            .filter(|key| decode::key(key).is_ok());
        let mut generations = vec![];
        for key in expected.iter().chain(&cached) {
            if self.restricted_key(key) {
                return Ok(Plan::Done(Outcome::Restricted));
            }
            generations.push((key.clone(), self.generation(key)));
        }
        let lookup = Name {
            id,
            expected,
            generations,
        };
        if mode == Mode::ResolveHttps {
            return Ok(Plan::Get(Lookup::Name(lookup)));
        }
        Ok(Plan::Done(self.mapping(lookup, Ok(cached), false)))
    }

    pub(super) fn resolved(&self, name: Name, response: Result<HttpResponse, Error>) -> Outcome {
        if name.generations.iter().any(|(key, generation)| {
            self.restricted_key(key) || &self.generation(key) != generation
        }) {
            return Outcome::Restricted;
        }
        let key = response.and_then(|response| {
            let binding = resolve_response(&name.id, response, MAX_RESPONSE_BYTES)
                .map_err(|_| Error::InvalidDocument)?;
            decode::key(&binding.pubkey).map_err(|_| Error::InvalidDocument)?;
            Ok(Some(binding.pubkey))
        });
        self.mapping(name, key, true)
    }

    fn mapping(&self, name: Name, result: Result<Option<String>, Error>, fresh: bool) -> Outcome {
        let mut binding = NameEvidence {
            mapping: None,
            claim: ClaimStatus::Unavailable,
            status: EvidenceStatus::Unavailable,
            observed_at_ms: None,
        };
        match result {
            Ok(Some(key)) => {
                if self.restricted_key(&key) {
                    return Outcome::Restricted;
                }
                if name.expected.is_some_and(|expected| expected != key) {
                    binding.status = EvidenceStatus::Failure {
                        reason: Error::MappingMismatch,
                    };
                } else {
                    binding.claim = self.claim(&name.id, &key);
                    binding.mapping = Some(key);
                    binding.status = if fresh {
                        EvidenceStatus::Fresh
                    } else {
                        EvidenceStatus::CachedUnaged
                    };
                }
                binding.observed_at_ms = fresh.then_some(self.now_ms);
            }
            Err(reason) => binding.status = EvidenceStatus::Failure { reason },
            Ok(None) => {}
        }
        Outcome::Nip05 { binding }
    }
}

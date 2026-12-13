use super::{names::Name, *};
use crate::engine::zaps::{self, Failure, MAX_RESPONSE_BYTES};
use lava89_nips::identity::Identifier;

pub(super) enum Lookup {
    Name(Name),
    Lightning { endpoint: String, address: String },
}

impl Lookup {
    pub(super) fn url(&self) -> String {
        match self {
            Self::Name(name) => name.id.url(),
            Self::Lightning { endpoint, .. } => endpoint.clone(),
        }
    }
}

pub(super) fn public_endpoint(url: &str) -> Result<(), Error> {
    let url = zaps::url::https(url).map_err(failure)?;
    let domain = url.domain().ok_or(Error::Unsupported)?;
    if Identifier::parse(domain).is_err()
        || ["home.arpa", "home", "lan", "localdomain"]
            .iter()
            .any(|suffix| domain == *suffix || domain.ends_with(&format!(".{suffix}")))
    {
        return Err(Error::Unsupported);
    }
    Ok(())
}

fn failure(error: Failure) -> Error {
    match error {
        Failure::TooLarge => Error::TooLarge,
        Failure::Unsupported => Error::Unsupported,
        _ => Error::Invalid,
    }
}

impl Reader<'_> {
    pub(super) fn lightning(&self, address: String, mode: Mode) -> Result<Plan, Error> {
        // URL path normalization must never turn a name into a parent directory.
        if matches!(address.split_once('@'), Some(("." | "..", _))) {
            return Err(Error::Invalid);
        }
        let (url, address) = zaps::address_endpoint(&address).map_err(failure)?;
        let endpoint = url.to_string();
        public_endpoint(&endpoint)?;
        let providers = &self.engine.zaps.providers;
        let cached = providers
            .for_endpoint(&self.engine.store, &endpoint, self.now_ms / 1000)
            .filter(|p| {
                p.binding.address.as_ref() == Some(&address)
                    && !self.restricted_key(&p.binding.recipient)
            })
            .max_by_key(|p| p.observed_at);
        if let Some(p) = cached {
            let observed = p
                .observed_at
                .checked_mul(1000)
                .filter(|at| *at <= MAX_SAFE_INTEGER)
                .ok_or(Error::TooLarge)?;
            return Ok(Plan::Done(Outcome::Lightning {
                pay: PayEvidence::available(
                    p.min_msat,
                    p.max_msat,
                    Ok(p.nostr_pubkey.clone()),
                    observed,
                ),
            }));
        }
        if mode == Mode::ResolveHttps {
            return Ok(Plan::Get(Lookup::Lightning { endpoint, address }));
        }
        Ok(Plan::Done(Outcome::Lightning {
            pay: PayEvidence::unknown(EvidenceStatus::Unavailable),
        }))
    }

    pub(super) fn complete(
        &self,
        lookup: Lookup,
        response: Result<HttpResponse, Error>,
    ) -> Outcome {
        let response = response.and_then(|r| {
            if r.status != 200 {
                return Err(Error::HttpStatus { status: r.status });
            }
            if r.final_url != lookup.url() {
                return Err(Error::InvalidDocument);
            }
            if r.body.len() > MAX_RESPONSE_BYTES {
                return Err(Error::TooLarge);
            }
            Ok(r)
        });
        match lookup {
            Lookup::Name(name) => self.resolved(name, response),
            Lookup::Lightning { endpoint, address } => {
                let pay = response
                    .and_then(|response| {
                        zaps::pay_document(&endpoint, Some(&address), &response).map_err(|error| {
                            match error {
                                Failure::TooLarge => Error::TooLarge,
                                Failure::Unsupported => Error::Unsupported,
                                _ => Error::InvalidDocument,
                            }
                        })
                    })
                    .map(|doc| {
                        PayEvidence::available(
                            doc.min_msat,
                            doc.max_msat,
                            doc.nostr_pubkey,
                            self.now_ms,
                        )
                    })
                    .unwrap_or_else(|reason| {
                        PayEvidence::unknown(EvidenceStatus::Failure { reason })
                    });
                Outcome::Lightning { pay }
            }
        }
    }
}

impl PayEvidence {
    fn unknown(status: EvidenceStatus) -> Self {
        Self {
            status,
            pay: Capability::Unknown,
            zap: Capability::Unknown,
            min_msat: None,
            max_msat: None,
            nostr_pubkey: None,
            observed_at_ms: None,
        }
    }

    fn available(min: u64, max: u64, key: zaps::Result<String>, observed: u64) -> Self {
        let (zap, status) = match &key {
            Ok(_) => (Capability::Yes, EvidenceStatus::Fresh),
            Err(Failure::Unsupported) => (Capability::No, EvidenceStatus::Fresh),
            Err(_) => (
                Capability::Unknown,
                EvidenceStatus::Failure {
                    reason: Error::InvalidDocument,
                },
            ),
        };
        Self {
            status,
            pay: Capability::Yes,
            zap,
            min_msat: Some(min),
            max_msat: Some(max),
            nostr_pubkey: key.ok(),
            observed_at_ms: Some(observed),
        }
    }
}

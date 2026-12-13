//! Finite, read-only diagnostics. Only the Worker owns the reader and HTTP effects.
mod decode;
mod https;
mod lifetime;
mod names;
mod projection;
mod types;
pub use lifetime::{Checks, Fetch};
pub use types::*;

use super::Engine;
use lava89_nips::identity::HttpResponse;

const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

struct Reader<'a> {
    engine: &'a Engine,
    account: &'a str,
    now_ms: u64,
}

enum Plan {
    Done(Outcome),
    Get(https::Lookup),
}

impl Reader<'_> {
    fn plan(&self, query: Query) -> Result<Plan, Error> {
        match query.target {
            Target::Nip05 {
                name,
                expected_pubkey,
            } => self.name(name, expected_pubkey, query.mode),
            Target::LightningAddress { address } => self.lightning(address, query.mode),
            target => self.reference(decode::decode(target)?).map(Plan::Done),
        }
    }
}

#[cfg(test)]
mod tests;

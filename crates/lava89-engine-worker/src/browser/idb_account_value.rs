//! A get result alone cannot distinguish a missing row from stored undefined.
use lava89_core::engine::{
    account_storage::{self, Failure, Loaded, NoteAuthority, Read},
    accounts::secret::SecretText,
    dm::drafts,
};
use web_sys::{IdbObjectStore, IdbRequest};
pub(super) struct Record {
    value: IdbRequest,
    pub key: IdbRequest,
}
impl Record {
    pub fn read(store: &IdbObjectStore, key: &str) -> Result<Self, Failure> {
        Ok(Self {
            value: store.get(&key.into()).map_err(|_| Failure::Unavailable)?,
            key: store
                .get_key(&key.into())
                .map_err(|_| Failure::Unavailable)?,
        })
    }
    /// Both requests must have completed in the same transaction.
    pub fn text(&self) -> Result<Option<SecretText>, Failure> {
        let present = self.key.result().map_err(|_| Failure::Unavailable)?;
        if present.is_undefined() {
            return Ok(None);
        }
        self.value
            .result()
            .map_err(|_| Failure::Unavailable)?
            .as_string()
            .map(SecretText::new)
            .map(Some)
            .ok_or(Failure::Unavailable)
    }
}

pub(super) fn load(
    accounts: &Record,
    revision: &Record,
    generation: &Record,
) -> Result<(Loaded, NoteAuthority), Failure> {
    let raw = accounts.text()?;
    let revision = revision.text()?;
    let loaded = account_storage::load(
        raw.as_deref().map_or(Read::Absent, Read::Text),
        revision.as_deref().map_or(Read::Absent, Read::Text),
    )?;
    let removal_generation = generation.text().and_then(|value| match value {
        Some(value) if drafts::generation(&value) => Ok(Some(value.to_string())),
        Some(_) => Err(Failure::Unavailable),
        None => Ok(None),
    });
    let authority = NoteAuthority {
        revision: loaded.revision,
        removal_generation,
    };
    Ok((loaded, authority))
}

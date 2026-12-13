use super::{Error, PublicReference as Reference, Target};
use lava89_nips::{address::Coordinate, lnurl::public_key, unhex};
use lava89_protocol::{NostrEntity, nip19::decode_public_reference};

pub(super) struct Decoded {
    pub reference: Reference,
    pub author: Option<String>,
    pub kind: Option<u64>,
}

pub(super) fn allowed(kind: u64) -> bool {
    matches!(kind, 0 | 1 | 30023) && crate::kinds::policy(kind).public_reference
}

pub(super) fn key(pubkey: &str) -> Result<(), Error> {
    public_key(pubkey).map_err(|_| Error::Invalid)
}

pub(super) fn decode(target: Target) -> Result<Decoded, Error> {
    let mut author = None;
    let mut kind = None;
    let reference = match target {
        Target::EventId { id } => {
            unhex::<32>(&id).map_err(|_| Error::Invalid)?;
            Reference::Event { id }
        }
        Target::Pubkey { pubkey } => Reference::Key { pubkey },
        Target::Reference { value } => {
            if value.len() > 2048 {
                return Err(Error::TooLarge);
            }
            let value = value.trim();
            let value = match value.split_once(':') {
                Some((scheme, value)) if scheme.eq_ignore_ascii_case("nostr") => value,
                _ => value,
            };
            if (value.len() == 64 && value.bytes().all(|c| c.is_ascii_hexdigit()))
                || value.contains('@')
            {
                return Err(Error::Ambiguous);
            }
            match decode_public_reference(value).ok_or(Error::Invalid)? {
                NostrEntity::Note(id) => Reference::Event { id },
                NostrEntity::Nevent(p) => {
                    if p.kind.is_some_and(|k| !allowed(k)) {
                        return Err(Error::Unsupported);
                    }
                    if let Some(hint) = &p.author {
                        key(hint)?;
                    }
                    author = p.author;
                    kind = p.kind;
                    Reference::Event { id: p.id }
                }
                NostrEntity::Npub(pubkey) => Reference::Key { pubkey },
                NostrEntity::Nprofile(p) => Reference::Key { pubkey: p.pubkey },
                NostrEntity::Naddr(p) => {
                    if !matches!(p.kind, 0 | 30023) {
                        return Err(Error::Unsupported);
                    }
                    if p.identifier.len() > 256 {
                        return Err(Error::TooLarge);
                    }
                    key(&p.pubkey)?;
                    let c = Coordinate::parse(&format!("{}:{}:{}", p.kind, p.pubkey, p.identifier))
                        .map_err(|_| Error::Invalid)?;
                    Reference::Coordinate {
                        kind: c.kind,
                        pubkey: c.pubkey,
                        identifier: c.identifier,
                    }
                }
                NostrEntity::Nsec(_) => return Err(Error::Invalid),
            }
        }
        _ => return Err(Error::Invalid),
    };
    if let Reference::Key { pubkey } = &reference {
        key(pubkey)?;
    }
    Ok(Decoded {
        reference,
        author,
        kind,
    })
}

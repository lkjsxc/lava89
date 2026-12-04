//! Explicit encrypted profile backup. The authenticated archive never exposes a
//! raw key to the page, stdout, command-line arguments, or the selected file.
use super::profile_tree as tree;
use ring::{
    aead::{self, Aad, LessSafeKey, Nonce, UnboundKey},
    pbkdf2,
    rand::{SecureRandom, SystemRandom},
};
use std::{
    fs::File,
    io::{Cursor, Read, Write},
    num::NonZeroU32,
    path::Path,
};
use zeroize::Zeroizing;

const MAGIC: &[u8; 7] = b"LAVA89P";
const PLATFORM: u8 = if cfg!(target_os = "android") {
    1
} else if cfg!(target_os = "linux") {
    2
} else if cfg!(target_os = "macos") {
    3
} else if cfg!(target_os = "windows") {
    4
} else {
    0
};
const HEADER: usize = 8 + 16 + 12;
const ITERATIONS: u32 = 600_000;
const MAX_ARCHIVE: u64 = tree::MAX_BYTES + 16 * 1024 * 1024;

fn key(password: &[u8], salt: &[u8]) -> tree::Result<LessSafeKey> {
    if !(12..=1024).contains(&password.len()) {
        return Err(tree::rejected());
    }
    let mut derived = Zeroizing::new([0u8; 32]);
    pbkdf2::derive(
        pbkdf2::PBKDF2_HMAC_SHA256,
        NonZeroU32::new(ITERATIONS).expect("nonzero"),
        salt,
        password,
        &mut *derived,
    );
    UnboundKey::new(&aead::AES_256_GCM, &*derived)
        .map(LessSafeKey::new)
        .map_err(|_| tree::rejected())
}

fn nonce(header: &[u8]) -> tree::Result<Nonce> {
    Nonce::try_assume_unique_for_key(&header[24..36]).map_err(|_| tree::rejected())
}

pub fn export(source: &Path, archive: &Path, password: &[u8]) -> tree::Result<()> {
    let entries = tree::snapshot(source)?;
    if entries.is_empty() {
        return Err(tree::rejected());
    }
    let mut body = Zeroizing::new(Vec::new());
    body.extend_from_slice(&(entries.len() as u32).to_be_bytes());
    for entry in &entries {
        let path = entry.path.as_bytes();
        let path_len = u16::try_from(path.len()).map_err(|_| tree::rejected())?;
        body.extend_from_slice(&path_len.to_be_bytes());
        body.extend_from_slice(path);
        body.push(u8::from(entry.directory));
        body.extend_from_slice(&entry.length.to_be_bytes());
        if !entry.directory {
            let start = body.len();
            let mut input = File::open(source.join(tree::relative(&entry.path)?))?;
            (&mut input).take(entry.length + 1).read_to_end(&mut body)?;
            let bytes = &body[start..];
            if bytes.len() as u64 != entry.length
                || ring::digest::digest(&ring::digest::SHA256, bytes).as_ref() != entry.digest
            {
                return Err(tree::rejected());
            }
        }
        if body.len() as u64 > MAX_ARCHIVE {
            return Err(tree::rejected());
        }
    }
    if tree::snapshot(source)? != entries {
        return Err(tree::rejected());
    }
    let mut header = [0u8; HEADER];
    header[..7].copy_from_slice(MAGIC);
    header[7] = PLATFORM;
    SystemRandom::new()
        .fill(&mut header[8..])
        .map_err(|_| tree::rejected())?;
    key(password, &header[8..24])?
        .seal_in_place_append_tag(nonce(&header)?, Aad::from(&header), &mut *body)
        .map_err(|_| tree::rejected())?;
    let mut file = tree::private_file(archive)?;
    file.write_all(&header)?;
    file.write_all(&body)?;
    file.sync_all()?;
    Ok(())
}

fn number<const N: usize>(reader: &mut Cursor<&[u8]>) -> tree::Result<[u8; N]> {
    let mut bytes = [0u8; N];
    reader.read_exact(&mut bytes)?;
    Ok(bytes)
}

fn unpack(body: &[u8], target: &Path) -> tree::Result<()> {
    let staged = tree::stage(target)?;
    let mut reader = Cursor::new(body);
    let count = u32::from_be_bytes(number(&mut reader)?) as usize;
    if count == 0 || count > tree::MAX_ENTRIES {
        return Err(tree::rejected());
    }
    let mut total = 0u64;
    let mut expected = Vec::with_capacity(count);
    for _ in 0..count {
        let length = u16::from_be_bytes(number(&mut reader)?) as usize;
        if length == 0 || length > 4096 {
            return Err(tree::rejected());
        }
        let mut name = vec![0u8; length];
        reader.read_exact(&mut name)?;
        let name = String::from_utf8(name).map_err(|_| tree::rejected())?;
        let path = staged.path().join(tree::relative(&name)?);
        let kind = number::<1>(&mut reader)?[0];
        let size = u64::from_be_bytes(number(&mut reader)?);
        total = total.checked_add(size).ok_or_else(tree::rejected)?;
        if total > tree::MAX_BYTES || kind > 1 || (kind == 1 && size != 0) {
            return Err(tree::rejected());
        }
        let digest = if kind == 1 {
            tree::private_directory(&path)?;
            vec![]
        } else {
            let start = usize::try_from(reader.position()).map_err(|_| tree::rejected())?;
            let end = start
                .checked_add(size as usize)
                .ok_or_else(tree::rejected)?;
            let bytes = body.get(start..end).ok_or_else(tree::rejected)?;
            let mut file = tree::private_file(&path)?;
            file.write_all(bytes)?;
            file.sync_all()?;
            reader.set_position(end as u64);
            ring::digest::digest(&ring::digest::SHA256, bytes)
                .as_ref()
                .to_vec()
        };
        expected.push(tree::Entry {
            path: name,
            directory: kind == 1,
            length: size,
            digest,
        });
    }
    if reader.position() != body.len() as u64 {
        return Err(tree::rejected());
    }
    expected.sort_by(|a, b| a.path.cmp(&b.path));
    if tree::snapshot(staged.path())? != expected {
        return Err(tree::rejected());
    }
    tree::adopt(staged, target)
}

pub fn import(archive: &Path, target: &Path, password: &[u8]) -> tree::Result<()> {
    if !tree::destination_empty(target)? {
        return Err(tree::rejected());
    }
    let mut file = File::open(archive)?;
    let mut header = [0; HEADER];
    file.read_exact(&mut header)?;
    if &header[..7] != MAGIC || header[7] != PLATFORM || PLATFORM == 0 {
        return Err(tree::rejected());
    }
    let mut body = Zeroizing::new(Vec::new());
    (&mut file).take(MAX_ARCHIVE + 17).read_to_end(&mut body)?;
    if body.len() as u64 > MAX_ARCHIVE + 16 {
        return Err(tree::rejected());
    }
    let bytes = key(password, &header[8..24])?
        .open_in_place(nonce(&header)?, Aad::from(&header), &mut body)
        .map_err(|_| tree::rejected())?;
    unpack(bytes, target)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn copy_and_encrypted_archive_keep_original_and_refuse_overwrite() {
        let temp = tempfile::tempdir().unwrap();
        let old = temp.path().join("old");
        fs::create_dir(&old).unwrap();
        fs::create_dir(old.join("IndexedDB")).unwrap();
        fs::write(
            old.join("IndexedDB/accounts"),
            b"synthetic account and draft",
        )
        .unwrap();
        fs::write(old.join("settings"), b"synthetic settings").unwrap();
        let before = tree::snapshot(&old).unwrap();
        let new = temp.path().join("new");
        tree::copy(&old, &new).unwrap();
        assert_eq!(tree::snapshot(&new).unwrap(), before);
        assert!(tree::copy(&old, &new).is_err());
        let file = temp.path().join("backup");
        let password = b"fixture-password";
        export(&old, &file, password).unwrap();
        assert!(
            !fs::read(&file)
                .unwrap()
                .windows(9)
                .any(|w| w == b"synthetic")
        );
        let restored = temp.path().join("restored");
        assert!(import(&file, &restored, b"wrong-password").is_err());
        assert!(!restored.exists());
        import(&file, &restored, password).unwrap();
        assert_eq!(tree::snapshot(&restored).unwrap(), before);
        assert!(import(&file, &restored, password).is_err());
        assert_eq!(tree::snapshot(&old).unwrap(), before);
        let mut damaged = fs::read(&file).unwrap();
        let last = damaged.last_mut().unwrap();
        *last ^= 1;
        fs::write(&file, damaged).unwrap();
        assert!(import(&file, &temp.path().join("damaged"), password).is_err());
    }

    #[test]
    fn unsafe_paths_rejected() {
        for path in [
            "", "../bad", "a/../bad", "/bad", "C:/bad", "a\\bad", "a//bad", "a/./bad",
        ] {
            assert!(tree::relative(path).is_err(), "{path}");
        }
    }
}

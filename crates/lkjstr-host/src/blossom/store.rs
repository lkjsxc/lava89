use super::{Failure, MAX_BYTES, hash_valid};
use axum::http::StatusCode;
use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

// One flat directory, only immutable UTF-8 HTML, hence no MIME sidecar can diverge.
const MAX_BLOBS: usize = 1024;
const MAX_TOTAL: u64 = 256 * 1024 * 1024;
const INTERNAL: Failure = Failure(StatusCode::SERVICE_UNAVAILABLE, "Blob storage unavailable");
const FULL: Failure = Failure(
    StatusCode::INSUFFICIENT_STORAGE,
    "Blob storage quota exceeded",
);

pub struct Store {
    root: PathBuf,
    count: usize,
    bytes: u64,
}
impl Store {
    pub fn open(root: PathBuf) -> io::Result<Self> {
        if !root.is_absolute() || !root.is_dir() {
            return Err(io::Error::other(
                "existing absolute state directory required",
            ));
        }
        let mut store = Self {
            root,
            count: 0,
            bytes: 0,
        };
        for item in fs::read_dir(&store.root)? {
            let item = item?;
            let name = item.file_name();
            let Some(name) = name.to_str() else { continue };
            if !hash_valid(name) {
                continue;
            }
            let meta = item.metadata()?;
            if !item.file_type()?.is_file() || meta.len() == 0 || meta.len() > MAX_BYTES as u64 {
                return Err(io::Error::other("invalid stored blob"));
            }
            store.count += 1;
            store.bytes = store.bytes.saturating_add(meta.len());
        }
        Ok(store)
    }
    pub fn hashes(&self) -> io::Result<Vec<String>> {
        let mut hashes = Vec::new();
        for entry in fs::read_dir(&self.root)? {
            let entry = entry?;
            if let Some(name) = entry.file_name().to_str()
                && hash_valid(name)
                && entry.file_type()?.is_file()
            {
                hashes.push(name.to_owned());
            }
        }
        hashes.sort_unstable();
        Ok(hashes)
    }
    pub fn path(&self, hash: &str) -> PathBuf {
        self.root.join(hash)
    }

    pub fn preflight(&self, hash: &str, size: u64) -> Result<(), Failure> {
        if self.path(hash).is_file() {
            return Ok(());
        }
        if self.count >= MAX_BLOBS || self.bytes.saturating_add(size) > MAX_TOTAL {
            return Err(FULL);
        }
        Ok(())
    }

    pub fn put(&mut self, hash: &str, data: &[u8]) -> Result<(bool, u64), Failure> {
        let dest = self.path(hash);
        if dest.exists() {
            // The file is immutable; do not replace even on a repeated upload.
            return Ok((false, timestamp(&dest)?));
        }
        self.preflight(hash, data.len() as u64)?;
        let mut temporary = tempfile::NamedTempFile::new_in(&self.root).map_err(|_| INTERNAL)?;
        temporary.write_all(data).map_err(|_| INTERNAL)?;
        temporary.as_file().sync_all().map_err(|_| INTERNAL)?;
        temporary.persist_noclobber(&dest).map_err(|_| INTERNAL)?;
        self.count += 1;
        self.bytes += data.len() as u64;
        fs::File::open(&self.root)
            .and_then(|dir| dir.sync_all())
            .map_err(|_| INTERNAL)?;
        Ok((true, timestamp(&dest)?))
    }
}
fn timestamp(path: &Path) -> Result<u64, Failure> {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .map_err(|_| INTERNAL)?
        .duration_since(UNIX_EPOCH)
        .map(|t| t.as_secs())
        .map_err(|_| INTERNAL)
}

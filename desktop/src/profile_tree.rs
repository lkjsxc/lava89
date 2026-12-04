//! Closed-profile copy; old bytes are never changed. Adopt only a verified tree.
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Component, Path, PathBuf},
};

pub const MAX_BYTES: u64 = 256 * 1024 * 1024;
pub const MAX_ENTRIES: usize = 32768;
pub type Result<T> = io::Result<T>;

pub fn rejected() -> io::Error {
    io::Error::other("Profile transfer refused; keep the old installation and retry.")
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Entry {
    pub path: String,
    pub directory: bool,
    pub length: u64,
    pub digest: Vec<u8>,
}

fn reserved(component: &str) -> bool {
    let name = component
        .split('.')
        .next()
        .unwrap_or("")
        .to_ascii_uppercase();
    matches!(name.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((name.starts_with("COM") || name.starts_with("LPT"))
            && name.len() == 4
            && matches!(name.as_bytes()[3], b'1'..=b'9'))
}

pub fn relative(raw: &str) -> Result<PathBuf> {
    if raw.is_empty()
        || raw.len() > 4096
        || raw
            .chars()
            .any(|c| c.is_control() || matches!(c, '\\' | ':' | '<' | '>' | '"' | '|' | '?' | '*'))
        || raw
            .split('/')
            .any(|c| c.is_empty() || c.ends_with(['.', ' ']) || reserved(c))
    {
        return Err(rejected());
    }
    let path = PathBuf::from(raw);
    if !path.components().all(|c| matches!(c, Component::Normal(_))) {
        return Err(rejected());
    }
    Ok(path)
}

fn digest(file: &Path) -> Result<(u64, Vec<u8>)> {
    let mut input = File::open(file)?;
    let mut sha = ring::digest::Context::new(&ring::digest::SHA256);
    let mut count = 0;
    let mut buffer = [0u8; 65536];
    loop {
        let n = input.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        count += n as u64;
        if count > MAX_BYTES {
            return Err(rejected());
        }
        sha.update(&buffer[..n]);
    }
    Ok((count, sha.finish().as_ref().to_vec()))
}

fn walk(root: &Path, directory: &Path, entries: &mut Vec<Entry>, bytes: &mut u64) -> Result<()> {
    for child in fs::read_dir(directory)? {
        let child = child?;
        let path = child.path();
        if entries.len() == MAX_ENTRIES {
            return Err(rejected());
        }
        let kind = child.file_type()?;
        // Never follow a symbolic link, device, socket or reparse point into another profile.
        if !kind.is_file() && !kind.is_dir() {
            return Err(rejected());
        }
        let name = path
            .strip_prefix(root)
            .map_err(|_| rejected())?
            .components()
            .map(|c| c.as_os_str().to_str().ok_or_else(rejected))
            .collect::<Result<Vec<_>>>()?
            .join("/");
        relative(&name)?;
        let (length, hash) = if kind.is_dir() {
            (0, vec![])
        } else {
            digest(&path)?
        };
        *bytes = bytes.checked_add(length).ok_or_else(rejected)?;
        if *bytes > MAX_BYTES {
            return Err(rejected());
        }
        entries.push(Entry {
            path: name,
            directory: kind.is_dir(),
            length,
            digest: hash,
        });
        if kind.is_dir() {
            walk(root, &path, entries, bytes)?;
        }
    }
    Ok(())
}

pub fn snapshot(root: &Path) -> Result<Vec<Entry>> {
    if !fs::symlink_metadata(root)?.file_type().is_dir() {
        return Err(rejected());
    }
    let mut entries = vec![];
    walk(root, root, &mut entries, &mut 0)?;
    entries.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(entries)
}

pub fn private_directory(path: &Path) -> Result<()> {
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(path)
}

pub fn private_file(path: &Path) -> Result<File> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

pub fn destination_empty(target: &Path) -> Result<bool> {
    match fs::symlink_metadata(target) {
        Ok(meta) if meta.file_type().is_dir() => Ok(fs::read_dir(target)?.next().is_none()),
        Ok(_) => Err(rejected()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(true),
        Err(error) => Err(error),
    }
}

pub fn stage(target: &Path) -> Result<tempfile::TempDir> {
    if !destination_empty(target)? {
        return Err(rejected());
    }
    let parent = target.parent().ok_or_else(rejected)?;
    fs::create_dir_all(parent)?;
    tempfile::Builder::new()
        .prefix(".lava89-transfer-")
        .tempdir_in(parent)
}

pub fn adopt(staged: tempfile::TempDir, target: &Path) -> Result<()> {
    if !destination_empty(target)? {
        return Err(rejected());
    }
    // Only an empty destination directory is removed, never old or existing data.
    if target.exists() {
        fs::remove_dir(target)?;
    }
    fs::rename(staged.path(), target)?;
    Ok(())
}

pub fn copy(source: &Path, target: &Path) -> Result<()> {
    let original = snapshot(source)?;
    if original.is_empty() {
        return Err(rejected());
    }
    let staged = stage(target)?;
    for entry in &original {
        let relative = relative(&entry.path)?;
        let to = staged.path().join(&relative);
        if entry.directory {
            private_directory(&to)?;
        } else {
            let mut input = File::open(source.join(relative))?;
            let mut output = private_file(&to)?;
            let count = io::copy(&mut (&mut input).take(entry.length + 1), &mut output)?;
            if count != entry.length {
                return Err(rejected());
            }
            output.flush()?;
            output.sync_all()?;
        }
    }
    if snapshot(staged.path())? != original || snapshot(source)? != original {
        return Err(rejected());
    }
    adopt(staged, target)
}

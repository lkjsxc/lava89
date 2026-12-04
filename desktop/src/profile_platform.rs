//! Native profile roots and single-instance fences for the previous app ID.
use super::{profile_archive as archive, profile_tree as tree};
use std::{
    env, fs,
    io::{self, IsTerminal, Read},
    path::{Path, PathBuf},
};
use zeroize::Zeroizing;

const OLD: &str = "com.lkjsxc.lkjstr";
const NEW: &str = "com.lkjsxc.lava89";

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn home() -> tree::Result<PathBuf> {
    env::var_os("HOME")
        .map(PathBuf::from)
        .ok_or_else(tree::rejected)
}

fn base() -> tree::Result<PathBuf> {
    #[cfg(target_os = "linux")]
    {
        if let Some(path) = env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
        {
            return Ok(path);
        }
        Ok(home()?.join(".local/share"))
    }
    #[cfg(target_os = "windows")]
    {
        env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .ok_or_else(tree::rejected)
    }
    #[cfg(target_os = "macos")]
    {
        Ok(home()?.join("Library/WebKit"))
    }
}

#[cfg(target_os = "linux")]
fn lock(id: &str) -> tree::Result<zbus::blocking::Connection> {
    zbus::blocking::connection::Builder::session()
        .and_then(|builder| builder.name(format!("{id}.SingleInstance")))
        .and_then(|builder| {
            builder
                .replace_existing_names(false)
                .allow_name_replacements(false)
                .build()
        })
        .map_err(|_| tree::rejected())
}

#[cfg(target_os = "macos")]
struct Lock {
    _listener: std::os::unix::net::UnixListener,
    path: PathBuf,
}
#[cfg(target_os = "macos")]
impl Drop for Lock {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}
#[cfg(target_os = "macos")]
fn lock(id: &str) -> tree::Result<Lock> {
    let path = PathBuf::from(format!("/tmp/{}_si.sock", id.replace(['.', '-'], "_")));
    let listener = std::os::unix::net::UnixListener::bind(&path)?;
    Ok(Lock {
        _listener: listener,
        path,
    })
}

#[cfg(target_os = "windows")]
struct Lock(windows_sys::Win32::Foundation::HANDLE);
#[cfg(target_os = "windows")]
impl Drop for Lock {
    fn drop(&mut self) {
        unsafe {
            windows_sys::Win32::System::Threading::ReleaseMutex(self.0);
            windows_sys::Win32::Foundation::CloseHandle(self.0);
        }
    }
}
#[cfg(target_os = "windows")]
fn lock(id: &str) -> tree::Result<Lock> {
    use windows_sys::Win32::{Foundation::*, System::Threading::*};
    let name: Vec<u16> = format!("{id}-sim").encode_utf16().chain(Some(0)).collect();
    let mutex = unsafe { CreateMutexW(std::ptr::null(), 1, name.as_ptr()) };
    if mutex.is_null() {
        return Err(tree::rejected());
    }
    if unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
        unsafe { CloseHandle(mutex) };
        return Err(tree::rejected());
    }
    Ok(Lock(mutex))
}

fn existing(path: &Path) -> tree::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() && !meta.file_type().is_symlink() => {
            Ok(fs::read_dir(path)?.next().is_some())
        }
        Ok(_) => Err(tree::rejected()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

// Called after the new single-instance plugin has acquired the new identity,
// but before constructing a WebView (which would make the destination nonempty).
pub fn first_start() -> tree::Result<()> {
    let root = base()?;
    let old = root.join(OLD);
    let new = root.join(NEW);
    if !tree::destination_empty(&new)? {
        return Ok(());
    }
    if env::args_os().any(|arg| arg == "--start-empty") {
        // Explicitly chosen by the reader; never remove the old profile.
        return Ok(());
    }
    if !existing(&old)? {
        return Ok(());
    }
    let _old = lock(OLD)?;
    tree::copy(&old, &new)
}

fn password() -> tree::Result<Zeroizing<Vec<u8>>> {
    let input = io::stdin();
    if input.is_terminal() {
        // The caller must use a non-echoing password prompt and pipe its bytes.
        return Err(tree::rejected());
    }
    let mut password = Zeroizing::new(Vec::new());
    input.take(1025).read_to_end(&mut password)?;
    while password.last().is_some_and(|b| matches!(b, b'\r' | b'\n')) {
        password.pop();
    }
    if !(12..=1024).contains(&password.len()) {
        return Err(tree::rejected());
    }
    Ok(password)
}

/// Explicit CLI action, before either app opens a WebView. Password via stdin,
/// never argv. Back up an old profile while leaving the original untouched.
pub fn cli() -> Option<tree::Result<()>> {
    let mut args = env::args_os().skip(1);
    let command = args.next()?;
    if command != "--backup-key-and-workspace" && command != "--restore-workspace" {
        return None;
    }
    Some((|| {
        let file = PathBuf::from(args.next().ok_or_else(tree::rejected)?);
        if args.next().is_some() {
            return Err(tree::rejected());
        }
        let root = base()?;
        let password = password()?;
        if command == "--backup-key-and-workspace" {
            let _old = lock(OLD)?;
            archive::export(&root.join(OLD), &file, &password)
        } else {
            let _new = lock(NEW)?;
            archive::import(&file, &root.join(NEW), &password)
        }
    })())
}

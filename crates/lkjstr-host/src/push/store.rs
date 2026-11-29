use super::config::endpoint;
use super::webpush::Keys;
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use std::{
    fs::{self, OpenOptions},
    os::unix::fs::OpenOptionsExt,
    path::Path,
    sync::{Mutex, MutexGuard},
};

pub(super) const MAX_ACCOUNTS: usize = 500;
pub(super) const MAX_DEVICES: usize = 5;
#[path = "store_fences.rs"]
mod fences;

const SEEN_SECONDS: u64 = 3 * 24 * 3600;
const MAX_SEEN_PER_DEVICE: usize = 2048;
const MAX_REQUESTS: usize = 8192;

#[derive(Clone)]
pub(super) struct Device {
    pub id: i64,
    pub account: String,
    pub endpoint: String,
    pub public: String,
    pub auth: String,
    pub kinds: u8,
    pub started: u64,
}

#[derive(Deserialize)]
pub(super) struct Subscription {
    pub endpoint: String,
    keys: SubscriptionKeys,
    pub kinds: Vec<u64>,
    #[serde(default)]
    pub language: Language,
}

#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Language {
    #[default]
    En,
    Ja,
}

#[derive(Deserialize)]
struct SubscriptionKeys {
    p256dh: String,
    auth: String,
}

#[derive(Deserialize)]
pub(super) struct Target {
    pub endpoint: String,
}

pub(super) struct Store(Mutex<Connection>);

#[derive(Debug)]
pub(super) enum Error {
    Storage,
    Accounts,
    Devices,
    Invalid,
    Replay,
    Busy,
    Missing,
}

impl From<rusqlite::Error> for Error {
    fn from(_: rusqlite::Error) -> Self {
        Self::Storage
    }
}

const DEVICE_COLUMNS: &str = "id,account,endpoint,public,auth,kinds,started,lang";

impl Store {
    pub fn open(state: &Path) -> std::io::Result<Self> {
        fs::create_dir_all(state)?;
        let db = state.join("subscriptions.sqlite3");
        OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .open(&db)?;
        let connection = Connection::open(db).map_err(std::io::Error::other)?;
        connection.execute_batch(
            "PRAGMA foreign_keys=ON;
             CREATE TABLE IF NOT EXISTS devices (
                 id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, endpoint TEXT NOT NULL,
                 public TEXT NOT NULL, auth TEXT NOT NULL, kinds INTEGER NOT NULL,
                 started INTEGER NOT NULL, tested INTEGER, lang TEXT NOT NULL,
                 UNIQUE(account,endpoint));
             CREATE TABLE IF NOT EXISTS requests (event TEXT PRIMARY KEY, expires INTEGER NOT NULL);
             CREATE INDEX IF NOT EXISTS request_expiry ON requests(expires);
             CREATE TABLE IF NOT EXISTS seen (
                 device INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
                 event TEXT NOT NULL, arrived INTEGER NOT NULL, PRIMARY KEY(device,event));
             CREATE INDEX IF NOT EXISTS recent_seen ON seen(device,arrived DESC);",
        ).map_err(std::io::Error::other)?;
        Ok(Self(Mutex::new(connection)))
    }

    fn connection(&self) -> Result<MutexGuard<'_, Connection>, Error> {
        self.0.lock().map_err(|_| Error::Storage)
    }

    pub fn enroll(
        &self,
        account: &str,
        sub: Subscription,
        now: u64,
        fixture: bool,
    ) -> Result<(), Error> {
        let kinds = sub
            .kinds
            .iter()
            .try_fold(0, |mask, kind| {
                super::policy::kind_bit(*kind).map(|bit| mask | bit)
            })
            .filter(|_| sub.kinds.len() <= super::policy::KINDS.len())
            .ok_or(Error::Invalid)?;
        endpoint(&sub.endpoint, fixture).ok_or(Error::Invalid)?;
        Keys::parse(&sub.keys.p256dh, &sub.keys.auth).ok_or(Error::Invalid)?;
        let mut conn = self.connection()?;
        let tx = conn.transaction()?;
        let existing = tx
            .query_row(
                "SELECT public,auth FROM devices WHERE account=?1 AND endpoint=?2",
                params![account, sub.endpoint],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )
            .optional()?;
        if existing.is_none() {
            let devices: usize = tx.query_row(
                "SELECT COUNT(*) FROM devices WHERE account=?1",
                [account],
                |r| r.get(0),
            )?;
            if devices >= MAX_DEVICES {
                return Err(Error::Devices);
            }
            if devices == 0 {
                let accounts: usize =
                    tx.query_row("SELECT COUNT(DISTINCT account) FROM devices", [], |r| {
                        r.get(0)
                    })?;
                if accounts >= MAX_ACCOUNTS {
                    return Err(Error::Accounts);
                }
            }
        }
        if existing.is_some_and(|(key, auth)| key != sub.keys.p256dh || auth != sub.keys.auth) {
            tx.execute(
                "DELETE FROM devices WHERE account=?1 AND endpoint=?2",
                params![account, sub.endpoint],
            )?;
        }
        let lang = match sub.language {
            Language::En => "en",
            Language::Ja => "ja",
        };
        tx.execute(
            "INSERT INTO devices (account,endpoint,public,auth,kinds,started,lang)
             VALUES (?1,?2,?3,?4,?5,?6,?7)
             ON CONFLICT(account,endpoint) DO UPDATE SET kinds=excluded.kinds,lang=excluded.lang",
            params![
                account,
                sub.endpoint,
                sub.keys.p256dh,
                sub.keys.auth,
                kinds,
                now,
                lang
            ],
        )?;
        Ok(tx.commit()?)
    }

    pub fn remove(&self, account: &str, target: &str) -> Result<(), Error> {
        self.connection()?.execute(
            "DELETE FROM devices WHERE account=?1 AND endpoint=?2",
            params![account, target],
        )?;
        Ok(())
    }

    pub fn expire(&self, id: i64) -> Result<(), Error> {
        self.connection()?
            .execute("DELETE FROM devices WHERE id=?1", [id])?;
        Ok(())
    }

    pub fn devices(&self) -> Result<Vec<Device>, Error> {
        let conn = self.connection()?;
        let mut stmt =
            conn.prepare(&format!("SELECT {DEVICE_COLUMNS} FROM devices ORDER BY id"))?;
        Ok(stmt.query_map([], device)?.collect::<Result<_, _>>()?)
    }

    pub fn get(&self, id: i64) -> Result<Option<(Device, Language)>, Error> {
        let sql = format!("SELECT {DEVICE_COLUMNS} FROM devices WHERE id=?1");
        Ok(self
            .connection()?
            .query_row(&sql, [id], |row| Ok((device(row)?, language(row)?)))
            .optional()?)
    }
}

fn device(row: &rusqlite::Row<'_>) -> rusqlite::Result<Device> {
    Ok(Device {
        id: row.get(0)?,
        account: row.get(1)?,
        endpoint: row.get(2)?,
        public: row.get(3)?,
        auth: row.get(4)?,
        kinds: row.get(5)?,
        started: row.get(6)?,
    })
}

fn language(row: &rusqlite::Row<'_>) -> rusqlite::Result<Language> {
    Ok(if row.get::<_, String>(7)? == "ja" {
        Language::Ja
    } else {
        Language::En
    })
}

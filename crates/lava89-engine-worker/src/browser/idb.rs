//! IndexedDB: events (newest-first reload) and kv records for
//! workspace, accounts, settings and relay scores. Usable from a window or worker.

use std::cell::RefCell;
use std::rc::Rc;

use js_sys::{Promise, Reflect};
use lava89_core::cache::Record;
use wasm_bindgen::{JsCast, JsValue, closure::Closure};
use web_sys::{IdbCursorDirection, IdbDatabase, IdbRequest};

pub use super::idb_commit::kv_commit;
pub use super::idb_contexts::{put as put_read_contexts, read as read_contexts};
pub use super::idb_events::metadata;
pub use super::idb_open::{open, open_named};
pub use super::idb_retention::run as retain;

type Step = Closure<dyn FnMut(web_sys::Event)>;

/// One owner per pending request, including the callback that never fires.
/// Detach before dropping Rust closures on success, error, timeout or cancellation.
pub(super) struct RequestHandlers {
    request: IdbRequest,
    _success: Option<Step>,
    _error: Option<Step>,
}

impl RequestHandlers {
    pub(super) fn new(request: &IdbRequest) -> Self {
        Self {
            request: request.clone(),
            _success: None,
            _error: None,
        }
    }

    pub(super) fn set(&mut self, success: Step, error: Step) {
        self.request
            .set_onsuccess(Some(success.as_ref().unchecked_ref()));
        self.request
            .set_onerror(Some(error.as_ref().unchecked_ref()));
        self._success = Some(success);
        self._error = Some(error);
    }
}

impl Drop for RequestHandlers {
    fn drop(&mut self) {
        self.request.set_onsuccess(None);
        self.request.set_onerror(None);
    }
}

fn err(value: JsValue) -> String {
    value
        .as_string()
        .or_else(|| Reflect::get(&value, &"message".into()).ok()?.as_string())
        .unwrap_or_else(|| "IndexedDB error".to_owned())
}

pub(super) fn settle(request: &IdbRequest) -> (Promise, RequestHandlers) {
    let mut handlers = RequestHandlers::new(request);
    let promise = Promise::new(&mut |resolve, reject| {
        let ok_request = request.clone();
        let on_ok = Closure::<dyn FnMut(web_sys::Event)>::new(move |_| {
            let _ = resolve.call1(
                &JsValue::NULL,
                &ok_request.result().unwrap_or(JsValue::NULL),
            );
        });
        let on_err = Closure::<dyn FnMut(web_sys::Event)>::new(move |_| {
            let _ = reject.call1(&JsValue::NULL, &"request failed".into());
        });
        handlers.set(on_ok, on_err);
    });
    (promise, handlers)
}

pub async fn kv_get(db: &IdbDatabase, key: &str) -> Result<Option<String>, String> {
    let tx = db.transaction_with_str("kv").map_err(err)?;
    let request = tx
        .object_store("kv")
        .map_err(err)?
        .get(&key.into())
        .map_err(err)?;
    let (done, _handlers) = settle(&request);
    let value = super::promise::bounded(
        done,
        15,
        "Local storage did not answer. Reload to try again.",
        move || {
            let _ = tx.abort();
        },
    )
    .await
    .map_err(err)?;
    Ok(value.as_string())
}

pub async fn kv_put(db: &IdbDatabase, key: &str, value: &str) -> Result<(), String> {
    kv_commit(db, &[(key.to_owned(), Some(value.to_owned()))]).await
}

/// Bounded stored records, newest first; old rows carry no trusted receipt.
pub async fn newest_events(db: &IdbDatabase, limit: usize) -> Result<Vec<Record>, String> {
    if let Some(rows) = super::idb_events::newest(db, limit).await? {
        return Ok(rows);
    }
    newest_cursor(db, limit).await
}

/// Stored records at or before `upper` (strictly before when `open`), newest first.
/// Startup warm-up pages older history with this after views have opened.
pub async fn events_before(
    db: &IdbDatabase,
    upper: u64,
    open: bool,
    limit: usize,
) -> Result<Vec<Record>, String> {
    let range =
        web_sys::IdbKeyRange::upper_bound_with_open(&(upper as f64).into(), open).map_err(err)?;
    if let Some(rows) = super::idb_events::newest_in(db, &range, limit).await? {
        return Ok(rows);
    }
    newest_cursor_in(db, &range, limit).await
}

// Capability and malformed-row fallback retains the exact valid-row cursor limit.
async fn newest_cursor(db: &IdbDatabase, limit: usize) -> Result<Vec<Record>, String> {
    newest_cursor_in(db, &JsValue::NULL, limit).await
}

async fn newest_cursor_in(
    db: &IdbDatabase,
    range: &JsValue,
    limit: usize,
) -> Result<Vec<Record>, String> {
    let tx = db.transaction_with_str("events").map_err(err)?;
    let index = tx
        .object_store("events")
        .map_err(err)?
        .index("created_at")
        .map_err(err)?;
    let request = index
        .open_cursor_with_range_and_direction(range, IdbCursorDirection::Prev)
        .map_err(err)?;
    let rows = Rc::new(RefCell::new(Vec::new()));
    let mut handlers = RequestHandlers::new(&request);
    let done = Promise::new(&mut |resolve, reject| {
        let rows = rows.clone();
        let cursor_request = request.clone();
        let failed = reject.clone();
        let step = Closure::<dyn FnMut(web_sys::Event)>::new(move |_| {
            let cursor = cursor_request.result().unwrap_or(JsValue::NULL);
            if cursor.is_null() || rows.borrow().len() >= limit {
                let _ = resolve.call0(&JsValue::NULL);
                return;
            }
            let cursor: web_sys::IdbCursorWithValue = cursor.unchecked_into();
            if let Some(record) = cursor.value().ok().and_then(super::idb_events::read) {
                rows.borrow_mut().push(record);
            }
            if cursor.continue_().is_err() {
                let _ = failed.call1(&JsValue::NULL, &"cursor stopped".into());
            }
        });
        let on_err = Closure::<dyn FnMut(web_sys::Event)>::new(move |_| {
            let _ = reject.call1(&JsValue::NULL, &"cursor failed".into());
        });
        handlers.set(step, on_err);
    });
    let result = super::promise::bounded(
        done,
        15,
        "Local cache did not answer. Reload to try again.",
        move || {
            let _ = tx.abort();
        },
    )
    .await;
    drop(handlers);
    result.map_err(err)?;
    let out = std::mem::take(&mut *rows.borrow_mut());
    Ok(out)
}

/// Total rows in the events store.
pub async fn count_events(db: &IdbDatabase) -> Result<u32, String> {
    let tx = db.transaction_with_str("events").map_err(err)?;
    let request = tx
        .object_store("events")
        .map_err(err)?
        .count()
        .map_err(err)?;
    let (done, _handlers) = settle(&request);
    let value = super::promise::bounded(
        done,
        15,
        "Local storage did not answer. Reload to try again.",
        move || {
            let _ = tx.abort();
        },
    )
    .await
    .map_err(err)?;
    Ok(value.as_f64().unwrap_or(0.0) as u32)
}

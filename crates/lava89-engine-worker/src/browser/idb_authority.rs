//! Stable, origin-wide storage authority. Never derive the lock from a bundle URL.
use js_sys::{Array, Function, Object, Promise, Reflect};
use wasm_bindgen::{JsCast, JsValue, closure::Closure};
use web_sys::{AbortController, AbortSignal, IdbDatabase};

pub(super) const OLD_DATABASE: &str = "lkjstr-wasm";
pub(super) const MARKER: &str = "storage-authority-migrated-v1";
const LOCK: &str = "lava89-storage-authority-v1";
const CHANNEL: &str = "lava89-storage-reload-v1";

fn unavailable(_: JsValue) -> String {
    "Storage authority unavailable".into()
}

type Callback = Closure<dyn FnMut(JsValue) -> Promise>;
pub(super) struct Guard {
    release: Function,
    abort: AbortController,
    _callback: Callback,
}
impl Drop for Guard {
    fn drop(&mut self) {
        self.abort.abort();
        let _ = self.release.call0(&JsValue::NULL);
    }
}

pub(super) fn notify() {
    if let Ok(channel) = web_sys::BroadcastChannel::new(CHANNEL) {
        let _ = channel.post_message(&"reload".into());
        channel.close();
    }
}

// Strictly distinguish a missing marker from malformed or unreadable storage.
// Any present marker is a fence, not a reason to keep using stale authority.
pub(super) async fn check(db: &IdbDatabase) -> Result<(), String> {
    if db.name() != OLD_DATABASE {
        return Ok(());
    }
    let tx = db.transaction_with_str("kv").map_err(unavailable)?;
    let request = tx
        .object_store("kv")
        .and_then(|store| store.get(&MARKER.into()))
        .map_err(unavailable)?;
    let (done, _handlers) = super::idb::settle(&request);
    let value = super::promise::bounded(done, 15, "Storage authority unavailable", move || {
        let _ = tx.abort();
    })
    .await
    .map_err(unavailable)?;
    if !value.is_undefined() {
        notify();
        return Err("Storage moved. Reload to update.".into());
    }
    Ok(())
}

pub(super) async fn writer(
    db: &IdbDatabase,
    signal: Option<&AbortSignal>,
) -> Result<Option<Guard>, String> {
    // The standalone library has its own independent namespace and lock.
    if db.name() != OLD_DATABASE {
        return Ok(None);
    }
    super::abort::check(signal).map_err(unavailable)?;
    let navigator = Reflect::get(&js_sys::global(), &"navigator".into()).map_err(unavailable)?;
    let locks = Reflect::get(&navigator, &"locks".into()).map_err(unavailable)?;
    let request = Reflect::get(&locks, &"request".into())
        .and_then(|value| value.dyn_into::<Function>())
        .map_err(unavailable)?;
    let abort = AbortController::new().map_err(unavailable)?;
    let options = Object::new();
    Reflect::set(&options, &"signal".into(), &abort.signal()).map_err(unavailable)?;
    Reflect::set(&options, &"mode".into(), &"shared".into()).map_err(unavailable)?;

    let mut entered = None;
    let acquired = Promise::new(&mut |resolve, _| entered = Some(resolve));
    let entered = entered.ok_or("Storage authority unavailable")?;
    let mut release = None;
    let hold = Promise::new(&mut |resolve, _| release = Some(resolve));
    let callback = Callback::new(move |_| {
        let _ = entered.call0(&JsValue::NULL);
        hold.clone()
    });
    let guard = Guard {
        release: release.ok_or("Storage authority unavailable")?,
        abort,
        _callback: callback,
    };
    let pending = request
        .call3(&locks, &LOCK.into(), &options, guard._callback.as_ref())
        .and_then(|value| value.dyn_into::<Promise>())
        .map_err(unavailable)?;
    let race = Promise::race(&Array::of2(&acquired, &pending));
    super::promise::bounded_ms_for(race, 15_000, "Storage authority unavailable", || {}, signal)
        .await
        .map_err(unavailable)?;
    super::abort::check(signal).map_err(unavailable)?;
    check(db).await?;
    super::abort::check(signal).map_err(unavailable)?;
    Ok(Some(guard))
}

// Only the next migration schema closes a cooperating old connection. The
// older, pre-fence bundle deliberately keeps its connection open and blocks
// that upgrade until its host stops. No old account store is deleted.
pub(super) fn install_version_fence(db: &IdbDatabase) {
    if db.name() != OLD_DATABASE {
        return;
    }
    let callback = Closure::<dyn FnMut(web_sys::IdbVersionChangeEvent)>::new(
        move |event: web_sys::IdbVersionChangeEvent| {
            if event.new_version().is_some_and(|version| version >= 4.0)
                && let Some(db) = event
                    .target()
                    .and_then(|target| target.dyn_into::<IdbDatabase>().ok())
            {
                db.close();
                notify();
            }
        },
    );
    // The native connection owns this listener; its JS lifetime releases the
    // Rust closure. It does not capture the database or a Host.
    db.set_onversionchange(Some(callback.into_js_value().unchecked_ref()));
}

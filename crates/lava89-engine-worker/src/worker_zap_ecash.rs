//! Only public keyset material is fetched; never sends a proof or wallet identifier.
use super::*;
use lava89_core::engine::native_wallet::{Keyset, keyset};
use serde_json::Value;
use web_sys::AbortController;

type Key = (String, String);
pub(super) fn pump(host: &Rc<RefCell<Host>>) {
    let jobs = host
        .borrow_mut()
        .engine
        .zaps
        .receipts
        .nutzaps
        .take_requests();
    for key in jobs {
        let Ok(controller) = AbortController::new() else {
            host.borrow_mut()
                .engine
                .zaps
                .receipts
                .nutzaps
                .complete(key, None);
            continue;
        };
        host.borrow_mut()
            .zaps
            .ecash
            .insert(key.clone(), controller.clone());
        let weak = Rc::downgrade(host);
        wasm_bindgen_futures::spawn_local(async move {
            let result = material(&key, &controller).await;
            if let Some(host) = weak.upgrade() {
                let mut h = host.borrow_mut();
                h.zaps.ecash.remove(&key);
                if !h.stopped {
                    h.engine.zaps.receipts.nutzaps.complete(key, result);
                    h.wake();
                }
            }
        });
    }
}
async fn material((mint, id): &Key, controller: &AbortController) -> Option<Keyset> {
    let get = |path: String| {
        let url = format!("{mint}/v1/{path}");
        let signal = controller.signal();
        async move {
            let response = crate::browser::http_public::get(&url, 5000, &signal)
                .await
                .ok()?;
            if response.status != 200 || response.final_url != url {
                return None;
            }
            serde_json::from_str::<Value>(&response.body).ok()
        }
    };
    let meta = get("keysets".into()).await?;
    let rows = meta["keysets"].as_array()?;
    if rows.len() > 256 {
        return None;
    }
    let mut found = rows.iter().filter(|v| v["id"] == id.as_str());
    let meta = found.next()?;
    if found.next().is_some() {
        return None;
    }
    let keys = get(format!("keys/{id}")).await?;
    let rows = keys["keysets"].as_array()?;
    if rows.len() != 1 {
        return None;
    }
    // A historical proof's DLEQ remains valid after keyset expiry.
    keyset(meta, &rows[0], 0)
}

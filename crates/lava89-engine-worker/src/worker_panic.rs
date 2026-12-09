//! A panic leaves the WASM instance unusable. Name it to the entry script,
//! which tells every page and closes this Worker so the pages start a fresh one.
use wasm_bindgen::{JsCast, JsValue};

pub(super) fn report_panics() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        std::panic::set_hook(Box::new(|info| {
            let global = js_sys::global();
            let hook = js_sys::Reflect::get(&global, &JsValue::from_str("lava89EngineStopped"));
            if let Ok(hook) = hook.and_then(|hook| hook.dyn_into::<js_sys::Function>()) {
                let _ = hook.call1(&JsValue::UNDEFINED, &JsValue::from_str(&info.to_string()));
            }
        }));
    });
}

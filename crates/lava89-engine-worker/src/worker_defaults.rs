//! Relay usage is supplied explicitly by the frontend.
use super::*;
pub(super) fn initial_engine() -> Engine {
    let mut engine = Engine::new();
    // The hosted application is HTTPS and its CSP permits only secure relay
    // transports. Loopback HTTP fixtures retain ws support.
    let global = js_sys::global();
    let secure = js_sys::Reflect::get(&global, &"location".into())
        .ok()
        .and_then(|location| js_sys::Reflect::get(&location, &"protocol".into()).ok())
        .and_then(|protocol| protocol.as_string())
        .is_some_and(|protocol| protocol == "https:");
    engine.network.set_secure_transport_only(secure);
    engine.calendar = Box::new(super::calendar::BrowserCalendar::default());
    engine
}

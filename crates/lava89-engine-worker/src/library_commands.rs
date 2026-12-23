use super::*;
use serde_json::json;

#[cfg(not(feature = "library-read"))]
fn relays(urls: Vec<String>) -> Result<Vec<String>, &'static str> {
    Ok(urls)
}

// The reader accepts explicit WebSocket endpoints. Browser URL parsing avoids
// shipping an additional IDNA implementation with this transport.
#[cfg(feature = "library-read")]
fn relays(urls: Vec<String>) -> Result<Vec<String>, &'static str> {
    urls.into_iter()
        .map(|raw| {
            let url = web_sys::Url::new(&raw).map_err(|_| "invalid-relays")?;
            if !matches!(url.protocol().as_str(), "ws:" | "wss:")
                || url.host().is_empty()
                || !url.username().is_empty()
                || !url.password().is_empty()
            {
                return Err("invalid-relays");
            }
            url.set_hash("");
            Ok(url.href())
        })
        .collect()
}

impl LibraryHandle {
    pub(super) fn command(&self, input: JsValue) -> Result<(), JsValue> {
        let msg: Value = serde_wasm_bindgen::from_value(input)
            .map_err(|_| JsValue::from_str("invalid-command"))?;
        let req = msg["req"].as_str().unwrap_or("");
        let sub = msg["sub"].as_str().unwrap_or("");
        {
            let mut h = self.host.borrow_mut();
            if h.stopped {
                return Err("closed".into());
            }
            let result = match msg["t"].as_str() {
                Some("relays") => serde_json::from_value(msg["relays"].clone())
                    .map_err(|_| "invalid-relays")
                    .and_then(relays)
                    .and_then(|urls| h.core.configure(urls, now())),
                #[cfg(not(feature = "library-read"))]
                Some("auth-init") => h
                    .core
                    .enable_auth(msg["pubkey"].as_str().unwrap_or(""), now()),
                #[cfg(not(feature = "library-read"))]
                Some("auth-reply" | "auth-declined") => {
                    if let (Some(relay), Some(token)) = (
                        msg["relay"].as_str(),
                        msg["token"].as_str().and_then(|s| s.parse().ok()),
                    ) {
                        let event = (msg["t"] == "auth-reply").then_some(&msg["event"]);
                        h.core.auth_reply(relay, token, event, now());
                    }
                    Ok(())
                }
                #[cfg(not(feature = "library-read"))]
                Some("query") => serde_json::from_value(msg["filters"].clone())
                    .map_err(|_| "invalid-filter")
                    .and_then(|filters| h.core.query(sub.into(), filters, now())),
                Some("subscribe") => serde_json::from_value(msg["filters"].clone())
                    .map_err(|_| "invalid-filter")
                    .and_then(|filters| h.core.subscribe(sub.into(), filters, now())),
                Some("unsubscribe") => {
                    h.core.unsubscribe(sub, now());
                    Ok(())
                }
                #[cfg(not(feature = "library-read"))]
                Some("publish") => {
                    let timeout = msg["timeout"].as_u64().unwrap_or(10_000);
                    h.core
                        .publish(req.into(), msg["event"].clone(), timeout, now())
                }
                _ => Err("invalid-command"),
            };
            if let Err(code) = result {
                h.emit(json!({"t":"error","req":req,"sub":sub,"message":code}));
            } else if msg["t"] == "subscribe" || msg["t"] == "query" {
                h.emit(json!({"t":"subscribed","sub":sub,"relays":h.core.relay_urls()}));
            } else if msg["t"] == "relays" {
                h.emit(json!({"t":"configured","req":req,"relays":h.core.relay_urls()}));
            }
        }
        pump(&self.host);
        Ok(())
    }
}

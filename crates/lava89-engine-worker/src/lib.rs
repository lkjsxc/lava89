//! Worker host for the pure engine. No DOM, UI framework or global mutable state.
pub mod browser;
#[cfg(all(target_arch = "wasm32", not(feature = "library-only")))]
mod worker;
pub use lava89_core::engine::*;
#[cfg(all(target_arch = "wasm32", not(feature = "library-only")))]
pub use worker::{start, start_port_host, start_shared};

#[cfg(all(target_arch = "wasm32", not(feature = "library-only")))]
mod measure;

#[cfg(any(all(target_arch = "wasm32", not(feature = "library-only")), test))]
mod turn_pace;
#[cfg(any(all(target_arch = "wasm32", not(feature = "library-only")), test))]
mod wallet_grant;
#[cfg(any(all(target_arch = "wasm32", not(feature = "library-only")), test))]
mod work_counters;

#[cfg(test)]
mod tests {
    #[test]
    fn layout_weights_roundtrip_exactly() {
        let plaintext = r#"{"sizes":[0.36144472434590325,0.6385552756540968]}"#;
        let parsed = serde_json::from_str::<serde_json::Value>(plaintext);
        assert_eq!(
            parsed.ok().and_then(|value| value["sizes"][0].as_f64()),
            Some(0.36144472434590325)
        );
    }
}

#[cfg(all(target_arch = "wasm32", feature = "library-only"))]
mod library;
#[cfg(all(target_arch = "wasm32", feature = "library-only"))]
pub use library::start_library;

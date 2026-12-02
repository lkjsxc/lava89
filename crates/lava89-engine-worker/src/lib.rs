//! Worker host for the pure engine. No DOM, UI framework or global mutable state.
pub mod browser;
#[cfg(target_arch = "wasm32")]
mod worker;
pub use lava89_core::engine::*;
#[cfg(target_arch = "wasm32")]
pub use worker::{start, start_port_host, start_shared};

#[cfg(target_arch = "wasm32")]
mod measure;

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

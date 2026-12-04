//! Only compiled by the local Linux profile integration gate.
use tauri::{AppHandle, Wry};

#[tauri::command]
pub fn profile_proof(app: AppHandle<Wry>, ok: bool) -> Result<(), String> {
    let report = std::env::var_os("LAVA89_PROFILE_PROOF_REPORT").ok_or("missing fixture report")?;
    std::fs::write(report, if ok { "ok" } else { "failed" })
        .map_err(|_| "fixture report failed")?;
    if std::env::var_os("LAVA89_PROFILE_PROOF_HOLD").is_none() || !ok {
        app.exit(if ok { 0 } else { 1 });
    }
    Ok(())
}

pub fn start(start: String) -> String {
    if std::env::var_os("LAVA89_PROFILE_PROOF_REPORT").is_none() {
        return start;
    }
    let mode = std::env::var("LAVA89_PROFILE_PROOF_MODE").unwrap_or_default();
    assert!(matches!(mode.as_str(), "seed" | "read" | "fresh" | "link"));
    let path = if mode == "link" && start == "/nostr:note1abc" {
        "cold-link"
    } else {
        "ordinary"
    };
    format!("/profile-proof.html?mode={mode}&path={path}")
}

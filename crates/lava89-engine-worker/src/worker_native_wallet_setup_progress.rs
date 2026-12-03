//! Public, bounded progress for the explicit setup request. No approvals or secrets in intermediate states.
use super::*;
use lava89_core::engine::native_wallet as wallet;
use std::collections::BTreeSet;

pub(super) fn report(host: &Rc<RefCell<Host>>, job: &Job, state: &Value) {
    let mut h = host.borrow_mut();
    if check(&h, job).is_ok() {
        h.native_wallet.state = Some(state.clone());
        broadcast(&h, state);
    }
}
pub(super) async fn preflight(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    state: &mut Value,
    mints: &[String],
    confirm: bool,
) -> Result<Vec<wallet::MintPreview>, &'static str> {
    if !(1..=4).contains(&mints.len()) {
        return Err("limit");
    }
    let mut seen = BTreeSet::new();
    let mut previews = Vec::new();
    let mut rows = vec![json!({"phase":"checking"}); mints.len()];
    for (i, raw) in mints.iter().enumerate() {
        check(&host.borrow(), job)?;
        let result = async {
            let url = wallet::mint_url(raw).ok_or("invalid-mint")?;
            if !seen.insert(url.clone()) {
                return Err("invalid-mint");
            }
            let info = setup::get(job, &url, "info").await?;
            let sets = setup::get(job, &url, "keysets").await?;
            let keys = setup::get(job, &url, "keys").await?;
            mint::cors(job, &url).await?;
            wallet::mint_preview(&url, &info, &sets, &keys).ok_or("invalid-mint")
        }
        .await;
        rows[i] = match result {
            Ok(preview) => {
                previews.push(preview);
                json!({"phase":"ready"})
            }
            Err(error) => json!({"phase":"problem","error":error}),
        };
        state["operations"][0]["setupMints"] = json!(rows);
        report(host, job, state);
    }
    if previews.is_empty() || (confirm && previews.len() != mints.len()) {
        return Err("invalid-mint");
    }
    Ok(previews)
}

pub(super) fn copy_progress(previous: &Value, state: &mut Value, id: &str) {
    if previous["operations"][0]["id"] == id {
        for field in ["setupMints", "setupProgress"] {
            if !previous["operations"][0][field].is_null() {
                state["operations"][0][field] = previous["operations"][0][field].clone();
            }
        }
    }
}

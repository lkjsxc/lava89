//! Two bounded GETs, with no payment authority; only a verified invoice reaches the existing preview.
use super::*;
use lava89_core::engine::native_wallet::address::{self, Address};

async fn get(job: &Job, url: &str, missing: &'static str) -> Result<Value, &'static str> {
    let response = crate::browser::http::request_for_signal(
        url,
        "application/json",
        64 * 1024,
        "GET",
        (None, None, None),
        5000,
        Some(&job.signal),
    )
    .await
    .map_err(|_| "address-unanswered")?;
    if response.status == 404 || response.status == 410 {
        return Err(missing);
    }
    if response.status != 200 || response.final_url != url {
        return Err("address-unanswered");
    }
    serde_json::from_str(&response.body).map_err(|_| missing)
}
pub(in super::super) async fn lookup_state(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    req: &receive::Request,
) -> Result<Value, &'static str> {
    let mut state = req.base.clone();
    state["operations"] = json!([lookup(job, req).await]);
    check(&host.borrow(), job)?;
    Ok(state)
}
pub(super) async fn lookup(job: &Job, req: &receive::Request) -> Value {
    let input = req.raw["address"].as_str().unwrap_or("");
    let mut op = json!({"id":req.id,"type":"withdraw-address","phase":"failed","retryable":false});
    let result = async {
        let target = address::target(input)?;
        op["addressDomain"] = json!(target.host_str());
        let v = get(job, target.as_str(), "address-not-found").await?;
        address::provider(input, &target, &v, crate::measure::epoch_now())
    }
    .await;
    match result {
        Ok(provider) => {
            op["phase"] = json!("complete");
            op["withdrawAddress"] = json!(provider);
        }
        Err(e) => op["error"] = json!(e),
    }
    op
}
pub(super) async fn quote(
    host: &Rc<RefCell<Host>>,
    job: &Job,
    loaded: &read::Loaded,
    req: &receive::Request,
) -> Value {
    let mut op =
        json!({"id":req.id,"type":"withdraw-address-quote","phase":"failed","retryable":false});
    let result = async {
        let a: Address =
            serde_json::from_value(req.base["operations"][0]["withdrawAddress"].clone())
                .map_err(|_| "address-unanswered")?;
        if req.raw["address"] != a.input {
            return Err("address-unanswered");
        }
        op["withdrawAddress"] = json!(a);
        op["addressDomain"] = json!(a.domain);
        let amount = req.raw["amount"].as_u64().ok_or("address-range")?;
        let comment = req.raw["comment"].as_str().unwrap_or("");
        let callback = a.request(amount, comment, crate::measure::epoch_now())?;
        let value = get(job, callback.as_str(), "address-mismatch").await?;
        let invoice = a.invoice(&value, amount)?;
        check(&host.borrow(), job)?;
        withdraw_quote::preview(host, job, loaded, &json!({"invoice":invoice})).await
    }
    .await;
    match result {
        Ok(q) => {
            op["phase"] = json!("complete");
            op["withdrawQuote"] = json!(q);
        }
        Err(e) => op["error"] = json!(e),
    }
    op
}

use super::*;

pub(super) async fn cors(job: &Job, url: &str) -> Result<(), &'static str> {
    let y =
        lava89_core::engine::native_wallet::hash_to_curve("lava89 public CORS capability probe")
            .ok_or("internal")?;
    let endpoint = format!("{url}/v1/checkstate");
    let body = JsValue::from_str(&json!({"Ys":[y]}).to_string());
    let response = crate::browser::http::request_for_signal(
        &endpoint,
        "application/json",
        16 * 1024,
        "POST",
        (Some(&body), Some("application/json"), None),
        5000,
        Some(&job.signal),
    )
    .await
    .map_err(|_| "invalid-mint")?;
    let value: Value = serde_json::from_str(&response.body).map_err(|_| "invalid-mint")?;
    if response.status != 200
        || response.final_url != endpoint
        || value["states"].as_array().is_none_or(|s| s.len() != 1)
        || value["states"][0]["Y"] != y
        || value["states"][0]["state"] != "UNSPENT"
    {
        return Err("invalid-mint");
    }
    Ok(())
}

pub(super) async fn check_mint(job: &Job, url: &str, ys: Vec<&String>) -> Option<Value> {
    if ys.is_empty() {
        return Some(json!({"states":[]}));
    }
    if job.signal.aborted() {
        return None;
    }
    let body = JsValue::from_str(&json!({"Ys":ys}).to_string());
    let endpoint = format!("{url}/v1/checkstate");
    let response = crate::browser::http::request_for_signal(
        &endpoint,
        "application/json",
        512 * 1024,
        "POST",
        (Some(&body), Some("application/json"), None),
        10_000,
        Some(&job.signal),
    )
    .await
    .ok()?;
    if response.status != 200 || response.final_url != endpoint {
        return None;
    }
    serde_json::from_str(&response.body).ok()
}

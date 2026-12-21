use super::*;
async fn fake() -> (fetch::Network, tokio::task::JoinHandle<()>) {
    let router = Router::new().route("/", get(|| async { axum::response::Html("<meta property='og:title' content='Local news'>") }))
        .route("/redirect", get(|| async { (StatusCode::FOUND, [("location", "/")]) }))
        .route("/private", get(|| async { (StatusCode::FOUND, [("location", "http://127.0.0.1/")]) }))
        .route("/loop", get(|| async { (StatusCode::FOUND, [("location", "/loop")]) }))
        .route("/large", get(|| async { axum::response::Html("x".repeat(fetch::MAX + 1)) }))
        // Pages longer than the budget are read up to it; what the prefix holds still names the page.
        .route("/long", get(|| async { axum::response::Html(format!("<meta property='og:title' content='Long page'>{}", "x".repeat(2 * fetch::MAX))) }))
        .route("/late-meta", get(|| async { axum::response::Html(format!("{}<meta property='og:title' content='Too late'>", "x".repeat(fetch::MAX))) }))
        .route("/oembed", get(|q: axum::extract::RawQuery| async move { let ok = q.0.is_some_and(|q| q.contains("v%3DdQw4w9WgXcQ")); if ok { Json(serde_json::json!({"title":"A video","author_name":"A channel","thumbnail_url":"https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"})).into_response() } else { (StatusCode::BAD_REQUEST, "Bad Request").into_response() } }))
        .route("/slow", get(|| async { tokio::time::sleep(std::time::Duration::from_secs(7)).await; axum::response::Html("late") }))
        .route("/embed", get(|| async { axum::response::Html("<link rel='alternate' type='application/json+oembed' href='/json'><title>Fallback</title>") }))
        .route("/r1", get(|| async { (StatusCode::FOUND, [("location", "/r2")]) }))
        .route("/r2", get(|| async { (StatusCode::FOUND, [("location", "/r3")]) }))
        .route("/r3", get(|| async { (StatusCode::FOUND, [("location", "/discovery")]) }))
        .route("/discovery", get(|| async { axum::response::Html("<link rel='alternate' type='application/json+oembed' href='/redirect-json'><title>Fallback</title>") }))
        .route("/redirect-json", get(|| async { (StatusCode::FOUND, [("location", "/json")]) }))
        .route("/json", get(|| async { Json(serde_json::json!({"title":"oEmbed title","provider_name":"Local"})) }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .unwrap_or_else(|_| unreachable!());
    let endpoint = listener.local_addr().ok();
    let task = tokio::spawn(async move {
        let _ = axum::serve(listener, router).await;
    });
    (fetch::Network::with_endpoint(endpoint), task)
}
#[tokio::test]
async fn fake_sites_redirect_budget_and_discovery() {
    let (network, task) = fake().await;
    for (path, title) in [
        ("/", "Local news"),
        ("/redirect", "Local news"),
        ("/embed", "oEmbed title"),
        ("/r1", "Fallback"),
        ("/long", "Long page"),
    ] {
        let u = security::target(&format!("http://public.test{path}"))
            .unwrap_or_else(|_| unreachable!());
        assert_eq!(
            network.preview(&u).await.ok().map(|v| v.title).as_deref(),
            Some(title)
        );
    }
    for path in ["/private", "/loop", "/large", "/late-meta", "/slow"] {
        let u = security::target(&format!("http://public.test{path}"))
            .unwrap_or_else(|_| unreachable!());
        assert!(network.preview(&u).await.is_err());
    }
    for (link, state, title) in [
        ("https://youtu.be/dQw4w9WgXcQ?t=5", "ready", "A video"),
        (
            "https://www.youtube.com/watch?v=xxxxxxxxxxx",
            "unavailable",
            "",
        ),
    ] {
        let u = security::target(link).unwrap_or_else(|_| unreachable!());
        let answer = network.preview(&u).await.unwrap_or_else(|_| unreachable!());
        let post = answer.post.as_ref().map(serde_json::to_value);
        let post = post.and_then(Result::ok).unwrap_or_default();
        assert_eq!(
            (post["state"].as_str(), answer.title.as_str()),
            (Some(state), title)
        );
    }
    task.abort();
}

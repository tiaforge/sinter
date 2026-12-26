//! `md.parse` in this process (the `markdown` feature): the call's placeholder is filled without a worker.
#![cfg(feature = "markdown")]
use axum::{Json, Router, body::Body, http::Request, routing::get};
use http_body_util::BodyExt;
use serde_json::json;
use sinter_axum::Embed;
use tower::ServiceExt;

async fn page(article: serde_json::Value) -> String {
    // the build's directory, removed when the test ends
    let dir = std::env::temp_dir().join(format!("sinter-axum-markdown-{}-{}", std::process::id(), article.to_string().len()));
    std::fs::create_dir_all(&dir).unwrap();
    let html =
        r#"<head><script type="application/json" data-sn="11"></script><script type="application/json" data-sn="12"></script></head>"#;
    std::fs::write(dir.join("article.html"), html).unwrap();
    let manifest = json!({ "version": 2, "compute": { "module": "sinter-compute.mjs", "worker": "sinter-compute-worker.mjs" }, "pages": [{
        "file": "article.html", "paths": ["/article"], "data": [{ "id": 11, "resource": "article", "src": ["/api/article"] }],
        "compute": [{ "id": 12, "fn": 0, "needs": ["article"], "markdown": ["article", "body"] }],
    }] });
    std::fs::write(dir.join("sinter-embed.json"), manifest.to_string()).unwrap();
    let api = Router::new().route("/api/article", get(move || async move { Json(json!({ "article": article })) }));
    let app = Router::new().layer(Embed::from_dir(&dir).api(api).build().unwrap());
    let app = Router::new().fallback_service(app);
    let res = app.oneshot(Request::get("/article").body(Body::empty()).unwrap()).await.unwrap();
    let text = String::from_utf8(res.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap();
    std::fs::remove_dir_all(&dir).unwrap();
    text
}

#[tokio::test]
async fn a_call_is_answered_without_a_worker() {
    let html = page(json!({ "body": "Hi *there* <b>" })).await;
    let filled = html.split("data-sn=\"12\">").nth(1).unwrap().split("</script>").next().unwrap();
    assert!(filled.contains("\\u003cb>"), "{filled}");
    let result: serde_json::Value = serde_json::from_str(filled).unwrap();
    assert!(result["k"].as_str().unwrap().ends_with(":14"));
    assert_eq!(result["v"]["children"][0]["children"][1]["type"], "emphasis");
}

#[tokio::test]
async fn no_text_is_the_browsers() {
    assert!(page(json!({ "body": null })).await.contains("data-sn=\"12\"></script>"));
}

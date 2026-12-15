//! The CSP layer: a build's `.sinter/csp.json` (sinter's next back end) read, and each HTML response's policy given its
//! page's inline-script hashes.
use axum::{Router, body::Body, http::header, response::IntoResponse, routing::get};
use http::{HeaderValue, Request};
use sinter_axum::{Csp, with_hashes};
use tower::ServiceExt;

const JSON: &str = r#"{
  "version": 1,
  "script": ["sha256-I", "sha256-A"],
  "pages": {
    "index.html": { "urls": ["/index.html", "/"], "script": ["sha256-I"] },
    "article.html": { "urls": ["/article.html", "/article", "/article/:slug"], "script": ["sha256-A"] }
  }
}"#;

fn html(own: Option<&'static str>) -> impl IntoResponse {
    let mut r = ([(header::CONTENT_TYPE, "text/html; charset=utf-8")], "<!doctype html>").into_response();
    if let Some(p) = own {
        r.headers_mut().insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static(p));
    }
    r
}

fn app(csp: Csp) -> Router {
    Router::new()
        .route("/", get(|| async { html(None) }))
        .route("/article/{slug}", get(|| async { html(None) }))
        .route("/own", get(|| async { html(Some("default-src 'self'; script-src 'self'")) }))
        .route("/data.json", get(|| async { ([(header::CONTENT_TYPE, "application/json")], "{}") }))
        .layer(csp.layer())
}

async fn policy(app: &Router, path: &str) -> Option<String> {
    let res = app.clone().oneshot(Request::get(path).body(Body::empty()).unwrap()).await.unwrap();
    res.headers().get(header::CONTENT_SECURITY_POLICY).map(|v| v.to_str().unwrap().to_string())
}

#[tokio::test]
async fn each_page_gets_its_hashes() {
    let app = app(Csp::from_json(JSON).unwrap().policy("default-src 'self'; img-src *"));
    assert_eq!(policy(&app, "/").await.unwrap(), "default-src 'self'; img-src *; script-src 'self' 'sha256-I'");
    assert_eq!(policy(&app, "/article/hello").await.unwrap(), "default-src 'self'; img-src *; script-src 'self' 'sha256-A'");
    // a policy of the app's own: its hashes added; a path no page lists: every page's
    assert_eq!(policy(&app, "/own").await.unwrap(), "default-src 'self'; script-src 'self' 'sha256-I' 'sha256-A'");
    // not HTML: as it was
    assert_eq!(policy(&app, "/data.json").await, None);
}

#[tokio::test]
async fn without_a_policy_nothing_is_added() {
    let app = app(Csp::from_json(JSON).unwrap());
    assert_eq!(policy(&app, "/").await, None);
    assert_eq!(policy(&app, "/own").await.unwrap(), "default-src 'self'; script-src 'self' 'sha256-I' 'sha256-A'");
}

#[test]
fn a_policy_with_the_hashes() {
    let h = vec!["sha256-A".to_string()];
    assert_eq!(with_hashes("script-src 'none'", &h), "script-src 'sha256-A'");
    assert_eq!(
        with_hashes("script-src 'self'; script-src-elem 'self'", &h),
        "script-src 'self' 'sha256-A'; script-src-elem 'self' 'sha256-A'"
    );
    assert_eq!(with_hashes("script-src 'self' 'unsafe-inline'", &h), "script-src 'self' 'unsafe-inline'");
    assert_eq!(with_hashes("script-src 'unsafe-inline' 'nonce-x'", &h), "script-src 'unsafe-inline' 'nonce-x' 'sha256-A'");
    assert_eq!(with_hashes("img-src *", &h), "img-src *");
}

#[test]
fn a_build_directory_and_another_version() {
    let dir = std::env::temp_dir().join(format!("sinter-axum-csp-{}", std::process::id()));
    std::fs::create_dir_all(dir.join(".sinter")).unwrap();
    std::fs::write(dir.join(".sinter/csp.json"), JSON).unwrap();
    assert_eq!(Csp::from_dir(&dir).unwrap().hashes("/article"), ["sha256-A"]);
    std::fs::write(dir.join(".sinter/csp.json"), JSON.replace("\"version\": 1", "\"version\": 2")).unwrap();
    assert!(Csp::from_dir(&dir).err().unwrap().to_string().contains("version 2"));
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(Csp::from_dir(&dir).err().unwrap().to_string().contains("backend: 'next'"));
}

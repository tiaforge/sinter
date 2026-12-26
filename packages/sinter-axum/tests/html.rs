//! `embed: { html }` (the `html` feature): the finished page of a real build (test/vite/server-html.test.ts writes the
//! fixture, and compares `finished.html` with what the browser draws).
#![cfg(feature = "html")]
use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header},
    response::IntoResponse,
    routing::get,
};
use http_body_util::BodyExt;
use sinter_axum::{Embed, EmbedLayer};
use std::sync::{Arc, Mutex};
use tower::ServiceExt;

const DIR: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/html");

fn app(layer: EmbedLayer) -> Router {
    Router::new().fallback(|| async { "inner" }).layer(layer)
}

/// an API that answers from `data`: the test may change it
fn embed(data: &Arc<Mutex<serde_json::Value>>) -> Embed {
    let of = |name: &'static str| {
        let data = data.clone();
        get(move || async move { axum::Json(data.lock().unwrap()[name].clone()).into_response() })
    };
    let api = Router::new().route("/api/shows", of("shows")).route("/api/venues", of("venues"));
    Embed::from_dir(DIR).api(api).time_zone("Europe/Berlin")
}

fn data() -> Arc<Mutex<serde_json::Value>> {
    Arc::new(Mutex::new(serde_json::from_str(&std::fs::read_to_string(format!("{DIR}/data.json")).unwrap()).unwrap()))
}

async fn page(app: &Router, url: &str) -> String {
    let res = app.clone().oneshot(Request::get(url).body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    String::from_utf8(res.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap()
}

#[tokio::test]
async fn a_listed_page_arrives_with_its_content() {
    let html = page(&app(embed(&data()).build().unwrap()), "/?kind=music").await;
    let file = format!("{DIR}/finished.html");
    if std::env::var_os("UPDATE").is_some() {
        std::fs::write(&file, &html).unwrap();
    }
    assert_eq!(html, std::fs::read_to_string(&file).unwrap());
    assert!(!html.contains("href=\"javascript:"), "a link's scheme is checked");
}

/// The page only shows its data (`shown` in the manifest): it is not in the page a second time.
#[tokio::test]
async fn data_a_page_only_shows_stays_out_of_it() {
    let all = embed(&data()).build().unwrap();
    let html = page(&app(all), "/read/").await;
    let file = format!("{DIR}/finished-read.html");
    if std::env::var_os("UPDATE").is_some() {
        std::fs::write(&file, &html).unwrap();
    }
    assert_eq!(html, std::fs::read_to_string(&file).unwrap());
    assert!(html.contains(">-</script>") && !html.contains("\"items\"") && html.contains("data-sn-zone=\"* 60,"));
    // no answer for a part of it: what is there is the browser's to draw from
    let html = page(&app(embed(&data()).skip("venues").build().unwrap()), "/read/").await;
    assert!(!html.contains(">-</script>") && html.contains("\"items\""));
}

#[tokio::test]
async fn a_kept_page_goes_when_its_data_changes() {
    let data = data();
    let app = app(embed(&data).build().unwrap());
    let first = page(&app, "/").await;
    assert_eq!(first, page(&app, "/").await);
    data.lock().unwrap()["venues"][0]["name"] = "Hall 9".into();
    let second = page(&app, "/").await;
    assert!(second.contains("<b>Hall 9</b>") && !second.contains("Hall 1"));
    data.lock().unwrap()["shows"]["items"] = serde_json::json!([]);
    assert!(page(&app, "/").await.contains("<li>Nothing</li>"));
    // another address is another page
    assert!(page(&app, "/?kind=%22%3Cb%3E").await.contains("title=\"&quot;&lt;b&gt;\""));
}

#[tokio::test]
async fn data_that_is_not_there_leaves_its_parts_to_the_browser() {
    let layer = embed(&data()).skip("shows").build().unwrap();
    let html = page(&app(layer), "/").await;
    assert!(html.contains("<td>Hall 1</td>") && !html.contains("Late"));
}

#[tokio::test]
async fn a_failure_is_a_status_and_gzip_is_whole() {
    let layer = Embed::from_dir(DIR).api(Router::new()).on_error(|_| {}).build().unwrap();
    let res = app(layer).oneshot(Request::get("/").body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(res.status(), StatusCode::BAD_GATEWAY);

    let app = app(embed(&data()).gzip(true).build().unwrap());
    let plain = page(&app, "/").await;
    let res = app.oneshot(Request::get("/").header(header::ACCEPT_ENCODING, "gzip").body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(res.headers()[header::CONTENT_ENCODING], "gzip");
    let mut out = String::new();
    std::io::Read::read_to_string(&mut flate2::read::GzDecoder::new(&res.into_body().collect().await.unwrap().to_bytes()[..]), &mut out)
        .unwrap();
    assert_eq!(out, plain);
}

#[test]
fn an_unknown_time_zone_is_an_error() {
    assert!(embed(&data()).time_zone("Mars/Base").build().err().unwrap().to_string().contains("Mars/Base"));
}

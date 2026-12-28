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
use sinter_axum::{Embed, EmbedLayer, Value};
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
    let api = Router::new().route("/api/shows", of("shows")).route("/api/venues", of("venues")).route("/api/odd", of("odd"));
    served(api)
}

fn served(api: Router) -> Embed {
    let stars = |a: &[Value]| Value::from_iter(1..=f64::try_from(a[0].clone()).unwrap_or(0.0) as i64);
    Embed::from_dir(DIR).api(api).time_zone("Europe/Berlin").helper("tags", tags).helper("stars", stars)
}

/// `tags` of the app's helpers: 'jazz, folk ,jazz' as a list, each once
fn tags(args: &[Value]) -> Value {
    let mut out: Vec<&str> = Vec::new();
    for t in args[0].as_str().unwrap_or("").split(',').map(str::trim).filter(|t| !t.is_empty()) {
        if !out.contains(&t) {
            out.push(t);
        }
    }
    Value::from_serialize(out)
}

/// Compares a page with the fixture's, which has one year's offsets of the time zone.
fn kept(name: &str, html: &str) {
    let mut html = html.to_owned();
    if let Some((a, rest)) = html.split_once("data-sn-zone=\"") {
        let (zone, b) = rest.split_once('"').unwrap();
        assert!(zone.trim_start_matches("* ").starts_with("60,") && zone.contains(" 120,"), "winter and summer: {zone}");
        let star = if zone.starts_with('*') { "* " } else { "" };
        html = format!("{a}data-sn-zone=\"{star}60,1767222000,1767222000 120,1782856800,1782856800\"{b}");
    }
    let file = format!("{DIR}/{name}.html");
    if std::env::var_os("UPDATE").is_some() {
        std::fs::write(&file, &html).unwrap();
    }
    assert_eq!(html, std::fs::read_to_string(&file).unwrap());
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
    kept("finished", &html);
    assert!(!html.contains("href=\"javascript:"), "a link's scheme is checked");
}

/// The page only shows its data (`shown` in the manifest): it is not in the page a second time.
#[tokio::test]
async fn data_a_page_only_shows_stays_out_of_it() {
    let all = embed(&data()).build().unwrap();
    let html = page(&app(all), "/read/").await;
    kept("finished-read", &html);
    assert!(html.contains(">-</script>") && !html.contains("\"items\"") && html.contains("data-sn-zone=\"* 60,"));
}

#[tokio::test]
async fn a_page_is_made_from_the_data_of_its_request() {
    let data = data();
    let app = app(embed(&data).build().unwrap());
    let first = page(&app, "/").await;
    assert_eq!(first, page(&app, "/").await);
    data.lock().unwrap()["venues"][0]["name"] = "Hall 9".into();
    let second = page(&app, "/").await;
    assert!(second.contains("<b>Hall 9</b>") && !second.contains("Hall 1"));
    data.lock().unwrap()["shows"]["items"] = serde_json::json!([]);
    assert!(page(&app, "/").await.contains("<li>Nothing</li>"));
    assert!(page(&app, "/?kind=%22%3Cb%3E").await.contains("title=\"&quot;&lt;b&gt;\""));
}

#[tokio::test]
async fn without_all_of_its_data_a_page_is_sent_as_any_other() {
    let html = page(&app(embed(&data()).skip("shows").build().unwrap()), "/").await;
    assert!(!html.contains("<td>Hall 1</td>") && !html.contains("data-sn-left") && html.contains("\"Hall 1\""));
}

#[tokio::test]
async fn numbers_are_plain_and_what_the_browser_formats_is_said() {
    let html = page(&app(embed(&data()).build().unwrap()), "/").await;
    assert!(html.contains("<data>1234.5</data>"), "{html}");
    let own = page(&app(embed(&data()).build().unwrap()), "/own/").await;
    assert!(own.contains("<i></i>") && !own.contains("data-sn-left=\"\""));
    kept("finished-own", &own);
    let values = page(&app(embed(&data()).build().unwrap()), "/values/").await;
    kept("finished-values", &values);
}

#[test]
fn a_helper_the_build_names_has_to_be_there() {
    let e = Embed::from_dir(DIR).api(Router::new()).build().err().unwrap().to_string();
    assert!(e.contains("add `.helper(\""), "{e}");
}

#[tokio::test]
async fn a_failure_is_a_status_and_gzip_is_whole() {
    let layer = served(Router::new()).on_error(|_| {}).stream(false).build().unwrap();
    let res = app(layer).oneshot(Request::get("/").body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(res.status(), StatusCode::BAD_GATEWAY);
    // its head is sent before that is known
    let layer = served(Router::new()).on_error(|_| {}).build().unwrap();
    let html = page(&app(layer), "/").await;
    assert!(html.contains("/assets/sinter-head.js") && html.contains("<body data-sn-failed>"), "{html}");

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

#[tokio::test]
async fn the_head_is_sent_while_the_data_is_fetched() {
    let api = Router::new().fallback(std::future::pending::<StatusCode>);
    let app = app(served(api).build().unwrap());
    let mut body = app.oneshot(Request::get("/").body(Body::empty()).unwrap()).await.unwrap().into_body();
    let first = body.frame().await.unwrap().unwrap().into_data().unwrap();
    let first = std::str::from_utf8(&first).unwrap();
    assert!(first.contains("/assets/sinter-head.js") && !first.contains("<body"), "{first}");
}

#[tokio::test]
async fn when_a_helper_fails_the_browser_writes_the_page() {
    // (`stars` gives a number, which is no list)
    let html = page(&app(embed(&data()).helper("stars", |_| 1.into()).build().unwrap()), "/").await;
    assert!(!html.contains("data-sn-left") && html.contains("\"Hall 1\"") && html.ends_with("</html>"), "{html}");
}

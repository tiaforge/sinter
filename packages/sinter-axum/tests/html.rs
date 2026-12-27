// Finished HTML (`sinter({ embed: { html } })`, experimental): the page a worker's job writes, sent with the data it left room
// for; without one, the page with its data alone. A real worker (`node`, tests/fixtures/sinter-compute-worker.mjs) over a
// stand-in module; the function a build writes is tested in test/vite/server-html.test.ts. Without `node` on PATH, each test
// says so and passes.
#![cfg(feature = "compute")]

use axum::{
    Json, Router,
    body::Body,
    http::{Request, StatusCode, header},
    response::IntoResponse,
    routing::get,
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use sinter_axum::{Compute, Embed, EmbedLayer};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use tower::ServiceExt;

/// Job 0 is a helper's. Job 1 writes the page: `a`'s placeholder is left empty for the server, `b`'s says it is left out; the
/// texts are what it got. `a.v` "throw", "slow" and "long" make it fail, take a second, and write 9 MB.
const MODULE: &str = r#"export function compute(fn, data, fresh) {
  if (fn === 0) return JSON.stringify({ k: 'k', v: data[0].v });
  const [a, b, about] = data;
  if (a?.v === 'throw') throw Error('no page');
  if (a?.v === 'slow') { const t = Date.now() + 1000; while (Date.now() < t); }
  const text = (v) => JSON.stringify(v).replace(/</g, '&lt;');
  return `<!DOCTYPE html><html><head><script type="application/json" data-sn="0"></script><script type="application/json" data-sn="1">-</script>`
    + `<script type="application/json" data-sn="2">{"k":"k"}</script></head><body><p>${text([a, b, about, !!fresh, process.env.TZ ?? null])}</p>`
    + (a?.v === 'long' ? 'x'.repeat(9e6) : '') + '</body></html>';
}
"#;

const MANIFEST: &str = r#"{ "version": 2, "compute": { "module": "sinter-compute.mjs", "worker": "sinter-compute-worker.mjs" }, "pages": [
  { "file": "p.html", "paths": ["/p/:slug"], "html": { "fn": 1 },
    "data": [{ "id": 0, "resource": "a", "src": ["/api/a"] }, { "id": 1, "resource": "b", "src": ["/api/b"] }],
    "compute": [{ "id": 2, "fn": 0, "needs": ["a"] }] }
] }"#;

const PAGE: &str = r#"<!DOCTYPE html><html><head><script type="application/json" data-sn="0"></script><script type="application/json" data-sn="1"></script><script type="application/json" data-sn="2"></script></head><body><p></p></body></html>"#;

struct Dir(PathBuf);

impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// The build above in a directory of its own; None without `node`.
fn site(name: &str) -> Option<Dir> {
    if !std::process::Command::new("node").arg("--version").output().is_ok_and(|o| o.status.success()) {
        eprintln!("skipped: these tests run the worker with `node`, which is not on PATH");
        return None;
    }
    let dir = std::env::temp_dir().join(format!("sinter-axum-html-{}-{name}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let worker = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/sinter-compute-worker.mjs");
    std::fs::copy(worker, dir.join("sinter-compute-worker.mjs")).unwrap();
    for (f, text) in [("sinter-compute.mjs", MODULE), ("sinter-embed.json", MANIFEST), ("p.html", PAGE)] {
        std::fs::write(dir.join(f), text).unwrap();
    }
    Some(Dir(dir))
}

type Seen = Arc<Mutex<Vec<String>>>;

/// The build with `a` as the API's answer; what the hook heard.
fn embed(dir: &Dir, a: Value) -> (Embed, Seen) {
    let seen = Seen::default();
    let s = seen.clone();
    let api = Router::new().route("/api/a", get(move || async move { Json(a) })).route("/api/b", get(|| async { Json(json!({ "v": 2 })) }));
    let embed = Embed::from_dir(&dir.0).api(api).on_compute_error(move |e| s.lock().unwrap().push(e.reason.clone()));
    (embed, seen)
}

fn slow_ok() -> Compute {
    Compute::new().timeout(Duration::from_secs(10))
}

async fn get_page(layer: EmbedLayer, gzip: bool) -> (StatusCode, header::HeaderMap, Vec<u8>) {
    let app = Router::new().fallback(|| async { "inner".into_response() }).layer(layer);
    let mut req = Request::get("/p/x%20y?tab=1");
    if gzip {
        req = req.header(header::ACCEPT_ENCODING, "gzip");
    }
    let res = app.oneshot(req.body(Body::empty()).unwrap()).await.unwrap();
    let (status, headers) = (res.status(), res.headers().clone());
    (status, headers, res.into_body().collect().await.unwrap().to_bytes().to_vec())
}

async fn page(layer: EmbedLayer) -> String {
    let (status, _, body) = get_page(layer, false).await;
    assert_eq!(status, StatusCode::OK);
    String::from_utf8(body).unwrap()
}

fn with_data(a: &str, job: &str) -> String {
    PAGE.replace(r#"data-sn="0"><"#, &format!(r#"data-sn="0">{a}<"#))
        .replace(r#"data-sn="1"><"#, r#"data-sn="1">{"v":2}<"#)
        .replace(r#"data-sn="2"><"#, &format!(r#"data-sn="2">{job}<"#))
}

#[tokio::test]
async fn the_worker_writes_the_page_and_the_server_the_data_it_left_room_for() {
    let Some(dir) = site("writes") else { return };
    let (e, seen) = embed(&dir, json!({ "v": "</script><b>$&" }));
    let html = page(e.compute(slow_ok()).time_zone("Asia/Tokyo").build().unwrap()).await;
    assert!(html.contains(r#"data-sn="0">{"v":"\u003c/script>\u003cb>$&"}</script>"#), "{html}");
    assert!(html.contains(r#"data-sn="1">-</script>"#) && html.contains(r#"data-sn="2">{"k":"k"}</script>"#));
    let (_, text) = html.split_once("<p>").unwrap();
    let got: Value = serde_json::from_str(&text.split_once("</p>").unwrap().0.replace("&lt;", "<")).unwrap();
    let about = json!({ "url": { "slug": "x y", "tab": "1" }, "none": [], "zone": "Asia/Tokyo" });
    assert_eq!(got, json!([{ "v": "</script><b>$&" }, { "v": 2 }, about, true, "Asia/Tokyo"]));
    assert!(seen.lock().unwrap().is_empty());
}

#[tokio::test]
async fn an_answer_that_is_not_there_is_said_and_its_place_stays_empty() {
    let Some(dir) = site("none") else { return };
    let (e, _) = embed(&dir, json!({}));
    let html = page(e.skip("a").compute(slow_ok()).build().unwrap()).await;
    assert!(html.contains(r#"data-sn="0"></script>"#));
    assert!(html.contains(r#"[null,{"v":2},{"none":[0],"url":{"slug":"x y","tab":"1"},"zone":null},true,null]"#), "{html}");
}

#[tokio::test]
async fn a_page_past_max_bytes_is_sent_and_gzip_is_whole() {
    let Some(dir) = site("long") else { return };
    let (e, _) = embed(&dir, json!({ "v": "long" }));
    let layer = e.compute(slow_ok()).max_bytes(1000).gzip(true).build().unwrap();
    let plain = page(layer.clone()).await;
    assert!(plain.len() > 9_000_000);
    let (_, headers, body) = get_page(layer, true).await;
    assert_eq!(headers[header::CONTENT_ENCODING], "gzip");
    assert_eq!(headers[header::VARY], "Accept-Encoding");
    let mut out = String::new();
    std::io::Read::read_to_string(&mut flate2::read::GzDecoder::new(&body[..]), &mut out).unwrap();
    assert_eq!(out, plain);
}

#[tokio::test]
async fn without_the_worker_the_page_has_its_data() {
    let Some(dir) = site("without") else { return };
    // not asked for
    let (e, _) = embed(&dir, json!({ "v": 1 }));
    assert_eq!(page(e.build().unwrap()).await, with_data(r#"{"v":1}"#, ""));
    // a runtime that is not there, a job that throws, and one past its time
    let (e, seen) = embed(&dir, json!({ "v": 1 }));
    assert_eq!(page(e.compute(Compute::new().command(["no-such-runtime"])).build().unwrap()).await, with_data(r#"{"v":1}"#, ""));
    assert!(!seen.lock().unwrap().is_empty());
    let (e, seen) = embed(&dir, json!({ "v": "throw" }));
    assert_eq!(page(e.compute(slow_ok()).stream(true).build().unwrap()).await, with_data(r#"{"v":"throw"}"#, ""));
    assert!(seen.lock().unwrap()[0].contains("no page"));
    let (e, _) = embed(&dir, json!({ "v": "slow" }));
    let layer = e.compute(Compute::new().timeout(Duration::from_millis(300))).gzip(true).build().unwrap();
    assert_eq!(page(layer).await, with_data(r#"{"v":"slow"}"#, ""));
}

#[tokio::test]
async fn failed_data_is_a_status() {
    let Some(dir) = site("failed") else { return };
    let layer = Embed::from_dir(&dir.0).api(Router::new()).compute(slow_ok()).on_error(|_| {}).stream(false).build().unwrap();
    assert_eq!(get_page(layer, false).await.0, StatusCode::BAD_GATEWAY);
}

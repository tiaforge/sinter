// Helpers the server runs (`Embed::compute`): real workers, `node` running the build's worker
// (tests/fixtures/sinter-compute-worker.mjs, the text the build emits) over a stand-in module
// (tests/fixtures/sinter-compute.mjs: job 0 answers, 1 throws, 2 has no result, 3 never returns).
// Without `node` on PATH, each test says so and passes.
#![cfg(feature = "compute")]

use axum::{
    Router,
    body::Body,
    http::{Request, StatusCode, header},
    response::IntoResponse,
    routing::get,
};
use http_body_util::BodyExt;
use sinter_axum::{Compute, ComputeError, Embed, EmbedLayer};
use std::{
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};
use tower::ServiceExt;

const FIXTURES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures");

fn node() -> bool {
    let ok = std::process::Command::new("node").arg("--version").output().is_ok_and(|o| o.status.success());
    if !ok {
        eprintln!("skipped: these tests run the worker with `node`, which is not on PATH");
    }
    ok
}

/// More jobs over the stand-in: 4 counts its calls, 5 answers the worker's process id, 6 takes 20 ms and answers it too.
const MORE: &str = r#"import { compute as stand } from './stand-in.mjs';
let n = 0;
export function compute(fn, data) {
  if (fn === 4) return JSON.stringify({ k: 'c', v: ++n });
  if (fn === 5) return JSON.stringify({ k: 'p', v: globalThis.process.pid });
  if (fn === 6) { const t = Date.now() + 20; while (Date.now() < t); return JSON.stringify({ k: 's', v: globalThis.process.pid }); }
  return stand(fn, data);
}
"#;

/// a page: its path, and its jobs (`fn`, `needs`)
type PageJobs<'a> = (&'a str, &'a [(u32, &'a [&'a str])]);

/// A build whose pages (`(path, jobs)`, each job `(fn, needs)`) have the data `a` (`/api/a?x=…`), `b` (`/api/b`), `c`
/// (left to the browser), `bad` (fails) as `data` lists them, and their jobs' placeholders after the data's; `more`: the
/// module with jobs 4-6.
fn site(name: &str, data: &[&str], pages: &[PageJobs], more: bool) -> PathBuf {
    static N: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!("sinter-axum-compute-{}-{name}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::copy(Path::new(FIXTURES).join("sinter-compute-worker.mjs"), dir.join("sinter-compute-worker.mjs")).unwrap();
    if more {
        std::fs::copy(Path::new(FIXTURES).join("sinter-compute.mjs"), dir.join("stand-in.mjs")).unwrap();
        std::fs::write(dir.join("sinter-compute.mjs"), MORE).unwrap();
    } else {
        std::fs::copy(Path::new(FIXTURES).join("sinter-compute.mjs"), dir.join("sinter-compute.mjs")).unwrap();
    }
    let src = |r: &str| match r {
        "a" => r#"["/api/a?x=", { "url": "x" }]"#,
        "b" => r#"["/api/b"]"#,
        "bad" => r#"["/api/bad"]"#,
        _ => r#"["/api/c"], "when": true"#,
    };
    let data_json: Vec<String> =
        data.iter().enumerate().map(|(i, r)| format!(r#"{{ "id": {i}, "resource": "{r}", "src": {} }}"#, src(r))).collect();
    let mut pages_json = Vec::new();
    for (k, (path, jobs)) in pages.iter().enumerate() {
        let jobs_json: Vec<String> = jobs
            .iter()
            .enumerate()
            .map(|(n, (f, needs))| format!(r#"{{ "id": {}, "fn": {f}, "needs": {:?} }}"#, data.len() + n, needs))
            .collect();
        pages_json.push(format!(
            r#"{{ "file": "p{k}.html", "paths": ["{path}"], "data": [{}], "compute": [{}] }}"#,
            data_json.join(","),
            jobs_json.join(",")
        ));
        let slots: String =
            (0..data.len() + jobs.len()).map(|i| format!(r#"<script type="application/json" data-sn="{i}"></script>"#)).collect();
        std::fs::write(dir.join(format!("p{k}.html")), format!("<!DOCTYPE html><html><head>{slots}</head><body></body></html>")).unwrap();
    }
    let manifest = format!(
        r#"{{ "version": 2, "compute": {{ "module": "sinter-compute.mjs", "worker": "sinter-compute-worker.mjs" }}, "pages": [{}] }}"#,
        pages_json.join(",")
    );
    std::fs::write(dir.join("sinter-embed.json"), manifest).unwrap();
    dir
}

fn json(v: String) -> impl IntoResponse {
    ([(header::CONTENT_TYPE, "application/json")], v)
}

fn api() -> Router {
    Router::new()
        .route(
            "/api/a",
            get(|q: axum::extract::Query<std::collections::HashMap<String, String>>| async move {
                json(format!(r#"{{"title":"a<b é{}"}}"#, q.get("x").map(String::as_str).unwrap_or("")))
            }),
        )
        .route("/api/b", get(|| async { json(r#"{"title":"bee"}"#.into()) }))
        .route("/api/bad", get(|| async { (StatusCode::INTERNAL_SERVER_ERROR, "no") }))
}

type Seen = Arc<Mutex<Vec<(Option<String>, Option<u32>, String)>>>;

fn hook(e: Embed) -> (Embed, Seen) {
    let seen: Seen = Arc::default();
    let s = seen.clone();
    (e.on_compute_error(move |f: &ComputeError| s.lock().unwrap().push((f.page.clone(), f.job, f.reason.clone()))), seen)
}

/// a layer over `dir`, its API in-process, the page's time limit 5 s
fn embed(dir: &Path) -> Embed {
    Embed::from_dir(dir).api(api()).timeout(Duration::from_secs(5))
}

/// generous for a worker's start (a time limit is tested on its own)
fn slow_ok() -> Compute {
    Compute::new().timeout(Duration::from_secs(5))
}

fn app(layer: EmbedLayer) -> Router {
    Router::new().fallback(|| async { "static file" }).layer(layer)
}

async fn page(app: &Router, uri: &str) -> (StatusCode, String) {
    let res = app.clone().oneshot(Request::get(uri).body(Body::empty()).unwrap()).await.unwrap();
    let status = res.status();
    (status, String::from_utf8(res.into_body().collect().await.unwrap().to_bytes().to_vec()).unwrap())
}

/// the text of placeholder `id`
fn slot(html: &str, id: usize) -> &str {
    let open = format!(r#"<script type="application/json" data-sn="{id}">"#);
    let rest = &html[html.find(&open).unwrap_or_else(|| panic!("no data-sn={id}: {html}")) + open.len()..];
    &rest[..rest.find("</script>").unwrap()]
}

const A: &str = r#"{"k":"k0","v":{"title":"A\u003cB É","n":1}}"#;

#[tokio::test]
async fn a_jobs_result_is_written_streamed_unstreamed_and_gzipped() {
    if !node() {
        return;
    }
    // two needs in order (`b` first); one left to the browser (`c`): that job does not run, and that is no error
    let dir = site("filled", &["a", "b", "c"], &[("/", &[(0, &["a"]), (0, &["b", "a"]), (0, &["c"]), (0, &["a", "c"])])], false);
    let (e, seen) = hook(embed(&dir).skip("c").compute(slow_ok()));
    let streamed = app(e.build().unwrap());
    let (status, html) = page(&streamed, "/").await;
    assert_eq!(status, StatusCode::OK);
    // `<` escaped in the data and in the result
    assert_eq!(slot(&html, 0), r#"{"title":"a\u003cb é"}"#);
    assert_eq!(slot(&html, 3), A, "{html}");
    assert_eq!(slot(&html, 4), r#"{"k":"k0","v":{"title":"BEE","n":2}}"#);
    assert_eq!(slot(&html, 5), "");
    assert_eq!(slot(&html, 6), "");
    assert!(html.ends_with("</head><body></body></html>"));
    // the same page in one piece, and gzipped (streamed and not)
    let one = app(embed(&dir).skip("c").compute(slow_ok()).stream(false).build().unwrap());
    assert_eq!(page(&one, "/").await, (StatusCode::OK, html.clone()));
    for stream in [true, false] {
        let gz = app(embed(&dir).skip("c").compute(slow_ok()).stream(stream).gzip(true).build().unwrap());
        let res = gz.oneshot(Request::get("/").header(header::ACCEPT_ENCODING, "gzip").body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(res.headers()[header::CONTENT_ENCODING], "gzip");
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        let mut got = String::new();
        std::io::Read::read_to_string(&mut flate2::read::GzDecoder::new(&bytes[..]), &mut got).unwrap();
        assert_eq!(got, html, "stream {stream}");
    }
    assert!(seen.lock().unwrap().is_empty(), "{:?}", seen.lock().unwrap());
}

#[tokio::test]
async fn a_job_without_a_result_leaves_its_placeholder_empty_and_calls_the_hook() {
    if !node() {
        return;
    }
    let dir = site("errors", &["a"], &[("/", &[(1, &["a"]), (2, &["a"]), (0, &["a"])])], false);
    let (e, seen) = hook(embed(&dir).compute(slow_ok()));
    let (status, html) = page(&app(e.build().unwrap()), "/").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!((slot(&html, 1), slot(&html, 2), slot(&html, 3)), ("", "", A));
    let mut got = seen.lock().unwrap().clone();
    got.sort();
    let p = Some("p0.html".to_string());
    assert_eq!(got, [(p.clone(), Some(1), "boom".to_string()), (p, Some(2), "no result".to_string())]);
    // a result over max_bytes: none
    let (e, seen) = hook(embed(&dir).compute(slow_ok()).max_bytes(30));
    let (_, html) = page(&app(e.build().unwrap()), "/").await;
    assert_eq!(slot(&html, 3), "");
    assert!(seen.lock().unwrap().contains(&(Some("p0.html".into()), Some(0), "over 30 bytes".into())), "{:?}", seen.lock().unwrap());
}

#[tokio::test]
async fn a_failed_need_ends_the_page_as_before_and_the_job_is_quiet() {
    if !node() {
        return;
    }
    let dir = site("failed", &["a", "bad"], &[("/", &[(0, &["a", "bad"])])], false);
    let (e, seen) = hook(embed(&dir).compute(slow_ok()));
    let (status, html) = page(&app(e.build().unwrap()), "/").await;
    assert_eq!(status, StatusCode::OK);
    assert!(
        html.ends_with(r#"data-sn="1"></script></head><body data-sn-failed><p>Error, please retry later.</p></body></html>"#),
        "{html}"
    );
    let (e, _) = hook(embed(&dir).compute(slow_ok()).stream(false));
    assert_eq!(page(&app(e.build().unwrap()), "/").await.0, StatusCode::BAD_GATEWAY);
    assert!(seen.lock().unwrap().is_empty(), "{:?}", seen.lock().unwrap());
}

#[tokio::test]
async fn a_job_past_its_time_limit_is_left_empty_and_a_stuck_worker_is_replaced() {
    if !node() {
        return;
    }
    // `/stuck`: job 3 never returns; `/`: job 0
    let dir = site("stuck", &["a"], &[("/", &[(0, &["a"])]), ("/stuck", &[(3, &["a"])])], false);
    let (e, seen) = hook(embed(&dir).compute(Compute::new().timeout(Duration::from_millis(300)).cache_bytes(0)));
    let a = app(e.build().unwrap());
    // the worker started: job 0 answered
    let deadline = Instant::now() + Duration::from_secs(5);
    while slot(&page(&a, "/").await.1, 1) != A {
        assert!(Instant::now() < deadline, "{:?}", seen.lock().unwrap());
    }
    seen.lock().unwrap().clear();
    let t = Instant::now();
    let (status, html) = page(&a, "/stuck").await;
    let took = t.elapsed();
    // the page within its own budget: the job's time limit, then the rest of the page
    assert_eq!((status, slot(&html, 1)), (StatusCode::OK, ""));
    assert!(html.ends_with("</head><body></body></html>"));
    assert!(took >= Duration::from_millis(300) && took < Duration::from_millis(1500), "{took:?}");
    assert_eq!(seen.lock().unwrap()[0], (Some("p1.html".into()), Some(3), "time limit (300 ms)".into()));
    // meanwhile job 0 waits behind it: no result either
    assert_eq!(slot(&page(&a, "/").await.1, 1), "");
    // killed 1 s after its request
    let deadline = Instant::now() + Duration::from_secs(5);
    while !seen.lock().unwrap().iter().any(|s| s == &(None, None, "killed: no answer for 1 s".to_string())) {
        assert!(Instant::now() < deadline, "{:?}", seen.lock().unwrap());
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let killed = t.elapsed();
    assert!(killed >= Duration::from_secs(1) && killed < Duration::from_millis(2500), "{killed:?}");
    // started again after a second: job 0 answered by the new worker
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        let (status, html) = page(&a, "/").await;
        assert_eq!(status, StatusCode::OK);
        if slot(&html, 1) == A {
            break;
        }
        assert!(Instant::now() < deadline, "{:?}", seen.lock().unwrap());
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert!(t.elapsed() >= Duration::from_secs(2));
    assert!(seen.lock().unwrap().iter().any(|s| s.2 == "no worker is running"), "{:?}", seen.lock().unwrap());
}

#[tokio::test]
async fn a_runtime_that_does_not_exist_leaves_the_jobs_to_the_browser() {
    // (no node needed)
    let dir = site("nocmd", &["a"], &[("/", &[(0, &["a"])])], false);
    let (e, seen) = hook(embed(&dir).compute(Compute::new().command(["sinter-no-such-runtime", "--flag"])));
    let a = app(e.build().unwrap());
    for _ in 0..2 {
        let (status, html) = page(&a, "/").await;
        assert_eq!((status, slot(&html, 0), slot(&html, 1)), (StatusCode::OK, r#"{"title":"a\u003cb é"}"#, ""));
    }
    let seen = seen.lock().unwrap();
    assert!(seen.iter().any(|s| s.0.is_none() && s.2.starts_with("cannot start `sinter-no-such-runtime --flag`: ")), "{seen:?}");
    assert!(seen.iter().any(|s| s == &(Some("p0.html".into()), Some(0), "no worker is running".into())), "{seen:?}");
}

#[test]
fn missing_files_are_a_startup_error() {
    let dir = site("missing", &["a"], &[("/", &[(0, &["a"])])], false);
    std::fs::remove_file(dir.join("sinter-compute-worker.mjs")).unwrap();
    let err = embed(&dir).compute(Compute::new()).build().err().unwrap().to_string();
    assert!(err.contains("sinter-compute-worker.mjs: missing"), "{err}");
    // compute off: the build is served as without jobs
    assert!(embed(&dir).build().is_ok());
    assert!(embed(&dir).compute(Compute::new().command(Vec::<String>::new())).build().is_err());
}

#[tokio::test]
async fn a_repeated_input_asks_no_worker_and_the_cache_evicts_the_least_recent() {
    if !node() {
        return;
    }
    // job 4 counts its calls
    let dir = site("cache", &["a"], &[("/", &[(4, &["a"])])], true);
    let v = |html: String| slot(&html, 1).to_string();
    let a = app(embed(&dir).compute(slow_ok()).build().unwrap());
    assert_eq!(v(page(&a, "/?x=1").await.1), r#"{"k":"c","v":1}"#);
    assert_eq!(v(page(&a, "/?x=1").await.1), r#"{"k":"c","v":1}"#);
    assert_eq!(v(page(&a, "/?x=2").await.1), r#"{"k":"c","v":2}"#);
    assert_eq!(v(page(&a, "/?x=1").await.1), r#"{"k":"c","v":1}"#);
    // room for one entry (4 + 24 bytes of input, 15 of result): `x=1` evicted by `x=2`
    let a = app(embed(&dir).compute(slow_ok().cache_bytes(60)).build().unwrap());
    for (x, want) in [(1, 1), (1, 1), (2, 2), (2, 2), (1, 3)] {
        assert_eq!(v(page(&a, &format!("/?x={x}")).await.1), format!(r#"{{"k":"c","v":{want}}}"#), "x={x}");
    }
    // no cache
    let a = app(embed(&dir).compute(slow_ok().cache_bytes(0)).build().unwrap());
    for want in 1..=3 {
        assert_eq!(v(page(&a, "/?x=1").await.1), format!(r#"{{"k":"c","v":{want}}}"#));
    }
}

#[tokio::test]
async fn many_jobs_at_once_go_to_the_worker_with_the_fewest_waiting() {
    if !node() {
        return;
    }
    // job 6: 20 ms, then the worker's process id
    let dir = site("many", &["a"], &[("/", &[(6, &["a"])])], true);
    let pid = |html: &str| slot(html, 1).strip_prefix(r#"{"k":"s","v":"#).and_then(|r| r.strip_suffix('}')).map(str::to_string);
    let a = app(embed(&dir).compute(slow_ok().workers(2).cache_bytes(0)).build().unwrap());
    let pages = futures_util::future::join_all((0..40).map(|i| {
        let a = a.clone();
        async move { page(&a, &format!("/?x={i}")).await }
    }))
    .await;
    let pids: std::collections::HashSet<_> = pages.iter().map(|(s, h)| (*s == StatusCode::OK).then(|| pid(h)).flatten().unwrap()).collect();
    assert_eq!(pids.len(), 2, "{pids:?}");
    // one worker: 32 wait, the rest have no result at once
    let (e, seen) = hook(embed(&dir).compute(slow_ok().cache_bytes(0)));
    let a = app(e.build().unwrap());
    let pages = futures_util::future::join_all((0..40).map(|i| {
        let a = a.clone();
        async move { page(&a, &format!("/?x={i}")).await.1 }
    }))
    .await;
    let filled = pages.iter().filter(|h| pid(h).is_some()).count();
    let full = seen.lock().unwrap().iter().filter(|s| s.2 == "32 requests are waiting on every worker").count();
    // reported once a second at most, not for each of them
    assert!(full == 1 && (32..40).contains(&filled), "{filled} filled, {full} reported: {:?}", seen.lock().unwrap());
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn dropping_the_layer_ends_its_workers() {
    if !node() {
        return;
    }
    let dir = site("drop", &["a"], &[("/", &[(5, &["a"])])], true);
    let a = app(embed(&dir).compute(slow_ok().workers(2)).build().unwrap());
    let html = page(&a, "/").await.1;
    let pid: u32 = slot(&html, 1).strip_prefix(r#"{"k":"p","v":"#).unwrap().strip_suffix('}').unwrap().parse().unwrap();
    let running = |pid: u32| {
        std::fs::read_to_string(format!("/proc/{pid}/stat"))
            .is_ok_and(|s| !s.rsplit(')').next().unwrap_or("").trim_start().starts_with('Z'))
    };
    assert!(running(pid));
    drop(a);
    let deadline = Instant::now() + Duration::from_secs(3);
    while running(pid) {
        assert!(Instant::now() < deadline, "worker {pid} still running");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

#[tokio::test]
async fn a_build_without_compute_is_served_as_before() {
    let dir = std::env::temp_dir().join(format!("sinter-axum-compute-{}-old", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("sinter-embed.json"),
        r#"{ "version": 2, "pages": [ { "file": "index.html", "paths": ["/"], "data": [ { "id": 0, "resource": "b", "src": ["/api/b"] } ] } ] }"#,
    )
    .unwrap();
    std::fs::write(dir.join("index.html"), r#"<head><script type="application/json" data-sn="0"></script></head>"#).unwrap();
    // no files, no workers, no hook
    let (e, seen) = hook(embed(&dir).compute(Compute::new().command(["sinter-no-such-runtime"])));
    let (_, html) = page(&app(e.build().unwrap()), "/").await;
    assert_eq!(html, r#"<head><script type="application/json" data-sn="0">{"title":"bee"}</script></head>"#);
    assert!(seen.lock().unwrap().is_empty());
}

#[test]
fn without_a_runtime_at_build_the_workers_start_with_the_first_page() {
    if !node() {
        return;
    }
    let dir = site("lazy", &["a"], &[("/", &[(0, &["a"])])], false);
    let layer = embed(&dir).compute(slow_ok()).build().unwrap();
    let rt = tokio::runtime::Runtime::new().unwrap();
    let html = rt.block_on(async { page(&app(layer), "/").await.1 });
    assert_eq!(slot(&html, 1), A);
}

#[tokio::test]
async fn the_compute_files_are_not_served() {
    let dir = site("files", &["a"], &[("/", &[(0, &["a"])])], false);
    let a = app(embed(&dir).build().unwrap());
    for path in ["/sinter-compute.mjs", "/sinter-compute-worker.mjs"] {
        let res = a.clone().oneshot(Request::get(path).body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(res.status(), StatusCode::NOT_FOUND, "{path}");
    }
}

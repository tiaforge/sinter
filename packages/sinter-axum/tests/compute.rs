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

/// More jobs over the stand-in: 4 counts its calls, 5 answers the worker's process id, 6 takes 20 ms and answers it too,
/// 7 counts its calls too, its first answer 10 `<` longer, 8 takes 700 ms for the first call, 9 answers whether the server
/// keeps the results.
const MORE: &str = r#"import { compute as stand } from './stand-in.mjs';
let n = 0;
export function compute(fn, data, kept) {
  if (fn === 8) { const t = Date.now() + (n++ ? 0 : 700); while (Date.now() < t); return '{"k":"8","v":0}'; }
  if (fn === 9) return JSON.stringify({ k: 'k', v: !!kept });
  if (fn === 4) return JSON.stringify({ k: 'c', v: ++n });
  if (fn === 7) { ++n; return JSON.stringify({ k: 'c', v: (n === 1 ? '<'.repeat(10) : '') + n }); }
  if (fn === 5) return JSON.stringify({ k: 'p', v: globalThis.process.pid });
  if (fn === 6) { const t = Date.now() + 20; while (Date.now() < t); return JSON.stringify({ k: 's', v: globalThis.process.pid }); }
  return stand(fn, data);
}
"#;

/// a page: its path, and its jobs (`fn`, `needs`)
type PageJobs<'a> = (&'a str, &'a [(u32, &'a [&'a str])]);

/// A build's directory, removed when the test ends.
struct Dir(PathBuf);

impl std::ops::Deref for Dir {
    type Target = Path;
    fn deref(&self) -> &Path {
        &self.0
    }
}

impl Drop for Dir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// A build whose pages (`(path, jobs)`, each job `(fn, needs)`) have the data `a` (`/api/a?x=…`), `b` (`/api/b`), `c`
/// (left to the browser), `bad` (fails) as `data` lists them, and their jobs' placeholders after the data's; `more`: the
/// module with jobs 4-6.
fn site(name: &str, data: &[&str], pages: &[PageJobs], more: bool) -> Dir {
    let dir = empty(name);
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

/// a new empty directory
fn empty(name: &str) -> Dir {
    static N: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!("sinter-axum-compute-{}-{name}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
    std::fs::create_dir_all(&dir).unwrap();
    Dir(dir)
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
    // room for one entry (128 of its own, 4 + 24 bytes of input, 15 of result): `x=1` evicted by `x=2`
    let a = app(embed(&dir).compute(slow_ok().cache_bytes(250)).build().unwrap());
    for (x, want) in [(1, 1), (1, 1), (2, 2), (2, 2), (1, 3)] {
        assert_eq!(v(page(&a, &format!("/?x={x}")).await.1), format!(r#"{{"k":"c","v":{want}}}"#), "x={x}");
    }
    // a job that reads one value: the rest of the answer may change (`n`)
    let one = site("reads", &["a"], &[("/", &[(4, &["a"])])], true);
    let file = one.join("sinter-embed.json");
    let manifest = std::fs::read_to_string(&file).unwrap().replace(r#""fn": 4,"#, r#""fn": 4, "reads": ["title"],"#);
    std::fs::write(&file, manifest).unwrap();
    let a = app(embed(&one).compute(slow_ok()).build().unwrap());
    for (x, want) in [("1", 1), ("1%22,%22n%22:%221", 1), ("1%22,%22n%22:%222", 1), ("2", 2)] {
        assert_eq!(v(page(&a, &format!("/?x={x}")).await.1), format!(r#"{{"k":"c","v":{want}}}"#), "x={x}");
    }
    // the worker need not keep what this layer keeps by the value it reads
    let told = site("told", &["a"], &[("/", &[(9, &["a"])])], true);
    let kept = async |e: Compute| v(page(&app(embed(&told).compute(e).build().unwrap()), "/").await.1);
    assert_eq!(kept(slow_ok()).await, r#"{"k":"k","v":false}"#);
    let file = told.join("sinter-embed.json");
    std::fs::write(&file, std::fs::read_to_string(&file).unwrap().replace(r#""fn": 9,"#, r#""fn": 9, "reads": ["title"],"#)).unwrap();
    assert_eq!(kept(slow_ok()).await, r#"{"k":"k","v":true}"#);
    assert_eq!(kept(slow_ok().cache_bytes(0)).await, r#"{"k":"k","v":false}"#);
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
    // one worker: 1,024 wait, the rest have no result at once
    let dir = site("full", &["a"], &[("/", &[(8, &["a"])])], true);
    let (e, seen) = hook(embed(&dir).compute(slow_ok().cache_bytes(0)));
    let a = app(e.build().unwrap());
    let pages = futures_util::future::join_all((0..1100).map(|i| {
        let a = a.clone();
        async move { page(&a, &format!("/?x={i}")).await.1 }
    }))
    .await;
    let filled = pages.iter().filter(|h| !slot(h, 1).is_empty()).count();
    let full = seen.lock().unwrap().iter().filter(|s| s.2 == "1024 requests are waiting on every worker").count();
    // reported once a second at most, not for each of them
    assert!(full == 1 && (1024..1100).contains(&filled), "{filled} filled, {full} reported: {:?}", seen.lock().unwrap());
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
    let dir = empty("old");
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
    std::fs::create_dir(dir.join("docs")).unwrap();
    std::fs::write(dir.join("docs/sinter-compute.mjs"), "// a copy of the build in a folder").unwrap();
    std::fs::write(dir.join("docs/sinter-compute.mjs.map"), "{}").unwrap();
    // over a file server that has them: what it would resolve to them, however spelled, is not served
    let a = Router::new().fallback_service(tower_http::services::ServeDir::new(&*dir)).layer(embed(&dir).build().unwrap());
    let status = |path: &'static str| {
        let a = a.clone();
        async move { a.oneshot(Request::get(path).body(Body::empty()).unwrap()).await.unwrap().status() }
    };
    for path in [
        "/sinter-compute.mjs",
        "/sinter-compute-worker.mjs",
        "/sinter-embed.json",
        "/sinter%2Dcompute.mjs",
        "/sinter%2dcompute-worker%2Emjs",
        "/sinter-embed%2Ejson",
        "//sinter-compute.mjs",
        "/./sinter-compute-worker.mjs",
        "/docs/../sinter-compute.mjs",
        "/Sinter-Compute.mjs",
        "/SINTER-COMPUTE-WORKER.MJS",
        "/%2Fsinter-compute.mjs",
        // in any folder: a build served under one
        "/docs/sinter-compute.mjs",
    ] {
        assert_eq!(status(path).await, StatusCode::NOT_FOUND, "{path}");
    }
    // another name is the app's file
    assert_eq!(status("/docs/sinter-compute.mjs.map").await, StatusCode::OK);
}

#[tokio::test]
async fn a_hook_that_panics_takes_nothing_down() {
    if !node() {
        return;
    }
    // job 1 throws: the hook is called, and panics, at every page; job 0 is answered, then from the cache
    let dir = site("panics", &["a"], &[("/", &[(1, &["a"]), (0, &["a"])])], false);
    let calls = Arc::new(AtomicUsize::new(0));
    let c = calls.clone();
    let a = app(embed(&dir)
        .compute(slow_ok())
        .on_compute_error(move |e: &ComputeError| {
            c.fetch_add(1, Ordering::SeqCst);
            panic!("a hook that panics: {}", e.reason)
        })
        .build()
        .unwrap());
    for x in ["1", "1", "2", "1"] {
        let a = a.clone();
        let (status, html) = tokio::spawn(async move { page(&a, &format!("/?x={x}")).await }).await.expect("no panic");
        assert_eq!((status, slot(&html, 1), slot(&html, 2).starts_with(r#"{"k":"k0""#)), (StatusCode::OK, "", true), "{html}");
    }
    assert_eq!(calls.load(Ordering::SeqCst), 4);
    // nor a supervisor: a runtime that cannot start is reported again after its backoff
    let calls = Arc::new(AtomicUsize::new(0));
    let c = calls.clone();
    let layer = embed(&dir)
        .compute(Compute::new().command(["sinter-no-such-runtime"]))
        .on_compute_error(move |e: &ComputeError| {
            if e.page.is_none() {
                c.fetch_add(1, Ordering::SeqCst);
            }
            panic!("a hook that panics")
        })
        .build()
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(10);
    while calls.load(Ordering::SeqCst) < 2 {
        assert!(Instant::now() < deadline, "the supervisor stopped");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    drop(layer);
}

#[tokio::test]
async fn a_result_over_max_bytes_once_escaped_is_neither_delivered_nor_kept() {
    if !node() {
        return;
    }
    // job 7's first answer: 28 bytes, 78 with its `<` escaped; its second, 17
    let dir = site("escaped", &["a"], &[("/", &[(7, &["a"])])], true);
    let (e, seen) = hook(embed(&dir).compute(slow_ok()).max_bytes(40));
    let a = app(e.build().unwrap());
    assert_eq!(slot(&page(&a, "/").await.1, 1), "");
    assert_eq!(*seen.lock().unwrap(), [(Some("p0.html".into()), Some(7), "over 40 bytes".into())]);
    // the same input asks the worker again: the first answer was not kept
    assert_eq!(slot(&page(&a, "/").await.1, 1), r#"{"k":"c","v":"2"}"#);
    assert_eq!(seen.lock().unwrap().len(), 1);
}

#[test]
fn a_layer_built_in_a_runtime_that_has_ended_runs_jobs_in_the_next() {
    if !node() {
        return;
    }
    // job 5: the worker's process id
    let dir = site("runtimes", &["a"], &[("/", &[(5, &["a"])])], true);
    let (e, seen) = hook(embed(&dir).compute(slow_ok().cache_bytes(0)));
    let layer = tokio::runtime::Runtime::new().unwrap().block_on(async { e.build().unwrap() });
    let pid = |html: &str| slot(html, 1).strip_prefix(r#"{"k":"p","v":"#).and_then(|r| r.strip_suffix('}')).map(str::to_string);
    for _ in 0..2 {
        // its supervisor went with that runtime: started again in this one, once, however many pages race to it
        let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(4).enable_all().build().unwrap();
        let pages = rt.block_on(futures_util::future::join_all((0..8).map(|i| {
            let a = app(layer.clone());
            async move { page(&a, &format!("/?x={i}")).await.1 }
        })));
        let pids: std::collections::HashSet<_> = pages.iter().map(|h| pid(h)).collect();
        assert_eq!(pids.len(), 1, "{pids:?} {:?}", seen.lock().unwrap());
        assert!(pids.iter().all(Option::is_some), "{pages:?} {:?}", seen.lock().unwrap());
    }
    assert!(seen.lock().unwrap().iter().all(|s| s.0.is_none()), "{:?}", seen.lock().unwrap());
}

#[tokio::test]
async fn a_page_already_out_of_time_sends_no_job_and_reports_none() {
    // (no node needed: the job is not sent) `a` comes in past the page's time limit, the resolver blocking
    let dir = site("late", &["a"], &[("/", &[(0, &["a"])])], false);
    let (e, seen) = hook(
        Embed::from_dir(&*dir)
            .timeout(Duration::from_millis(100))
            .resolve("a", |_| async {
                std::thread::sleep(Duration::from_millis(200));
                Some(bytes::Bytes::from_static(br#"{"title":"a"}"#))
            })
            .compute(Compute::new().command(["sinter-no-such-runtime"])),
    );
    let (status, html) = page(&app(e.build().unwrap()), "/").await;
    assert_eq!((status, slot(&html, 0), slot(&html, 1)), (StatusCode::OK, r#"{"title":"a"}"#, ""));
    assert!(seen.lock().unwrap().iter().all(|s| s.0.is_none()), "{:?}", seen.lock().unwrap());
}

#[tokio::test]
async fn a_worker_slow_to_start_is_not_killed() {
    if !node() {
        return;
    }
    // 1.5 s before it reads its input: more than a started worker may take for an answer, not a cold one
    let dir = site("cold", &["a"], &[("/", &[(0, &["a"])])], false);
    let w = std::fs::read_to_string(Path::new(FIXTURES).join("sinter-compute-worker.mjs")).unwrap();
    let reads = "let chunks = [], have = 0, want = 4;";
    assert!(w.contains(reads), "the worker's text changed: this test delays it before `{reads}`");
    let slow = w.replacen(reads, &format!("{{ const t = Date.now() + 1500; while (Date.now() < t); }}\n{reads}"), 1);
    std::fs::write(dir.join("sinter-compute-worker.mjs"), slow).unwrap();
    let (e, seen) = hook(embed(&dir).compute(slow_ok()));
    let t = Instant::now();
    let (_, html) = page(&app(e.build().unwrap()), "/").await;
    assert_eq!(slot(&html, 1), A, "{:?}", seen.lock().unwrap());
    assert!(t.elapsed() >= Duration::from_millis(1500));
    assert!(seen.lock().unwrap().is_empty(), "{:?}", seen.lock().unwrap());
}

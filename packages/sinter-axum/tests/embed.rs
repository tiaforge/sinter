// The layer over a small build: pages and sinter-embed.json written to a temporary directory.
use axum::{
    Router,
    body::Body,
    http::{HeaderMap, Request, StatusCode, header},
    response::IntoResponse,
    routing::get,
};
use bytes::Bytes;
use http_body_util::BodyExt;
use sinter_axum::{Embed, EmbedLayer};
use std::{
    path::PathBuf,
    sync::atomic::{AtomicUsize, Ordering},
    time::{Duration, Instant},
};
use tower::ServiceExt;

const HEAD: &str = r#"<!DOCTYPE html><html><head><link rel="stylesheet" href="/assets/app.css">"#;

fn build(name: &str, manifest: &str, pages: &[(&str, &str)]) -> PathBuf {
    static N: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!("sinter-axum-{}-{name}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("sinter-embed.json"), manifest).unwrap();
    for (f, html) in pages {
        std::fs::write(dir.join(f), html).unwrap();
    }
    dir
}

/// RealWorld's shape: a list and its tags on `/` and `/tag/:tag`, an article and its comments.
fn app_build() -> PathBuf {
    build(
        "app",
        r#"{ "version": 2, "pages": [
      { "file": "index.html", "paths": ["/", "/index.html"], "data": [
        { "id": 3, "resource": "articles", "src": ["/api/articles?tag=", { "url": "tag" }, "&limit=10"] },
        { "id": 4, "resource": "tags", "src": ["/api/tags"] },
        { "id": 5, "resource": "feed", "src": ["/api/feed"], "when": true } ] },
      { "file": "article.html", "paths": ["/article/:slug"], "data": [
        { "id": 0, "resource": "article", "src": ["/api/articles/", { "url": "slug" }] },
        { "id": 1, "resource": "comments", "src": ["/api/articles/", { "url": "slug" }, "/comments"] } ] } ] }"#,
        &[
            (
                "index.html",
                &format!(
                    r#"{HEAD}<script type="application/json" data-sn="3"></script><script type="application/json" data-sn="4"></script><script type="application/json" data-sn="5"></script></head><body><main></main></body></html>"#
                ),
            ),
            (
                "article.html",
                &format!(
                    r#"{HEAD}<script type="application/json" data-sn="0"></script><script type="application/json" data-sn="1"></script></head><body></body></html>"#
                ),
            ),
        ],
    )
}

fn json(v: String) -> impl IntoResponse {
    ([(header::CONTENT_TYPE, "application/json")], v)
}

fn api() -> Router {
    Router::new()
        .route(
            "/api/articles",
            get(|q: axum::extract::RawQuery, h: HeaderMap| async move {
                let who = h.get(header::COOKIE).and_then(|v| v.to_str().ok()).unwrap_or("-").to_string();
                json(format!(r#"{{"articles":[{{"title":"</script><b>x"}}],"q":"{}","who":"{who}"}}"#, q.0.unwrap_or_default()))
            }),
        )
        .route("/api/tags", get(|| async { json(r#"{"tags":["a"]}"#.into()) }))
        .route(
            "/api/articles/{slug}",
            get(|p: axum::extract::Path<String>| async move { json(format!(r#"{{"article":{{"slug":"{}"}}}}"#, p.0)) }),
        )
        .route("/api/articles/{slug}/comments", get(|| async { (StatusCode::INTERNAL_SERVER_ERROR, "no") }))
}

/// the app: the layer over the API and a stand-in for ServeDir
fn app(layer: EmbedLayer) -> Router {
    Router::new().merge(api()).fallback(|| async { "static file" }).layer(layer)
}

async fn text(app: Router, req: Request<Body>) -> (StatusCode, HeaderMap, String) {
    let res = app.oneshot(req).await.unwrap();
    let (p, b) = res.into_parts();
    (p.status, p.headers, String::from_utf8(b.collect().await.unwrap().to_bytes().to_vec()).unwrap())
}

fn get_(uri: &str) -> Request<Body> {
    Request::get(uri).body(Body::empty()).unwrap()
}

#[tokio::test]
async fn fills_each_placeholder_from_the_api_in_process() {
    let a = app(Embed::from_dir(app_build()).api(api()).skip("feed").build().unwrap());
    let req = Request::get("/?tag=rust%20lang&x=1").header(header::COOKIE, "s=1").body(Body::empty()).unwrap();
    let (status, h, html) = text(a.clone(), req).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(h[header::CONTENT_TYPE], "text/html; charset=utf-8");
    assert_eq!(h[header::CACHE_CONTROL], "private, no-cache");
    // `$url.tag` into the template, encoded as the browser would; the cookie forwarded; `<` escaped
    assert!(html.contains(r#"<script type="application/json" data-sn="3">{"articles":[{"title":"\u003c/script>\u003cb>x"}],"q":"tag=rust%20lang&limit=10","who":"s=1"}</script>"#), "{html}");
    assert!(html.contains(r#"<script type="application/json" data-sn="4">{"tags":["a"]}</script>"#));
    // a `when`: left to the browser
    assert!(html.contains(r#"<script type="application/json" data-sn="5"></script>"#));
    assert!(html.starts_with(HEAD) && html.ends_with("<main></main></body></html>"));
    // no tag: the parameter is left out
    let (_, _, html) = text(a.clone(), get_("/")).await;
    assert!(html.contains(r#""q":"limit=10""#));
    // path parameters; a failing request (the comments answer 500) ends the page with the error text
    let (status, _, html) = text(a, get_("/article/hello%20world")).await;
    assert_eq!(status, StatusCode::OK);
    assert!(html.contains(r#"data-sn="0">{"article":{"slug":"hello world"}}</script>"#), "{html}");
    assert!(
        html.ends_with(
            r#"<script type="application/json" data-sn="1"></script></head><body data-sn-failed><p>Error, please retry later.</p></body></html>"#
        ),
        "{html}"
    );
}

#[tokio::test]
async fn other_requests_go_to_the_inner_service() {
    let a = app(Embed::from_dir(app_build()).api(api()).skip("feed").build().unwrap());
    assert_eq!(text(a.clone(), get_("/assets/app.css")).await.2, "static file");
    assert_eq!(text(a.clone(), get_("/article/a/b")).await.2, "static file");
    assert_eq!(text(a.clone(), Request::post("/").body(Body::empty()).unwrap()).await.2, "static file");
    // the manifest is not served
    assert_eq!(text(a.clone(), get_("/sinter-embed.json")).await.0, StatusCode::NOT_FOUND);
    // HEAD: the page's headers, no body, no requests
    let (s, h, body) = text(a, Request::head("/").body(Body::empty()).unwrap()).await;
    assert_eq!((s, body.as_str()), (StatusCode::OK, ""));
    assert_eq!(h[header::CONTENT_TYPE], "text/html; charset=utf-8");
}

#[tokio::test]
async fn a_resolver_takes_precedence_and_gets_what_the_template_cannot_express() {
    let embed = Embed::from_dir(app_build())
        .api(api())
        .resolve("feed", |r| async move {
            assert_eq!(r.page, "index.html");
            assert_eq!(r.url.as_deref(), Some("/api/feed"));
            let user = r.headers.get(header::COOKIE)?.to_str().ok()?.to_string();
            Some(Bytes::from(format!(
                r#"{{"feed":"{user}","page":"{}"}}"#,
                r.params.get("page").and_then(sinter_axum::Param::as_str).unwrap_or("1")
            )))
        })
        .resolve("tags", |_| async { Some(Bytes::from_static(br#"{"tags":["mine"]}"#)) })
        .build()
        .unwrap();
    let req = Request::get("/?page=2").header(header::COOKIE, "u=7").body(Body::empty()).unwrap();
    let (_, _, html) = text(app(embed.clone()), req).await;
    assert!(html.contains(r#"data-sn="5">{"feed":"u=7","page":"2"}</script>"#), "{html}");
    assert!(html.contains(r#"data-sn="4">{"tags":["mine"]}</script>"#));
    // signed out: the resolver leaves it to the browser
    let (_, _, html) = text(app(embed), get_("/")).await;
    assert!(html.contains(r#"<script type="application/json" data-sn="5"></script>"#));
}

#[tokio::test]
async fn the_head_is_sent_before_the_data_and_slow_data_ends_the_page_at_the_time_limit() {
    let (tx, rx) = tokio::sync::oneshot::channel::<()>();
    let rx = std::sync::Mutex::new(Some(rx));
    let embed = Embed::from_dir(app_build())
        .api(api())
        .skip("feed")
        .timeout(Duration::from_millis(300))
        .resolve("article", move |_| {
            let rx = rx.lock().unwrap().take();
            async move {
                rx?.await.ok()?;
                Some(Bytes::from_static(b"{}"))
            }
        })
        .resolve("comments", |_| async {
            tokio::time::sleep(Duration::from_secs(5)).await;
            Some(Bytes::from_static(b"[]"))
        })
        .build()
        .unwrap();
    let t = Instant::now();
    let res = app(embed).oneshot(get_("/article/x")).await.unwrap();
    let mut body = res.into_body();
    // the first frame: everything before the first placeholder, while its data is still pending
    let first = body.frame().await.unwrap().unwrap().into_data().unwrap();
    assert_eq!(first, Bytes::from(format!(r#"{HEAD}<script type="application/json" data-sn="0">"#)));
    assert!(t.elapsed() < Duration::from_millis(100));
    tx.send(()).unwrap();
    let rest = String::from_utf8(body.collect().await.unwrap().to_bytes().to_vec()).unwrap();
    assert_eq!(
        rest,
        r#"{}</script><script type="application/json" data-sn="1"></script></head><body data-sn-failed><p>Error, please retry later.</p></body></html>"#
    );
    // the slow one waited for the time limit, not for itself
    let took = t.elapsed();
    assert!(took >= Duration::from_millis(300) && took < Duration::from_secs(2), "{took:?}");
}

#[tokio::test]
async fn a_paginated_resource_is_requested_at_its_first_page() {
    // the build: `paginate="{ numbered: true, size: 10 }"` over a tag from the path
    let dir = build(
        "paginated",
        r#"{ "version": 2, "pages": [ { "file": "index.html", "paths": ["/tag/:tag"], "data": [
          { "id": 0, "resource": "articles", "src": ["/api/articles?tag=", { "url": "tag" }], "query": [["page", "1"], ["limit", "10"]] } ] } ] }"#,
        &[("index.html", r#"<head><script type="application/json" data-sn="0"></script></head>"#)],
    );
    let (_, _, html) = text(app(Embed::from_dir(dir).api(api()).build().unwrap()), get_("/tag/a%20b")).await;
    // the page's `$url` in the template, then the pager's first-page parameters, as the runtime writes them
    assert!(html.contains(r#""q":"tag=a+b&page=1&limit=10""#), "{html}");
}

#[tokio::test]
async fn the_static_headers_of_the_resources_api_go_with_its_request() {
    // `sinter({ apis: { main: { headers: { 'X-Api': '2' } } } })`: the manifest lists them per placeholder
    let dir = build(
        "headers",
        r#"{ "version": 2, "pages": [ { "file": "index.html", "paths": ["/"], "data": [
          { "id": 0, "resource": "v", "src": ["/api/version"], "headers": { "X-Api": "2" } } ] } ] }"#,
        &[("index.html", r#"<head><script type="application/json" data-sn="0"></script></head>"#)],
    );
    let api = Router::new().route(
        "/api/version",
        get(|h: HeaderMap| async move { json(format!(r#"{{"x":"{}"}}"#, h.get("x-api").and_then(|v| v.to_str().ok()).unwrap_or("-"))) }),
    );
    let (_, _, html) =
        text(Router::new().fallback(|| async { "static file" }).layer(Embed::from_dir(dir).api(api).build().unwrap()), get_("/")).await;
    assert!(html.contains(r#"{"x":"2"}"#), "{html}");
}

#[tokio::test]
async fn an_array_parameter_is_a_list() {
    let dir = build(
        "arrays",
        r#"{ "version": 2, "pages": [ { "file": "index.html", "paths": ["/"], "arrays": ["tag"], "data": [
          { "id": 0, "resource": "articles", "src": ["/api/articles?tag=", { "url": "tag" }, "&limit=10"] },
          { "id": 1, "resource": "seen", "src": ["/api/seen"] } ] } ] }"#,
        &[(
            "index.html",
            r#"<head><script type="application/json" data-sn="0"></script><script type="application/json" data-sn="1"></script></head>"#,
        )],
    );
    let embed = Embed::from_dir(dir)
        .api(api())
        .resolve("seen", |r| async move {
            let tags = r.params.get("tag").map(|p| p.values().join("|")).unwrap_or_default();
            Some(Bytes::from(format!(
                r#"{{"tags":"{tags}","x":"{}"}}"#,
                r.params.get("x").and_then(sinter_axum::Param::as_str).unwrap_or("-")
            )))
        })
        .build()
        .unwrap();
    // repeated keys in the request, as the runtime writes them; a list in the resolver's params
    let (_, _, html) = text(app(embed.clone()), get_("/?tag=a&tag=b%20c&x=1&x=2")).await;
    assert!(html.contains(r#""q":"tag=a&tag=b%20c&limit=10""#), "{html}");
    assert!(html.contains(r#"{"tags":"a|b c","x":"2"}"#), "{html}");
    // none: the parameter is left out
    let (_, _, html) = text(app(embed), get_("/")).await;
    assert!(html.contains(r#""q":"limit=10""#), "{html}");
}

#[tokio::test]
async fn unstreamed_the_page_is_one_piece_and_a_failure_is_its_status() {
    let embed = Embed::from_dir(app_build()).api(api()).skip("feed").stream(false).build().unwrap();
    let res = app(embed.clone()).oneshot(get_("/")).await.unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let mut body = res.into_body();
    let all = body.frame().await.unwrap().unwrap().into_data().unwrap();
    assert!(std::str::from_utf8(&all).unwrap().ends_with("<main></main></body></html>"));
    assert!(body.frame().await.is_none());
    // the comments answer 500: a 502 with the error text instead of the page
    let (status, _, html) = text(app(embed), get_("/article/x")).await;
    assert_eq!(status, StatusCode::BAD_GATEWAY);
    assert_eq!(
        html,
        r#"<!DOCTYPE html><html><head><meta charset="utf-8"></head><body data-sn-failed><p>Error, please retry later.</p></body></html>"#
    );
    // out of time: 504
    let slow = Embed::from_dir(app_build())
        .api(api())
        .skip("feed")
        .stream(false)
        .timeout(Duration::from_millis(50))
        .resolve("tags", |_| async {
            tokio::time::sleep(Duration::from_secs(5)).await;
            None
        })
        .build()
        .unwrap();
    assert_eq!(text(app(slow), get_("/")).await.0, StatusCode::GATEWAY_TIMEOUT);
}

/// a response's body, decompressed if it is gzip
async fn gunzip(res: axum::response::Response) -> (StatusCode, HeaderMap, Vec<Bytes>, String) {
    use std::io::Read;
    let (p, mut body) = res.into_parts();
    let mut frames = Vec::new();
    while let Some(f) = body.frame().await {
        frames.push(f.unwrap().into_data().unwrap());
    }
    let all = frames.concat();
    let text = if p.headers.get(header::CONTENT_ENCODING).is_some_and(|v| v == "gzip") {
        let mut out = String::new();
        flate2::read::GzDecoder::new(&all[..]).read_to_string(&mut out).unwrap();
        out
    } else {
        String::from_utf8(all).unwrap()
    };
    (p.status, p.headers, frames, text)
}

fn gzip_get(uri: &str, accept: &str) -> Request<Body> {
    Request::get(uri).header(header::ACCEPT_ENCODING, accept).body(Body::empty()).unwrap()
}

#[tokio::test]
async fn gzip_sends_the_same_pages_compressed_and_streamed() {
    let plain = app(Embed::from_dir(app_build()).api(api()).skip("feed").build().unwrap());
    let gz = app(Embed::from_dir(app_build()).api(api()).skip("feed").gzip(true).build().unwrap());
    // a page, and one whose second placeholder fails (the comments answer 500): the error text, compressed
    for uri in ["/?tag=rust", "/article/x"] {
        let (_, _, want) = text(plain.clone(), get_(uri)).await;
        let (status, h, frames, got) = gunzip(gz.clone().oneshot(gzip_get(uri, "gzip, deflate, br")).await.unwrap()).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(h[header::CONTENT_ENCODING], "gzip");
        assert_eq!(h[header::VARY], "Accept-Encoding");
        assert_eq!(got, want, "{uri}");
        // streamed: the head's first part, then the rest as the data comes in
        assert!(frames.len() >= 2, "{uri}: {} frame(s)", frames.len());
    }
    // a request that does not accept gzip: the page as without the option
    for accept in ["identity", "gzip;q=0", "br"] {
        let (_, h, _, got) = gunzip(gz.clone().oneshot(gzip_get("/?tag=rust", accept)).await.unwrap()).await;
        assert!(h.get(header::CONTENT_ENCODING).is_none(), "{accept}");
        assert_eq!(h[header::VARY], "Accept-Encoding");
        assert_eq!(got, text(plain.clone(), get_("/?tag=rust")).await.2);
    }
    let (_, h, _, _) = gunzip(gz.clone().oneshot(get_("/")).await.unwrap()).await;
    assert!(h.get(header::CONTENT_ENCODING).is_none());
    // HEAD: the headers a GET would have
    let res = gz.oneshot(Request::head("/").header(header::ACCEPT_ENCODING, "gzip").body(Body::empty()).unwrap()).await.unwrap();
    assert_eq!(res.headers()[header::CONTENT_ENCODING], "gzip");
    // without the option: no Vary
    let res = plain.oneshot(gzip_get("/", "gzip")).await.unwrap();
    assert!(res.headers().get(header::CONTENT_ENCODING).is_none() && res.headers().get(header::VARY).is_none());
}

#[tokio::test]
async fn gzip_unstreamed_is_one_piece_and_a_failure_is_not_compressed() {
    let embed = |gzip| Embed::from_dir(app_build()).api(api()).skip("feed").stream(false).gzip(gzip).build().unwrap();
    let (plain, gz) = (app(embed(false)), app(embed(true)));
    let (_, _, want) = text(plain.clone(), get_("/?tag=a")).await;
    let (status, h, frames, got) = gunzip(gz.clone().oneshot(gzip_get("/?tag=a", "gzip")).await.unwrap()).await;
    assert_eq!((status, &h[header::CONTENT_ENCODING]), (StatusCode::OK, &"gzip".parse().unwrap()));
    assert_eq!(frames.len(), 1);
    assert_eq!(got, want);
    // a 502 with the error page, as it is
    let (status, h, _, got) = gunzip(gz.oneshot(gzip_get("/article/x", "gzip")).await.unwrap()).await;
    assert_eq!(status, StatusCode::BAD_GATEWAY);
    assert!(h.get(header::CONTENT_ENCODING).is_none());
    assert_eq!(got, text(plain, get_("/article/x")).await.2);
}

#[tokio::test]
async fn a_failure_redirects_to_the_error_page_when_there_is_one() {
    let embed = Embed::from_dir(app_build())
        .api(api())
        .skip("feed")
        .error_redirect("/error?from=\"x\"<")
        .error_text("Try again <soon>")
        .build()
        .unwrap();
    let (_, _, html) = text(app(embed), get_("/article/x")).await;
    let tail = html.split(r#"data-sn="1">"#).nth(1).unwrap();
    assert_eq!(
        tail,
        r#"</script><meta http-equiv="refresh" content="0;url=/error?from=&quot;x&quot;&lt;"><script>location.replace("/error?from=\"x\"\u003c")</script></head><body data-sn-failed><p>Try again &lt;soon&gt;</p></body></html>"#
    );
}

#[tokio::test]
async fn a_failure_is_reported_with_its_reason() {
    use std::sync::{Arc, Mutex};
    let got = Arc::new(Mutex::new(Vec::new()));
    let seen = got.clone();
    let embed = Embed::from_dir(app_build())
        .api(api())
        .skip("feed")
        .on_error(move |f| seen.lock().unwrap().push((f.page.clone(), f.resource.clone(), f.url.clone(), f.reason.clone())))
        .build()
        .unwrap();
    // the comments answer 500
    let _ = text(app(embed), get_("/article/x")).await;
    assert_eq!(
        *got.lock().unwrap(),
        [("article.html".to_string(), "comments".to_string(), "/api/articles/x/comments".to_string(), "status 500".to_string())]
    );
}

#[tokio::test]
async fn the_manifest_and_its_types_are_not_served() {
    let embed = Embed::from_dir(app_build()).api(api()).skip("feed").build().unwrap();
    // as a file server resolves the path: decoded, `//` and `.` dropped, in any letter case
    for path in [
        "/sinter-embed.json",
        "/sinter-embed.d.ts",
        "/sinter%2Dembed.json",
        "/sinter-embed%2Ejson",
        "/sinter%2dembed%2ed.ts",
        "//sinter-embed.json",
        "/./sinter-embed.json",
        "/.//./sinter-embed.d.ts",
        "/assets/../sinter-embed.json",
        "/Sinter-Embed.JSON",
        "/SINTER-EMBED.D.TS",
    ] {
        assert_eq!(text(app(embed.clone()), get_(path)).await.0, StatusCode::NOT_FOUND, "{path}");
    }
    // in any folder (a build served under one)
    assert_eq!(text(app(embed.clone()), get_("/docs/sinter-embed.json")).await.0, StatusCode::NOT_FOUND);
    // other names, and a path that does not decode: the inner service's
    for path in ["/sinter-embed.json/x", "/sinter-embed.jsonx", "/my-sinter-embed.json", "/sinter-embed%FF.json"] {
        assert_eq!(text(app(embed.clone()), get_(path)).await.2, "static file", "{path}");
    }
}

#[tokio::test]
async fn data_left_to_the_browser_is_no_failure() {
    // a resolver's None, a skip, a `when` that does not hold: the page is sent whole, those placeholders empty
    let embed = Embed::from_dir(app_build()).api(api()).skip("feed").resolve("comments", |_| async { None }).build().unwrap();
    let (_, _, html) = text(app(embed), get_("/article/x")).await;
    assert!(html.ends_with(r#"<script type="application/json" data-sn="1"></script></head><body></body></html>"#), "{html}");
}

#[cfg(feature = "upstream")]
#[tokio::test]
async fn upstream_over_http_and_allowed_origins_only() {
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", l.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(l, api()).await.unwrap() });
    let dir = build(
        "upstream",
        &format!(
            r#"{{ "version": 2, "pages": [ {{ "file": "index.html", "paths": ["/"], "data": [
        {{ "id": 0, "resource": "a", "src": ["/api/articles?tag=", {{ "url": "tag" }}] }},
        {{ "id": 1, "resource": "b", "src": ["{base}/api/tags"] }},
        {{ "id": 2, "resource": "c", "src": ["{base}/api/articles"] }},
        {{ "id": 3, "resource": "d", "src": ["http://elsewhere.invalid/api/tags"] }},
        {{ "id": 4, "resource": "e", "src": [{{ "url": "next" }}] }} ] }} ] }}"#
        ),
        &[(
            "index.html",
            r#"<head><script type="application/json" data-sn="0"></script><script type="application/json" data-sn="1"></script><script type="application/json" data-sn="2"></script><script type="application/json" data-sn="3"></script><script type="application/json" data-sn="4"></script></head>"#,
        )],
    );
    // another origin, or a URL whose origin a value makes up: refused when building
    let err = Embed::from_dir(&dir).upstream(base.clone()).allow_origin(base.clone()).build().err().unwrap().to_string();
    assert!(err.contains("2 placeholder(s) have no source"), "{err}");
    assert!(
        err.contains("index.html: `d`: `http://elsewhere.invalid/api/tags…` is on an origin not allowed with .allow_origin(…)"),
        "{err}"
    );
    assert!(err.contains("index.html: `e`:"), "{err}");
    let embed = Embed::from_dir(dir).upstream(base.clone()).allow_origin(base.clone()).skip("d").skip("e").build().unwrap();
    let req =
        Request::get(format!("/?tag=t&next={}", "http%3A%2F%2Fevil.invalid%2F")).header(header::COOKIE, "s=1").body(Body::empty()).unwrap();
    let (_, _, html) = text(app(embed), req).await;
    // same origin, through the upstream, with the cookie
    assert!(html.contains(r#""q":"tag=t","who":"s=1""#), "{html}");
    // an allowed origin: fetched, without the page's cookie
    assert!(html.contains(r#"data-sn="1">{"tags":["a"]}</script>"#));
    assert!(html.contains(r#"data-sn="2">{"articles":[{"title":"\u003c/script>\u003cb>x"}],"q":"","who":"-"}</script>"#), "{html}");
    // skipped: left to the browser
    assert!(html.contains(r#"<script type="application/json" data-sn="3"></script>"#));
    assert!(html.contains(r#"<script type="application/json" data-sn="4"></script>"#));
}

#[cfg(feature = "upstream")]
#[tokio::test]
async fn an_upstream_is_used_before_the_api_as_in_the_other_layers() {
    // the server the upstream names answers one thing, the in-process router another
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", l.local_addr().unwrap());
    let remote = Router::new().route("/api/tags", get(|| async { json(r#"{"tags":["upstream"]}"#.into()) }));
    tokio::spawn(async move { axum::serve(l, remote).await.unwrap() });
    let dir = build(
        "both",
        r#"{ "version": 2, "pages": [ { "file": "index.html", "paths": ["/"], "data": [ { "id": 0, "resource": "tags", "src": ["/api/tags"] } ] } ] }"#,
        &[("index.html", r#"<head><script type="application/json" data-sn="0"></script></head>"#)],
    );
    let embed = Embed::from_dir(dir).api(api()).upstream(base).build().unwrap();
    let (_, _, html) = text(app(embed), get_("/")).await;
    assert!(html.contains(r#"data-sn="0">{"tags":["upstream"]}</script>"#), "{html}");
}

#[test]
fn a_page_from_another_build_is_refused() {
    let dir = build(
        "stale",
        r#"{ "version": 2, "pages": [ { "file": "index.html", "paths": ["/"], "data": [ { "id": 9, "resource": "a", "src": null } ] } ] }"#,
        &[("index.html", r#"<head><script type="application/json" data-sn="1"></script></head>"#)],
    );
    let err = Embed::from_dir(&dir).skip("a").build().err().unwrap().to_string();
    assert!(err.contains("no placeholder for `a`"), "{err}");
    let dir = build(
        "filled",
        r#"{ "version": 2, "pages": [ { "file": "index.html", "paths": ["/"], "data": [ { "id": 1, "resource": "a", "src": null } ] } ] }"#,
        &[("index.html", r#"<head><script type="application/json" data-sn="1">{}</script></head>"#)],
    );
    assert!(Embed::from_dir(&dir).skip("a").build().err().unwrap().to_string().contains("not empty"));
    assert!(
        Embed::from_dir(std::env::temp_dir().join("sinter-axum-none")).build().err().unwrap().to_string().contains("sinter-embed.json")
    );
}

#[test]
fn build_refuses_placeholders_without_a_source_and_names_that_are_not_placeholders() {
    // `feed` has a `when` only the browser evaluates; no .api(router) for the paths
    let err = Embed::from_dir(app_build()).resolve("artcles", |_| async { None }).build().err().unwrap().to_string();
    for want in [
        "`artcles`: no page of the build has a placeholder for it",
        "index.html: `feed`: its `when` is a condition only the browser can evaluate; add .resolve(\"feed\", …) or .skip(\"feed\")",
        "index.html: `tags`: `/api/tags…` is a path of this origin, and there is no .api(router) to call",
        "article.html: `article`:",
    ] {
        assert!(err.contains(want), "{want}\n{err}");
    }
    // a page-qualified name covers that page's placeholder
    assert!(Embed::from_dir(app_build()).api(api()).skip("index.html:feed").build().is_ok());
    assert!(Embed::from_dir(app_build()).api(api()).skip("article.html:feed").build().is_err());
}

#[tokio::test]
async fn when_and_page_model_are_evaluated_from_the_url() {
    let dir = build(
        "when",
        r#"{ "version": 2, "pages": [ { "file": "index.html", "paths": ["/"], "data": [
          { "id": 0, "resource": "articles", "src": ["/api/articles?tag=", { "url": "tag" }], "when": { "url": "feed", "ne": "following" },
            "query": [["offset", "0"], ["limit", "10"]],
            "start": { "url": "page", "key": "offset", "size": 10, "skip": true, "query": [["offset", "10"], ["limit", "10"]] } } ] } ] }"#,
        &[("index.html", r#"<head><script type="application/json" data-sn="0"></script></head>"#)],
    );
    let a = app(Embed::from_dir(dir).api(api()).build().unwrap());
    let q = |html: String| html.split(r#""q":""#).nth(1).map(|r| r.split('"').next().unwrap().to_string());
    assert_eq!(q(text(a.clone(), get_("/?tag=x")).await.2).as_deref(), Some("tag=x&offset=0&limit=10"));
    assert_eq!(q(text(a.clone(), get_("/?page=3")).await.2).as_deref(), Some("offset=20&limit=10"));
    assert_eq!(q(text(a.clone(), get_("/?page=abc")).await.2).as_deref(), Some("offset=0&limit=10"));
    // `when` does not hold: no request, the placeholder empty
    let (_, _, html) = text(a, get_("/?feed=following")).await;
    assert!(html.contains(r#"<script type="application/json" data-sn="0"></script>"#), "{html}");
}

/// The build's `_redirects`, from its manifest: 301s from old file URLs (with the query), and a path a
/// page declares rewritten to its file when the page has no embedded data (the page with data answers itself).
#[tokio::test]
async fn follows_the_sites_rules_301s_and_rewrites() {
    let dir = build(
        "routes",
        r#"{ "version": 2, "pages": [
      { "file": "article.html", "paths": ["/article/:slug"], "data": [
        { "id": 0, "resource": "article", "src": ["/api/articles/", { "url": "slug" }] } ] } ],
      "routes": [
        { "from": "/about.html", "to": "/about/", "status": 301 },
        { "from": "/team.html", "to": "/team/", "status": 302 },
        { "from": "/gone.html", "to": "/", "status": 404 },
        { "from": "/support", "to": "/help", "status": 200, "file": "help.html" },
        { "from": "/article/:slug", "to": "/article", "status": 200, "file": "article.html" } ] }"#,
        &[("article.html", &format!(r#"{HEAD}<script type="application/json" data-sn="0"></script></head><body></body></html>"#))],
    );
    // the inner service echoes the path it is asked for, as ServeDir would serve that file
    let a = Router::new()
        .merge(api())
        .fallback(|uri: axum::http::Uri| async move { format!("file {}", uri) })
        .layer(Embed::from_dir(dir).api(api()).build().unwrap());
    let (s, h, _) = text(a.clone(), get_("/about.html?x=1")).await;
    assert_eq!(s, StatusCode::MOVED_PERMANENTLY);
    assert_eq!(h[header::LOCATION], "/about/?x=1");
    // a redirect keeps its status; any other status that is not 200 is a 301, never a status with a Location
    assert_eq!(text(a.clone(), get_("/team.html")).await.0, StatusCode::FOUND);
    let (s, h, _) = text(a.clone(), get_("/gone.html")).await;
    assert_eq!((s, h[header::LOCATION].to_str().unwrap()), (StatusCode::MOVED_PERMANENTLY, "/"));
    assert_eq!(text(a.clone(), get_("/support?q=2")).await.2, "file /help.html?q=2");
    // a page with data: answered by the layer, data embedded
    let (s, _, html) = text(a.clone(), get_("/article/hello")).await;
    assert_eq!(s, StatusCode::OK);
    assert!(html.contains(r#"{"article":{"slug":"hello"}}"#), "{html}");
    // anything else: as it was
    assert_eq!(text(a, get_("/about/")).await.2, "file /about/");
}

/// A site with languages: an unprefixed URL goes to the visitor's language, by the `locale` cookie the pages
/// set, else Accept-Language, else the base; temporary (302), as it differs per visitor; after Vite's base.
#[tokio::test]
async fn sends_an_unprefixed_url_to_the_visitors_language() {
    let dir = build(
        "locales",
        r#"{ "version": 2, "pages": [],
      "routes": [
        { "from": "/docs/about.html", "to": "/docs/about/", "status": 200, "file": "about.html", "choose": true },
        { "from": "/docs/about/", "to": "/docs/about/", "status": 200, "file": "about/index.html", "choose": true },
        { "from": "/docs/article/:slug", "to": "/docs/article", "status": 200, "file": "article.html", "choose": true } ],
      "locales": { "base": "en", "list": ["en", "de"], "at": "/docs/" } }"#,
        &[],
    );
    let a = app(Embed::from_dir(dir).api(api()).build().unwrap());
    let go = |cookie: Option<&'static str>, lang: Option<&'static str>, uri: &'static str| {
        let mut r = Request::get(uri);
        if let Some(c) = cookie {
            r = r.header(header::COOKIE, c);
        }
        if let Some(l) = lang {
            r = r.header(header::ACCEPT_LANGUAGE, l);
        }
        r.body(Body::empty()).unwrap()
    };
    let (s, h, _) = text(a.clone(), go(Some("x=1; locale=de"), Some("en"), "/docs/article/hello?ref=x")).await;
    assert_eq!(s, StatusCode::FOUND);
    assert_eq!(h[header::LOCATION], "/docs/de/article/hello?ref=x");
    let (_, h, _) = text(a.clone(), go(None, Some("fr-FR, de-AT;q=0.8"), "/docs/about/")).await;
    assert_eq!(h[header::LOCATION], "/docs/de/about/");
    let (_, h, _) = text(a.clone(), go(None, Some("fr"), "/docs/about/")).await;
    assert_eq!(h[header::LOCATION], "/docs/en/about/");
    // the old file URL: straight to the page in the language, one hop
    let (_, h, _) = text(a.clone(), go(Some("locale=de"), None, "/docs/about.html?x=1")).await;
    assert_eq!(h[header::LOCATION], "/docs/de/about/?x=1");
    // a page in a language: not a chooser
    assert_eq!(text(a, get_("/docs/de/about/")).await.2, "static file");
}

/// A language's segment (`paths`) is its URL's prefix, and its `codes` choose it.
#[tokio::test]
async fn sends_a_visitor_to_a_languages_segment_and_by_its_codes() {
    let dir = build(
        "locale-paths",
        r#"{ "version": 2, "pages": [],
      "routes": [ { "from": "/about/", "to": "/about/", "status": 200, "file": "about/index.html", "choose": true } ],
      "locales": { "base": "en", "list": ["en", "de-AT", "no", "fr"], "at": "/", "paths": { "de-AT": "at" }, "codes": { "no": ["nb", "nn"] }, "domains": { "fr": "https://example.fr" } } }"#,
        &[],
    );
    let a = app(Embed::from_dir(dir).api(api()).build().unwrap());
    let go = |lang: &'static str| Request::get("/about/").header(header::ACCEPT_LANGUAGE, lang).body(Body::empty()).unwrap();
    assert_eq!(text(a.clone(), go("de-AT")).await.1[header::LOCATION], "/at/about/");
    assert_eq!(text(a.clone(), go("nb-NO, en;q=0.5")).await.1[header::LOCATION], "/no/about/");
    assert_eq!(text(a.clone(), go("fr")).await.1[header::LOCATION], "https://example.fr/about/");
    assert_eq!(text(a, go("it")).await.1[header::LOCATION], "/en/about/");
}

/// A tenant on its own domain: a request there is its folder's pages and files, but for the shared assets; its
/// old file URL goes to the domain's URL; the site's own domain is as it was.
#[tokio::test]
async fn serves_a_tenants_domain_from_its_folder() {
    let dir = build(
        "origins",
        r#"{ "version": 2,
      "pages": [{ "file": "acme-cart.html", "paths": ["/acme/de/cart/"], "data": [{ "id": 0, "resource": "tags", "src": ["/api/tags"] }] }],
      "routes": [{ "from": "/acme/de/cart.html", "to": "/de/cart/", "status": 301 }],
      "origins": { "acme-shop.com": { "folder": "acme", "top": ["de", "en", "index.html"] } } }"#,
        &[("acme-cart.html", r#"<head><script type="application/json" data-sn="0"></script></head>"#)],
    );
    let a = Router::new()
        .merge(api())
        .fallback(|uri: axum::http::Uri| async move { format!("file {}", uri.path()) })
        .layer(Embed::from_dir(dir).api(api()).build().unwrap());
    let on = |host: &'static str, path: &'static str| Request::get(path).header(header::HOST, host).body(Body::empty()).unwrap();
    assert!(text(a.clone(), on("acme-shop.com", "/de/cart/")).await.2.contains(r#"data-sn="0">{"#));
    let (s, h, _) = text(a.clone(), on("acme-shop.com", "/de/cart.html")).await;
    assert_eq!((s, &h[header::LOCATION]), (StatusCode::MOVED_PERMANENTLY, &"/de/cart/".parse::<axum::http::HeaderValue>().unwrap()));
    assert_eq!(text(a.clone(), on("acme-shop.com", "/de/about/")).await.2, "file /acme/de/about/");
    assert_eq!(text(a.clone(), on("acme-shop.com", "/assets/app.js")).await.2, "file /assets/app.js");
    assert_eq!(text(a.clone(), on("acme-shop.com", "/")).await.2, "file /acme/");
    assert_eq!(text(a.clone(), on("acme-shop.com", "/api/tags")).await.2, r#"{"tags":["a"]}"#);
    assert_eq!(text(a, on("example.com", "/de/about/")).await.2, "file /de/about/");
}

/// A build with helpers the server runs (`sinter({ compute })`), served without them (no `compute` feature, or no
/// `.compute(…)`): exactly as a build without; the jobs' placeholders stay empty, and their files are not served.
#[tokio::test]
async fn a_build_with_jobs_is_served_without_running_them() {
    let dir = build(
        "jobs",
        r#"{ "version": 2, "compute": { "module": "sinter-compute.mjs", "worker": "sinter-compute-worker.mjs" },
      "pages": [ { "file": "article.html", "paths": ["/article/:slug"],
        "data": [ { "id": 0, "resource": "article", "src": ["/api/articles/", { "url": "slug" }] } ],
        "compute": [ { "id": 1, "fn": 0, "needs": ["article"] } ] } ] }"#,
        &[(
            "article.html",
            &format!(
                r#"{HEAD}<script type="application/json" data-sn="0"></script><script type="application/json" data-sn="1"></script></head><body></body></html>"#
            ),
        )],
    );
    for (stream, gzip) in [(true, false), (false, false), (true, true)] {
        let a = app(Embed::from_dir(&dir).api(api()).stream(stream).gzip(gzip).build().unwrap());
        let res = a.clone().oneshot(gzip_get("/article/x", "gzip")).await.unwrap();
        let (status, _, _, html) = gunzip(res).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            html,
            format!(
                r#"{HEAD}<script type="application/json" data-sn="0">{{"article":{{"slug":"x"}}}}</script><script type="application/json" data-sn="1"></script></head><body></body></html>"#
            )
        );
        for path in [
            "/sinter-compute.mjs",
            "/sinter-compute-worker.mjs",
            "/sinter%2Dcompute.mjs",
            "//sinter-compute.mjs",
            "/./Sinter-Compute-Worker.mjs",
            "/docs/sinter-compute.mjs",
        ] {
            assert_eq!(text(a.clone(), get_(path)).await.0, StatusCode::NOT_FOUND, "{path}");
        }
        assert_eq!(text(a.clone(), get_("/docs/sinter-compute.mjs.map")).await.2, "static file");
    }
}

/// a page that remembers `$url.account` and the array `$url.label` (`data-sn-remember`); `/api/messages` answers by the account
fn remembers() -> EmbedLayerParts {
    let dir = build(
        "remember",
        r#"{ "version": 3, "pages": [ { "file": "mail.html", "paths": ["/mail/", "/mail"], "arrays": ["label"],
      "remember": { "cookie": "sn-url-mail", "params": ["account", "label"] }, "data": [
        { "id": 1, "resource": "accounts", "src": ["/api/accounts"] },
        { "id": 2, "resource": "messages", "src": ["/api/messages?account=", { "url": "account" }], "when": { "url": "account" } } ] } ] }"#,
        &[(
            "mail.html",
            &format!(
                r#"<!DOCTYPE html><html><head><title>ü</title>{MARK}</script><script src="/ask.js"></script><script type="application/json" data-sn="1"></script><script type="application/json" data-sn="2"></script></head><body></body></html>"#
            ),
        )],
    );
    let api = Router::new().route("/api/accounts", get(|| async { json("[1]".into()) })).route(
        "/api/messages",
        get(|q: axum::extract::RawQuery| async move {
            let q = q.0.unwrap_or_default();
            if q.contains("gone") {
                return StatusCode::NOT_FOUND.into_response();
            }
            if q.contains("slow") {
                tokio::time::sleep(Duration::from_millis(400)).await;
            }
            json(format!("\"{q}\"")).into_response()
        }),
    );
    let errors = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let log = errors.clone();
    (Embed::from_dir(dir).api(api).on_error(move |e| log.lock().unwrap().push(e.resource.clone())), errors)
}
type EmbedLayerParts = (Embed, std::sync::Arc<std::sync::Mutex<Vec<String>>>);
const MARK: &str = r#"<script type="application/json" data-sn-url>"#;

fn slots(html: &str) -> Vec<&str> {
    [MARK, r#"data-sn="1">"#, r#"data-sn="2">"#].map(|m| html.split_once(m).unwrap().1.split_once("</script>").unwrap().0).into()
}

fn with_cookie(uri: &str, kept: &str) -> Request<Body> {
    Request::get(uri).header(header::COOKIE, format!("a=b; sn-url-mail={kept}; c=d")).body(Body::empty()).unwrap()
}

#[tokio::test]
async fn a_page_at_its_url_without_a_query_is_filled_with_its_remembered_parameters() {
    for stream in [true, false] {
        let a = app(remembers().0.stream(stream).build().unwrap());
        let (_, h, html) = text(a.clone(), with_cookie("/mail/", "account=%3C7&other=1&label=x&label=y")).await;
        assert_eq!(h[header::VARY], "Cookie");
        // only the page's own parameters; the page is told which
        assert_eq!(slots(&html), [r#""account=%3C7&label=x&label=y""#, "[1]", r#""account=%3C7""#]);
        assert!(html.starts_with(&format!("<!DOCTYPE html><html><head><title>ü</title>{MARK}\"acc")));
        // none kept, or too long to be a view: the plain page, which is told so
        for kept in ["", &format!("account={}", "x".repeat(2100))] {
            assert_eq!(slots(&text(a.clone(), with_cookie("/mail/", kept)).await.2), [r#""""#, "[1]", ""]);
        }
        // a query is taken as it is written, and depends on no cookie
        let (_, h, html) = text(a.clone(), with_cookie("/mail/?label=z", "account=7")).await;
        assert!(!h.contains_key(header::VARY));
        assert_eq!(slots(&html), [r#""""#, "[1]", ""]);
        // HEAD says what GET does
        let head = Request::head("/mail/").body(Body::empty()).unwrap();
        assert_eq!(text(a.clone(), head).await.1[header::VARY], "Cookie");
    }
}

#[tokio::test]
async fn remembered_data_that_is_gone_or_slow_is_left_to_the_browser() {
    for stream in [true, false] {
        let (e, errors) = remembers();
        let a = app(e.stream(stream).timeout(Duration::from_secs(5)).remember_timeout(Duration::from_millis(30)).build().unwrap());
        let (status, _, html) = text(a.clone(), with_cookie("/mail/", "account=gone")).await;
        assert_eq!((status, slots(&html)), (StatusCode::OK, vec![r#""account=gone""#, "[1]", ""]));
        assert!(errors.lock().unwrap().is_empty());
        let t = Instant::now();
        assert_eq!(slots(&text(a.clone(), with_cookie("/mail/", "account=slow")).await.2), [r#""account=slow""#, "[1]", ""]);
        assert!(t.elapsed() < Duration::from_millis(300));
        // the same requests where the visitor's URL asks for them
        let get = |uri: &str| Request::get(uri).body(Body::empty()).unwrap();
        assert!(text(a.clone(), get("/mail/?account=gone")).await.2.contains("data-sn-failed"));
        assert_eq!(*errors.lock().unwrap(), ["messages"]);
        assert_eq!(slots(&text(a, get("/mail/?account=slow")).await.2), [r#""""#, "[1]", r#""account=slow""#]);
        // the page's own limit, when that is shorter
        let e = remembers().0.stream(stream).timeout(Duration::from_millis(100)).remember_timeout(Duration::from_secs(5));
        assert_eq!(slots(&text(app(e.build().unwrap()), with_cookie("/mail/", "account=slow")).await.2)[2], "");
    }
}

#[tokio::test]
async fn data_that_does_not_depend_on_what_is_remembered_fails_the_page_as_before() {
    let (e, errors) = remembers();
    let down = Router::new().route("/api/accounts", get(|| async { StatusCode::INTERNAL_SERVER_ERROR }));
    let a = app(e.api(down).build().unwrap());
    assert!(text(a, with_cookie("/mail/", "account=7")).await.2.contains("data-sn-failed"));
    assert_eq!(*errors.lock().unwrap(), ["accounts"]);
}

#[tokio::test]
async fn gzip_tells_the_page_too() {
    let a = app(remembers().0.gzip(true).build().unwrap());
    let mut req = gzip_get("/mail/", "gzip");
    req.headers_mut().insert(header::COOKIE, "sn-url-mail=account=7".parse().unwrap());
    let (_, h, _, html) = gunzip(a.oneshot(req).await.unwrap()).await;
    assert_eq!(h.get_all(header::VARY).iter().collect::<Vec<_>>(), ["Accept-Encoding", "Cookie"]);
    assert_eq!(slots(&html), [r#""account=7""#, "[1]", r#""account=7""#]);
}

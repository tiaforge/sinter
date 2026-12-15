//! The Content-Security-Policy of a build's pages: a layer that allows each page's inline scripts by hash.
//!
//! A build on sinter's next back end has inline scripts in its pages (the head script, the first render), and writes
//! their hashes to `.sinter/csp.json`. [`Csp`] reads it and, on each HTML response, adds the page's hashes to the
//! policy: to the `Content-Security-Policy` headers the response already has (your own layer's), or to the policy
//! given with [`Csp::policy`]. A response with neither is sent as it is.
//!
//! ```no_run
//! use axum::Router;
//! use sinter_axum::Csp;
//! use tower_http::services::ServeDir;
//!
//! # fn main() -> Result<(), sinter_axum::Error> {
//! let csp = Csp::from_dir("dist")?.policy("default-src 'self'; img-src 'self' data:");
//! let app: Router = Router::new().fallback_service(ServeDir::new("dist")).layer(csp.layer());
//! # Ok(()) }
//! ```

use crate::{manifest::Error, url};
use futures_util::{FutureExt, future::BoxFuture};
use http::{HeaderValue, Request, Response, header};
use serde::Deserialize;
use std::{
    collections::BTreeMap,
    path::Path,
    sync::Arc,
    task::{Context, Poll},
};
use tower::{Layer, Service};

#[derive(Deserialize)]
struct File {
    version: u32,
    script: Vec<String>,
    #[serde(default)]
    pages: BTreeMap<String, PageFile>,
}

#[derive(Deserialize)]
struct PageFile {
    #[serde(default)]
    urls: Vec<String>,
    script: Vec<String>,
}

struct Inner {
    /// every page's hashes: for an HTML response at a path no page lists
    all: Vec<String>,
    /// each page's paths (`/`, `/index.html`, `/article/:slug`) and hashes
    pages: Vec<(Vec<String>, Vec<String>)>,
    policy: Option<String>,
}

/// A build's inline-script hashes (`.sinter/csp.json`) and the policy to send them in. [`Csp::layer`] gives the layer.
#[derive(Clone)]
pub struct Csp(Arc<Inner>);

impl Csp {
    /// Reads `<dir>/.sinter/csp.json`, which a build on the next back end writes.
    pub fn from_dir(dir: impl AsRef<Path>) -> Result<Self, Error> {
        let at = dir.as_ref().join(".sinter/csp.json");
        let text =
            std::fs::read_to_string(&at).map_err(|e| Error(format!("{}: {e} (a build with `backend: 'next'` writes it)", at.display())))?;
        Self::from_json(&text).map_err(|e| Error(format!("{}: {}", at.display(), e.0)))
    }

    /// The hashes from the text of a `csp.json`.
    pub fn from_json(text: &str) -> Result<Self, Error> {
        let f: File = serde_json::from_str(text).map_err(|e| Error(e.to_string()))?;
        if f.version != 1 {
            return Err(Error(format!("version {} of csp.json; this layer reads version 1 (update sinter-axum)", f.version)));
        }
        let pages = f.pages.into_values().map(|p| (p.urls, p.script)).collect();
        Ok(Csp(Arc::new(Inner { all: f.script, pages, policy: None })))
    }

    /// The policy for an HTML response that has no `Content-Security-Policy` of its own; the page's hashes join its
    /// `script-src` (or a `script-src` copied from its `default-src`).
    pub fn policy(self, policy: impl Into<String>) -> Self {
        let i = &self.0;
        Csp(Arc::new(Inner { all: i.all.clone(), pages: i.pages.clone(), policy: Some(policy.into()) }))
    }

    /// The hashes of the page served at `path`: its own, or every page's for a path no page lists.
    pub fn hashes(&self, path: &str) -> &[String] {
        let exact = self.0.pages.iter().find(|(urls, _)| urls.iter().any(|u| u == path));
        let found = exact.or_else(|| self.0.pages.iter().find(|(urls, _)| urls.iter().any(|u| pattern(u, path))));
        found.map(|(_, h)| h.as_slice()).unwrap_or(&self.0.all)
    }

    /// The layer: add it outside the service that answers the pages (`ServeDir`), and outside your own CSP header layer.
    pub fn layer(&self) -> CspLayer {
        CspLayer(self.clone())
    }
}

/// A page path with `:name` segments or a `*` splat against a request path.
fn pattern(pat: &str, path: &str) -> bool {
    if let Some(prefix) = pat.strip_suffix('*') {
        return path.starts_with(prefix);
    }
    pat.contains(':') && url::rule_for(pat, false, path)
}

/// `policy` with `hashes` allowed in `script-src-elem` and `script-src` (with neither, a `script-src` copied from
/// `default-src`; with no `default-src` either, the policy governs no script and is unchanged). A directive that allows
/// every inline script already (`'unsafe-inline'` with no hash, nonce or `'strict-dynamic'`) is left as it is.
pub fn with_hashes(policy: &str, hashes: &[String]) -> String {
    if hashes.is_empty() {
        return policy.to_string();
    }
    let mut dirs: Vec<Vec<String>> = policy
        .split(';')
        .map(str::trim)
        .filter(|d| !d.is_empty())
        .map(|d| d.split_ascii_whitespace().map(str::to_string).collect())
        .collect();
    let name = |d: &Vec<String>| d[0].to_ascii_lowercase();
    let mut targets: Vec<usize> =
        (0..dirs.len()).filter(|&i| matches!(name(&dirs[i]).as_str(), "script-src" | "script-src-elem")).collect();
    if targets.is_empty() {
        let Some(fallback) = dirs.iter().find(|d| name(d) == "default-src") else { return policy.to_string() };
        let mut copy = vec!["script-src".to_string()];
        copy.extend(fallback[1..].iter().cloned());
        dirs.push(copy);
        targets.push(dirs.len() - 1);
    }
    let overrides = |s: &str| {
        let s = s.to_ascii_lowercase();
        s.starts_with("'sha256-")
            || s.starts_with("'sha384-")
            || s.starts_with("'sha512-")
            || s.starts_with("'nonce-")
            || s == "'strict-dynamic'"
    };
    for i in targets {
        let d = &mut dirs[i];
        let sources = &d[1..];
        if sources.iter().any(|s| s.eq_ignore_ascii_case("'unsafe-inline'")) && !sources.iter().any(|s| overrides(s)) {
            continue;
        }
        // `'none'` allows nothing and cannot stand beside a source: the hashes take its place
        d.retain(|s| !s.eq_ignore_ascii_case("'none'"));
        for h in hashes {
            let token = format!("'{h}'");
            if !d[1..].contains(&token) {
                d.push(token);
            }
        }
    }
    dirs.iter().map(|d| d.join(" ")).collect::<Vec<_>>().join("; ")
}

/// The layer [`Csp::layer`] gives.
#[derive(Clone)]
pub struct CspLayer(Csp);

impl<S> Layer<S> for CspLayer {
    type Service = CspService<S>;
    fn layer(&self, inner: S) -> Self::Service {
        CspService { csp: self.0.clone(), inner }
    }
}

/// The service [`CspLayer`] wraps around the inner one.
#[derive(Clone)]
pub struct CspService<S> {
    csp: Csp,
    inner: S,
}

impl<S, B, RB> Service<Request<B>> for CspService<S>
where
    S: Service<Request<B>, Response = Response<RB>> + Send + 'static,
    S::Future: Send + 'static,
    B: Send + 'static,
    RB: Send + 'static,
{
    type Response = Response<RB>;
    type Error = S::Error;
    type Future = BoxFuture<'static, Result<Response<RB>, S::Error>>;

    fn poll_ready(&mut self, cx: &mut Context<'_>) -> Poll<Result<(), S::Error>> {
        self.inner.poll_ready(cx)
    }

    fn call(&mut self, req: Request<B>) -> Self::Future {
        let csp = self.csp.clone();
        let path = req.uri().path().to_string();
        let fut = self.inner.call(req);
        async move {
            let mut res = fut.await?;
            let html = res
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .is_some_and(|t| t.trim_start().to_ascii_lowercase().starts_with("text/html"));
            if !html {
                return Ok(res);
            }
            let hashes = csp.hashes(&path);
            let h = res.headers_mut();
            for name in [header::CONTENT_SECURITY_POLICY, header::CONTENT_SECURITY_POLICY_REPORT_ONLY] {
                let own: Vec<String> = h.get_all(&name).iter().filter_map(|v| v.to_str().ok().map(str::to_string)).collect();
                if own.is_empty() {
                    continue;
                }
                h.remove(&name);
                for p in own {
                    if let Ok(v) = HeaderValue::from_str(&with_hashes(&p, hashes)) {
                        h.append(&name, v);
                    }
                }
            }
            if !h.contains_key(header::CONTENT_SECURITY_POLICY) {
                if let Some(p) = &csp.0.policy {
                    if let Ok(v) = HeaderValue::from_str(&with_hashes(p, hashes)) {
                        h.insert(header::CONTENT_SECURITY_POLICY, v);
                    }
                }
            }
            Ok(res)
        }
        .boxed()
    }
}

//! `sinter-embed.json`, which the sinter Vite plugin writes next to the built pages, and the pages
//! cut at their placeholders.

use bytes::Bytes;
use serde::Deserialize;
use std::{fmt, path::Path};

use crate::url::Param;

#[derive(Debug, Deserialize)]
pub(crate) struct Manifest {
    pub version: u32,
    pub pages: Vec<PageDesc>,
    /// the site's URLs, as the build's `_redirects` has them: 301s and rewrites to a page's file
    #[serde(default)]
    pub routes: Vec<Route>,
    /// `localePrefix`: the site's languages; an unprefixed URL (a `choose` route) is sent to one of them
    #[serde(default)]
    pub locales: Option<Locales>,
    /// tenants on their own domains: each domain (`acme-shop.com`), the folder its files are in, and that folder's
    /// top-level entries
    #[serde(default)]
    pub origins: std::collections::HashMap<String, Origin>,
    /// helpers the server runs (`sinter({ compute })`): the build's module and its worker, when some page has jobs
    #[cfg(feature = "compute")]
    #[serde(default)]
    pub compute: Option<ComputeFiles>,
}

/// `compute` in the manifest: the files the build wrote for the helpers the server runs.
#[cfg(feature = "compute")]
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct ComputeFiles {
    /// `sinter-compute.mjs`
    pub module: String,
    /// `sinter-compute-worker.mjs`
    pub worker: String,
}

/// A tenant's domain: its folder, and the first segments of the paths that are that folder's (`de`, `about`).
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Origin {
    pub folder: String,
    pub top: Vec<String>,
}

/// The domains of the tenants that have their own (`origins`).
#[derive(Debug, Default)]
pub(crate) struct Hosts {
    pub origins: std::collections::HashMap<String, Origin>,
}

impl Hosts {
    /// a request's path on its domain: under the domain's folder (`/acme/de/about/`) when its first segment is one of
    /// the folder's (or it is `/`); any other (the shared assets, an API) is the site's
    pub fn path(&self, host: Option<&str>, path_and_query: &str) -> Option<String> {
        let o = self.origins.get(host?)?;
        let first = path_and_query.trim_start_matches('/').split(['/', '?']).next().unwrap_or("");
        (first.is_empty() || o.top.iter().any(|t| t == first)).then(|| format!("/{}{path_and_query}", o.folder))
    }
}

/// The site's languages, each a prefix of its URLs (`/de/…`), and the one a visitor without a choice gets.
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Locales {
    pub base: String,
    pub list: Vec<String>,
    /// where the site's paths start (Vite's `base`): the language's prefix goes after it
    #[serde(default = "root")]
    pub at: String,
    /// a language's URL segment where it is not its tag (`languages({ paths })`)
    #[serde(default)]
    pub paths: std::collections::HashMap<String, String>,
    /// more tags a visitor may send for a language (`languages({ codes })`)
    #[serde(default)]
    pub codes: std::collections::HashMap<String, Vec<String>>,
    /// a language on its own domain (`languages({ domains })`): there, without its segment
    #[serde(default)]
    pub domains: std::collections::HashMap<String, String>,
}

impl Locales {
    /// a language's URL segment: its `paths` entry, else its tag
    pub fn segment<'a>(&'a self, lang: &'a str) -> &'a str {
        self.paths.get(lang).map(String::as_str).unwrap_or(lang)
    }
}

fn root() -> String {
    "/".into()
}

/// One rule of the site's URLs: `301` from an old file URL to a page's URL; `200` from a path a page
/// declares (`data-sn-path`) to its `file` in the build's output.
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Route {
    pub from: String,
    pub to: String,
    pub status: u16,
    #[serde(default)]
    pub file: Option<String>,
    /// an unprefixed URL: a language chooser on a static host; this layer redirects to a language itself
    #[serde(default)]
    pub choose: bool,
}

#[derive(Debug, Deserialize)]
pub(crate) struct PageDesc {
    /// the HTML file, relative to the build's output directory
    pub file: String,
    /// the paths it answers at: `data-sn-path` patterns, else where its file is served
    pub paths: Vec<String>,
    /// its array parameters: `$url` values read as lists (repeated keys)
    #[serde(default)]
    pub arrays: Vec<String>,
    pub data: Vec<PlaceholderDesc>,
    /// experimental, `sinter({ embed: { html } })`: the page's template, for the pages that arrive as finished HTML
    #[serde(default)]
    pub html: Option<serde_json::Value>,
    /// the page's jobs: helper calls the server runs over its data
    #[cfg(feature = "jobs")]
    #[serde(default)]
    pub compute: Vec<JobDesc>,
}

/// One job: `<script type="application/json" data-sn="{id}"></script>`, filled with the result of the module's job `fn`
/// over the page's resources `needs`, in that order.
#[cfg(feature = "jobs")]
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct JobDesc {
    pub id: u32,
    #[serde(rename = "fn")]
    pub job: u32,
    pub needs: Vec<String>,
    /// `md.parse(article.body)`: the path to its text in the answer of the one resource it needs
    #[serde(default)]
    #[cfg(feature = "markdown")]
    pub markdown: Option<Vec<String>>,
}

/// A job as a page runs it: its resources as indices into the page's placeholders.
#[cfg(feature = "jobs")]
#[derive(Debug, Clone)]
pub(crate) struct Job {
    #[cfg_attr(not(feature = "compute"), allow(dead_code))]
    pub job: u32,
    pub needs: Vec<usize>,
    #[cfg(feature = "markdown")]
    pub markdown: Option<Vec<String>>,
}

/// One placeholder: `<script type="application/json" data-sn="{id}"></script>` in the page's head.
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct PlaceholderDesc {
    pub id: u32,
    pub resource: String,
    /// the resource's URL template, when only literals and `$url` reads make it up
    pub src: Option<Vec<Part>>,
    /// the resource's `when`: a condition this crate evaluates, or one only the browser can
    #[serde(default)]
    pub when: Option<When>,
    /// paginated: the first page's query parameters, set on the template's URL
    #[serde(default)]
    pub query: Vec<(String, String)>,
    /// paginated, starting at the page a `$url` parameter names (`model` (paginate))
    #[serde(default)]
    pub start: Option<Start>,
    /// the static headers of the resource's API (`sinter({ apis })`), sent with this crate's request
    #[serde(default)]
    pub headers: std::collections::BTreeMap<String, String>,
}

impl PlaceholderDesc {
    /// whether the build describes the request completely: its URL, and its `when` if it has one
    pub fn described(&self) -> bool {
        self.src.is_some() && !matches!(self.when, Some(When::Browser(_)))
    }
}

/// `when`: `true` (only the browser evaluates it), or a condition over `$url`.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub(crate) enum When {
    Browser(#[allow(dead_code)] bool),
    Cond(Cond),
}

/// A `when` over `$url` values: present and not empty, equal or not to a string, and `!`, `&&`, `||`.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub(crate) enum Cond {
    Not { not: Box<Cond> },
    And { and: Vec<Cond> },
    Or { or: Vec<Cond> },
    Url { url: String, eq: Option<String>, ne: Option<String> },
}

impl Cond {
    /// as JavaScript evaluates it: an absent value is `undefined`, an empty string is falsy (a `when`
    /// that reads an array parameter is the browser's: the build never writes one as a condition)
    pub fn holds(&self, params: &std::collections::HashMap<String, Param>) -> bool {
        match self {
            Cond::Not { not } => !not.holds(params),
            Cond::And { and } => and.iter().all(|c| c.holds(params)),
            Cond::Or { or } => or.iter().any(|c| c.holds(params)),
            Cond::Url { url, eq, ne } => {
                let v = params.get(url).and_then(Param::as_str);
                match (eq, ne) {
                    (Some(e), _) => v == Some(e.as_str()),
                    (_, Some(n)) => v != Some(n.as_str()),
                    _ => v.is_some_and(|v| !v.is_empty()),
                }
            }
        }
    }
}

/// `model` (paginate): the page from its `$url` parameter; from page 2 on, `query` with `key` set to the page (with `skip`, to
/// the items to skip, `(page - 1) * size`).
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Start {
    pub url: String,
    pub key: String,
    pub size: u64,
    #[serde(default)]
    pub skip: bool,
    pub query: Vec<(String, String)>,
}

impl Start {
    /// the first page's query parameters for this request
    pub fn params<'a>(
        &'a self,
        first: &'a [(String, String)],
        params: &std::collections::HashMap<String, Param>,
    ) -> std::borrow::Cow<'a, [(String, String)]> {
        let n = crate::url::to_page(params.get(&self.url).and_then(Param::as_str));
        if n <= 1 {
            return std::borrow::Cow::Borrowed(first);
        }
        let v = if self.skip { (n - 1).saturating_mul(self.size) } else { n };
        std::borrow::Cow::Owned(
            self.query.iter().map(|(k, x)| (k.clone(), if *k == self.key { v.to_string() } else { x.clone() })).collect(),
        )
    }
}

/// A piece of a URL template: literal text, or a `$url` value.
#[derive(Debug, Clone, Deserialize, PartialEq)]
#[serde(untagged)]
pub enum Part {
    Lit(String),
    Url { url: String },
}

/// What fills one cut of a page: a placeholder's data, or a job's result (by index into the page's `placeholders`, `jobs`).
#[derive(Debug, Clone, Copy)]
#[cfg_attr(not(feature = "jobs"), allow(dead_code))]
pub(crate) enum Slot {
    Data(usize),
    #[cfg(feature = "jobs")]
    Job(usize),
}

/// A page cut at its placeholders: `parts[i]` comes before `slots[i]`, the last part after them all. Its data
/// placeholders are in document order.
#[derive(Debug)]
pub(crate) struct Page {
    pub file: String,
    pub paths: Vec<String>,
    pub arrays: Vec<String>,
    pub parts: Vec<Bytes>,
    /// each cut's placeholder id
    #[cfg(feature = "html")]
    pub ids: Vec<u32>,
    #[cfg(feature = "html")]
    pub html: Option<crate::html::Template>,
    pub placeholders: Vec<PlaceholderDesc>,
    #[cfg_attr(not(feature = "jobs"), allow(dead_code))]
    pub slots: Vec<Slot>,
    #[cfg(feature = "jobs")]
    pub jobs: Vec<Job>,
}

/// A build the middleware cannot use.
#[derive(Debug)]
pub struct Error(pub(crate) String);

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "sinter-axum: {}", self.0)
    }
}
impl std::error::Error for Error {}

pub(crate) const FILE: &str = "sinter-embed.json";
/// the manifest's types, which the build writes next to it
pub(crate) const TYPES: &str = "sinter-embed.d.ts";
/// the helpers the server runs, and the worker that runs them for a server that is not JavaScript: not pages either
pub(crate) const COMPUTE_MODULE: &str = "sinter-compute.mjs";
pub(crate) const COMPUTE_WORKER: &str = "sinter-compute-worker.mjs";

pub(crate) fn parse(text: &str) -> Result<Manifest, Error> {
    let m: Manifest = serde_json::from_str(text).map_err(|e| Error(e.to_string()))?;
    if m.version != 2 {
        return Err(Error(format!(
            "version {} (this crate reads version 2: build the frontend and the server with the same sinter release)",
            m.version
        )));
    }
    Ok(m)
}

/// A build as the layer uses it: its pages, its routes, its languages and its tenants' domains (and, with the
/// `compute` feature, its helpers' files).
pub(crate) struct Build {
    pub pages: Vec<Page>,
    pub routes: Vec<Route>,
    pub locales: Option<Locales>,
    pub hosts: Hosts,
    #[cfg(feature = "compute")]
    pub compute: Option<ComputeFiles>,
}

/// Reads the manifest of a build; with `compiled`, the one the binary was compiled against (`embed!`),
/// which the build must still have.
pub(crate) fn load(dir: &Path, compiled: Option<&str>) -> Result<Build, Error> {
    let at = dir.join(FILE);
    let text = std::fs::read_to_string(&at).map_err(|e| {
        Error(format!("{}: {e} (built with sinter's Vite plugin, with `embed: true` or a `data-sn-resource` placeholder?)", at.display()))
    })?;
    let m: Manifest = parse(&text).map_err(|e| Error(format!("{}: {}", at.display(), e.0)))?;
    if let Some(c) = compiled {
        let (a, b) = (serde_json::from_str::<serde_json::Value>(&text).ok(), serde_json::from_str::<serde_json::Value>(c).ok());
        if a != b {
            return Err(Error(format!(
                "{} is not the build this binary was compiled against (embed!): build the frontend and the server from the same source",
                at.display()
            )));
        }
    }
    let pages = m
        .pages
        .into_iter()
        .map(|p| {
            let file = dir.join(&p.file);
            #[cfg(feature = "html")]
            let template =
                p.html.as_ref().map(crate::html::Template::read).transpose().map_err(|e| Error(format!("{}: `html`: {e}", p.file)))?;
            #[cfg(not(feature = "html"))]
            if p.html.is_some() {
                return Err(Error(format!("{}: the build lists it in `embed: {{ html }}`: turn on this crate's `html` feature", p.file)));
            }
            let html = std::fs::read_to_string(&file).map_err(|e| Error(format!("{}: {e}", file.display())))?;
            #[cfg(feature = "jobs")]
            let jobs = p.compute;
            #[cfg(not(feature = "jobs"))]
            let jobs = Vec::new();
            split(&html, p.paths, p.data, jobs)
                .map(|pg| Page {
                    file: p.file.clone(),
                    arrays: p.arrays.clone(),
                    #[cfg(feature = "html")]
                    html: template,
                    ..pg
                })
                .map_err(|e| Error(format!("{}: {}", file.display(), e.0)))
        })
        .collect::<Result<Vec<_>, _>>()?;
    Ok(Build {
        pages,
        routes: m.routes,
        locales: m.locales,
        hosts: Hosts { origins: m.origins },
        #[cfg(feature = "compute")]
        compute: m.compute,
    })
}

/// A job's placeholder; without the `jobs` feature there are none (a build's job placeholders stay in the
/// page's parts, empty, as the browser reads no result).
#[cfg(feature = "jobs")]
pub(crate) type JobDescs = Vec<JobDesc>;
#[cfg(not(feature = "jobs"))]
pub(crate) type JobDescs = Vec<std::convert::Infallible>;

/// Cuts the page at each placeholder (data, then with the `jobs` feature, jobs), in document order; a
/// placeholder that is missing or already has content means the HTML and the manifest are from different builds.
pub(crate) fn split(html: &str, paths: Vec<String>, mut placeholders: Vec<PlaceholderDesc>, jobs: JobDescs) -> Result<Page, Error> {
    let find = |id: u32, what: &dyn Fn() -> String| -> Result<(usize, usize), Error> {
        let open = format!(r#"<script type="application/json" data-sn="{id}">"#);
        let i = html.find(&open).ok_or_else(|| {
            Error(format!("no placeholder for {} (data-sn=\"{id}\"): the page and sinter-embed.json are from different builds", what()))
        })?;
        let j = i + open.len();
        if !html[j..].starts_with("</script>") {
            return Err(Error(format!("the placeholder for {} is not empty", what())));
        }
        Ok((i, j))
    };
    /// what is at a cut: a placeholder (from the manifest) or a job (short-lived: their sizes may differ)
    #[allow(clippy::large_enum_variant)]
    enum At {
        Data(PlaceholderDesc),
        #[cfg(feature = "jobs")]
        Job(JobDesc),
    }
    let mut at: Vec<(usize, usize, At)> = Vec::new();
    for s in placeholders.drain(..) {
        let (i, j) = find(s.id, &|| format!("`{}`", s.resource))?;
        at.push((i, j, At::Data(s)));
    }
    #[cfg(feature = "jobs")]
    for x in jobs {
        let (i, j) = find(x.id, &|| format!("job {}", x.job))?;
        at.push((i, j, At::Job(x)));
    }
    #[cfg(not(feature = "jobs"))]
    let _ = jobs;
    at.sort_by_key(|x| x.0);
    #[cfg(feature = "html")]
    let ids = at
        .iter()
        .map(|(_, _, s)| match s {
            At::Data(s) => s.id,
            #[cfg(feature = "jobs")]
            At::Job(j) => j.id,
        })
        .collect();
    let (mut parts, mut out, mut slots, mut from) = (Vec::new(), Vec::new(), Vec::new(), 0);
    #[cfg(feature = "jobs")]
    let mut descs = Vec::new();
    for (_, j, s) in at {
        parts.push(Bytes::copy_from_slice(&html.as_bytes()[from..j]));
        from = j;
        match s {
            At::Data(s) => {
                slots.push(Slot::Data(out.len()));
                out.push(s);
            }
            #[cfg(feature = "jobs")]
            At::Job(x) => {
                slots.push(Slot::Job(descs.len()));
                descs.push(x);
            }
        }
    }
    parts.push(Bytes::copy_from_slice(&html.as_bytes()[from..]));
    // a job's resources, by their place among the page's placeholders
    #[cfg(feature = "jobs")]
    let jobs = descs
        .into_iter()
        .map(|x| {
            let needs = x
                .needs
                .iter()
                .map(|n| {
                    out.iter().position(|s| &s.resource == n).ok_or_else(|| {
                        Error(format!("job {} (data-sn=\"{}\") needs `{n}`, which the page has no placeholder for", x.job, x.id))
                    })
                })
                .collect::<Result<Vec<_>, _>>()?;
            Ok(Job {
                job: x.job,
                needs,
                #[cfg(feature = "markdown")]
                markdown: x.markdown,
            })
        })
        .collect::<Result<Vec<_>, Error>>()?;
    Ok(Page {
        file: String::new(),
        paths,
        arrays: Vec::new(),
        parts,
        #[cfg(feature = "html")]
        ids,
        #[cfg(feature = "html")]
        html: None,
        placeholders: out,
        slots,
        #[cfg(feature = "jobs")]
        jobs,
    })
}

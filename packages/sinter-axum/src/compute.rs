//! Helpers the server runs (`sinter({ compute })`): worker processes that run the build's `sinter-compute.mjs`
//! (Node, Bun or Deno), a job's result written into its placeholder like data.
//!
//! Each worker is `<command…> <dir>/sinter-compute-worker.mjs`, in the build's directory, with an environment of only
//! `PATH` (and `SystemRoot` on Windows). Its protocol, both directions little-endian:
//! request `u32 n`, then n bytes: `u32 id`, `u32 fn`, the JSON text `[data, …]`; response `u32 n`, then n bytes:
//! `u32 id`, `u8 status`, then the placeholder's JSON text (status 0) or why there is none (status 1). A worker
//! answers its requests in order, one at a time, and ends when its input ends.
//!
//! A job never fails a page: no result, an error, the time limit or no worker leave its placeholder empty (the
//! browser runs the helper itself) and call the hook.
use crate::manifest::Job;
use bytes::{BufMut, Bytes, BytesMut};
use futures_util::future::{Either, select};
use serde_json::value::RawValue;
use std::{
    borrow::Cow,
    collections::{BTreeMap, HashMap, VecDeque},
    panic::{AssertUnwindSafe, catch_unwind},
    path::{Path, PathBuf},
    pin::pin,
    process::Stdio,
    sync::{
        Arc, Mutex, MutexGuard, PoisonError,
        atomic::{AtomicBool, AtomicU32, Ordering},
    },
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt, BufReader},
    process::{Child, Command},
    sync::{mpsc, oneshot, watch},
    time::{Instant, sleep, timeout_at},
};

/// requests waiting on one worker, beyond which a job has no result at once
const MAX_WAITING: usize = 1024;
/// a worker that has not answered a request for this long is killed and started again
const STUCK: Duration = Duration::from_secs(1);
/// the same before its first answer: a cold runtime's start and the module's import on a slow host are no hang
const STARTING: Duration = Duration::from_secs(10);
/// how often a worker is checked for that
const WATCH: Duration = Duration::from_millis(100);
/// what the workers cannot take (none running, all full) is reported once in this time, not for each page
const REPEAT: Duration = Duration::from_secs(1);
/// the wait before a worker is started again: from 1 s, doubling, at most 30 s (from 1 s again once one has answered)
const BACKOFF_MIN: Duration = Duration::from_secs(1);
const BACKOFF_MAX: Duration = Duration::from_secs(30);

/// The helpers the server runs (`sinter({ compute })`), for [`Embed::compute`](crate::Embed::compute): worker
/// processes of a JavaScript runtime that run the build's `sinter-compute.mjs`.
#[derive(Clone, Debug)]
pub struct Compute {
    pub(crate) command: Vec<String>,
    pub(crate) workers: usize,
    pub(crate) timeout: Duration,
    pub(crate) cache_bytes: usize,
}

impl Default for Compute {
    fn default() -> Self {
        Self { command: vec!["node".into()], workers: 1, timeout: Duration::from_secs(5), cache_bytes: 8 << 20 }
    }
}

impl Compute {
    /// One `node` worker, 5 s per job, an 8 MiB result cache.
    pub fn new() -> Self {
        Self::default()
    }

    /// The runtime's command line, before the worker's file (default `["node"]`; `["bun"]`, `["deno", "run",
    /// "--allow-read"]`, or `["node", "--permission", "--allow-fs-read=/srv/dist/*"]`).
    pub fn command<I, S>(mut self, command: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        self.command = command.into_iter().map(Into::into).collect();
        self
    }

    /// How many worker processes (default 1, at least 1).
    pub fn workers(mut self, n: usize) -> Self {
        self.workers = n.max(1);
        self
    }

    /// How long a page waits for one job once its data is in (default 5 s; the page's own
    /// [`timeout`](crate::Embed::timeout) is for its data). A worker that hangs is ended after 1 s. After it, the placeholder is left empty.
    pub fn timeout(mut self, t: Duration) -> Self {
        self.timeout = t;
        self
    }

    /// The result cache's size in bytes, inputs and results together (default 8 MiB; 0: no cache). A job whose
    /// exact input (its index and each resource's bytes) was answered before asks no worker; the least recently
    /// used results are evicted.
    pub fn cache_bytes(mut self, n: usize) -> Self {
        self.cache_bytes = n;
        self
    }
}

/// A job without a result, or a worker that could not start or ended, for
/// [`Embed::on_compute_error`](crate::Embed::on_compute_error). The page is served all the same, that placeholder
/// empty: the browser runs the helper itself.
#[derive(Clone, Debug)]
pub struct ComputeError {
    /// the page's file in the build (`article.html`); None for a worker's own failure
    pub page: Option<String>,
    /// the job's index in the build's module (`fn` in the manifest); None for a worker's own failure
    pub job: Option<u32>,
    /// why: the helper's error, `no result`, `over 2097152 bytes`, `time limit (5000 ms)`, `no worker is running`
    /// and `1024 requests are waiting on every worker` (these two once a second at most), or the worker's (`cannot start \`node\`: …`, `exited (…)`, `killed: no answer for 1 s`, or `for 10 s` in the 10 s after its start, before its first answer)
    pub reason: String,
}

pub(crate) type OnComputeError = Arc<dyn Fn(&ComputeError) + Send + Sync>;

pub(crate) fn default_hook() -> OnComputeError {
    Arc::new(|e: &ComputeError| match (&e.page, e.job) {
        (Some(p), Some(j)) => eprintln!("sinter: {p}: compute job {j}: {}; its placeholder is left empty", e.reason),
        _ => eprintln!("sinter: compute worker: {}", e.reason),
    })
}

/// A job's exact input: the one value it reads, when the build says so (`reads`), else each resource.
#[derive(PartialEq, Eq, Hash)]
pub(crate) struct Key {
    job: u32,
    inputs: Vec<Bytes>,
}

impl Key {
    fn of(job: &Job, inputs: &[Bytes]) -> Self {
        let inputs = match (&job.reads, inputs) {
            // (one more, empty, tells an answer without the value from a value of the same text)
            (Some(path), [answer]) => value_at(answer, path).map_or_else(|| vec![answer.clone(), Bytes::new()], |v| vec![v]),
            _ => inputs.to_vec(),
        };
        Self { job: job.job, inputs }
    }
}

/// The JSON text at a path of objects, copied: a key does not keep the rest of the answer in memory.
fn value_at(answer: &[u8], path: &[String]) -> Option<Bytes> {
    let mut at: &RawValue = serde_json::from_slice(answer).ok()?;
    for k in path {
        // (of a repeated name the last counts, as in JavaScript)
        at = *serde_json::from_str::<HashMap<Cow<str>, &RawValue>>(at.get()).ok()?.get(k.as_str())?;
    }
    Some(Bytes::copy_from_slice(at.get().as_bytes()))
}

/// an entry's own memory beyond its bytes (the key's and result's headers, the map's and order's nodes), an estimate:
/// without it, many tiny entries would take several times the cache's size
const ENTRY: usize = 128;

impl Key {
    fn size(&self) -> usize {
        ENTRY + 4 + self.inputs.iter().map(Bytes::len).sum::<usize>()
    }
}

/// A lock whose holder panicked: none of these guards an invariant a panic could break halfway
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Results by exact input, the least recently used evicted beyond `cap` bytes (inputs and results).
struct Cache {
    cap: usize,
    used: usize,
    tick: u64,
    map: HashMap<Arc<Key>, (Bytes, u64)>,
    order: BTreeMap<u64, Arc<Key>>,
}

impl Cache {
    fn new(cap: usize) -> Self {
        Self { cap, used: 0, tick: 0, map: HashMap::new(), order: BTreeMap::new() }
    }

    fn get(&mut self, k: &Key) -> Option<Bytes> {
        self.tick += 1;
        let tick = self.tick;
        let (v, t) = self.map.get_mut(k)?;
        let key = self.order.remove(t).expect("in order");
        *t = tick;
        self.order.insert(tick, key);
        Some(v.clone())
    }

    fn put(&mut self, k: Arc<Key>, v: Bytes) {
        let size = k.size() + v.len();
        if size > self.cap {
            return;
        }
        if let Some((old, t)) = self.map.remove(&k) {
            self.order.remove(&t);
            self.used -= k.size() + old.len();
        }
        self.tick += 1;
        self.order.insert(self.tick, k.clone());
        self.map.insert(k, (v, self.tick));
        self.used += size;
        while self.used > self.cap {
            let Some((_, old)) = self.order.pop_first() else { break };
            if let Some((v, _)) = self.map.remove(&old) {
                self.used -= old.size() + v.len();
            }
        }
    }
}

type Answer = Result<Bytes, String>;

/// A request sent to a worker and not answered yet.
struct Waiting {
    id: u32,
    /// for the cache, when there is one: a result that comes after its page gave up is kept too
    key: Option<Arc<Key>>,
    reply: oneshot::Sender<Answer>,
}

struct Queue {
    waiting: VecDeque<Waiting>,
    /// the last answer, or the request sent while none was waiting: a worker busy past it by [`STUCK`] is stuck
    since: Instant,
    answered: bool,
    /// when the worker was started: until its first answer it has [`STARTING`] from here, whatever it was sent when
    spawned: Instant,
}

impl Queue {
    /// When a worker with a request waiting counts as stuck, and the limit that says so.
    fn stuck_at(&self) -> (Instant, Duration) {
        let (stuck, starting) = (self.since + STUCK, self.spawned + STARTING);
        if !self.answered && starting > stuck { (starting, STARTING) } else { (stuck, STUCK) }
    }
}

/// A running worker: its input's frames, and the requests it has not answered.
struct Conn {
    tx: mpsc::UnboundedSender<Bytes>,
    queue: Mutex<Queue>,
}

/// One worker's place: the running worker, if any.
#[derive(Default)]
struct Slot {
    conn: Mutex<Option<Arc<Conn>>>,
    /// a supervisor task is running for it (set by [`Pool::start`], cleared by [`Alive`])
    supervised: AtomicBool,
}

/// Held by a slot's supervisor task: when the task ends or is dropped with its runtime (a layer built in a runtime
/// that has ended since), the slot has no worker and [`Pool::start`] starts a supervisor again.
struct Alive {
    slot: Arc<Slot>,
    cfg: Arc<Cfg>,
}

impl Drop for Alive {
    fn drop(&mut self) {
        // its worker's writer went with the task
        *lock(&self.slot.conn) = None;
        self.slot.supervised.store(false, Ordering::Release);
        self.cfg.unsupervised.store(true, Ordering::Release);
    }
}

/// What the supervisors share with the pool (never the pool itself: dropping the layer stops them).
struct Cfg {
    command: Vec<String>,
    dir: PathBuf,
    worker: PathBuf,
    on_error: OnComputeError,
    cache: Option<Mutex<Cache>>,
    /// every job's result is kept by the one value it reads: the worker need not keep it too
    kept: bool,
    /// the largest result a page takes ([`Embed::max_bytes`](crate::Embed::max_bytes))
    max_bytes: usize,
    /// some slot has no supervisor: not started yet, or its task ended (one atomic load per page otherwise)
    unsupervised: AtomicBool,
}

impl Cfg {
    /// The hook, the one place it is called; never with a lock held. A hook that panics (the default's `eprintln!` on a
    /// closed stderr) is ignored, in a build that unwinds (not with `panic = "abort"`): it must not take a page, or a supervisor, down with it.
    fn report(&self, page: Option<&str>, job: Option<u32>, reason: String) {
        let e = ComputeError { page: page.map(str::to_string), job, reason };
        let _ = catch_unwind(AssertUnwindSafe(|| (self.on_error)(&e)));
    }
}

/// The workers of one layer, started by [`Pool::start`] (again for a slot whose supervisor's runtime has ended) and
/// stopped when it is dropped.
pub(crate) struct Pool {
    cfg: Arc<Cfg>,
    slots: Vec<Arc<Slot>>,
    timeout: Duration,
    next_id: AtomicU32,
    /// when a job the workers could not take was last reported
    refused: Mutex<Option<Instant>>,
    /// dropped with the pool: the supervisors then stop their workers
    _stop: watch::Sender<()>,
    stopped: watch::Receiver<()>,
}

impl Pool {
    /// A build's workers, not started; an error when the build's files are missing.
    pub fn new(
        c: Compute,
        dir: &Path,
        module: &str,
        worker: &str,
        on_error: OnComputeError,
        max_bytes: usize,
        reads: bool,
    ) -> Result<Self, String> {
        if c.command.is_empty() {
            return Err("compute: the command is empty (Compute::new().command([\"node\"]))".into());
        }
        let dir = std::fs::canonicalize(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        for f in [module, worker] {
            let at = dir.join(f);
            if !at.is_file() {
                return Err(format!(
                    "{}: missing: the manifest names the helpers the server runs, and their files are not in the build (copy all of the build's output)",
                    at.display()
                ));
            }
        }
        let (stop, stopped) = watch::channel(());
        Ok(Pool {
            cfg: Arc::new(Cfg {
                command: c.command,
                worker: dir.join(worker),
                dir,
                on_error,
                max_bytes,
                kept: reads && c.cache_bytes > 0,
                cache: (c.cache_bytes > 0).then(|| Mutex::new(Cache::new(c.cache_bytes))),
                unsupervised: AtomicBool::new(true),
            }),
            slots: (0..c.workers).map(|_| Arc::default()).collect(),
            timeout: c.timeout,
            next_id: AtomicU32::new(0),
            refused: Mutex::new(None),
            _stop: stop,
            stopped,
        })
    }

    /// Starts the workers' supervisors where there are none: at first, and after a supervisor's task ended (its
    /// runtime dropped); needs a Tokio runtime, and spawns on the current one.
    pub fn start(&self) {
        let cfg = &self.cfg;
        if !cfg.unsupervised.load(Ordering::Acquire) || !cfg.unsupervised.swap(false, Ordering::AcqRel) {
            return;
        }
        for slot in &self.slots {
            // one supervisor per slot, however many pages race here
            if slot.supervised.swap(true, Ordering::AcqRel) {
                continue;
            }
            let alive = Alive { slot: slot.clone(), cfg: cfg.clone() };
            // the first one at once, so a page right after this finds it running
            let first = launch(cfg, slot).map_err(|reason| cfg.report(None, None, reason)).ok();
            tokio::spawn(supervise(alive, first, self.stopped.clone()));
        }
    }

    /// A job's result for a page, `<` escaped, within `max_bytes`; None (and the hook called) when there is none.
    /// A job no worker could take (none running, all full) calls the hook once a second at most.
    pub async fn run(&self, page: &str, job: &Job, inputs: Vec<Bytes>, deadline: Instant, max_bytes: usize) -> Option<Bytes> {
        let fail = |reason: String| {
            self.cfg.report(Some(page), Some(job.job), reason);
            None
        };
        let key = Key::of(job, &inputs);
        // the hit taken out first: the hook is never called with the cache locked
        let hit = self.cfg.cache.as_ref().and_then(|c| lock(c).get(&key));
        if let Some(hit) = hit {
            return within(hit, max_bytes).or_else(|| fail(format!("over {max_bytes} bytes")));
        }
        let now = Instant::now();
        let until = now + self.timeout;
        // the page is out of time already, for reasons of its own: no request, and no failure of this job
        if deadline <= now {
            return None;
        }
        let frame = frame(self.next_id.fetch_add(1, Ordering::Relaxed), job.job, &inputs);
        let key = self.cfg.cache.is_some().then(|| Arc::new(key));
        let rx = match self.submit(frame, key) {
            Ok(rx) => rx,
            Err(reason) => {
                // the workers' state, not this job's: under load every page would say the same
                let mut last = lock(&self.refused);
                if last.is_some_and(|t| now < t + REPEAT) {
                    return None;
                }
                *last = Some(now);
                drop(last);
                return fail(reason);
            }
        };
        match timeout_at(until, rx).await {
            // escaped by the reader, as the cache keeps it
            Ok(Ok(Ok(out))) => within(out, max_bytes).or_else(|| fail(format!("over {max_bytes} bytes"))),
            Ok(Ok(Err(reason))) => fail(reason),
            Ok(Err(_)) => fail("the worker ended".into()),
            Err(_) => fail(format!("time limit ({} ms)", until.saturating_duration_since(now).as_millis())),
        }
    }

    /// Sends a request to the running worker with the fewest waiting.
    fn submit(&self, frame: Bytes, key: Option<Arc<Key>>) -> Result<oneshot::Receiver<Answer>, String> {
        let conn = self
            .slots
            .iter()
            .filter_map(|s| lock(&s.conn).clone())
            .min_by_key(|c| lock(&c.queue).waiting.len())
            .ok_or("no worker is running")?;
        let mut q = lock(&conn.queue);
        if q.waiting.len() >= MAX_WAITING {
            return Err(format!("{MAX_WAITING} requests are waiting on every worker"));
        }
        let id = u32::from_le_bytes(frame[4..8].try_into().unwrap());
        let (reply, rx) = oneshot::channel();
        if q.waiting.is_empty() {
            q.since = Instant::now();
        }
        // sent under the queue's lock: the frames go out in the queue's order
        conn.tx.send(frame).map_err(|_| "the worker ended".to_string())?;
        q.waiting.push_back(Waiting { id, key, reply });
        Ok(rx)
    }
}

/// a result within `max_bytes`
fn within(b: Bytes, max_bytes: usize) -> Option<Bytes> {
    (b.len() <= max_bytes).then_some(b)
}

/// A request: `u32 n`, `u32 id`, `u32 fn`, then `[` + the resources' bytes joined by `,` + `]`, not parsed.
fn frame(id: u32, job: u32, inputs: &[Bytes]) -> Bytes {
    let json = 2 + inputs.iter().map(Bytes::len).sum::<usize>() + inputs.len().saturating_sub(1);
    let mut b = BytesMut::with_capacity(12 + json);
    b.put_u32_le((8 + json) as u32);
    b.put_u32_le(id);
    b.put_u32_le(job);
    b.put_u8(b'[');
    for (k, x) in inputs.iter().enumerate() {
        if k > 0 {
            b.put_u8(b',');
        }
        b.put_slice(x);
    }
    b.put_u8(b']');
    b.freeze()
}

/// A started worker, its pipes not yet served.
struct Launched {
    child: Child,
    conn: Arc<Conn>,
    rx: mpsc::UnboundedReceiver<Bytes>,
}

/// Starts a worker and makes it the slot's.
fn launch(cfg: &Cfg, slot: &Slot) -> Result<Launched, String> {
    let mut cmd = Command::new(&cfg.command[0]);
    cmd.args(&cfg.command[1..])
        .arg(&cfg.worker)
        .args(cfg.kept.then_some("--kept"))
        .current_dir(&cfg.dir)
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .kill_on_drop(true);
    let names: &[&str] = if cfg!(windows) { &["PATH", "SystemRoot"] } else { &["PATH"] };
    for &name in names {
        if let Some(v) = std::env::var_os(name) {
            cmd.env(name, v);
        }
    }
    let child = cmd.spawn().map_err(|e| format!("cannot start `{}`: {e}", cfg.command.join(" ")))?;
    let (tx, rx) = mpsc::unbounded_channel();
    let conn = Arc::new(Conn {
        tx,
        queue: Mutex::new(Queue { waiting: VecDeque::new(), since: Instant::now(), answered: false, spawned: Instant::now() }),
    });
    *lock(&slot.conn) = Some(conn.clone());
    Ok(Launched { child, conn, rx })
}

/// Keeps a slot's worker running until the pool is dropped: started again after it fails or ends, with a backoff.
/// `first`: the worker [`Pool::start`] started, None when it could not (and said so).
async fn supervise(alive: Alive, first: Option<Launched>, mut stop: watch::Receiver<()>) {
    let (slot, cfg) = (&alive.slot, &alive.cfg);
    let mut backoff = BACKOFF_MIN;
    let mut next = Some(first.ok_or(()));
    loop {
        match next.take().unwrap_or_else(|| launch(cfg, slot).map_err(|reason| cfg.report(None, None, reason))) {
            Err(()) => {}
            Ok(l) => {
                let (end, answered) = serve(l, slot, cfg, &mut stop).await;
                let Some(reason) = end else { return };
                cfg.report(None, None, reason);
                if answered {
                    backoff = BACKOFF_MIN;
                }
            }
        }
        let wait = pin!(sleep(backoff));
        if let Either::Right(_) = select(wait, pin!(stop.changed())).await {
            return;
        }
        backoff = (backoff * 2).min(BACKOFF_MAX);
    }
}

/// Serves a worker until it ends, is stuck, or the pool is dropped (None); whether it answered.
async fn serve(l: Launched, slot: &Slot, cfg: &Cfg, stop: &mut watch::Receiver<()>) -> (Option<String>, bool) {
    let Launched { mut child, conn, mut rx } = l;
    let mut stdin = child.stdin.take().expect("piped");
    let stdout = child.stdout.take().expect("piped");
    let writer = tokio::spawn(async move {
        while let Some(f) = rx.recv().await {
            if stdin.write_all(&f).await.is_err() {
                break;
            }
        }
    });
    let read = async {
        let mut out = BufReader::new(stdout);
        loop {
            let Ok(n) = out.read_u32_le().await else { return None };
            if n < 5 {
                return Some("an answer that is not a frame".to_string());
            }
            let Ok(id) = out.read_u32_le().await else { return None };
            let Ok(status) = out.read_u8().await else { return None };
            let len = n as usize - 5;
            // larger than a page takes: not read into memory (nor is a length that is not one)
            let (status, text) = if len > cfg.max_bytes {
                match tokio::io::copy(&mut (&mut out).take(len as u64), &mut tokio::io::sink()).await {
                    Ok(k) if k == len as u64 => (1, Bytes::from(format!("over {} bytes", cfg.max_bytes))),
                    _ => return None,
                }
            } else {
                let mut buf = vec![0; len];
                if out.read_exact(&mut buf).await.is_err() {
                    return None;
                }
                (status, Bytes::from(buf))
            };
            let w = {
                let mut q = lock(&conn.queue);
                q.since = Instant::now();
                q.answered = true;
                let at = q.waiting.iter().position(|w| w.id == id);
                at.and_then(|i| q.waiting.remove(i))
            };
            let Some(w) = w else { continue };
            let answer = if status == 0 {
                let out = crate::escape(text);
                // `<` escaped it can be past the limit: neither kept nor delivered, as `run` would say
                if out.len() > cfg.max_bytes {
                    Err(format!("over {} bytes", cfg.max_bytes))
                } else {
                    if let (Some(c), Some(k)) = (&cfg.cache, w.key) {
                        lock(c).put(k, out.clone());
                    }
                    Ok(out)
                }
            } else {
                Err(String::from_utf8_lossy(&text).into_owned())
            };
            let _ = w.reply.send(answer);
        }
    };
    // the limit: until its first answer, which waits for the runtime's start and the module's import, a worker has
    // STARTING from its own start. A worker long started whose first request hangs is stuck like any other
    let watchdog = async {
        loop {
            sleep(WATCH).await;
            let q = lock(&conn.queue);
            let (until, limit) = q.stuck_at();
            if !q.waiting.is_empty() && Instant::now() >= until {
                return limit;
            }
        }
    };
    let (read, watchdog, stopped) = (pin!(read), pin!(watchdog), pin!(stop.changed()));
    let end = match select(select(read, watchdog), stopped).await {
        Either::Left((Either::Left((why, _)), _)) => Some(why),
        Either::Left((Either::Right((limit, _)), _)) => Some(Some(format!("killed: no answer for {} s", limit.as_secs()))),
        Either::Right(_) => None,
    };
    // no more requests to it; those waiting have no result
    *lock(&slot.conn) = None;
    writer.abort();
    let _ = child.start_kill();
    let status = child.wait().await;
    let reason = end.map(|why| {
        why.unwrap_or_else(|| match status {
            Ok(s) => format!("exited ({s})"),
            Err(e) => format!("exited ({e})"),
        })
    });
    let mut q = lock(&conn.queue);
    for w in q.waiting.drain(..) {
        let _ = w.reply.send(Err(reason.clone().map_or("the layer stopped".into(), |r| format!("the worker ended: {r}"))));
    }
    (reason, q.answered)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(job: u32, s: &str) -> Arc<Key> {
        Arc::new(Key { job, inputs: vec![Bytes::from(s.to_string())] })
    }

    #[test]
    fn the_cache_evicts_the_least_recently_used() {
        // each entry: 128 of its own, 4 + 10 bytes of key, 10 of value
        let mut c = Cache::new(152 * 3);
        for k in ["aaaaaaaaaa", "bbbbbbbbbb", "cccccccccc"] {
            c.put(key(0, k), Bytes::from_static(b"0123456789"));
        }
        assert_eq!(c.used, 456);
        // `a` used: `b` is the least recent
        assert!(c.get(&key(0, "aaaaaaaaaa")).is_some());
        c.put(key(0, "dddddddddd"), Bytes::from_static(b"0123456789"));
        assert!(c.get(&key(0, "bbbbbbbbbb")).is_none());
        assert!(c.get(&key(0, "aaaaaaaaaa")).is_some() && c.get(&key(0, "cccccccccc")).is_some());
        assert!(c.get(&key(1, "aaaaaaaaaa")).is_none());
        assert_eq!(c.used, 456);
        // larger than the whole cache: not kept, nothing evicted
        c.put(key(0, "e"), Bytes::from(vec![b'x'; 400]));
        assert_eq!((c.map.len(), c.used), (3, 456));
        // the same key again: replaced
        c.put(key(0, "aaaaaaaaaa"), Bytes::from_static(b"01234"));
        assert_eq!((c.map.len(), c.used), (3, 451));
        // tiny entries: their own memory counted
        let mut c = Cache::new(1000);
        for k in 0..100 {
            c.put(key(0, &k.to_string()), Bytes::from_static(b"1"));
        }
        assert!(c.map.len() <= 1000 / ENTRY, "{}", c.map.len());
    }

    #[test]
    fn a_worker_has_its_first_ten_seconds_to_start_and_one_second_for_an_answer_after() {
        let t = Instant::now();
        let q = |spawned: Duration, since: Duration, answered| Queue {
            waiting: VecDeque::new(),
            since: t + since,
            answered,
            spawned: t + spawned,
        };
        let s = Duration::from_secs;
        // a request sent as it starts: 10 s from its start
        assert_eq!(q(s(0), s(0), false).stuck_at(), (t + s(10), STARTING));
        assert_eq!(q(s(0), s(3), false).stuck_at(), (t + s(10), STARTING));
        // long started, its first request hangs: 1 s from the request, as for any other
        assert_eq!(q(s(0), s(20), false).stuck_at(), (t + s(21), STUCK));
        assert_eq!(q(s(0), s(9), false).stuck_at(), (t + s(10), STUCK));
        // once it has answered: 1 s, whenever
        assert_eq!(q(s(0), s(2), true).stuck_at(), (t + s(3), STUCK));
    }

    #[test]
    fn a_lock_whose_holder_panicked_is_used_again() {
        let m = Mutex::new(Cache::new(1000));
        let _ = std::thread::scope(|s| {
            s.spawn(|| {
                let _g = m.lock().unwrap();
                panic!("a panic with the lock held")
            })
            .join()
        });
        assert!(m.is_poisoned());
        lock(&m).put(key(0, "a"), Bytes::from_static(b"1"));
        assert!(lock(&m).get(&key(0, "a")).is_some());
    }

    #[test]
    fn a_job_that_reads_one_value_is_kept_by_it() {
        let job = Job { job: 0, needs: vec![0], reads: Some(vec!["article".into(), "body".into()]) };
        let of = |s: &str| Key::of(&job, &[Bytes::from(s.to_string())]);
        let a = of(r#"{"article":{"likes":1,"body":"a \u003cb>"}}"#);
        assert!(a == of(r#"{"article":{"body":"old","likes":2, "body": "a \u003cb>"}}"#));
        assert!(a != of(r#"{"article":{"likes":1,"body":"a"}}"#));
        // no such value: the whole answer, never taken for a value of the same text
        let none = of(r#"{"article":null}"#);
        assert!(none == of(r#"{"article":null}"#) && none != of(r#"{"article":null,"n":1}"#));
        assert!(none != of(r#"{"article":{"body":{"article":null}}}"#));
        let whole = Job { reads: None, ..job };
        assert_eq!(Key::of(&whole, &[Bytes::from_static(b"1")]).inputs, [Bytes::from_static(b"1")]);
    }

    #[test]
    fn a_request_joins_the_resources_bytes() {
        let f = frame(7, 2, &[Bytes::from_static(b"{\"a\":1}"), Bytes::from_static(b"[2]")]);
        let json = b"[{\"a\":1},[2]]";
        assert_eq!(u32::from_le_bytes(f[0..4].try_into().unwrap()) as usize, 8 + json.len());
        assert_eq!(&f[4..12], &[7, 0, 0, 0, 2, 0, 0, 0]);
        assert_eq!(&f[12..], json);
        assert_eq!(&frame(1, 0, &[])[12..], b"[]");
    }
}

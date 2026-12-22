using System.Net;
using System.Net.Http.Headers;
using System.Text;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using Sinter.AspNetCore.Manifest;

namespace Sinter.AspNetCore;

/// <summary>
/// A page cut at its placeholders: <c>Parts[i]</c> comes before the placeholder <c>Slots[i]</c>, the last part
/// after them all. A slot is a data placeholder's index in <c>Placeholders</c>, or <c>~j</c> for the job <c>Jobs[j]</c>.
/// </summary>
internal sealed class Page(string file, string[] paths, byte[][] parts, ManifestPlaceholder[] placeholders, string[] arrays, int[] slots, ManifestJob[] jobs, int[][] needs, ManifestRemember? remember = null)
{
    public string File { get; } = file;
    public string[] Paths { get; } = paths;
    public string[] Arrays { get; } = arrays;
    public byte[][] Parts { get; } = parts;
    public ManifestPlaceholder[] Placeholders { get; } = placeholders;
    public int[] Slots { get; } = slots;
    /// <summary>Its helper calls the server runs (none when compute is off).</summary>
    public ManifestJob[] Jobs { get; } = jobs;
    /// <summary>For each job, the indexes in <c>Placeholders</c> of the resources it reads, in order.</summary>
    public int[][] Needs { get; } = needs;
    /// <summary>The parameters it remembers (<c>data-sn-remember</c>).</summary>
    public ManifestRemember? Remember { get; } = remember;
    /// <summary>
    /// Where in the first part a page that remembers parameters is told which ones its data is of (src/runtime/remember.ts):
    /// before its scripts, so ahead of every placeholder; -1 for none (another plugin's step took it out: the page reads its cookie).
    /// </summary>
    public int Told { get; } = remember is not null && parts[0].AsSpan().IndexOf(UrlMark) is var i and >= 0 ? i + UrlMark.Length : -1;
    private static ReadOnlySpan<byte> UrlMark => "<script type=\"application/json\" data-sn-url>"u8;
    public int Length { get; } = parts.Sum(p => p.Length);
}

/// <summary>What became of one placeholder's data.</summary>
internal readonly struct Fill
{
    public enum Kind : byte { Browser, Data, Failed }
    private Fill(Kind k, ReadOnlyMemory<byte> data, int status) { What = k; Data = data; Status = status; }
    public Kind What { get; }
    public ReadOnlyMemory<byte> Data { get; }
    public int Status { get; }
    /// <summary>None from the server (a resolver's None, a skip, a <c>when</c> that does not hold): the browser requests it.</summary>
    public static Fill Browser => default;
    public static Fill Of(ReadOnlyMemory<byte> data) => new(Kind.Data, data, 0);
    /// <summary>The request failed (502) or ran out of time (504): the page is not sent.</summary>
    public static Fill Failed(int status) => new(Kind.Failed, default, status);
}

/// <summary>A configuration checked against its build: everything a request needs, computed once.</summary>
internal sealed partial class SinterEngine : IDisposable
{
    public Page[] Pages { get; }
    public ManifestRoute[] Routes { get; }
    public ManifestLocales? Locales { get; }
    /// <summary>Tenants on their own domains: each domain, its folder and the folder's top-level entries.</summary>
    public IReadOnlyDictionary<string, ManifestOrigin> Origins { get; } = new Dictionary<string, ManifestOrigin>();
    public SinterOptions Options { get; }
    /// <summary>What ends a streamed page whose data failed, from inside its placeholder's <c>&lt;script&gt;</c>.</summary>
    public byte[] StreamTail { get; }
    /// <summary>The whole document sent instead of an unstreamed page whose data failed.</summary>
    public byte[] ErrorDocument { get; }
    public InProcessApi? Api { get; set; }
    /// <summary>The workers that run the build's helper calls, when compute is on and the build has some.</summary>
    public ComputePool? Compute { get; }
    /// <summary>Paths that are the build's files for servers, not pages: 404.</summary>
    public string[] Hidden { get; }

    private readonly PathTable _pages = new();
    private readonly PathTable _routes = new();
    private readonly string[] _forward;
    private readonly HttpClient _http;
    private readonly ILogger _log;

    public SinterEngine(SinterOptions options, string contentRoot, ILogger log)
    {
        Options = options;
        _log = log;
        var dir = options.Dir ?? options.Compiled?.Dir
            ?? throw new SinterException("no build directory: set SinterOptions.Dir, or use [SinterEmbed] and AddSinter(YourClass.Build)");
        dir = Path.GetFullPath(Path.Combine(contentRoot, dir));
        var manifest = Load(dir, options.Compiled);
        Check(manifest);
        // the build's helper calls: only when compute is on and the build has a compute module; otherwise its
        // job placeholders are left as they are, empty, as in a build without them
        var compute = options.Compute is { } c && manifest.Compute is { } mc ? Workers(c, mc, dir) : null;
        Pages = manifest.Pages.Select(p =>
        {
            var file = Path.Combine(dir, p.File);
            byte[] html;
            try { html = File.ReadAllBytes(file); }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { throw new SinterException($"{file}: {e.Message}"); }
            try { return Split(html, p, jobs: compute is not null); }
            catch (SinterException e) { throw new SinterException($"{file}: {e.Detail}"); }
        }).ToArray();
        for (var i = 0; i < Pages.Length; i++)
            foreach (var pat in Pages[i].Paths) _pages.Add(i, pat, exact: false);
        Routes = manifest.Routes;
        for (var i = 0; i < Routes.Length; i++) _routes.Add(i, Routes[i].From, exact: Routes[i].Status != 200);
        Locales = manifest.Locales;
        Origins = manifest.Origins;
        _forward = options.Forward.ToArray();
        _http = options.HttpClient ?? new HttpClient(new SocketsHttpHandler
        {
            PooledConnectionLifetime = TimeSpan.FromMinutes(2),
            AutomaticDecompression = DecompressionMethods.All,
        });
        var tail = ErrorTail(options);
        StreamTail = Encoding.UTF8.GetBytes("</script>" + tail);
        ErrorDocument = Encoding.UTF8.GetBytes("<!DOCTYPE html><html><head><meta charset=\"utf-8\">" + tail);
        Hidden = new[] { ManifestReader.File, ManifestReader.Types, ManifestReader.ComputeModule, ManifestReader.ComputeWorker, manifest.Compute?.Module, manifest.Compute?.Worker }
            .Where(f => f is not null).Select(f => "/" + f).Distinct(StringComparer.Ordinal).ToArray();
        if (compute is not null)
            Compute = new ComputePool(compute.Value.Options, dir, compute.Value.Worker, options.MaxBytes, ComputeFailed);
    }

    /// <summary>Compute's options checked, and its files there: a build without them is a startup error.</summary>
    private static (SinterCompute Options, string Worker)? Workers(SinterCompute c, ManifestCompute mc, string dir)
    {
        var problems = new List<string>();
        if (c.Command is not { Count: > 0 } || string.IsNullOrEmpty(c.Command[0])) problems.Add("Compute.Command is empty (`node`, `bun`)");
        if (c.Workers < 1) problems.Add($"Compute.Workers is {c.Workers}: at least 1");
        if (c.Timeout <= TimeSpan.Zero) problems.Add($"Compute.Timeout is {c.Timeout}: more than 0");
        if (c.CacheBytes < 0) problems.Add($"Compute.CacheBytes is {c.CacheBytes}: 0 (none) or more");
        foreach (var f in new[] { mc.Module, mc.Worker })
            if (!File.Exists(Path.Combine(dir, f))) problems.Add($"{Path.Combine(dir, f)}: not found (the build's manifest names it: deploy it with the pages)");
        if (problems.Count > 0) throw new SinterException($"compute: {string.Join("; ", problems)}");
        return (c, Path.Combine(dir, mc.Worker));
    }

    /// <summary>Starts what runs with the app: the compute workers.</summary>
    public void Start() => Compute?.Start();

    /// <summary>Stops the compute workers.</summary>
    public void Dispose() => Compute?.Dispose();

    /// <summary>A job without a result, or a worker that failed: the app's hook, else a warning.</summary>
    private void ComputeFailed(SinterComputeFailure f)
    {
        if (Options.OnComputeError is { } hook)
        {
            try { hook(f); }
            catch (Exception e) { Log.HookThrew(_log, e); }
        }
        else if (f.Page is null) Log.WorkerFailed(_log, f.Reason);
        else Log.ComputeFailed(_log, f.Page, f.Fn, f.Reason);
    }

    /// <summary>A job's placeholder for this request (never fails).</summary>
    public Task<Fill> RunJob(Page page, int job, Task<Fill>[] data, CancellationToken ct, CancellationToken deadline) =>
        Compute is { } c ? c.RunAsync(page.File, page.Jobs[job], page.Needs[job], data, ct, deadline) : BrowserFill;

    private static readonly Task<Fill> BrowserFill = Task.FromResult(Fill.Browser);

    /// <summary>The page for a path: the first, in the manifest's order, with a path that matches.</summary>
    public int Page(string path) => _pages.Find(path);

    /// <summary>The rule for a path: a redirect for exactly its <c>from</c>, a rewrite for a path its pattern matches.</summary>
    public ManifestRoute? Route(string path) => _routes.Find(path) is var i and >= 0 ? Routes[i] : null;

    private static SinterManifest Load(string dir, SinterCompiledBuild? compiled)
    {
        var at = Path.Combine(dir, ManifestReader.File);
        string text;
        try { text = File.ReadAllText(at); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            throw new SinterException($"{at}: {e.Message} (built with sinter's Vite plugin, with `embed: true` or a `data-sn-resource` placeholder?)");
        }
        if (compiled is not null)
        {
            if (ManifestReader.Fingerprint(text) != compiled.Fingerprint)
                throw new SinterException($"{at} is not the build this assembly was compiled against ([SinterEmbed]): build the frontend and the server from the same source");
            return compiled.Manifest;
        }
        try { return ManifestReader.Parse(text); }
        catch (Exception e) when (e is SinterException or System.Text.Json.JsonException or InvalidOperationException or FormatException or KeyNotFoundException)
        {
            var why = e is SinterException se ? se.Detail : e.Message;
            throw new SinterException($"{at}: {why}");
        }
    }

    /// <summary>Every placeholder has a source: a resolver, a skip, or a request this configuration can make; every name is a placeholder's.</summary>
    private void Check(SinterManifest m)
    {
        var problems = new List<string>();
        var names = new HashSet<string>(StringComparer.Ordinal);
        foreach (var p in m.Pages)
            foreach (var s in p.Data) { names.Add(s.Resource); names.Add($"{p.File}:{s.Resource}"); }
        foreach (var n in Options.Resolvers.Keys.Concat(Options.Skips))
            if (!names.Contains(n)) problems.Add($"`{n}`: no page of the build has a placeholder for it");
        foreach (var p in m.Pages)
            foreach (var s in p.Data)
            {
                var key = $"{p.File}:{s.Resource}";
                if (Options.Resolvers.ContainsKey(key) || Options.Resolvers.ContainsKey(s.Resource) || Options.Skips.Contains(key) || Options.Skips.Contains(s.Resource))
                    continue;
                if (Source(s) is { } why)
                    problems.Add($"{p.File}: `{s.Resource}`: {why}; add Resolve(\"{s.Resource}\", …) or Skip(\"{s.Resource}\")");
            }
        if (problems.Count > 0)
            throw new SinterException($"{problems.Count} placeholder(s) have no source:\n  {string.Join("\n  ", problems)}");
    }

    /// <summary>Why this configuration cannot make the request the build describes for a placeholder, or null if it can.</summary>
    private string? Source(ManifestPlaceholder s)
    {
        if (!s.Described)
            return s.Src is null
                ? "the build could not describe its request (its `src` calls a helper, or reads something other than `$url`)"
                : "its `when` is a condition only the browser can evaluate";
        var first = s.Src is [{ IsUrl: false } f, ..] ? f.Value : "";
        if (first.StartsWith('/') && !first.StartsWith("//"))
            return Options.Upstream is not null || Options.InProcess ? null : $"`{first}…` is a path of this origin, and there is no Upstream and InProcess is off";
        return Allowed(first) ? null : $"`{first}…` is on an origin not allowed with AllowOrigin(…)";
    }

    private bool Allowed(string url)
    {
        foreach (var o in Options.Origins)
            if (url.StartsWith(o, StringComparison.Ordinal) && (url.Length == o.Length || url[o.Length] is '/' or '?')) return true;
        return false;
    }

    /// <summary>
    /// Cuts the page at each placeholder, in document order (with <paramref name="jobs"/>, its jobs' too); one that is
    /// missing or not empty means the HTML and the manifest are from different builds.
    /// </summary>
    internal static Page Split(byte[] html, ManifestPage p, bool jobs = false)
    {
        var at = new List<(int Start, int End, ManifestPlaceholder? Data, ManifestJob? Job)>();
        void Find(int id, string what, ManifestPlaceholder? s, ManifestJob? job)
        {
            var open = Encoding.UTF8.GetBytes($"<script type=\"application/json\" data-sn=\"{id}\">");
            var i = html.AsSpan().IndexOf(open);
            if (i < 0)
                throw new SinterException($"no placeholder for {what} (data-sn=\"{id}\"): the page and sinter-embed.json are from different builds");
            var j = i + open.Length;
            if (!html.AsSpan(j).StartsWith("</script>"u8)) throw new SinterException($"the placeholder for {what} is not empty");
            at.Add((i, j, s, job));
        }
        foreach (var s in p.Data) Find(s.Id, $"`{s.Resource}`", s, null);
        if (jobs)
            foreach (var job in p.Compute) Find(job.Id, $"compute job {job.Fn}", null, job);
        at.Sort((a, b) => a.Start.CompareTo(b.Start));
        var parts = new byte[at.Count + 1][];
        var from = 0;
        for (var k = 0; k < at.Count; k++)
        {
            parts[k] = html[from..at[k].End];
            from = at[k].End;
        }
        parts[^1] = html[from..];
        var data = at.Where(x => x.Data is not null).Select(x => x.Data!).ToArray();
        var found = at.Where(x => x.Job is not null).Select(x => x.Job!).ToArray();
        var slots = new int[at.Count];
        for (int k = 0, d = 0, j = 0; k < at.Count; k++) slots[k] = at[k].Data is not null ? d++ : ~j++;
        var needs = found.Select(job => job.Needs.Select(n => System.Array.FindIndex(data, s => s.Resource == n) is var i and >= 0 ? i
            : throw new SinterException($"compute job {job.Fn} (data-sn=\"{job.Id}\") reads `{n}`, which the page has no placeholder for: the page and sinter-embed.json are from different builds")).ToArray()).ToArray();
        return new Page(p.File, p.Paths, parts, data, p.Arrays, slots, found, needs, p.Remember);
    }

    /// <summary>The end of a page whose data failed, from inside its head: a redirect to the error page if there is one, then a body with the text.</summary>
    private static string ErrorTail(SinterOptions o)
    {
        static string Html(string v) => v.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;").Replace("\"", "&quot;");
        var go = "";
        if (o.ErrorRedirect is { } u)
        {
            var js = System.Text.Json.JsonEncodedText.Encode(u, System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping).ToString().Replace("<", "\\u003c");
            go = $"<meta http-equiv=\"refresh\" content=\"0;url={Html(u)}\"><script>location.replace(\"{js}\")</script>";
        }
        return $"{go}</head><body data-sn-failed><p>{Html(o.ErrorText)}</p></body></html>";
    }

    /// <summary>The request the build describes for a placeholder at this URL, if any and if its <c>when</c> holds.</summary>
    public static string? DescribedUrl(ManifestPlaceholder s, IReadOnlyDictionary<string, UrlParam> p)
    {
        if (s.When is { } c && !c.Holds(p)) return null;
        if (s.Src is null || SinterUrl.Expand(s.Src, p) is not { } url) return null;
        return SinterUrl.WithParams(url, s.Start is { } start ? start.Params(s.Query, p) : s.Query);
    }

    /// <summary>The data for one placeholder. Never throws: a failure is <see cref="Fill.Failed"/>.</summary>
    /// <param name="r">The placeholder's request.</param>
    /// <param name="quiet">A failure is not the page's (<see cref="Loose"/>): it is not logged as one.</param>
    public async Task<Fill> FillAsync(PlaceholderRequest r, bool quiet = false)
    {
        var o = Options;
        var key = $"{r.Page}:{r.Resource}";
        try
        {
            if (o.Resolvers.TryGetValue(key, out var f) || o.Resolvers.TryGetValue(r.Resource, out f))
            {
                var d = await f(r).ConfigureAwait(false);
                return d.HasValue ? Fill.Of(d.Json) : Fill.Browser;
            }
            if (o.Skips.Contains(key) || o.Skips.Contains(r.Resource)) return Fill.Browser;
            // no request at this URL (its `when` does not hold)
            if (r.Url is not { } url) return Fill.Browser;
            ReadOnlyMemory<byte>? body = null;
            string? why = null;
            // a path of this origin; `//host` is another origin
            if (url.StartsWith('/') && !url.StartsWith("//"))
            {
                if (o.Upstream is { } up) (body, why) = await GetAsync(up + url, r.HttpContext, forward: true, r.StaticHeaders, r.Cancellation).ConfigureAwait(false);
                else if (o.InProcess && Api is { } api) (body, why) = await api.GetAsync(r.HttpContext, url, _forward, o.MaxBytes, r.Cancellation, r.StaticHeaders).ConfigureAwait(false);
                else return Fill.Browser; // the startup check refuses a configuration without a source
            }
            else if (Allowed(url)) (body, why) = await GetAsync(url, r.HttpContext, forward: false, r.StaticHeaders, r.Cancellation).ConfigureAwait(false);
            else return Fill.Browser;
            if (body is { } b) return Fill.Of(b);
            if (!quiet) Log.Failed(_log, r.Page, r.Resource, url, why ?? "no response");
            return Fill.Failed(StatusCodes.Status502BadGateway);
        }
        catch (OperationCanceledException) when (r.Cancellation.IsCancellationRequested)
        {
            return Fill.Failed(StatusCodes.Status504GatewayTimeout);
        }
        catch (Exception e)
        {
            if (!quiet) Log.Threw(_log, r.Page, r.Resource, e);
            return Fill.Failed(StatusCodes.Status502BadGateway);
        }
    }

    /// <summary>
    /// Whether a placeholder's data depends on what the page remembered (a resolver's may): <paramref name="url"/>, its request,
    /// is not the one at the page's URL as it is.
    /// </summary>
    public bool DependsOnRemembered(Page page, ManifestPlaceholder s, string? url, IReadOnlyDictionary<string, UrlParam> plain) =>
        Options.Resolvers.ContainsKey($"{page.File}:{s.Resource}") || Options.Resolvers.ContainsKey(s.Resource) || DescribedUrl(s, plain) != url;

    /// <summary>
    /// The data that depends on what the page remembered: no URL the visitor asked for, so a slow or failed one (an account
    /// that is gone) is left to the browser, whose page forgets what is refused.
    /// </summary>
    public async Task<Fill> Loose(Task<Fill> fill)
    {
        var limit = Options.RememberTimeout < Options.Timeout ? Options.RememberTimeout : Options.Timeout;
        try
        {
            var f = await fill.WaitAsync(limit).ConfigureAwait(false);
            return f.What == Fill.Kind.Failed ? Fill.Browser : f;
        }
        catch (TimeoutException) { return Fill.Browser; }
    }

    /// <summary>Over HTTP: the body of a 2xx JSON response within MaxBytes, else why not.</summary>
    private async Task<(ReadOnlyMemory<byte>?, string?)> GetAsync(string url, HttpContext page, bool forward, KeyValuePair<string, string>[] own, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        if (forward)
            foreach (var n in _forward)
                if (page.Request.Headers.TryGetValue(n, out var v)) req.Headers.TryAddWithoutValidation(n, (IEnumerable<string?>)v);
        // the API's static headers the request does not have already
        foreach (var (k, v) in own)
            if (!req.Headers.Contains(k)) req.Headers.TryAddWithoutValidation(k, v);
        // JSON, whatever the API's static headers say: one Accept, as the in-process call and the other layers send
        req.Headers.Accept.Clear();
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        using var res = await _http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct).ConfigureAwait(false);
        if (!res.IsSuccessStatusCode) return (null, $"status {(int)res.StatusCode}");
        if (!IsJson(res.Content.Headers.ContentType?.MediaType)) return (null, "not JSON");
        var max = Options.MaxBytes;
        if (res.Content.Headers.ContentLength > max) return (null, $"over {max} bytes");
        using var s = await res.Content.ReadAsStreamAsync(ct).ConfigureAwait(false);
        var buf = new MemoryStream();
        var chunk = new byte[16 * 1024];
        int n2;
        while ((n2 = await s.ReadAsync(chunk, ct).ConfigureAwait(false)) > 0)
        {
            if (buf.Length + n2 > max) return (null, $"over {max} bytes");
            buf.Write(chunk, 0, n2);
        }
        return (buf.GetBuffer().AsMemory(0, (int)buf.Length), null);
    }

    internal static bool IsJson(string? contentType)
    {
        if (contentType is null) return false;
        var t = contentType.AsSpan();
        var semi = t.IndexOf(';');
        if (semi >= 0) t = t[..semi];
        t = t.Trim();
        return t.Equals("application/json", StringComparison.OrdinalIgnoreCase) || t.EndsWith("+json", StringComparison.OrdinalIgnoreCase);
    }

    private static partial class Log
    {
        [LoggerMessage(1, LogLevel.Warning, "sinter: {Page}: `{Resource}`: {Url}: {Why}; the page ends with the error text")]
        public static partial void Failed(ILogger log, string page, string resource, string url, string why);

        [LoggerMessage(2, LogLevel.Error, "sinter: {Page}: `{Resource}`: the resolver threw; the page ends with the error text")]
        public static partial void Threw(ILogger log, string page, string resource, Exception e);

        [LoggerMessage(3, LogLevel.Warning, "sinter: {Page}: compute job {Fn}: {Reason}; its placeholder is left empty")]
        public static partial void ComputeFailed(ILogger log, string page, int fn, string reason);

        [LoggerMessage(4, LogLevel.Warning, "sinter: a compute worker: {Reason}")]
        public static partial void WorkerFailed(ILogger log, string reason);

        [LoggerMessage(5, LogLevel.Error, "sinter: OnComputeError threw")]
        public static partial void HookThrew(ILogger log, Exception e);
    }
}

/// <summary>
/// Paths to rules, first in their order: exact paths and literal patterns in dictionaries (by the path's
/// non-empty segments), <c>:name</c> patterns by segment count.
/// </summary>
internal sealed class PathTable
{
    private readonly Dictionary<string, int> _exact = new(StringComparer.Ordinal);
    private readonly Dictionary<string, int> _literal = new(StringComparer.Ordinal);
    private readonly List<(int Index, string Pattern, int Count)> _patterns = [];

    public void Add(int index, string pattern, bool exact)
    {
        if (exact) _exact.TryAdd(pattern, index);
        else if (pattern.Contains(':')) _patterns.Add((index, pattern, Count(pattern)));
        else _literal.TryAdd(Normalize(pattern), index);
    }

    public int Find(string path)
    {
        var best = int.MaxValue;
        if (_exact.Count > 0 && _exact.TryGetValue(path, out var e)) best = e;
        if (_literal.Count > 0 && _literal.TryGetValue(Normalize(path), out var l) && l < best) best = l;
        if (_patterns.Count > 0)
        {
            var n = Count(path);
            foreach (var (i, pat, c) in _patterns)
            {
                if (i >= best) break;
                if (c == n && SinterUrl.Matches(pat, path)) { best = i; break; }
            }
        }
        return best == int.MaxValue ? -1 : best;
    }

    private static int Count(string path)
    {
        var s = new SinterUrl.Segments(path);
        var n = 0;
        while (s.Next(out _)) n++;
        return n;
    }

    /// <summary>The path's non-empty segments joined by <c>/</c>; the path itself when it already is that.</summary>
    private static string Normalize(string path)
    {
        var p = path.AsSpan();
        if (p.Length > 1 && p[0] == '/' && p[^1] != '/' && !p.Contains("//", StringComparison.Ordinal)) return path;
        var b = new StringBuilder(path.Length);
        var s = new SinterUrl.Segments(path);
        while (s.Next(out var seg)) b.Append('/').Append(seg);
        return b.Length == 0 ? "/" : b.ToString();
    }
}

// Helpers the server runs (`sinter({ compute })`): real worker processes of `node`, over the canonical worker
// (compute/sinter-compute-worker.mjs, byte for byte what the build emits) and a stand-in for the build's module
// (compute/sinter-compute.mjs: job 0 answers, 1 throws, 2 has no result, 3 never returns).
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Text;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using static Sinter.AspNetCore.Tests.Harness;

namespace Sinter.AspNetCore.Tests;

/// <summary>A test that runs `node`: skipped, with the reason, where it is not on PATH.</summary>
public sealed class NodeFactAttribute : FactAttribute
{
    public NodeFactAttribute()
    {
        if (!Node.Found) Skip = "`node` is not on PATH: the compute tests run the worker in it";
    }
}

public sealed class NodeTheoryAttribute : TheoryAttribute
{
    public NodeTheoryAttribute()
    {
        if (!Node.Found) Skip = "`node` is not on PATH: the compute tests run the worker in it";
    }
}

internal static class Node
{
    public static readonly bool Found = (Environment.GetEnvironmentVariable("PATH") ?? "")
        .Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries)
        .Any(d => File.Exists(Path.Combine(d, "node")) || File.Exists(Path.Combine(d, "node.exe")));
}

public sealed class ComputeTests
{
    private static string E(string s) => s.Replace("‹", "\\u003c");

    private const string Files = """ "compute": { "module": "sinter-compute.mjs", "worker": "sinter-compute-worker.mjs" }, """;

    /// <summary>
    /// `/one`: `a` and `b` from resolvers, `c` left to the browser; job 0 over `a` (id 2), over `a` and `b` (id 3), over
    /// `c` (id 4). `/fail`: job 1 (throws, id 1) and job 2 (no result, id 2). `/spin`: job 3 (never returns, id 1).
    /// </summary>
    /// <paramref name="worker"/>: a stand-in for the worker (the canonical one is there as `real-worker.mjs`).
    private static string ComputeBuild(bool files = true, bool compute = true, string? worker = null)
    {
        var dir = Build("compute", $$"""
            { "version": 2, {{(compute ? Files : "")}} "pages": [
              { "file": "one.html", "paths": ["/one"], "data": [
                { "id": 0, "resource": "a", "src": null }, { "id": 1, "resource": "b", "src": null }, { "id": 5, "resource": "c", "src": null } ],
                "compute": [ { "id": 2, "fn": 0, "needs": ["a"] }, { "id": 3, "fn": 0, "needs": ["a", "b"] }, { "id": 4, "fn": 0, "needs": ["c"] } ] },
              { "file": "fail.html", "paths": ["/fail"], "data": [ { "id": 0, "resource": "a", "src": null } ],
                "compute": [ { "id": 1, "fn": 1, "needs": ["a"] }, { "id": 2, "fn": 2, "needs": ["a"] } ] },
              { "file": "spin.html", "paths": ["/spin"], "data": [ { "id": 0, "resource": "a", "src": null } ],
                "compute": [ { "id": 1, "fn": 3, "needs": ["a"] } ] } ] }
            """,
            ("one.html", Head + """<script type="application/json" data-sn="0"></script><script type="application/json" data-sn="1"></script><script type="application/json" data-sn="5"></script><script type="application/json" data-sn="2"></script><script type="application/json" data-sn="3"></script><script type="application/json" data-sn="4"></script></head><body></body></html>"""),
            ("fail.html", Head + """<script type="application/json" data-sn="0"></script><script type="application/json" data-sn="1"></script><script type="application/json" data-sn="2"></script></head><body></body></html>"""),
            ("spin.html", Head + """<script type="application/json" data-sn="0"></script><script type="application/json" data-sn="1"></script></head><body></body></html>"""));
        if (files)
            foreach (var f in new[] { "sinter-compute.mjs", "sinter-compute-worker.mjs" })
                File.Copy(Path.Combine(AppContext.BaseDirectory, "compute", f), Path.Combine(dir, f));
        if (worker is not null)
        {
            File.Copy(Path.Combine(AppContext.BaseDirectory, "compute", "sinter-compute-worker.mjs"), Path.Combine(dir, "real-worker.mjs"));
            File.WriteAllText(Path.Combine(dir, "sinter-compute-worker.mjs"), worker);
        }
        return dir;
    }

    /// <summary>The options of a build with jobs: `a`'s title from `?t=` (default `<i>hi`), `b` an object, `c` the browser's.</summary>
    /// <remarks>
    /// Long time limits by default: a cold `node` on a loaded machine can take seconds to answer its first call, and
    /// a test that is not about time limits must not fail for that.
    /// </remarks>
    private static void Configure(SinterOptions o, string dir, ConcurrentQueue<SinterComputeFailure>? failures = null, int workers = 1, int timeoutMs = 15000, int pageMs = 20000)
    {
        o.Dir = dir;
        o.Timeout = TimeSpan.FromMilliseconds(pageMs);
        o.Compute = new SinterCompute { Workers = workers, Timeout = TimeSpan.FromMilliseconds(timeoutMs) };
        if (failures is not null) o.OnComputeError = failures.Enqueue;
        o.Resolve("a", r => ValueTask.FromResult(PlaceholderData.From($$"""{"title":"{{r.Param("t") ?? "<i>hi"}}"}""")));
        o.Resolve("b", _ => ValueTask.FromResult(PlaceholderData.From("""{"x":1}""")));
        o.Skip("c");
    }

    private static string Slot(string html, int id) =>
        html.Split($"<script type=\"application/json\" data-sn=\"{id}\">")[1].Split("</script>")[0];

    private static SinterEngine Engine(Microsoft.AspNetCore.Builder.WebApplication a) => a.Services.GetRequiredService<SinterEngine>();

    [NodeTheory, InlineData(true), InlineData(false)]
    public async Task A_job_is_filled_streamed_and_unstreamed(bool stream)
    {
        var failures = new ConcurrentQueue<SinterComputeFailure>();
        await using var a = await App(Api.Minimal, o => { Configure(o, ComputeBuild(), failures); o.Stream = stream; });
        var (status, res, html) = await Send(a, Get("/one"));
        Assert.Equal(HttpStatusCode.OK, status);
        if (!stream) Assert.Equal(Encoding.UTF8.GetByteCount(html), res.Content.Headers.ContentLength);
        // its result, `<` escaped as data is
        Assert.Equal(E("""{"k":"k0","v":{"title":"‹I>HI","n":1}}"""), Slot(html, 2));
        // two needs, in order: the worker got `[a,b]`
        Assert.Equal(E("""{"k":"k0","v":{"title":"‹I>HI","n":2}}"""), Slot(html, 3));
        // a need left to the browser: the job does not run, and that is no failure
        Assert.Equal("", Slot(html, 4));
        Assert.Equal(E("""{"title":"‹i>hi"}"""), Slot(html, 0));
        Assert.EndsWith("</head><body></body></html>", html);
        Assert.Empty(failures);
    }

    [NodeFact]
    public async Task A_job_that_throws_or_has_no_result_leaves_its_placeholder_empty_and_calls_the_hook()
    {
        var failures = new ConcurrentQueue<SinterComputeFailure>();
        await using var a = await App(Api.Minimal, o => Configure(o, ComputeBuild(), failures));
        var (status, _, html) = await Send(a, Get("/fail"));
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("", Slot(html, 1));
        Assert.Equal("", Slot(html, 2));
        Assert.EndsWith("</head><body></body></html>", html);
        Assert.Equal([new("fail.html", 1, "boom"), new("fail.html", 2, "no result")], failures.OrderBy(f => f.Fn));
    }

    [NodeFact]
    public async Task A_job_past_its_time_limit_does_not_hold_the_page_and_its_stuck_worker_is_replaced()
    {
        var failures = new ConcurrentQueue<SinterComputeFailure>();
        await using var a = await App(Api.Minimal, o => Configure(o, ComputeBuild(), failures, timeoutMs: 200));
        // (the first answer may wait for the runtime's start: the page does not)
        // the worker is up (its first answer can wait for the runtime's start)
        var up = Stopwatch.StartNew();
        while (Slot(await Html(a, "/one"), 2) is "" && up.Elapsed < TimeSpan.FromSeconds(15)) await Task.Delay(50);
        Assert.Equal(E("""{"k":"k0","v":{"title":"‹I>HI","n":1}}"""), Slot(await Html(a, "/one"), 2));
        failures.Clear();
        var first = Assert.Single(Engine(a).Compute!.Pids);
        var t = Stopwatch.StartNew();
        var html = await Html(a, "/spin");
        // not held until the worker's end (killed after 1 s, or the page's 20 s): its own time limit, reported as such
        Assert.InRange(t.ElapsedMilliseconds, 150, 10000);
        Assert.Equal("", Slot(html, 1));
        Assert.EndsWith("</head><body></body></html>", html);
        Assert.Contains(new SinterComputeFailure("spin.html", 3, "time limit (200 ms)"), failures);
        // killed once it has not answered for 1 s, and started again: a later job is answered by the new one
        string? filled = null;
        while (t.Elapsed < TimeSpan.FromSeconds(15) && filled is not { Length: > 0 })
        {
            await Task.Delay(100);
            if (Engine(a).Compute!.Pids is [var p] && p != first) filled = Slot(await Html(a, "/one?t=again"), 2);
        }
        Assert.Equal("""{"k":"k0","v":{"title":"AGAIN","n":1}}""", filled);
        Assert.Contains(failures, f => f.Page is null && f.Fn == -1 && f.Reason.Contains("did not answer a request for 1 s: killed"));
        Assert.True(Gone(first));
    }

    [Fact]
    public async Task A_runtime_that_does_not_exist_leaves_the_pages_as_they_are()
    {
        var failures = new ConcurrentQueue<SinterComputeFailure>();
        await using var a = await App(Api.Minimal, o =>
        {
            Configure(o, ComputeBuild(), failures);
            o.Compute!.Command = ["sinter-no-such-runtime"];
        });
        var (status, _, html) = await Send(a, Get("/one"));
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("", Slot(html, 2));
        Assert.Equal("", Slot(html, 3));
        Assert.EndsWith("</head><body></body></html>", html);
        Assert.Contains(failures, f => f.Page is null && f.Reason.Contains("`sinter-no-such-runtime` could not be started"));
        Assert.Contains(failures, f => f.Page == "one.html" && f.Reason == "no worker is running");
        // and without a hook: a warning in the log, no exception out of the middleware
        await using var b = await App(Api.Minimal, o => { Configure(o, ComputeBuild()); o.Compute!.Command = ["sinter-no-such-runtime"]; o.Stream = false; });
        Assert.Equal(HttpStatusCode.OK, (await Send(b, Get("/one"))).Status);
    }

    [Fact]
    public async Task Compute_on_for_a_build_without_its_files_is_a_startup_error()
    {
        var dir = ComputeBuild(files: false);
        var err = (await Assert.ThrowsAsync<SinterException>(() => App(Api.Minimal, o => Configure(o, dir)))).Message;
        Assert.Contains($"{Path.Combine(dir, "sinter-compute.mjs")}: not found", err);
        Assert.Contains($"{Path.Combine(dir, "sinter-compute-worker.mjs")}: not found", err);
        // off, it is the build it always was
        await using var off = await App(Api.Minimal, o => { Configure(o, dir); o.Compute = null; });
        Assert.Equal(HttpStatusCode.OK, (await Send(off, Get("/one"))).Status);
    }

    [NodeFact]
    public async Task A_repeated_input_asks_no_worker()
    {
        var failures = new ConcurrentQueue<SinterComputeFailure>();
        await using var a = await App(Api.Minimal, o => Configure(o, ComputeBuild(), failures));
        var want = E("""{"k":"k0","v":{"title":"‹I>HI","n":1}}""");
        Assert.Equal(want, Slot(await Html(a, "/one"), 2));
        // no worker now, and none started again: the same input is still answered, from the cache; another is not
        Engine(a).Compute!.NoRestart = true;
        foreach (var pid in Engine(a).Compute!.Pids) Process.GetProcessById(pid).Kill();
        while (Engine(a).Compute!.Pids.Length > 0) await Task.Delay(20);
        var html = await Html(a, "/one");
        Assert.Equal(want, Slot(html, 2));
        Assert.Equal(E("""{"k":"k0","v":{"title":"‹I>HI","n":2}}"""), Slot(html, 3));
        Assert.Equal("", Slot(await Html(a, "/one?t=new"), 2));
        Assert.Contains(failures, f => f.Page == "one.html" && f.Reason == "no worker is running");
    }

    [Fact]
    public void The_cache_evicts_the_least_recently_used_within_its_bytes()
    {
        // each entry: its input, its result and a fixed 128
        Assert.Equal(128, ComputeCache.Overhead);
        var c = new ComputeCache(400);
        byte[] K(string s) => Encoding.UTF8.GetBytes("xx" + s);
        var v = new byte[20];
        c.Add(K("aaaaaaaaaaaaaaaaaaaa"), 2, 20, v); // 168 bytes
        c.Add(K("bbbbbbbbbbbbbbbbbbbb"), 2, 20, v); // 336
        // a lookup by the same bytes elsewhere: `a` is now the most recent
        Assert.True(c.TryGet(Encoding.UTF8.GetBytes("aaaaaaaaaaaaaaaaaaaa"), 0, 20, out var got));
        Assert.Same(v, got);
        c.Add(K("cccccccccccccccccccc"), 2, 20, v); // 504: `b` goes
        Assert.False(c.TryGet(K("bbbbbbbbbbbbbbbbbbbb"), 2, 20, out _));
        Assert.True(c.TryGet(K("aaaaaaaaaaaaaaaaaaaa"), 2, 20, out _));
        Assert.True(c.TryGet(K("cccccccccccccccccccc"), 2, 20, out _));
        Assert.Equal((2, 336L), (c.Count, c.Size));
        // larger than the whole cache: not kept
        c.Add(new byte[260], 0, 260, new byte[20]);
        Assert.Equal((2, 336L), (c.Count, c.Size));
        // tiny entries are not free: 400 bytes hold 3 of them, not 400
        var tiny = new ComputeCache(400);
        for (var i = 0; i < 100; i++) tiny.Add([(byte)i], 0, 1, [1]);
        Assert.Equal((3, 390L), (tiny.Count, tiny.Size));
        Assert.False(c.TryGet(K("aaaaaaaaaaaaaaaaaaab"), 2, 20, out _));
    }

    [NodeFact]
    public async Task Many_jobs_at_once_across_two_workers()
    {
        var failures = new ConcurrentQueue<SinterComputeFailure>();
        await using var a = await App(Api.Minimal, o => { Configure(o, ComputeBuild(), failures, workers: 2); o.Compute!.CacheBytes = 0; });
        Assert.Equal(2, Engine(a).Compute!.Pids.Distinct().Count());
        // 32 calls (two a page): within what one worker takes, should every call see the same one least busy
        var pages = await Task.WhenAll(Enumerable.Range(0, 16).Select(i => Html(a, $"/one?t=p{i}")));
        for (var i = 0; i < pages.Length; i++)
        {
            Assert.Equal($$$"""{"k":"k0","v":{"title":"P{{{i}}}","n":1}}""", Slot(pages[i], 2));
            Assert.Equal($$$"""{"k":"k0","v":{"title":"P{{{i}}}","n":2}}""", Slot(pages[i], 3));
        }
        Assert.Empty(failures);
    }

    [NodeFact]
    public async Task Stopping_the_app_ends_the_workers()
    {
        var a = await App(Api.Minimal, o => Configure(o, ComputeBuild(), workers: 2));
        var pids = Engine(a).Compute!.Pids;
        Assert.Equal(2, pids.Length);
        Assert.All(pids, p => Assert.False(Gone(p)));
        await a.StopAsync();
        Assert.All(pids, p => Assert.True(Gone(p)));
        await a.DisposeAsync();
    }

    private static bool Gone(int pid, int waitMs = 2000)
    {
        try
        {
            using var p = Process.GetProcessById(pid);
            return p.HasExited || p.WaitForExit(waitMs);
        }
        catch (ArgumentException) { return true; }
    }

    [Fact]
    public async Task Compute_on_with_a_build_without_compute_changes_nothing()
    {
        await using var a = await App(Api.Minimal, o => { o.Dir = AppBuild(); o.Skip("feed"); o.Compute = new SinterCompute(); });
        Assert.Null(Engine(a).Compute);
        Assert.Contains("""<script type="application/json" data-sn="4">{"tags":["a"]}</script>""", await Html(a, "/"));
    }

    [Fact]
    public async Task Compute_off_serves_a_build_with_jobs_as_one_without()
    {
        var failures = new ConcurrentQueue<SinterComputeFailure>();
        await using var a = await App(Api.Minimal, o => { Configure(o, ComputeBuild(), failures); o.Compute = null; });
        Assert.Null(Engine(a).Compute);
        var html = await Html(a, "/one");
        Assert.Equal(E("""{"title":"‹i>hi"}"""), Slot(html, 0));
        foreach (var id in new[] { 2, 3, 4 }) Assert.Equal("", Slot(html, id));
        Assert.Equal("", Slot(await Html(a, "/spin"), 1));
        Assert.Empty(failures);
        // the server's files are not served
        Assert.Equal(HttpStatusCode.NotFound, (await Send(a, Get("/sinter-compute.mjs"))).Status);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(a, Get("/sinter-compute-worker.mjs"))).Status);
        foreach (var p in new[] { "http://localhost//sinter-compute.mjs", "http://localhost///sinter-compute-worker.mjs", "/SINTER-COMPUTE.MJS" })
            Assert.Equal(HttpStatusCode.NotFound, (await Send(a, Get(p))).Status);
        Assert.Equal(HttpStatusCode.NotFound, (await Send(a, Get("/docs/sinter-compute.mjs"))).Status);
        Assert.Equal(HttpStatusCode.OK, (await Send(a, Get("/docs/sinter-compute.mjs.map"))).Status);
    }

    [Fact]
    public async Task A_job_needing_a_resource_the_page_has_not_is_a_build_mismatch()
    {
        var dir = Build("compute-stale", "{ \"version\": 2, " + Files + """
             "pages": [ { "file": "index.html", "paths": ["/"], "data": [ { "id": 0, "resource": "a", "src": null } ],
              "compute": [ { "id": 1, "fn": 0, "needs": ["z"] } ] } ] }
            """, ("index.html", """<head><script type="application/json" data-sn="0"></script><script type="application/json" data-sn="1"></script></head>"""));
        foreach (var f in new[] { "sinter-compute.mjs", "sinter-compute-worker.mjs" }) File.WriteAllText(Path.Combine(dir, f), "");
        var err = (await Assert.ThrowsAsync<SinterException>(() => App(Api.Minimal, o => { o.Dir = dir; o.Skip("a"); o.Compute = new SinterCompute(); }))).Message;
        Assert.Contains("compute job 0 (data-sn=\"1\") reads `z`", err);
    }

    [Fact]
    public void The_manifest_reads_the_jobs()
    {
        var m = Manifest.ManifestReader.Parse("{ \"version\": 2, " + Files + """
             "pages": [ { "file": "a.html", "paths": ["/a"], "data": [ { "id": 3, "resource": "article", "src": null } ],
              "compute": [ { "id": 4, "fn": 0, "needs": ["article"] } ] }, { "file": "b.html", "paths": ["/b"], "data": [] } ] }
            """);
        Assert.Equal(("sinter-compute.mjs", "sinter-compute-worker.mjs"), (m.Compute!.Module, m.Compute.Worker));
        var j = Assert.Single(m.Pages[0].Compute);
        Assert.Equal((4, 0, "article"), (j.Id, j.Fn, Assert.Single(j.Needs)));
        Assert.Empty(m.Pages[1].Compute);
        Assert.Null(Manifest.ManifestReader.Parse("""{ "version": 2, "pages": [] }""").Compute);
    }

    /// <summary>A request as a client sends it, past what HttpClient would tidy (`//`, `/./`): its status line.</summary>
    private static async Task<string> Raw(Microsoft.AspNetCore.Builder.WebApplication a, string target)
    {
        var u = new Uri(a.Urls.First());
        using var tcp = new System.Net.Sockets.TcpClient();
        await tcp.ConnectAsync(u.Host, u.Port);
        var ns = tcp.GetStream();
        await ns.WriteAsync(Encoding.ASCII.GetBytes($"GET {target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n"));
        return (await new StreamReader(ns).ReadToEndAsync()).Split("\r\n")[0];
    }

    [Fact]
    public async Task The_servers_files_are_not_served_under_another_spelling()
    {
        // Kestrel, as in production: what it hands the middleware, not what a test client would send
        await using var a = await App(Api.Minimal, o => { Configure(o, ComputeBuild()); o.Compute = null; }, upstreamServer: true);
        foreach (var p in new[]
        {
            "/sinter-compute.mjs", "//sinter-compute.mjs", "///sinter-compute-worker.mjs", "//sinter-embed.json", "/sinter-embed.d.ts",
            // a file system that ignores case (Windows, macOS), and trailing dots (Windows)
            "/SINTER-COMPUTE.MJS", "/Sinter-Embed.Json", "/sinter-compute.mjs.", "/sinter-compute-worker.mjs%20",
            // dot segments, percent escapes (the path is decoded before the middleware sees it), `\`
            "/./sinter-compute.mjs", "/docs/../sinter-compute.mjs", "/%73inter-compute.mjs", "/sinter%2Dembed.json", "/%5Csinter-compute.mjs",
            "/.//sinter-compute.mjs?x=1", "/sinter-compute.mjs/",
            // in any folder: a build served under a base path
            "/docs/sinter-compute.mjs", "//docs//sinter-embed.json", "/app/SINTER-COMPUTE-WORKER.MJS", "/a/b/sinter-embed.d.ts/.",
        })
            Assert.True((await Raw(a, p)).EndsWith(" 404 Not Found"), p);
        // names that only contain one are the app's
        foreach (var p in new[] { "/sinter-compute.mjsx", "/my-sinter-compute.mjs", "/sinter-compute.mjs/x", "/docs/sinter-compute.mjs.map", "/assets/app.css" })
            Assert.True((await Raw(a, p)).EndsWith(" 200 OK"), p);
    }

    [Fact]
    public void Hidden_paths_are_compared_as_the_file_system_would()
    {
        string[] h = ["/sinter-embed.json", "/sinter-compute.mjs"];
        foreach (var p in new[] { "/sinter-embed.json", "//sinter-embed.json", "\\sinter-embed.json", "/a/../SINTER-EMBED.JSON", "/./sinter-compute.mjs. ", "/docs/sinter-embed.json", "/a\\sinter-compute.mjs\\", "/sinter-embed.json/./" })
            Assert.True(SinterMiddleware.IsHidden(p, h), p);
        foreach (var p in new[] { "/", "/.", "", "/sinter-embed.json/x", "/sinter-embed.jsonx", "/x-sinter-embed.json", "/sinter-compute.mjs.map", "/sinter-embed.json/.." })
            Assert.False(SinterMiddleware.IsHidden(p, h), p);
    }

    /// <summary>A worker that answers `{"k":"k0","v":<a's title>}`, or, for the title `big`, 5000 bytes, or for `absurd`, a length of almost 2 GiB and nothing more.</summary>
    private const string Liar = """
        import process from 'node:process';
        import { Buffer } from 'node:buffer';
        const answer = (id, text) => {
          const body = Buffer.from(text), out = Buffer.alloc(9 + body.length);
          out.writeUInt32LE(5 + body.length, 0); out.writeUInt32LE(id, 4); out.writeUInt8(0, 8); body.copy(out, 9);
          process.stdout.write(out);
        };
        let buf = Buffer.alloc(0);
        process.stdin.on('data', (chunk) => {
          buf = Buffer.concat([buf, chunk]);
          while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
            const n = buf.readUInt32LE(0), id = buf.readUInt32LE(4), t = JSON.parse(buf.toString('utf8', 12, 4 + n))[0].title;
            buf = buf.subarray(4 + n);
            if (t === 'big') answer(id, '"' + 'x'.repeat(4998) + '"');
            else if (t === 'absurd') { const h = Buffer.alloc(4); h.writeUInt32LE(0x7FFFFF00, 0); process.stdout.write(h); }
            else answer(id, JSON.stringify({ k: 'k0', v: t }));
          }
        });
        """;

    [NodeFact]
    public async Task An_answer_longer_than_a_page_takes_is_not_kept_and_an_absurd_length_kills_the_worker()
    {
        var failures = new ConcurrentQueue<SinterComputeFailure>();
        await using var a = await App(Api.Minimal, o => { Configure(o, ComputeBuild(worker: Liar), failures); o.MaxBytes = 1000; });
        var first = Assert.Single(Engine(a).Compute!.Pids);
        // over MaxBytes: read past, the call has no result; the worker goes on
        Assert.Equal("", Slot(await Html(a, "/one?t=big"), 2));
        Assert.Contains(new SinterComputeFailure("one.html", 0, "its result is over 1000 bytes"), failures);
        Assert.Equal("""{"k":"k0","v":"ok"}""", Slot(await Html(a, "/one?t=ok"), 2));
        Assert.Equal(first, Assert.Single(Engine(a).Compute!.Pids));
        // 2 GiB announced: not allocated; the worker is killed and started again
        failures.Clear();
        var before = GC.GetTotalAllocatedBytes();
        Assert.Equal("", Slot(await Html(a, "/one?t=absurd"), 2));
        Assert.InRange(GC.GetTotalAllocatedBytes() - before, 0, 1L << 30);
        // (the worker's end is reported once it is gone, after the page)
        var t = Stopwatch.StartNew();
        while (!failures.Any(f => f.Page is null) && t.Elapsed < TimeSpan.FromSeconds(15)) await Task.Delay(20);
        Assert.Contains(failures, f => f.Page is null && f.Reason.Contains("it wrote an answer of 2147483387 bytes: killed"));
        Assert.True(Gone(first));
    }

    [NodeFact]
    public async Task A_worker_slow_to_start_is_not_killed_before_its_first_answer()
    {
        // 1.5 s before it reads anything: past the 1 s a running worker has
        var slow = "await new Promise((r) => setTimeout(r, 1500));\nawait import('./real-worker.mjs');\n";
        var failures = new ConcurrentQueue<SinterComputeFailure>();
        await using var a = await App(Api.Minimal, o => Configure(o, ComputeBuild(worker: slow), failures));
        var first = Assert.Single(Engine(a).Compute!.Pids);
        Assert.Equal(E("""{"k":"k0","v":{"title":"‹I>HI","n":1}}"""), Slot(await Html(a, "/one"), 2));
        Assert.Equal(first, Assert.Single(Engine(a).Compute!.Pids));
        Assert.Empty(failures);
    }

    [NodeFact]
    public async Task A_worker_that_cannot_be_killed_holds_its_slot_until_it_has_gone()
    {
        var failures = new ConcurrentQueue<SinterComputeFailure>();
        await using var a = await App(Api.Minimal, o => Configure(o, ComputeBuild(), failures, timeoutMs: 200));
        var pool = Engine(a).Compute!;
        var up = Stopwatch.StartNew();
        while (Slot(await Html(a, "/one"), 2) is "" && up.Elapsed < TimeSpan.FromSeconds(15)) await Task.Delay(50);
        var first = Assert.Single(pool.Pids);
        // as Process.Kill(entireProcessTree: true) does when a process of the tree cannot be ended
        pool.KillProcess = p => throw new AggregateException(new System.ComponentModel.Win32Exception(1, "Operation not permitted"));
        try
        {
            // its worker stuck: the watchdog's kill fails, the app goes on; the slot is held while the process lives,
            // no second one is started beside it, and the hook is told once
            Assert.Equal("", Slot(await Html(a, "/spin"), 1));
            var held = $"could not be killed: pid {first} is still running";
            var t = Stopwatch.StartNew();
            while (!failures.Any(f => f.Reason == held) && t.Elapsed < TimeSpan.FromSeconds(20)) await Task.Delay(50);
            Assert.Contains(failures, f => f.Page is null && f.Reason.Contains("did not answer a request for 1 s: killed"));
            Assert.Contains(new SinterComputeFailure(null, -1, held), failures);
            await Task.Delay(3500); // (past two of its kill's retries)
            Assert.Empty(pool.Pids);
            Assert.False(Gone(first, 0));
            Assert.Single(failures, f => f.Reason == held);
            Assert.Equal("", Slot(await Html(a, "/one?t=meanwhile"), 2));
            // a later kill succeeds: the slot has a new worker that answers
            pool.KillProcess = p => p.Kill(true);
            string? filled = null;
            t.Restart();
            while (t.Elapsed < TimeSpan.FromSeconds(40) && filled is not { Length: > 0 })
            {
                await Task.Delay(100);
                if (pool.Pids is [var p] && p != first) filled = Slot(await Html(a, "/one?t=again"), 2);
            }
            Assert.Equal("""{"k":"k0","v":{"title":"AGAIN","n":1}}""", filled);
            Assert.True(Gone(first));
            Assert.Single(failures, f => f.Reason == held);
        }
        finally
        {
            try { using var p = Process.GetProcessById(first); p.Kill(true); }
            catch (ArgumentException) { }
        }
    }

    [Fact]
    public void A_worker_is_stuck_one_second_after_its_request_and_before_its_first_answer_not_until_ten_after_its_start()
    {
        var s = Stopwatch.Frequency;
        // answered: 1 s after the request, whenever it started
        Assert.Equal((100 * s + s, ComputePool.Stuck), ComputePool.StuckAt(100 * s, 0, answered: true));
        // not yet: 10 s after its start, for a request written at once
        Assert.Equal((10 * s, ComputePool.Starting), ComputePool.StuckAt(0, 0, answered: false));
        Assert.Equal((10 * s, ComputePool.Starting), ComputePool.StuckAt(8 * s, 0, answered: false));
        // started long ago, idle since: 1 s, as for any other
        Assert.Equal((100 * s + s, ComputePool.Stuck), ComputePool.StuckAt(100 * s, 0, answered: false));
        Assert.Equal((10 * s, ComputePool.Stuck), ComputePool.StuckAt(9 * s, 0, answered: false));
    }

    [NodeTheory, InlineData(true), InlineData(false)]
    public async Task A_job_the_pages_time_limit_cuts_off_is_reported(bool stream)
    {
        var failures = new ConcurrentQueue<SinterComputeFailure>();
        await using var a = await App(Api.Minimal, o => { Configure(o, ComputeBuild(), failures, pageMs: 500); o.Stream = stream; });
        // the page's limit (500 ms) before the job's (15 s)
        var (status, _, html) = await Send(a, Get("/spin"));
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal("", Slot(html, 1));
        var t = Stopwatch.StartNew();
        while (!failures.Any(f => f.Page is not null) && t.Elapsed < TimeSpan.FromSeconds(10)) await Task.Delay(20);
        Assert.Equal([new SinterComputeFailure("spin.html", 3, "time limit (page)")], failures.Where(f => f.Page is not null));
    }

    [NodeFact]
    public async Task A_job_whose_visitor_left_is_not_reported()
    {
        var failures = new ConcurrentQueue<SinterComputeFailure>();
        await using var a = await App(Api.Minimal, o => Configure(o, ComputeBuild(), failures));
        using var left = new CancellationTokenSource(TimeSpan.FromMilliseconds(300));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => a.GetTestClient().GetAsync("/spin", left.Token));
        // (a report would have come at once)
        await Task.Delay(2500);
        Assert.DoesNotContain(failures, f => f.Page is not null);
    }
}

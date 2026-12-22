using System.Buffers;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Net.Http.Headers;
using Sinter.AspNetCore.Manifest;

namespace Sinter.AspNetCore;

/// <summary>
/// Answers a sinter build's pages with their data written in, and follows the build's URL rules
/// (redirects, rewrites, the visitor's language). Everything else goes to the next middleware.
/// </summary>
internal sealed class SinterMiddleware(RequestDelegate next, SinterEngine engine)
{
    public Task InvokeAsync(HttpContext ctx)
    {
        var req = ctx.Request;
        var head = HttpMethods.IsHead(req.Method);
        if (!head && !HttpMethods.IsGet(req.Method)) return next(ctx);
        // a tenant on its own domain (docs/static-pages.md#a-site-per-tenant-axes): a path whose first segment is one of its
        // folder's (`de`, `about`; `/` too) is that folder's, for the static files after this middleware too; any other
        // (the shared assets, an API) is the site's
        if (engine.Origins.Count > 0 && engine.Origins.TryGetValue(req.Host.Value ?? "", out var origin))
        {
            var p0 = req.Path.Value is { Length: > 0 } x ? x : "/";
            var first = p0.TrimStart('/').Split('/')[0];
            if (first.Length == 0 || origin.Top.Contains(first)) req.Path = "/" + origin.Folder + p0;
        }
        var path = req.Path.Value is { Length: > 0 } v ? v : "/";
        // the manifest and its types describe the app's requests, the compute module and its worker are the
        // server's: they are not pages
        if (IsHidden(path, engine.Hidden))
        {
            ctx.Response.StatusCode = StatusCodes.Status404NotFound;
            return Task.CompletedTask;
        }
        var route = engine.Route(path);
        // an unprefixed URL of a site with languages: to the visitor's (the `locale` cookie the pages set, else
        // Accept-Language, else the base), the page's path under its prefix (a fixed rule's target: `/about.html`
        // goes straight to `/de/about/`; a pattern's, the request's); temporary, as it differs per visitor
        if (engine.Locales is { } l && route is { Choose: true } r)
        {
            var lang = Choose(l, req.Headers);
            var p = r.From.AsSpan().IndexOfAny(':', '*') >= 0 ? req.Path.ToUriComponent() : r.To;
            var rest = p.StartsWith(l.At, StringComparison.Ordinal) ? p[l.At.Length..] : p.TrimStart('/');
            ctx.Response.StatusCode = StatusCodes.Status302Found;
            // (a language on its own domain: there, without its segment)
            ctx.Response.Headers.Location = l.Domains.TryGetValue(lang, out var domain) ? $"{domain}{l.At}{rest}{req.QueryString}" : $"{l.At}{l.Segment(lang)}/{rest}{req.QueryString}";
            ctx.Response.Headers.Vary = "Cookie, Accept-Language";
            return Task.CompletedTask;
        }
        // an old file URL: a permanent redirect to the page's URL, with the query
        if (route is { Status: not 200 })
        {
            ctx.Response.StatusCode = route.Status is >= 300 and < 400 ? route.Status : StatusCodes.Status301MovedPermanently;
            ctx.Response.Headers.Location = route.To + req.QueryString;
            return Task.CompletedTask;
        }
        var page = engine.Page(path);
        if (page >= 0) return Render(ctx, engine.Pages[page], head);
        // a path a page declares, for a page without embedded data: its file, as a host's rewrite serves it
        if (route is { File: { } file })
        {
            req.Path = "/" + file;
            // routing may have chosen an endpoint for the old path
            ctx.SetEndpoint(null);
            ctx.Request.RouteValues.Clear();
        }
        return next(ctx);
    }

    /// <summary>
    /// A request for one of <paramref name="hidden"/> (<c>/sinter-embed.json</c>) in any folder (a build served under a
    /// base path), as the static files would find it: they drop empty segments (<c>//sinter-embed.json</c>), and a file
    /// system may take <c>\</c> for <c>/</c> and ignore case and a name's trailing dots and spaces (Windows). Only the
    /// last segment counts: <c>/sinter-compute.mjs.map</c> and <c>/sinter-compute.mjs/x</c> are the app's.
    /// </summary>
    internal static bool IsHidden(string path, string[] hidden)
    {
        var p = path.AsSpan().TrimEnd("/\\");
        // (the last segment that is not `.`)
        while (p.EndsWith("/.") || p.EndsWith("\\.")) p = p[..^2].TrimEnd("/\\");
        var last = p[(p.LastIndexOfAny('/', '\\') + 1)..].TrimEnd(". ");
        if (last.Length == 0) return false;
        foreach (var h in hidden)
        {
            var name = h.AsSpan();
            if (name[(name.LastIndexOf('/') + 1)..].Equals(last, StringComparison.OrdinalIgnoreCase)) return true;
        }
        return false;
    }

    /// <summary>
    /// The visitor's language among the site's (docs/proposals/axes.md §6): for each tag they send, in order (the
    /// <c>locale</c> cookie the pages record, then <c>Accept-Language</c>), the site's language with that tag (any case),
    /// else with the tag less its last subtag, one at a time, else the first site language with the same language part;
    /// else the base. The rule <c>chooseLanguage</c> in src/locales.ts applies, run on test/fixtures/choose-cases.json.
    /// </summary>
    internal static string ChooseLanguage(IReadOnlyList<string> list, string @base, IEnumerable<string> tags, IReadOnlyDictionary<string, string[]>? codes = null)
    {
        // a language's `codes` are tags of it too (`nb` chooses `no`)
        bool Is(string c, string p) => string.Equals(c, p, StringComparison.OrdinalIgnoreCase)
            || (codes is not null && codes.TryGetValue(c, out var k) && k.Any(x => string.Equals(x, p, StringComparison.OrdinalIgnoreCase)));
        string? Find(string x)
        {
            var p = x.Trim();
            while (true)
            {
                foreach (var c in list)
                    if (Is(c, p)) return c;
                var j = p.LastIndexOf('-');
                if (j < 0) break;
                p = p[..j];
            }
            foreach (var c in list)
            {
                var dash = c.IndexOf('-');
                if (string.Equals(dash >= 0 ? c[..dash] : c, p, StringComparison.OrdinalIgnoreCase)) return c;
            }
            return null;
        }
        foreach (var t in tags)
            if (Find(t) is { } lang) return lang;
        return @base;
    }

    /// <summary>A request's language: its <c>locale</c> cookies, then <c>Accept-Language</c>'s tags, by <see cref="ChooseLanguage"/>.</summary>
    internal static string Choose(ManifestLocales l, IHeaderDictionary h)
    {
        IEnumerable<string> Tags()
        {
            foreach (var header in h.Cookie)
                foreach (var c in (header ?? "").Split(';'))
                    if (c.Trim() is var t && t.StartsWith("locale=", StringComparison.Ordinal)) yield return t["locale=".Length..];
            if (h.AcceptLanguage.ToString() is { Length: > 0 } al)
                foreach (var part in al.Split(','))
                    yield return part.Split(';')[0];
        }
        return ChooseLanguage(l.List, l.Base, Tags(), l.Codes);
    }

    private async Task Render(HttpContext ctx, Page page, bool head)
    {
        var o = engine.Options;
        var res = ctx.Response;
        res.StatusCode = StatusCodes.Status200OK;
        res.ContentType = "text/html; charset=utf-8";
        res.Headers.CacheControl = o.CacheControl;
        // what the page shows at its URL without a query is the visitor's, by the cookie
        var remember = ctx.Request.QueryString.Value is null or "" or "?" ? page.Remember : null;
        if (remember is not null) res.Headers.Append(HeaderNames.Vary, "Cookie");
        if (head) return;
        // `data-sn-remember`: the page is filled as if its URL had the parameters the cookie holds, and told so
        var kept = remember is null ? "" : SinterUrl.Recall(ctx.Request.Headers.Cookie, remember.Cookie, remember.Params);
        var plain = SinterUrl.UrlParams(ctx.Request.Path.Value ?? "/", ctx.Request.QueryString.Value, page.Paths, page.Arrays);
        var p = kept.Length == 0 ? plain : SinterUrl.UrlParams(ctx.Request.Path.Value ?? "/", kept, page.Paths, page.Arrays);
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ctx.RequestAborted);
        using var deadline = new CancellationTokenSource(o.Timeout);
        using var both = CancellationTokenSource.CreateLinkedTokenSource(cts.Token, deadline.Token);
        var started = TimeProvider.System.GetTimestamp();
        var placeholders = page.Placeholders;
        var requests = new PlaceholderRequest[placeholders.Length];
        var data = new Task<Fill>[placeholders.Length];
        // what each request runs in, which a page that goes on without one still waits for before it lets the request go
        var running = new Task<Fill>[placeholders.Length];
        for (var i = 0; i < placeholders.Length; i++)
        {
            var s = placeholders[i];
            var url = SinterEngine.DescribedUrl(s, p);
            var loose = kept.Length > 0 && engine.DependsOnRemembered(page, s, url, plain);
            requests[i] = new PlaceholderRequest(ctx, page.File, s.Resource, url, p, both.Token, s.Headers);
            running[i] = engine.FillAsync(requests[i], quiet: loose);
            data[i] = loose ? engine.Loose(running[i]) : running[i];
        }
        // the page's jobs, each once its resources are in: in document order with the data
        var fills = data;
        if (page.Jobs.Length > 0)
        {
            fills = new Task<Fill>[page.Slots.Length];
            for (var k = 0; k < fills.Length; k++)
            {
                var slot = page.Slots[k];
                fills[k] = slot >= 0 ? data[slot] : engine.RunJob(page, ~slot, data, both.Token, deadline.Token);
            }
        }
        try
        {
            if (o.Stream) await Stream(ctx, page, kept, fills, started, deadline).ConfigureAwait(false);
            else await Whole(ctx, page, kept, fills, started, deadline).ConfigureAwait(false);
        }
        finally
        {
            // the page is out (or ended early): stop whatever is still fetching
            await cts.CancelAsync().ConfigureAwait(false);
            for (var i = 0; i < running.Length; i++)
            {
                var fill = running[i];
                var r = requests[i];
                if (fill.IsCompleted) await r.DisposeAsync().ConfigureAwait(false);
                else _ = fill.ContinueWith(static (_, x) => ((PlaceholderRequest)x!).DisposeAsync(), r, CancellationToken.None, TaskContinuationOptions.ExecuteSynchronously, TaskScheduler.Default);
            }
        }
    }

    /// <summary>
    /// A placeholder's fill, or 504 when the page's time limit passes first (a resolver that ignores its token does not
    /// hold the page); a job's placeholder is left empty then instead, as a job never fails a page.
    /// </summary>
    /// <remarks>
    /// Giving up cancels <paramref name="deadline"/> before the page goes on: a job cut off is told it was the page's time
    /// limit whichever timer fires first (this one, or the deadline's own a few ms later), not that the visitor left.
    /// </remarks>
    private async ValueTask<Fill> Wait(Task<Fill> fill, long started, bool job, CancellationTokenSource deadline)
    {
        if (fill.IsCompletedSuccessfully) return fill.Result;
        var late = job ? Fill.Browser : Fill.Failed(StatusCodes.Status504GatewayTimeout);
        var left = engine.Options.Timeout - TimeProvider.System.GetElapsedTime(started);
        if (left > TimeSpan.Zero)
        {
            try { return await fill.WaitAsync(left).ConfigureAwait(false); }
            catch (TimeoutException) { }
        }
        await deadline.CancelAsync().ConfigureAwait(false);
        return late;
    }

    /// <summary>The page up to its first placeholder; one that remembers parameters with those it is filled for (a form's query: nothing in it needs an escape).</summary>
    private static void WriteFirst(IBufferWriter<byte> w, Page page, string kept)
    {
        var first = page.Parts[0].AsSpan();
        if (page.Told < 0) { w.Write(first); return; }
        w.Write(first[..page.Told]);
        w.Write("\""u8);
        w.Write(System.Text.Encoding.ASCII.GetBytes(kept));
        w.Write("\""u8);
        w.Write(first[page.Told..]);
    }

    /// <summary>
    /// The head up to the first placeholder at once; the rest as the data comes in, in order. A failed
    /// placeholder ends the page there: still in the head, inside that placeholder's <c>&lt;script&gt;</c>.
    /// </summary>
    private async Task Stream(HttpContext ctx, Page page, string kept, Task<Fill>[] fills, long started, CancellationTokenSource deadline)
    {
        ctx.Features.Get<IHttpResponseBodyFeature>()?.DisableBuffering();
        var w = ctx.Response.BodyWriter;
        WriteFirst(w, page, kept);
        // what is written goes out when the next placeholder's data is not in yet: what is ready is sent
        // together (one write, and with compression one flush), and nothing waits behind data still to come
        if (fills.Length > 0 && !fills[0].IsCompleted) await w.FlushAsync(ctx.RequestAborted).ConfigureAwait(false);
        for (var i = 0; i < fills.Length; i++)
        {
            var fill = await Wait(fills[i], started, page.Slots[i] < 0, deadline).ConfigureAwait(false);
            if (fill.What == Fill.Kind.Failed)
            {
                w.Write(engine.StreamTail);
                await w.FlushAsync(ctx.RequestAborted).ConfigureAwait(false);
                return;
            }
            if (fill.What == Fill.Kind.Data) SinterUrl.WriteEscaped(w, fill.Data.Span);
            w.Write(page.Parts[i + 1]);
            if (i + 1 == fills.Length || !fills[i + 1].IsCompleted) await w.FlushAsync(ctx.RequestAborted).ConfigureAwait(false);
        }
    }

    /// <summary>In one piece: the response waits for the data, and a failure is its status.</summary>
    private async Task Whole(HttpContext ctx, Page page, string kept, Task<Fill>[] fills, long started, CancellationTokenSource deadline)
    {
        var done = new Fill[fills.Length];
        for (var i = 0; i < fills.Length; i++) done[i] = await Wait(fills[i], started, page.Slots[i] < 0, deadline).ConfigureAwait(false);
        foreach (var f in done)
        {
            if (f.What != Fill.Kind.Failed) continue;
            ctx.Response.StatusCode = f.Status;
            ctx.Response.ContentLength = engine.ErrorDocument.Length;
            await ctx.Response.Body.WriteAsync(engine.ErrorDocument, ctx.RequestAborted).ConfigureAwait(false);
            return;
        }
        var out_ = new ArrayBufferWriter<byte>(page.Length + done.Sum(f => f.Data.Length) + kept.Length + 64);
        WriteFirst(out_, page, kept);
        for (var i = 0; i < done.Length; i++)
        {
            if (done[i].What == Fill.Kind.Data) SinterUrl.WriteEscaped(out_, done[i].Data.Span);
            out_.Write(page.Parts[i + 1]);
        }
        ctx.Response.ContentLength = out_.WrittenCount;
        await ctx.Response.Body.WriteAsync(out_.WrittenMemory, ctx.RequestAborted).ConfigureAwait(false);
    }
}

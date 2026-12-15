// The Content-Security-Policy of a build's pages (sinter-axum's src/csp.rs): a build on sinter's next back end has
// inline scripts in its pages and writes their hashes to `.sinter/csp.json`; the middleware adds each page's to the
// policy of its HTML responses. JsonDocument only: NativeAOT-safe.
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.Net.Http.Headers;

namespace Sinter.AspNetCore;

/// <summary>
/// A build's inline-script hashes (<c>.sinter/csp.json</c>, written by a build with <c>backend: 'next'</c>) and the
/// policy to send them in: <c>app.UseSinterCsp(SinterCsp.FromDir("dist") with { Policy = "default-src 'self'" })</c>.
/// </summary>
public sealed record SinterCsp
{
    private readonly string[] _all;
    private readonly (string[] Urls, string[] Script)[] _pages;

    private SinterCsp(string[] all, (string[], string[])[] pages) { _all = all; _pages = pages; }

    /// <summary>
    /// The policy for an HTML response that has no <c>Content-Security-Policy</c> of its own (null: such a response is
    /// sent as it is); the page's hashes join its <c>script-src</c>.
    /// </summary>
    public string? Policy { get; init; }

    /// <summary>Reads <c>&lt;dir&gt;/.sinter/csp.json</c>.</summary>
    public static SinterCsp FromDir(string dir)
    {
        var at = Path.Combine(dir, ".sinter", "csp.json");
        string text;
        try { text = File.ReadAllText(at); }
        catch (IOException e) { throw new SinterException($"{at}: {e.Message} (a build with `backend: 'next'` writes it)"); }
        try { return Parse(text); }
        catch (SinterException e) { throw new SinterException($"{at}: {e.Message["Sinter.AspNetCore: ".Length..]}"); }
    }

    /// <summary>The hashes from the text of a <c>csp.json</c>.</summary>
    public static SinterCsp Parse(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        var version = root.TryGetProperty("version", out var v) && v.ValueKind == JsonValueKind.Number ? v.GetInt32() : 0;
        if (version != 1) throw new SinterException($"version {version} of csp.json; this package reads version 1 (update Sinter.AspNetCore)");
        static string[] Strings(JsonElement e, string name) =>
            e.TryGetProperty(name, out var a) && a.ValueKind == JsonValueKind.Array ? a.EnumerateArray().Select(x => x.GetString()!).ToArray() : [];
        var pages = root.TryGetProperty("pages", out var ps) && ps.ValueKind == JsonValueKind.Object
            ? ps.EnumerateObject().Select(p => (Strings(p.Value, "urls"), Strings(p.Value, "script"))).ToArray()
            : [];
        return new SinterCsp(Strings(root, "script"), pages);
    }

    /// <summary>The hashes of the page served at <paramref name="path"/>: its own, or every page's for a path no page lists.</summary>
    public IReadOnlyList<string> Hashes(string path)
    {
        foreach (var p in _pages) if (p.Urls.Contains(path)) return p.Script;
        foreach (var p in _pages) if (p.Urls.Any(u => Pattern(u, path))) return p.Script;
        return _all;
    }

    private static bool Pattern(string pattern, string path) =>
        pattern.EndsWith('*') ? path.StartsWith(pattern[..^1], StringComparison.Ordinal) : pattern.Contains(':') && SinterUrl.Matches(pattern, path);

    /// <summary>
    /// <paramref name="policy"/> with <paramref name="hashes"/> allowed in <c>script-src-elem</c> and <c>script-src</c>
    /// (with neither, a <c>script-src</c> copied from <c>default-src</c>; with no <c>default-src</c> either, the policy
    /// governs no script and is unchanged). A directive that allows every inline script already (<c>'unsafe-inline'</c>
    /// with no hash, nonce or <c>'strict-dynamic'</c>) is left as it is.
    /// </summary>
    public static string WithHashes(string policy, IReadOnlyList<string> hashes)
    {
        if (hashes.Count == 0) return policy;
        var dirs = policy.Split(';').Select(d => d.Trim()).Where(d => d.Length > 0)
            .Select(d => d.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).ToList()).ToList();
        static string Name(List<string> d) => d[0].ToLowerInvariant();
        var targets = dirs.Where(d => Name(d) is "script-src" or "script-src-elem").ToList();
        if (targets.Count == 0)
        {
            var fallback = dirs.FirstOrDefault(d => Name(d) == "default-src");
            if (fallback is null) return policy;
            var copy = new List<string> { "script-src" };
            copy.AddRange(fallback.Skip(1));
            dirs.Add(copy);
            targets.Add(copy);
        }
        static bool Overrides(string s)
        {
            var l = s.ToLowerInvariant();
            return l.StartsWith("'sha256-") || l.StartsWith("'sha384-") || l.StartsWith("'sha512-") || l.StartsWith("'nonce-") || l == "'strict-dynamic'";
        }
        foreach (var d in targets)
        {
            var sources = d.Skip(1).ToList();
            if (sources.Any(s => s.Equals("'unsafe-inline'", StringComparison.OrdinalIgnoreCase)) && !sources.Any(Overrides)) continue;
            // `'none'` allows nothing and cannot stand beside a source: the hashes take its place
            d.RemoveAll(s => s.Equals("'none'", StringComparison.OrdinalIgnoreCase));
            foreach (var h in hashes) if (!d.Skip(1).Contains($"'{h}'")) d.Add($"'{h}'");
        }
        return string.Join("; ", dirs.Select(d => string.Join(' ', d)));
    }
}

/// <summary>Adds each page's hashes to the policy of its HTML responses, as they start.</summary>
internal sealed class SinterCspMiddleware(RequestDelegate next, SinterCsp csp)
{
    public Task InvokeAsync(HttpContext ctx)
    {
        var path = ctx.Request.Path.Value is { Length: > 0 } p ? p : "/";
        ctx.Response.OnStarting(() =>
        {
            var res = ctx.Response;
            if (res.ContentType is not { } type || !type.TrimStart().StartsWith("text/html", StringComparison.OrdinalIgnoreCase)) return Task.CompletedTask;
            var hashes = csp.Hashes(path);
            foreach (var name in new[] { HeaderNames.ContentSecurityPolicy, HeaderNames.ContentSecurityPolicyReportOnly })
            {
                if (!res.Headers.TryGetValue(name, out var own) || own.Count == 0) continue;
                res.Headers[name] = own.Select(x => WithHashesOf(x, hashes)).ToArray();
            }
            if (!res.Headers.ContainsKey(HeaderNames.ContentSecurityPolicy) && csp.Policy is { } policy)
                res.Headers[HeaderNames.ContentSecurityPolicy] = SinterCsp.WithHashes(policy, hashes);
            return Task.CompletedTask;
        });
        return next(ctx);
    }

    private static string? WithHashesOf(string? policy, IReadOnlyList<string> hashes) => policy is null ? null : SinterCsp.WithHashes(policy, hashes);
}

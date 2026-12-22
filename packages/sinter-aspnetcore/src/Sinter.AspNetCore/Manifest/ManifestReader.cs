// Reads sinter-embed.json at startup when the manifest is not compiled in ([SinterEmbed] compiles it in).
// JsonDocument only: no reflection, so this is NativeAOT-safe.
using System.Text.Json;

namespace Sinter.AspNetCore.Manifest;

internal static class ManifestReader
{
    public const string File = "sinter-embed.json";
    /// <summary>The manifest's types, which the build writes next to it.</summary>
    public const string Types = "sinter-embed.d.ts";
    /// <summary>The build's compute module and its worker (<c>sinter({ compute })</c>).</summary>
    public const string ComputeModule = "sinter-compute.mjs";
    public const string ComputeWorker = "sinter-compute-worker.mjs";

    public static SinterManifest Parse(string text)
    {
        using var doc = JsonDocument.Parse(text, new JsonDocumentOptions { AllowTrailingCommas = false });
        var root = doc.RootElement;
        var version = root.TryGetProperty("version", out var v) && v.ValueKind == JsonValueKind.Number ? v.GetInt32() : 0;
        // (3: 2, with a page that remembers parameters, which a package that does not know them would fill for its plain URL)
        if (version is not (2 or 3)) throw new SinterException($"version {version} (this package reads versions 2 and 3: build the frontend and the server with the same sinter release)");
        var pages = Array(root, "pages", required: true).Select(Page).ToArray();
        var routes = Array(root, "routes", required: false).Select(Route).ToArray();
        ManifestLocales? locales = null;
        if (root.TryGetProperty("locales", out var l) && l.ValueKind == JsonValueKind.Object)
        {
            var paths = l.TryGetProperty("paths", out var ps) && ps.ValueKind == JsonValueKind.Object ? ps.EnumerateObject().ToDictionary(x => x.Name, x => x.Value.GetString()!) : null;
            var codes = l.TryGetProperty("codes", out var cs) && cs.ValueKind == JsonValueKind.Object ? cs.EnumerateObject().ToDictionary(x => x.Name, x => x.Value.EnumerateArray().Select(y => y.GetString()!).ToArray()) : null;
            var domains = l.TryGetProperty("domains", out var ds) && ds.ValueKind == JsonValueKind.Object ? ds.EnumerateObject().ToDictionary(x => x.Name, x => x.Value.GetString()!) : null;
            locales = new ManifestLocales(Str(l, "base"), Array(l, "list", true).Select(x => x.GetString()!).ToArray(), OptStr(l, "at") ?? "/", paths, codes, domains);
        }
        var origins = root.TryGetProperty("origins", out var os) && os.ValueKind == JsonValueKind.Object
            ? os.EnumerateObject().ToDictionary(x => x.Name, x => new ManifestOrigin(Str(x.Value, "folder"), Array(x.Value, "top", true).Select(y => y.GetString()!).ToArray()))
            : null;
        // `compute`: the module and its worker, when some page has jobs
        var compute = root.TryGetProperty("compute", out var cm) && cm.ValueKind == JsonValueKind.Object
            ? new ManifestCompute(Str(cm, "module"), Str(cm, "worker"))
            : null;
        return new SinterManifest(pages, routes, locales, origins, compute);
    }

    /// <summary>
    /// FNV-1a (64 bits) over the manifest's text: what the generator compiles in, so that startup can
    /// refuse a build directory from another build without parsing it. The generator computes the same.
    /// </summary>
    public static ulong Fingerprint(string text)
    {
        var h = 14695981039346656037UL;
        foreach (var c in text.AsSpan().TrimStart('\uFEFF'))
        {
            if (c == '\r') continue;
            h = (h ^ c) * 1099511628211UL;
        }
        return h;
    }

    private static ManifestPage Page(JsonElement p) =>
        new(Str(p, "file"), Array(p, "paths", true).Select(x => x.GetString()!).ToArray(), Array(p, "data", true).Select(Placeholder).ToArray(),
            Array(p, "arrays", false).Select(x => x.GetString()!).ToArray(), Array(p, "compute", false).Select(Job).ToArray(),
            p.TryGetProperty("remember", out var r) && r.ValueKind == JsonValueKind.Object ? new ManifestRemember(Str(r, "cookie"), Array(r, "params", true).Select(x => x.GetString()!).ToArray()) : null);

    private static ManifestJob Job(JsonElement j) =>
        new(j.GetProperty("id").GetInt32(), j.GetProperty("fn").GetInt32(), Array(j, "needs", true).Select(x => x.GetString()!).ToArray());

    private static ManifestPlaceholder Placeholder(JsonElement d)
    {
        UrlPart[]? src = null;
        if (d.TryGetProperty("src", out var s) && s.ValueKind == JsonValueKind.Array) src = s.EnumerateArray().Select(Part).ToArray();
        var (inBrowser, when) = (false, (Cond?)null);
        if (d.TryGetProperty("when", out var w))
        {
            if (w.ValueKind == JsonValueKind.True) inBrowser = true;
            else if (w.ValueKind == JsonValueKind.Object) when = Condition(w);
        }
        ManifestStart? start = null;
        if (d.TryGetProperty("start", out var st) && st.ValueKind == JsonValueKind.Object)
            start = new ManifestStart(Str(st, "url"), Str(st, "key"), st.GetProperty("size").GetUInt64(),
                st.TryGetProperty("skip", out var sk) && sk.ValueKind == JsonValueKind.True, Pairs(st, "query"));
        // `headers`: an object of the API's static headers (`sinter({ apis })`)
        var headers = d.TryGetProperty("headers", out var h) && h.ValueKind == JsonValueKind.Object
            ? h.EnumerateObject().Where(x => x.Value.ValueKind == JsonValueKind.String).Select(x => new KeyValuePair<string, string>(x.Name, x.Value.GetString()!)).ToArray()
            : [];
        return new ManifestPlaceholder(d.GetProperty("id").GetInt32(), Str(d, "resource"), src, inBrowser, when, Pairs(d, "query"), start, headers);
    }

    private static UrlPart Part(JsonElement e) =>
        e.ValueKind == JsonValueKind.String ? UrlPart.Lit(e.GetString()!) : UrlPart.Url(Str(e, "url"));

    private static Cond Condition(JsonElement c)
    {
        if (c.TryGetProperty("not", out var n)) return Cond.Not(Condition(n));
        if (c.TryGetProperty("and", out var a)) return Cond.And(a.EnumerateArray().Select(Condition).ToArray());
        if (c.TryGetProperty("or", out var o)) return Cond.Or(o.EnumerateArray().Select(Condition).ToArray());
        return Cond.Url(Str(c, "url"), OptStr(c, "eq"), OptStr(c, "ne"));
    }

    private static ManifestRoute Route(JsonElement r) =>
        new(Str(r, "from"), Str(r, "to"), r.GetProperty("status").GetInt32(), OptStr(r, "file"),
            r.TryGetProperty("choose", out var c) && c.ValueKind == JsonValueKind.True);

    private static KeyValuePair<string, string>[] Pairs(JsonElement e, string name) =>
        Array(e, name, false).Select(p => new KeyValuePair<string, string>(p[0].GetString()!, p[1].GetString()!)).ToArray();

    private static IEnumerable<JsonElement> Array(JsonElement e, string name, bool required)
    {
        if (e.TryGetProperty(name, out var a) && a.ValueKind == JsonValueKind.Array) return a.EnumerateArray().ToArray();
        if (required) throw new SinterException($"no `{name}`");
        return [];
    }

    private static string Str(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString()! : throw new SinterException($"no `{name}`");

    private static string? OptStr(JsonElement e, string name) =>
        e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
}

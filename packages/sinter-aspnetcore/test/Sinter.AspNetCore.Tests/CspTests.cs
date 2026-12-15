// sinter-axum's tests/csp.rs, for ASP.NET Core: a build's `.sinter/csp.json` read, and each HTML response's policy given
// its page's inline-script hashes.
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Logging;
using Xunit;

namespace Sinter.AspNetCore.Tests;

public sealed class CspTests
{
    private const string Json = """
    {
      "version": 1,
      "script": ["sha256-I", "sha256-A"],
      "pages": {
        "index.html": { "urls": ["/index.html", "/"], "script": ["sha256-I"] },
        "article.html": { "urls": ["/article.html", "/article", "/article/:slug"], "script": ["sha256-A"] }
      }
    }
    """;

    private static async Task<WebApplication> App(SinterCsp csp)
    {
        var b = WebApplication.CreateSlimBuilder();
        b.WebHost.UseTestServer();
        b.Logging.ClearProviders();
        var app = b.Build();
        app.UseSinterCsp(csp);
        app.MapGet("/own", (HttpContext ctx) => { ctx.Response.Headers.ContentSecurityPolicy = "default-src 'self'; script-src 'self'"; return Results.Text("<!doctype html>", "text/html"); });
        app.MapGet("/data.json", () => Results.Text("{}", "application/json"));
        // the static files: what no endpoint answers
        app.Use((ctx, next) =>
        {
            if (ctx.GetEndpoint() is not null) return next(ctx);
            ctx.Response.ContentType = "text/html; charset=utf-8";
            return ctx.Response.WriteAsync("<!doctype html>");
        });
        await app.StartAsync();
        return app;
    }

    private static async Task<string?> Policy(WebApplication app, string path)
    {
        var res = await app.GetTestClient().GetAsync(path);
        return res.Headers.TryGetValues("Content-Security-Policy", out var v) ? string.Join(", ", v) : null;
    }

    [Fact]
    public async Task Each_page_gets_its_hashes()
    {
        await using var app = await App(SinterCsp.Parse(Json) with { Policy = "default-src 'self'; img-src *" });
        Assert.Equal("default-src 'self'; img-src *; script-src 'self' 'sha256-I'", await Policy(app, "/"));
        Assert.Equal("default-src 'self'; img-src *; script-src 'self' 'sha256-A'", await Policy(app, "/article/hello"));
        // a policy of the app's own: its hashes added; a path no page lists: every page's
        Assert.Equal("default-src 'self'; script-src 'self' 'sha256-I' 'sha256-A'", await Policy(app, "/own"));
        // not HTML: as it was
        Assert.Null(await Policy(app, "/data.json"));
    }

    [Fact]
    public async Task Without_a_policy_nothing_is_added()
    {
        await using var app = await App(SinterCsp.Parse(Json));
        Assert.Null(await Policy(app, "/"));
        Assert.Equal("default-src 'self'; script-src 'self' 'sha256-I' 'sha256-A'", await Policy(app, "/own"));
    }

    [Fact]
    public void A_policy_with_the_hashes()
    {
        string[] h = ["sha256-A"];
        Assert.Equal("script-src 'sha256-A'", SinterCsp.WithHashes("script-src 'none'", h));
        Assert.Equal("script-src 'self' 'sha256-A'; script-src-elem 'self' 'sha256-A'", SinterCsp.WithHashes("script-src 'self'; script-src-elem 'self'", h));
        Assert.Equal("script-src 'self' 'unsafe-inline'", SinterCsp.WithHashes("script-src 'self' 'unsafe-inline'", h));
        Assert.Equal("script-src 'unsafe-inline' 'nonce-x' 'sha256-A'", SinterCsp.WithHashes("script-src 'unsafe-inline' 'nonce-x'", h));
        Assert.Equal("img-src *", SinterCsp.WithHashes("img-src *", h));
    }

    [Fact]
    public void A_build_directory_and_another_version()
    {
        var dir = Path.Combine(Path.GetTempPath(), $"sinter-aspnetcore-csp-{Environment.ProcessId}");
        Directory.CreateDirectory(Path.Combine(dir, ".sinter"));
        File.WriteAllText(Path.Combine(dir, ".sinter", "csp.json"), Json);
        Assert.Equal(["sha256-A"], SinterCsp.FromDir(dir).Hashes("/article"));
        File.WriteAllText(Path.Combine(dir, ".sinter", "csp.json"), Json.Replace("\"version\": 1", "\"version\": 2"));
        Assert.Contains("version 2", Assert.Throws<SinterException>(() => SinterCsp.FromDir(dir)).Message);
        Directory.Delete(dir, true);
        Assert.Contains("backend: 'next'", Assert.Throws<SinterException>(() => SinterCsp.FromDir(dir)).Message);
    }
}

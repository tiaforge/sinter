// `data-sn-remember`: a page at its URL without a query is filled as if it had the parameters its cookie holds
// (test/server/embed.test.ts and sinter-axum's tests/embed.rs have the same cases).
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Xunit;
using static Sinter.AspNetCore.Tests.Harness;

namespace Sinter.AspNetCore.Tests;

public sealed class RememberTests
{
    private const string Mark = """<script type="application/json" data-sn-url>""";

    /// <summary>A page that remembers <c>$url.account</c> and the array <c>$url.label</c>; its messages by the account.</summary>
    private static string MailBuild() => Build("remember", """
        { "version": 3, "pages": [ { "file": "mail.html", "paths": ["/mail/", "/mail"], "arrays": ["label"],
          "remember": { "cookie": "sn-url-mail", "params": ["account", "label"] }, "data": [
            { "id": 1, "resource": "accounts", "src": ["/api/accounts"] },
            { "id": 2, "resource": "messages", "src": ["/api/messages?account=", { "url": "account" }], "when": { "url": "account" } } ] } ] }
        """,
        ("mail.html", $"""<!DOCTYPE html><html><head><title>ü</title>{Mark}</script><script src="/ask.js"></script><script type="application/json" data-sn="1"></script><script type="application/json" data-sn="2"></script></head><body></body></html>"""));

    private sealed class Warnings : ILoggerProvider, ILogger
    {
        public ConcurrentQueue<string> Lines { get; } = new();
        public ILogger CreateLogger(string name) => this;
        public IDisposable? BeginScope<T>(T state) where T : notnull => null;
        public bool IsEnabled(LogLevel level) => level >= LogLevel.Warning;
        public void Log<T>(LogLevel level, EventId id, T state, Exception? e, Func<T, Exception?, string> text)
        {
            if (IsEnabled(level) && text(state, e) is var t && t.StartsWith("sinter: ", StringComparison.Ordinal)) Lines.Enqueue(t);
        }
        public void Dispose() { }
    }

    private static async Task<(WebApplication App, ConcurrentQueue<string> Log)> Mail(Action<SinterOptions> configure, int accounts = 200)
    {
        var log = new Warnings();
        var app = await App(Api.Minimal, o => { o.Dir = MailBuild(); configure(o); },
            services: s => s.AddSingleton<ILoggerProvider>(log),
            map: a =>
            {
                a.MapGet("/api/accounts", () => Results.Text("[1]", "application/json", statusCode: accounts));
                a.MapGet("/api/messages", async (HttpContext ctx) =>
                {
                    var q = ctx.Request.QueryString.Value!;
                    if (q.Contains("gone")) return Results.NotFound();
                    if (q.Contains("slow")) await Task.Delay(400);
                    return Results.Text($"\"{q}\"", "application/json");
                });
            });
        return (app, log.Lines);
    }

    private static Request Kept(string uri, string kept) => Get(uri).With("Cookie", $"a=b; sn-url-mail={kept}; c=d");

    private static string[] Slots(string html) =>
        new[] { Mark, "data-sn=\"1\">", "data-sn=\"2\">" }.Select(m => html.Split(m, 2)[1].Split("</script>")[0]).ToArray();

    private static async Task<string[]> SlotsOf(WebApplication a, Request r) => Slots((await Send(a, r)).Body);

    [Theory, InlineData(true), InlineData(false)]
    public async Task A_page_at_its_url_without_a_query_is_filled_with_its_remembered_parameters(bool stream)
    {
        var (a, _) = await Mail(o => o.Stream = stream);
        await using var _a = a;
        var (_, res, html) = await Send(a, Kept("/mail/", "account=%3C7&other=1&label=x&label=y"));
        Assert.Equal(["Cookie"], res.Headers.Vary);
        // only the page's own parameters; the page is told which
        Assert.Equal(["\"account=%3C7&label=x&label=y\"", "[1]", "\"?account=%3C7\""], Slots(html));
        Assert.StartsWith($"<!DOCTYPE html><html><head><title>ü</title>{Mark}\"acc", html);
        // none kept, or too long to be a view: the plain page, which is told so
        foreach (var kept in new[] { "", "account=" + new string('x', 2100) })
            Assert.Equal(["\"\"", "[1]", ""], await SlotsOf(a, Kept("/mail/", kept)));
        // a query is taken as it is written, and depends on no cookie
        (_, res, html) = await Send(a, Kept("/mail/?label=z", "account=7"));
        Assert.Empty(res.Headers.Vary);
        Assert.Equal(["\"\"", "[1]", ""], Slots(html));
        // HEAD says what GET does
        Assert.Equal(["Cookie"], (await Send(a, new(HttpMethod.Head, "/mail/"))).Response.Headers.Vary);
    }

    [Theory, InlineData(true), InlineData(false)]
    public async Task Remembered_data_that_is_gone_or_slow_is_left_to_the_browser(bool stream)
    {
        var (a, log) = await Mail(o => { o.Stream = stream; o.Timeout = TimeSpan.FromSeconds(5); o.RememberTimeout = TimeSpan.FromMilliseconds(30); });
        await using var _a = a;
        await Html(a, "/mail/?account=1"); // (the first in-process call builds its pipeline)
        var (status, _, html) = await Send(a, Kept("/mail/", "account=gone"));
        Assert.Equal(HttpStatusCode.OK, status);
        Assert.Equal(["\"account=gone\"", "[1]", ""], Slots(html));
        var t = Stopwatch.StartNew();
        Assert.Equal(["\"account=slow\"", "[1]", ""], await SlotsOf(a, Kept("/mail/", "account=slow")));
        Assert.True(t.ElapsedMilliseconds < 300, $"{t.ElapsedMilliseconds} ms");
        Assert.Empty(log);
        // the same requests where the visitor's URL asks for them
        Assert.Contains("data-sn-failed", await Html(a, "/mail/?account=gone"));
        Assert.Contains("`messages`", Assert.Single(log));
        Assert.Equal(["\"\"", "[1]", "\"?account=slow\""], await SlotsOf(a, Get("/mail/?account=slow")));
    }

    [Fact]
    public async Task The_pages_own_limit_counts_when_it_is_shorter()
    {
        var (a, _) = await Mail(o => { o.Timeout = TimeSpan.FromMilliseconds(200); o.RememberTimeout = TimeSpan.FromSeconds(5); });
        await using var _a = a;
        Assert.Equal("", (await SlotsOf(a, Kept("/mail/", "account=slow")))[2]);
    }

    [Fact]
    public async Task A_resolver_reads_them_and_may_fail_without_the_page()
    {
        var (a, log) = await Mail(o => o.Resolve("messages", r => r.Param("account") is "7"
            ? ValueTask.FromResult(PlaceholderData.From("[7]"u8.ToArray()))
            : throw new InvalidOperationException("no such account")));
        await using var _a = a;
        Assert.Equal(["\"account=7\"", "[1]", "[7]"], await SlotsOf(a, Kept("/mail/", "account=7")));
        Assert.Equal(["\"account=8\"", "[1]", ""], await SlotsOf(a, Kept("/mail/", "account=8")));
        Assert.Empty(log);
    }

    [Fact]
    public async Task Data_that_does_not_depend_on_what_is_remembered_fails_the_page_as_before()
    {
        var (a, log) = await Mail(_ => { }, accounts: 500);
        await using var _a = a;
        Assert.Contains("data-sn-failed", (await Send(a, Kept("/mail/", "account=7"))).Body);
        Assert.Contains("`accounts`", Assert.Single(log));
    }
}

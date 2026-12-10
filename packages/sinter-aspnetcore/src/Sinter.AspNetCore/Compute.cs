// The build's helper calls run on the server (`sinter({ compute })`): worker processes of a JavaScript runtime
// running `sinter-compute-worker.mjs`, which answer framed requests over their pipes, and a cache of their
// results by exact input. A call never fails a page: without a result its placeholder stays empty, and the
// browser runs the call itself.
using System.Buffers;
using System.Buffers.Binary;
using System.Diagnostics;
using System.Text;
using System.Threading.Channels;
using Sinter.AspNetCore.Manifest;

namespace Sinter.AspNetCore;

/// <summary>A worker's answer: the placeholder's JSON text, or why there is none.</summary>
internal readonly struct ComputeAnswer(byte[]? result, string? reason)
{
    public byte[]? Result { get; } = result;
    public string? Reason { get; } = reason;
}

/// <summary>One request to a worker: its frame (<c>u32 n, u32 id, u32 fn, [data, …]</c>) and its answer.</summary>
internal sealed class ComputeCall(byte[] frame, int length, bool pooled) : TaskCompletionSource<ComputeAnswer>(TaskCreationOptions.RunContinuationsAsynchronously)
{
    public byte[] Frame { get; } = frame;
    public int Length { get; } = length;
    /// <summary>The frame is the pool's (returned once written); otherwise it is the call's own, and the cache's key.</summary>
    public bool Pooled { get; } = pooled;
    public uint Id { get; set; }
    public long WrittenAt { get; set; }
    /// <summary>The page no longer waits for it: not written if it was not yet.</summary>
    public volatile bool Abandoned;
}

/// <summary>The workers, the cache, and the jobs of the pages.</summary>
internal sealed class ComputePool : IDisposable
{
    /// <summary>The most requests waiting for one worker; beyond that a job has no result at once.</summary>
    public const int MaxWaiting = 32;
    /// <summary>A worker that has not answered a request for this long is killed and started again.</summary>
    public static readonly TimeSpan Stuck = TimeSpan.FromSeconds(1);
    /// <summary>
    /// Before its first answer a worker is not stuck until this long after its process started: the runtime has to
    /// start and import the module (a cold <c>node</c> on a loaded host). A page still waits only its job's <c>Timeout</c>.
    /// </summary>
    public static readonly TimeSpan Starting = TimeSpan.FromSeconds(10);

    /// <summary>
    /// When a worker whose oldest request waits since <paramref name="since"/> is stuck (<see cref="Stopwatch"/>
    /// timestamps), and the limit that decided it: <c>since + Stuck</c>; before its first answer, not before
    /// <c>started + Starting</c> either. (From the process's start, not the first request: one idle for a while has
    /// started, and one that writes junk at once is replaced in 10 s.)
    /// </summary>
    internal static (long At, TimeSpan Limit) StuckAt(long since, long started, bool answered)
    {
        var at = since + (long)(Stuck.TotalSeconds * Stopwatch.Frequency);
        if (answered) return (at, Stuck);
        var start = started + (long)(Starting.TotalSeconds * Stopwatch.Frequency);
        return start > at ? (start, Starting) : (at, Stuck);
    }
    /// <summary>
    /// An answer longer than this is not one: the worker is killed rather than its length read into memory. Up to it,
    /// an answer over <c>MaxBytes</c> is read past without being kept (a result that large is never used).
    /// </summary>
    public const int Absurd = 64 << 20;

    private readonly string[] _command;
    private readonly string _dir;
    private readonly string _worker;
    private readonly TimeSpan _timeout;
    private readonly int _maxBytes;
    private readonly Action<SinterComputeFailure> _fail;
    private readonly ComputeCache? _cache;
    private readonly WorkerRun?[] _runs;
    // a slot's process that could not be killed, while it runs
    private readonly WorkerRun?[] _held;
    private readonly CancellationTokenSource _stop = new();
    // (the token, not the source, after Dispose: the source is disposed then)
    private readonly CancellationToken _stopped;
    private Timer? _watch;
    private int _started;
    private int _disposed;
    private long _refused;

    public ComputePool(SinterCompute o, string dir, string worker, int maxBytes, Action<SinterComputeFailure> fail)
    {
        _command = [.. o.Command];
        _dir = dir;
        _worker = worker;
        _timeout = o.Timeout;
        _maxBytes = maxBytes;
        _fail = fail;
        _cache = o.CacheBytes > 0 ? new ComputeCache(o.CacheBytes) : null;
        _runs = new WorkerRun?[o.Workers];
        _held = new WorkerRun?[o.Workers];
        _stopped = _stop.Token;
    }

    /// <summary>The longest result a page can use: an answer over it is read past, not kept.</summary>
    internal int MaxBytes => _maxBytes;

    /// <summary>Ends a worker's process tree (tests stand in a kill that fails).</summary>
    internal Action<Process> KillProcess { get; set; } = static p => p.Kill(entireProcessTree: true);

    /// <summary>No worker is started again once one ends (tests: what the pages do with none running).</summary>
    internal volatile bool NoRestart;

    /// <summary>The running workers' process ids (for tests).</summary>
    internal int[] Pids => _runs.Where(r => r is not null).Select(r => r!.Pid).ToArray();

    /// <summary>The workers, started; each is supervised: started again after it ends, with a backoff.</summary>
    public void Start()
    {
        if (Interlocked.Exchange(ref _started, 1) == 1) return;
        _watch = new Timer(static s => ((ComputePool)s!).Watch(), this, TimeSpan.FromMilliseconds(100), TimeSpan.FromMilliseconds(100));
        for (var i = 0; i < _runs.Length; i++) _ = Supervise(i);
    }

    private async Task Supervise(int slot)
    {
        var delay = TimeSpan.FromSeconds(1);
        while (!_stopped.IsCancellationRequested && !NoRestart)
        {
            WorkerRun? run = null;
            try { run = WorkerRun.Start(this, _command, _dir, _worker); }
            catch (Exception e) { Fail(null, -1, $"`{string.Join(' ', _command)}` could not be started: {e.Message}"); }
            if (run is not null)
            {
                _runs[slot] = run;
                // (stopped meanwhile: Dispose may have looked before the run was there)
                if (_stopped.IsCancellationRequested) run.Kill("stopped");
                var why = await run.Exited.ConfigureAwait(false);
                _runs[slot] = null;
                if (_stopped.IsCancellationRequested)
                {
                    _ = run.Alive;
                    return;
                }
                Fail(null, -1, why);
                if (run.Answered) delay = TimeSpan.FromSeconds(1);
                // a process that could not be killed keeps its slot: no second one beside it (they would pile up, and
                // outlive the app); killed again on the backoff's schedule, until it has gone
                if (run.Alive)
                {
                    _held[slot] = run;
                    Fail(null, -1, $"could not be killed: pid {run.Pid} is still running");
                    var again = TimeSpan.FromSeconds(1);
                    while (run.Alive)
                    {
                        try { await Task.Delay(again, _stopped).ConfigureAwait(false); }
                        catch (OperationCanceledException)
                        {
                            // (once more on the app's stop, should Dispose have looked before it was held)
                            run.Kill("stopped");
                            return;
                        }
                        again = again * 2 > TimeSpan.FromSeconds(30) ? TimeSpan.FromSeconds(30) : again * 2;
                        run.Kill(null);
                    }
                    _held[slot] = null;
                }
            }
            try { await Task.Delay(delay, _stopped).ConfigureAwait(false); }
            catch (OperationCanceledException) { return; }
            delay = delay * 2 > TimeSpan.FromSeconds(30) ? TimeSpan.FromSeconds(30) : delay * 2;
        }
    }

    /// <summary>Kills a worker that has not answered its oldest request for <see cref="Stuck"/>.</summary>
    private void Watch()
    {
        // (a timer's callback that throws ends the app)
        try
        {
            var now = Stopwatch.GetTimestamp();
            foreach (var r in _runs) r?.Watch(now);
        }
        catch (Exception e)
        {
            try { Fail(null, -1, $"the watchdog: {e.Message}"); }
            catch (Exception) { }
        }
    }

    internal void Fail(string? page, int fn, string reason) => _fail(new SinterComputeFailure(page, fn, reason));

    /// <summary>
    /// A call no worker could take (none running, all full): the workers' state, not the call's, and under load
    /// every page would say the same, so it is reported once a second at most.
    /// </summary>
    private void Refused(string page, int fn, string reason)
    {
        var now = Environment.TickCount64;
        var last = Interlocked.Read(ref _refused);
        if (last != 0 && now - last < 1000) return;
        if (Interlocked.CompareExchange(ref _refused, now == 0 ? 1 : now, last) == last) Fail(page, fn, reason);
    }

    internal void Cache(ComputeCall c, byte[] result)
    {
        if (_cache is not null && !c.Pooled && result.Length <= _maxBytes) _cache.Add(c.Frame, 8, c.Length - 8, result);
    }

    /// <summary>
    /// A job's placeholder: once its resources have data, its result from the cache or a worker, within the
    /// time limit. Never fails: no result is <see cref="Fill.Browser"/>, and the hook is called. <c>deadline</c> is
    /// cancelled when the page's own time limit has passed (<c>ct</c> is then too; alone, the visitor left).
    /// </summary>
    public async Task<Fill> RunAsync(string page, ManifestJob job, int[] needs, Task<Fill>[] data, CancellationToken ct, CancellationToken deadline)
    {
        byte[]? rented = null;
        try
        {
            // its input: the resources' bytes as they came, `[a,b]`, without parsing them
            var total = 0;
            foreach (var n in needs)
            {
                var t = data[n];
                var f = t.IsCompletedSuccessfully ? t.Result : await t.WaitAsync(ct).ConfigureAwait(false);
                if (f.What != Fill.Kind.Data) return Fill.Browser;
                total += f.Data.Length;
            }
            var len = 12 + 2 + total + Math.Max(0, needs.Length - 1);
            rented = ArrayPool<byte>.Shared.Rent(len);
            BinaryPrimitives.WriteUInt32LittleEndian(rented, (uint)(len - 4));
            BinaryPrimitives.WriteUInt32LittleEndian(rented.AsSpan(8), (uint)job.Fn);
            var at = 12;
            rented[at++] = (byte)'[';
            for (var k = 0; k < needs.Length; k++)
            {
                if (k > 0) rented[at++] = (byte)',';
                var d = data[needs[k]].Result.Data.Span;
                d.CopyTo(rented.AsSpan(at));
                at += d.Length;
            }
            rented[at] = (byte)']';
            // the same input again: its result, no worker asked
            if (_cache is not null && _cache.TryGet(rented, 8, len - 8, out var hit))
                return Fill.Of(hit);
            var run = Least();
            if (run is null)
            {
                Refused(page, job.Fn, "no worker is running");
                return Fill.Browser;
            }
            ComputeCall call;
            if (_cache is not null && len - 8 < _cache.Max)
            {
                // its own copy: the cache's key once answered
                call = new ComputeCall(rented.AsSpan(0, len).ToArray(), len, pooled: false);
                ArrayPool<byte>.Shared.Return(rented);
            }
            else call = new ComputeCall(rented, len, pooled: true);
            rented = null;
            if (run.TryPost(call) is { } refused)
            {
                if (call.Pooled) ArrayPool<byte>.Shared.Return(call.Frame);
                Refused(page, job.Fn, refused);
                return Fill.Browser;
            }
            ComputeAnswer a;
            try { a = await call.Task.WaitAsync(_timeout, ct).ConfigureAwait(false); }
            catch (TimeoutException)
            {
                call.Abandoned = true;
                Fail(page, job.Fn, $"time limit ({_timeout.TotalMilliseconds} ms)");
                return Fill.Browser;
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                call.Abandoned = true;
                // the page's own time limit cut it off: reported, as a job's is; the visitor leaving is not
                if (deadline.IsCancellationRequested) Fail(page, job.Fn, "time limit (page)");
                return Fill.Browser;
            }
            if (a.Result is not { } r)
            {
                Fail(page, job.Fn, a.Reason ?? "no result");
                return Fill.Browser;
            }
            if (r.Length > _maxBytes)
            {
                Fail(page, job.Fn, $"its result is over {_maxBytes} bytes");
                return Fill.Browser;
            }
            return Fill.Of(r);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            // the page is out, or the visitor left
            return Fill.Browser;
        }
        catch (Exception e)
        {
            Fail(page, job.Fn, e.Message);
            return Fill.Browser;
        }
        finally
        {
            if (rented is not null) ArrayPool<byte>.Shared.Return(rented);
        }
    }

    /// <summary>The running worker with the fewest requests waiting.</summary>
    private WorkerRun? Least()
    {
        WorkerRun? best = null;
        foreach (var r in _runs)
            if (r is { Dead: false } && (best is null || r.Waiting < best.Waiting)) best = r;
        return best;
    }

    /// <summary>Stops the workers: their process trees are killed.</summary>
    public void Dispose()
    {
        if (Interlocked.Exchange(ref _disposed, 1) == 1) return;
        _stop.Cancel();
        _stop.Dispose();
        _watch?.Dispose();
        // (and once more, those that could not be killed before)
        foreach (var r in _runs.Concat(_held)) r?.Kill("stopped");
        foreach (var r in _runs.Concat(_held)) r?.WaitForExit(TimeSpan.FromSeconds(2));
    }
}

/// <summary>One worker process, from its start to its end.</summary>
internal sealed class WorkerRun
{
    /// <summary>How long a killed worker's end is waited for before its slot moves on all the same.</summary>
    private static readonly TimeSpan Grace = TimeSpan.FromSeconds(2);

    private readonly ComputePool _pool;
    private readonly Process _p;
    private readonly Stream _in;
    private readonly Stream _out;
    private readonly Channel<ComputeCall> _queue = Channel.CreateUnbounded<ComputeCall>();
    private readonly Queue<ComputeCall> _pending = new();
    // cancelled by Kill: a read from a process that will not die does not hold its slot
    private readonly CancellationTokenSource _end = new();
    private readonly TaskCompletionSource _killing = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private int _waiting;
    private long _lastAnswer;
    private readonly long _startedAt;
    private uint _next;
    private string? _killed;
    private volatile bool _answered;
    // guards the process object: let go of once it has exited, killed again meanwhile
    private readonly object _gate = new();
    private bool _released;

    private WorkerRun(ComputePool pool, Process p)
    {
        _pool = pool;
        _p = p;
        Pid = p.Id;
        _startedAt = Stopwatch.GetTimestamp();
        _in = p.StandardInput.BaseStream;
        _out = p.StandardOutput.BaseStream;
        _ = Write();
        Exited = Ended(Read());
    }

    public int Pid { get; }
    /// <summary>Requests posted and not answered.</summary>
    public int Waiting => Volatile.Read(ref _waiting);
    public bool Answered => _answered;
    public bool Dead { get; private set; }
    /// <summary>Why it ended, once it has.</summary>
    public Task<string> Exited { get; }

    /// <summary><c>&lt;command…&gt; &lt;dir&gt;/sinter-compute-worker.mjs</c> in the build's directory, with only <c>PATH</c> in its environment, its stderr the app's.</summary>
    public static WorkerRun Start(ComputePool pool, string[] command, string dir, string worker)
    {
        var psi = new ProcessStartInfo(command[0])
        {
            UseShellExecute = false,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = false,
            WorkingDirectory = dir,
        };
        for (var i = 1; i < command.Length; i++) psi.ArgumentList.Add(command[i]);
        psi.ArgumentList.Add(worker);
        psi.Environment.Clear();
        if (Environment.GetEnvironmentVariable("PATH") is { } path) psi.Environment["PATH"] = path;
        if (OperatingSystem.IsWindows() && Environment.GetEnvironmentVariable("SystemRoot") is { } root) psi.Environment["SystemRoot"] = root;
        var p = Process.Start(psi) ?? throw new InvalidOperationException("no process");
        return new WorkerRun(pool, p);
    }

    /// <summary>Queues a request; else why it was not.</summary>
    public string? TryPost(ComputeCall c)
    {
        var full = Interlocked.Increment(ref _waiting) > ComputePool.MaxWaiting;
        if (!full && !Dead && _queue.Writer.TryWrite(c)) return null;
        Interlocked.Decrement(ref _waiting);
        return full ? $"{ComputePool.MaxWaiting} requests are waiting for each worker" : "the worker ended";
    }

    /// <summary>Writes the requests, in order.</summary>
    private async Task Write()
    {
        try
        {
            await foreach (var c in _queue.Reader.ReadAllAsync().ConfigureAwait(false))
            {
                var write = false;
                lock (_pending)
                {
                    if (c.Abandoned || Dead)
                    {
                        Interlocked.Decrement(ref _waiting);
                        // (taken from the queue after Drain had marked it dead: its page is told now, not at its time limit)
                        if (!c.Abandoned) c.TrySetResult(new ComputeAnswer(null, _killed ?? "the worker ended"));
                    }
                    else
                    {
                        c.Id = ++_next;
                        c.WrittenAt = Stopwatch.GetTimestamp();
                        _pending.Enqueue(c);
                        write = true;
                    }
                }
                if (write)
                {
                    BinaryPrimitives.WriteUInt32LittleEndian(c.Frame.AsSpan(4), c.Id);
                    try
                    {
                        await _in.WriteAsync(c.Frame.AsMemory(0, c.Length)).ConfigureAwait(false);
                        if (_queue.Reader.Count == 0) await _in.FlushAsync().ConfigureAwait(false);
                    }
                    finally
                    {
                        if (c.Pooled) ArrayPool<byte>.Shared.Return(c.Frame);
                    }
                }
                else if (c.Pooled) ArrayPool<byte>.Shared.Return(c.Frame);
            }
        }
        catch (Exception e)
        {
            // its input is closed: it has ended, or is about to
            Kill($"its input: {e.Message}");
        }
        Drain("the worker ended");
    }

    /// <summary>Reads the answers, in order, until its output ends; then why it ended.</summary>
    private async Task<string> Read()
    {
        var head = new byte[9];
        var end = _end.Token;
        var max = _pool.MaxBytes;
        string? why = null;
        try
        {
            while (true)
            {
                if (await _out.ReadAtLeastAsync(head.AsMemory(0, 4), 4, throwOnEndOfStream: false, end).ConfigureAwait(false) < 4) break;
                var n = BinaryPrimitives.ReadUInt32LittleEndian(head);
                if (n < 5) { why = "it wrote something that is not an answer"; break; }
                // a length no page could take is not read into memory: killed (garbage on its output, most likely)
                if (n - 5 > Math.Max(ComputePool.Absurd, max)) { why = $"it wrote an answer of {n - 5} bytes: killed"; break; }
                await _out.ReadExactlyAsync(head.AsMemory(4, 5), end).ConfigureAwait(false);
                var id = BinaryPrimitives.ReadUInt32LittleEndian(head.AsSpan(4));
                // over MaxBytes (checked before the page's escaping, so no margin): read past, not kept
                var over = n - 5 > max;
                var body = over ? null : new byte[n - 5];
                if (body is not null) await _out.ReadExactlyAsync(body, end).ConfigureAwait(false);
                else await Skip(n - 5, end).ConfigureAwait(false);
                ComputeCall? c;
                lock (_pending)
                {
                    c = _pending.Count > 0 && _pending.Peek().Id == id ? _pending.Dequeue() : null;
                    _lastAnswer = Stopwatch.GetTimestamp();
                    if (c is not null) _answered = true;
                }
                if (c is null) { why = "it answered a request it was not asked"; break; }
                Interlocked.Decrement(ref _waiting);
                if (body is null) c.TrySetResult(new ComputeAnswer(null, $"its result is over {max} bytes"));
                else if (head[8] == 0)
                {
                    _pool.Cache(c, body);
                    c.TrySetResult(new ComputeAnswer(body, null));
                }
                else c.TrySetResult(new ComputeAnswer(null, Encoding.UTF8.GetString(body)));
            }
        }
        catch (Exception e)
        {
            why = e.Message;
        }
        Kill(null);
        _queue.Writer.TryComplete();
        Drain("the worker ended");
        var code = "";
        try
        {
            try { await _p.WaitForExitAsync().WaitAsync(Grace).ConfigureAwait(false); }
            catch (TimeoutException) { }
            // (still running: kept, for its slot to kill again; see Alive)
            lock (_gate) if (_p.HasExited) code = $" (exit code {_p.ExitCode})";
        }
        catch (Exception) { }
        return $"pid {Pid}: {_killed ?? why ?? "it ended"}{code}";
    }

    /// <summary>Reads past <paramref name="n"/> bytes of its output.</summary>
    private async Task Skip(uint n, CancellationToken end)
    {
        var buf = ArrayPool<byte>.Shared.Rent(64 << 10);
        try
        {
            while (n > 0)
            {
                var got = await _out.ReadAsync(buf.AsMemory(0, (int)Math.Min(n, (uint)buf.Length)), end).ConfigureAwait(false);
                if (got == 0) throw new EndOfStreamException();
                n -= (uint)got;
            }
        }
        finally
        {
            ArrayPool<byte>.Shared.Return(buf);
        }
    }

    /// <summary>
    /// The read's end, or, once it is killed, at most <see cref="Grace"/> later: a process that will not die and a
    /// read the platform does not cancel (a synchronous pipe) do not hold its slot; it is started again.
    /// </summary>
    private async Task<string> Ended(Task<string> read)
    {
        if (await Task.WhenAny(read, _killing.Task).ConfigureAwait(false) == read
            || await Task.WhenAny(read, Task.Delay(Grace + Grace)).ConfigureAwait(false) == read)
            return await read.ConfigureAwait(false);
        _queue.Writer.TryComplete();
        Drain("the worker ended");
        return $"pid {Pid}: {_killed ?? "killed"} (it has not ended)";
    }

    /// <summary>Its requests not answered have no result.</summary>
    private void Drain(string reason)
    {
        ComputeCall[] left;
        lock (_pending)
        {
            Dead = true;
            left = [.. _pending];
            _pending.Clear();
        }
        foreach (var c in left) c.TrySetResult(new ComputeAnswer(null, _killed ?? reason));
        while (_queue.Reader.TryRead(out var q))
        {
            if (q.Pooled) ArrayPool<byte>.Shared.Return(q.Frame);
            q.TrySetResult(new ComputeAnswer(null, _killed ?? reason));
        }
    }

    public void Watch(long now)
    {
        TimeSpan limit;
        lock (_pending)
        {
            if (Dead || _pending.Count == 0) return;
            (var at, limit) = ComputePool.StuckAt(Math.Max(_pending.Peek().WrittenAt, _lastAnswer), _startedAt, _answered);
            if (now < at) return;
        }
        Kill($"it did not answer a request for {limit.TotalSeconds:0} s: killed");
    }

    /// <summary>Kills its process tree. Never throws: it is called from a timer, the reader, the writer and the app's stop.</summary>
    public void Kill(string? reason)
    {
        if (reason is not null) Interlocked.CompareExchange(ref _killed, reason, null);
        // (AggregateException: a process of the tree could not be ended; the slot moves on all the same)
        try
        {
            lock (_gate) if (!_released) _pool.KillProcess(_p);
        }
        catch (Exception) { }
        try { _end.Cancel(); }
        catch (Exception) { }
        _killing.TrySetResult();
    }

    /// <summary>Its process is still running once it has ended for its slot (a kill failed); else it is let go of.</summary>
    public bool Alive
    {
        get
        {
            lock (_gate)
            {
                if (_released) return false;
                try
                {
                    if (!_p.HasExited) return true;
                }
                catch (Exception) { }
                _released = true;
                _p.Dispose();
                return false;
            }
        }
    }

    public void WaitForExit(TimeSpan max)
    {
        try { _p.WaitForExit(max); }
        catch (Exception) { }
    }
}

/// <summary>Results by their exact input (<c>fn</c> and the resources' bytes), least recently used evicted, bounded by inputs and results together (and a fixed cost per entry).</summary>
internal sealed class ComputeCache(long max)
{
    private readonly Dictionary<Key, LinkedListNode<Entry>> _map = new();
    private readonly LinkedList<Entry> _lru = new();
    private long _size;

    /// <summary>What an entry costs besides its bytes (its node, record, arrays' headers, the map's slot), roughly: tiny entries are not free.</summary>
    public const int Overhead = 128;

    public long Max { get; } = max;
    /// <summary>Inputs and results kept, in bytes, with <see cref="Overhead"/> for each.</summary>
    internal long Size { get { lock (_lru) return _size; } }
    internal int Count { get { lock (_lru) return _map.Count; } }

    private readonly struct Key(byte[] a, int offset, int length, int hash) : IEquatable<Key>
    {
        public byte[] Array { get; } = a;
        public int Offset { get; } = offset;
        public int Length { get; } = length;
        public ReadOnlySpan<byte> Span => Array.AsSpan(Offset, Length);
        public bool Equals(Key o) => Length == o.Length && Span.SequenceEqual(o.Span);
        public override bool Equals(object? o) => o is Key k && Equals(k);
        public override int GetHashCode() => hash;

        public static Key Of(byte[] a, int offset, int length)
        {
            var h = new HashCode();
            h.AddBytes(a.AsSpan(offset, length));
            return new Key(a, offset, length, h.ToHashCode());
        }
    }

    private sealed record Entry(Key Key, byte[] Value);

    public bool TryGet(byte[] a, int offset, int length, out byte[] value)
    {
        var k = Key.Of(a, offset, length);
        lock (_lru)
        {
            if (_map.TryGetValue(k, out var node))
            {
                _lru.Remove(node);
                _lru.AddFirst(node);
                value = node.Value.Value;
                return true;
            }
        }
        value = [];
        return false;
    }

    /// <summary>Keeps a result; <paramref name="a"/> is the cache's from now on.</summary>
    public void Add(byte[] a, int offset, int length, byte[] value)
    {
        long size = Overhead + length + value.Length;
        if (size > Max) return;
        var k = Key.Of(a, offset, length);
        lock (_lru)
        {
            if (_map.ContainsKey(k)) return;
            while (_size + size > Max && _lru.Last is { } last)
            {
                _lru.RemoveLast();
                _map.Remove(last.Value.Key);
                _size -= Overhead + last.Value.Key.Length + last.Value.Value.Length;
            }
            _map[k] = _lru.AddFirst(new Entry(k, value));
            _size += size;
        }
    }
}

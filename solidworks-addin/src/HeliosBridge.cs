using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace HeliosVault
{
    /// <summary>What came back from Helios.</summary>
    internal sealed class BridgeResult
    {
        public bool Ok;
        /// <summary>Nobody took the request: nothing was done.</summary>
        public bool Unreachable;
        /// <summary>And it is certain that Helios does not run: its process is gone, or it never said where it is.</summary>
        public bool Gone;
        /// <summary>Somebody else answers there, who does not know this token.</summary>
        public bool Stranger;
        /// <summary>The line was cut after the request was sent, or the answer was half of one.</summary>
        public bool Dropped;
        /// <summary>It may or may not have been done. Never said to have failed, never tried again by itself.</summary>
        public bool Unsure => TimedOut || Dropped || Code == "unknown";
        /// <summary>It took the request and has not answered: the work goes on there.</summary>
        public bool TimedOut;
        public int HttpStatus;
        public string Error;
        /// <summary>The machine word of a refusal (`local_changes`, `busy`...).</summary>
        public string Code;
        public Dictionary<string, object> Json;
        /// <summary>An older Helios does not know this question.</summary>
        public bool Unknown => HttpStatus == 404 && !HeliosVault.Json.Has(Json, "error");
    }

    internal interface IBridge
    {
        Task<BridgeResult> Health();
        Task<BridgeResult> Status(string path);
        Task<BridgeResult> StatusBatch(IEnumerable<string> paths);
        Task<BridgeResult> Local(IEnumerable<string> paths);
        Task<BridgeResult> Versions(string path);
        Task<BridgeResult> Files();
        Task<BridgeResult> Browse(string dir);
        Task<BridgeResult> Search(string text);
        Task<BridgeResult> Mine();
        Task<BridgeResult> Show(string path);
        Task<BridgeResult> People();
        Task<BridgeResult> Picture(string path, string sha, string size);
        Task<BridgeResult> Home();
        Task<BridgeResult> Recent();
        Task<BridgeResult> Refs(string path);
        Task<BridgeResult> Resolve(IEnumerable<string> paths);
        Task<BridgeResult> VersionCopy(string path, long num);
        Task<BridgeResult> SwDocs(IEnumerable<SwDocState> docs, int year = 0);
        Task<BridgeResult> CheckOut(string path);
        Task<BridgeResult> CheckIn(string path, string note);
        /// <summary>`discard`: the person said yes to losing the changes in the copy.</summary>
        /// <summary>`check`: only say whether it would be refused (a Helios with api 3).</summary>
        Task<BridgeResult> CancelCheckOut(string path, bool discard, bool check = false);
        Task<BridgeResult> GetLatest(string path);
        Task<BridgeResult> Add(string path);
        /// <summary>The pane is closing: nothing is waited for any more.</summary>
        void Stop();
        /// <summary>It did not close after all.</summary>
        void Start();
    }

    /// <summary>
    /// Client for the Helios desktop app's localhost "bridge" API (see
    /// apps/desktop/src-tauri/src/bridge/). The add-in is a thin client: it asks
    /// the running Helios app about the active document's vault state and drives
    /// check-out, so all auth/vault logic stays in one place.
    ///
    /// Discovery + auth: the running Helios app writes
    /// %LOCALAPPDATA%\Helios\bridge.json = { port, token } on launch. We read it
    /// fresh per call (port + token rotate each Helios launch) and present the
    /// token as a bearer. We never send an Origin header — the bridge rejects any
    /// request that has one, as a CSRF guard.
    /// </summary>
    internal sealed class HeliosBridge : IBridge
    {
        // Three clients, each with connections of its own (.NET gives a host two, and one
        // long check-in with one long look made everything else wait): what is asked all the
        // time, whether Helios is there, and what changes something. The last never uses a
        // connection twice: one that had died unnoticed would make "not sent" look like
        // "sent and lost". The system's proxy is never asked about this computer itself.
        private readonly HttpClient _reads = Client(12), _health = Client(2), _writes = Client(12);

        private static HttpClient Client(int connections)
        {
            var c = new HttpClient(new HttpClientHandler { UseProxy = false, UseCookies = false, AllowAutoRedirect = false, MaxConnectionsPerServer = connections })
            {
                Timeout = System.Threading.Timeout.InfiniteTimeSpan, // each call has its own
            };
            c.DefaultRequestHeaders.ExpectContinue = false;
            return c;
        }

        private static readonly TimeSpan Quick = TimeSpan.FromSeconds(15);
        // A large upload takes as long as it takes. Helios ends it when it must; here it ends
        // when Helios itself has stopped answering (see Send).
        private static readonly TimeSpan Long = TimeSpan.FromHours(5);

        private readonly string _discovery;
        private readonly Func<int, long?> _startedAt;
        private volatile CancellationTokenSource _stop = new CancellationTokenSource();
        private readonly TimeSpan _healthLimit, _look;
        private int _heard;

        internal static string DiscoveryPath => Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Helios", "bridge.json");

        /// <summary>All but the first are for tests.</summary>
        public HeliosBridge(string discovery = null, Func<int, long?> startedAt = null, TimeSpan? healthLimit = null, TimeSpan? look = null)
        {
            _discovery = discovery ?? DiscoveryPath;
            _startedAt = startedAt ?? Processes.StartedAt;
            _healthLimit = healthLimit ?? TimeSpan.FromSeconds(6);
            _look = look ?? TimeSpan.FromSeconds(5);
        }

        public void Stop()
        {
            try { _stop.Cancel(); } catch { /* it has been */ }
        }

        public void Start()
        {
            if (_stop.IsCancellationRequested) _stop = new CancellationTokenSource();
        }

        private struct Discovery { public int Port; public string Token; public int? Pid; public long? Started; }

        private Discovery? ReadDiscovery()
        {
            try
            {
                if (!File.Exists(_discovery)) return null;
                string text;
                // Helios may replace or remove it this moment.
                using (var f = new FileStream(_discovery, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                using (var r = new StreamReader(f, Encoding.UTF8)) text = r.ReadToEnd();
                var d = Json.Parse(text);
                if (d == null || !d.ContainsKey("port") || !d.ContainsKey("token")) return null;
                return new Discovery { Port = Convert.ToInt32(d["port"]), Token = Convert.ToString(d["token"]), Pid = (int?)Json.Long(d, "pid"), Started = Json.Long(d, "started") };
            }
            catch
            {
                return null;
            }
        }

        private static BridgeResult NotRunning(bool sure) => new BridgeResult { Unreachable = true, Gone = sure, Error = "Helios is not running." };

        private enum Lane { Read, Health, Write }

        private Task<BridgeResult> Send(HttpMethod method, string pathAndQuery, string body, TimeSpan limit, Lane lane = Lane.Read) =>
            Send(method, pathAndQuery, body, limit, lane, null);

        private async Task<BridgeResult> Send(HttpMethod method, string pathAndQuery, string body, TimeSpan limit, Lane lane, Discovery? refused)
        {
            try
            {
                // Off SolidWorks's thread: the file is on disk, and a disk can be slow.
                var disc = await Task.Run(() => ReadDiscovery()).ConfigureAwait(false);
                if (disc == null) return NotRunning(true);
                var at = disc.Value;
                // Refused, and it says the same as before: there is nothing else to try.
                if (refused != null && refused.Value.Port == at.Port && refused.Value.Token == at.Token) return Strange();
                if (at.Pid != null)
                {
                    // Looked at first: a connect to nobody takes two seconds, and by now the
                    // port may be somebody's who must not be sent the token.
                    var began = _startedAt(at.Pid.Value);
                    if (began == null || (at.Started != null && began != at.Started)) return NotRunning(true);
                }

                using (var gone = CancellationTokenSource.CreateLinkedTokenSource(_stop.Token))
                using (var req = new HttpRequestMessage(method, "http://127.0.0.1:" + at.Port + pathAndQuery))
                {
                    req.Headers.TryAddWithoutValidation("Authorization", "Bearer " + at.Token);
                    if (lane == Lane.Write) req.Headers.ConnectionClose = true;
                    if (body != null) req.Content = new StringContent(body, Encoding.UTF8, "application/json");
                    BridgeResult r;
                    try
                    {
                        var answer = Answer(lane == Lane.Read ? _reads : lane == Lane.Health ? _health : _writes, req, gone.Token);
                        if (!await InTime(answer, limit, lane == Lane.Write).ConfigureAwait(false))
                        {
                            gone.Cancel();
                            _ = answer.ContinueWith(t => t.Exception, TaskContinuationOptions.OnlyOnFaulted);
                            return new BridgeResult { TimedOut = true, Error = "Helios has not answered yet. It may still be working on it." };
                        }
                        r = await answer.ConfigureAwait(false);
                    }
                    catch (OperationCanceledException)
                    {
                        return new BridgeResult { TimedOut = true, Error = "Helios has not answered yet. It may still be working on it." };
                    }
                    catch (Exception ex)
                    {
                        // Refused: the file outlives a Helios that ended badly. Anything else
                        // came after the request had gone out.
                        if (NeverSent(ex)) return NotRunning(false);
                        return new BridgeResult { Dropped = true, Error = "The line to Helios was cut." };
                    }
                    // The guard's own refusal is plain text; what Helios refuses is JSON. Another
                    // Helios has taken the port or the file: once more by what the file says now.
                    if ((r.HttpStatus == 401 || r.HttpStatus == 403) && !Json.Has(r.Json, "error"))
                        return refused != null ? Strange() : await Send(method, pathAndQuery, body, limit, lane, at).ConfigureAwait(false);
                    if (lane == Lane.Health && r.Ok && Json.Str(r.Json, "service") != "helios-vault-bridge") return Strange();
                    if (r.Ok && r.Json == null) return new BridgeResult { Dropped = true, HttpStatus = r.HttpStatus, Error = "Helios's answer could not be read." };
                    Interlocked.Increment(ref _heard);
                    return r;
                }
            }
            catch (Exception ex)
            {
                return new BridgeResult { Error = ex.Message };
            }
        }

        private static BridgeResult Strange() => new BridgeResult { Stranger = true, Error = "Another Helios, or another program, answers in Helios's place. Restart Helios." };

        private static async Task<BridgeResult> Answer(HttpClient http, HttpRequestMessage req, CancellationToken gone)
        {
            using (var resp = await http.SendAsync(req, gone).ConfigureAwait(false))
            {
                var text = resp.Content != null ? await resp.Content.ReadAsStringAsync().ConfigureAwait(false) : "";
                return Read((int)resp.StatusCode, text);
            }
        }

        /// <summary>
        /// Whether it came. Something that changes a file is waited for while Helios answers
        /// anything at all: what it is at can take long. Counted in looks, not by the clock:
        /// a computer that slept is not a Helios that was silent.
        /// </summary>
        private async Task<bool> InTime(Task answer, TimeSpan limit, bool patient)
        {
            if (!patient) return await Task.WhenAny(answer, Task.Delay(limit, _stop.Token)).ConfigureAwait(false) == answer;
            int silent = 0, heard = _heard;
            var begun = System.Diagnostics.Stopwatch.StartNew();
            while (begun.Elapsed < limit && !_stop.IsCancellationRequested)
            {
                if (await Task.WhenAny(answer, Task.Delay(_look)).ConfigureAwait(false) == answer) return true;
                silent = heard == _heard ? silent + 1 : 0;
                heard = _heard;
                if (silent >= 24) return false;
            }
            return false;
        }

        internal static bool NeverSent(Exception ex)
        {
            for (var e = ex; e != null; e = e.InnerException)
            {
                if (e is System.Net.WebException w)
                    return w.Status == System.Net.WebExceptionStatus.ConnectFailure || w.Status == System.Net.WebExceptionStatus.NameResolutionFailure || w.Status == System.Net.WebExceptionStatus.ProxyNameResolutionFailure;
            }
            return false;
        }

        internal static BridgeResult Read(int status, string text)
        {
            var json = Json.Parse(text);
            var r = new BridgeResult { Ok = status >= 200 && status < 300, HttpStatus = status, Json = json };
            if (!r.Ok)
            {
                r.Code = Json.Str(json, "code");
                r.Error = Json.Str(json, "error") ?? (string.IsNullOrWhiteSpace(text) || text.Length > 300 ? "Helios answered " + status + "." : text);
            }
            return r;
        }

        private static string Enc(string s) => Uri.EscapeDataString(s ?? "");
        private Task<BridgeResult> Get(string q) => Send(HttpMethod.Get, q, null, Quick);
        private Task<BridgeResult> Post(string q, object body, TimeSpan limit) => Send(HttpMethod.Post, q, Json.Write(body), limit, limit == Long ? Lane.Write : Lane.Read);

        public Task<BridgeResult> Health() => Send(HttpMethod.Get, "/health", null, _healthLimit, Lane.Health);
        public Task<BridgeResult> Status(string path) => Get("/status?path=" + Enc(path));
        public Task<BridgeResult> Versions(string path) => Get("/versions?path=" + Enc(path));
        public Task<BridgeResult> Files() => Send(HttpMethod.Get, "/files", null, TimeSpan.FromSeconds(60));
        public Task<BridgeResult> Browse(string dir) => Get("/browse?dir=" + Enc(dir));
        public Task<BridgeResult> Search(string text) => Get("/search?q=" + Enc(text));
        public Task<BridgeResult> Mine() => Get("/mine");
        public Task<BridgeResult> Show(string path) => Post("/show", new { path }, Quick);
        public Task<BridgeResult> StatusBatch(IEnumerable<string> paths) => Post("/status-batch", new { paths = paths.ToArray() }, Quick);
        // Helios reads these files from disk the first time.
        public Task<BridgeResult> Local(IEnumerable<string> paths) => Post("/local", new { paths = paths.ToArray() }, TimeSpan.FromMinutes(2));

        /// <summary>Tell Helios which documents SOLIDWORKS holds with unsaved
        /// changes, including assemblies it loaded behind the open part. The reply
        /// lists those the user has not checked out.</summary>
        public Task<BridgeResult> SwDocs(IEnumerable<SwDocState> docs, int year = 0) =>
            Post("/sw-docs", new { docs = docs.Select(d => new { path = d.Path, dirty = d.Dirty, readOnly = d.ReadOnly, visible = d.Visible }).ToArray(), year = year > 0 ? year : (int?)null }, Quick);

        public Task<BridgeResult> CheckOut(string path) => Post("/checkout", new { path }, Long);
        public Task<BridgeResult> CheckIn(string path, string note) =>
            Post("/checkin", new { path, comment = string.IsNullOrWhiteSpace(note) ? null : note.Trim() }, Long);
        // Without `check` when it is not meant: an older Helios would not know the word.
        public Task<BridgeResult> CancelCheckOut(string path, bool discard, bool check = false) =>
            check ? Post("/cancel-checkout", new { path, discard, check }, Quick) : Post("/cancel-checkout", new { path, discard }, Long);
        public Task<BridgeResult> People() => Get("/people");
        public Task<BridgeResult> Picture(string path, string sha, string size) => Send(HttpMethod.Get, "/picture?path=" + Enc(path) + (sha != null ? "&sha=" + Enc(sha) : "") + "&size=" + size, null, TimeSpan.FromSeconds(60));
        public Task<BridgeResult> Home() => Get("/home");
        public Task<BridgeResult> Recent() => Get("/recent");
        public Task<BridgeResult> Resolve(IEnumerable<string> paths) => Post("/resolve", new { paths = paths.ToArray() }, Quick);
        public Task<BridgeResult> Refs(string path) => Get("/refs?path=" + Enc(path));
        public Task<BridgeResult> VersionCopy(string path, long num) => Post("/version-copy", new { path, versionNum = num }, Long);
        public Task<BridgeResult> GetLatest(string path) => Post("/get-latest", new { path }, Long);
        public Task<BridgeResult> Add(string path) => Post("/add", new { path }, Long);
    }

    /// <summary>When a running process began, as Helios writes it (a Windows file time). Null: there is none.</summary>
    internal static class Processes
    {
        [System.Runtime.InteropServices.DllImport("kernel32.dll")] private static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
        [System.Runtime.InteropServices.DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr h);
        [System.Runtime.InteropServices.DllImport("kernel32.dll")] private static extern bool GetProcessTimes(IntPtr h, out long created, out long exited, out long kernel, out long user);
        [System.Runtime.InteropServices.DllImport("kernel32.dll")] private static extern bool GetExitCodeProcess(IntPtr h, out uint code);

        public static long? StartedAt(int pid)
        {
            const uint QueryLimited = 0x1000, StillActive = 259;
            var h = OpenProcess(QueryLimited, false, pid);
            if (h == IntPtr.Zero) return null;
            try { return GetProcessTimes(h, out var created, out _, out _, out _) && GetExitCodeProcess(h, out var code) && code == StillActive ? created : (long?)null; }
            finally { CloseHandle(h); }
        }
    }
}

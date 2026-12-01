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
        /// <summary>Helios is not running, or not reachable.</summary>
        public bool Unreachable;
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
        Task<BridgeResult> SwDocs(IEnumerable<SwDocState> docs);
        Task<BridgeResult> CheckOut(string path);
        Task<BridgeResult> CheckIn(string path, string note);
        /// <summary>`discard`: the person said yes to losing the changes in the copy.</summary>
        /// <summary>`check`: only say whether it would be refused (a Helios with api 3).</summary>
        Task<BridgeResult> CancelCheckOut(string path, bool discard, bool check = false);
        Task<BridgeResult> GetLatest(string path);
        Task<BridgeResult> Add(string path);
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
        // One client for the process; the auth header is set per request, since the
        // token changes when Helios restarts. No limit of its own: each call has one.
        private static readonly HttpClient Http = new HttpClient { Timeout = System.Threading.Timeout.InfiniteTimeSpan };

        private static readonly TimeSpan Quick = TimeSpan.FromSeconds(15);
        // A check-in uploads and Helios itself gives up after a few minutes, with a reason.
        private static readonly TimeSpan Long = TimeSpan.FromMinutes(10);

        private static string DiscoveryPath => Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Helios", "bridge.json");

        private struct Discovery { public int Port; public string Token; }

        private static Discovery? ReadDiscovery()
        {
            try
            {
                if (!File.Exists(DiscoveryPath)) return null;
                var d = Json.Parse(File.ReadAllText(DiscoveryPath));
                if (d == null || !d.ContainsKey("port") || !d.ContainsKey("token")) return null;
                return new Discovery
                {
                    Port = Convert.ToInt32(d["port"]),
                    Token = Convert.ToString(d["token"]),
                };
            }
            catch
            {
                return null;
            }
        }

        private static async Task<BridgeResult> Send(HttpMethod method, string pathAndQuery, string body, TimeSpan limit)
        {
            try
            {
                // Off SolidWorks's thread: the file is on disk, and a disk can be slow.
                var disc = await Task.Run(ReadDiscovery).ConfigureAwait(false);
                if (disc == null) return new BridgeResult { Unreachable = true, Error = "Helios is not running." };

                using (var gone = new CancellationTokenSource(limit))
                using (var req = new HttpRequestMessage(method, "http://127.0.0.1:" + disc.Value.Port + pathAndQuery))
                {
                    req.Headers.TryAddWithoutValidation("Authorization", "Bearer " + disc.Value.Token);
                    if (body != null) req.Content = new StringContent(body, Encoding.UTF8, "application/json");
                    try
                    {
                        using (var resp = await Http.SendAsync(req, gone.Token).ConfigureAwait(false))
                        {
                            var text = resp.Content != null ? await resp.Content.ReadAsStringAsync().ConfigureAwait(false) : "";
                            return Read((int)resp.StatusCode, text);
                        }
                    }
                    catch (OperationCanceledException)
                    {
                        return new BridgeResult { TimedOut = true, Error = "Helios has not answered yet. It may still be working on it." };
                    }
                    catch
                    {
                        // Refused: the discovery file outlives Helios.
                        return new BridgeResult { Unreachable = true, Error = "Helios is not running." };
                    }
                }
            }
            catch (Exception ex)
            {
                return new BridgeResult { Error = ex.Message };
            }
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
        private static Task<BridgeResult> Get(string q) => Send(HttpMethod.Get, q, null, Quick);
        private static Task<BridgeResult> Post(string q, object body, TimeSpan limit) => Send(HttpMethod.Post, q, Json.Write(body), limit);

        public Task<BridgeResult> Health() => Get("/health");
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
        public Task<BridgeResult> SwDocs(IEnumerable<SwDocState> docs) =>
            Post("/sw-docs", new { docs = docs.Select(d => new { path = d.Path, dirty = d.Dirty, readOnly = d.ReadOnly, visible = d.Visible }).ToArray() }, Quick);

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
}

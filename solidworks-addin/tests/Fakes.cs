using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;

namespace HeliosVault.Tests
{
    /// <summary>A file as the fake Helios knows it.</summary>
    internal sealed class F
    {
        public string Path, Folder = "", Here, Holder;
        public int Latest = 1, Local;
        public int? Year;
        public bool Out, Mine, LeftOut;
        /// <summary>Another number: other bytes on the disk.</summary>
        public int Bytes = 1;
        public DateTime? Since;
        public List<object> Versions = new List<object>();
        public string Name => VaultItem.FileName(Path);
        public object Lock => Out ? new { userId = "u", byMe = Mine, name = Holder, since = Since?.ToUniversalTime().ToString("o") } : null;
    }

    /// <summary>Helios, without Helios. Answers are real JSON text, read the way the real client reads it.</summary>
    internal sealed class FakeBridge : IBridge
    {
        public bool Running = true, SignedIn = true;
        public int Api = 3;
        public bool? ServerOk = true;
        public object Sync = null;
        public bool UpdatesKnown = true;
        public string AutoSyncOf = "on";
        /// <summary>Pictures by file name.</summary>
        public Func<string, byte[]> Pictures = null;
        public string Theme = "light";
        public readonly List<F> All = new List<F>();
        public readonly List<string> Calls = new List<string>();
        /// <summary>The next answer to a write, instead of doing it.</summary>
        public readonly Dictionary<string, Func<string, BridgeResult>> Next = new Dictionary<string, Func<string, BridgeResult>>();
        public readonly List<object> Unsaved = new List<object>();
        public Task Hold = Task.CompletedTask;
        /// <summary>Only these calls wait.</summary>
        public readonly Dictionary<string, Task> HoldOn = new Dictionary<string, Task>();
        /// <summary>Helios is there and its process is not: certain, not only refused.</summary>
        public bool Gone, Strange, Silent;
        public bool? ListThere;
        public bool NoFolder, RanOut;
        public string UserId = "u-sam", UserName = "Sam Reed";
        public int Pid = 7;
        public long? UiAge, LocksAge;
        public readonly List<object> Working = new List<object>();
        /// <summary>The folder of a vault Helios could not read.</summary>
        public string Unread;
        private bool Not(string p) => Unread != null && (p ?? "").StartsWith(Unread, StringComparison.OrdinalIgnoreCase);
        public bool Stopped;
        public void Stop() => Stopped = true;
        public void Start() => Stopped = false;

        public F Find(string path) => All.FirstOrDefault(f => string.Equals(f.Path.Replace('\\', '/'), (path ?? "").Replace('\\', '/'), StringComparison.OrdinalIgnoreCase));

        public static BridgeResult Ok(object o) => HeliosBridge.Read(200, Json.Write(o));
        public static BridgeResult Bad(int status, string error, string code = null) => HeliosBridge.Read(status, Json.Write(new { error, code }));

        private async Task<BridgeResult> Say(string call, string path, Func<BridgeResult> answer)
        {
            Calls.Add(path == null ? call : call + " " + VaultItem.FileName(path));
            await Hold;
            if (HoldOn.TryGetValue(call.Split(' ')[0], out var h)) await h;
            if (Silent) return new BridgeResult { TimedOut = true, Error = "Helios has not answered yet." };
            if (Strange) return new BridgeResult { Stranger = true, Error = "Another Helios, or another program, answers in Helios's place. Restart Helios." };
            if (Gone) return new BridgeResult { Unreachable = true, Gone = true, Error = "Helios is not running." };
            if (!Running) return new BridgeResult { Unreachable = true, Error = "Helios is not running." };
            if (Next.TryGetValue(call.Split(' ')[0], out var n)) { var r = n(path); if (r != null) return r; }
            return answer();
        }

        private object Item(F f) => new { path = f.Path, name = f.Name, folder = f.Folder, vault = "CAR1", fileId = f.Path, tracked = true, leftOut = f.LeftOut, checkedOut = f.Out, checkedOutByMe = f.Out && f.Mine, @lock = f.Lock };

        private Task<BridgeResult> New(string call, string path, Func<BridgeResult> answer) =>
            Say(call, path, Api < 2 ? (Func<BridgeResult>)(() => HeliosBridge.Read(404, "")) : answer);

        public Task<BridgeResult> Health() => Say("health", null, () => Ok(Api < 2
            ? (object)new { ok = true, hasSession = SignedIn, user = new { displayName = "Sam Reed" }, vaultRoot = "C:/Helios", files = All.Count }
            : new
            {
                ok = true, hasSession = SignedIn, user = SignedIn ? new { displayName = UserName, userId = UserId } : null, vaultRoot = NoFolder || ListThere == false ? null : "C:/Helios", files = All.Count, api = Api, theme = Theme,
                serverOk = ServerOk, sync = Sync, pid = Pid, ready = ListThere ?? true, noFolder = NoFolder, uiAgeMs = UiAge, locksAgeMs = LocksAge, signInRanOut = RanOut, working = Working.ToArray(),
            }));

        public Task<BridgeResult> Status(string path) => Say("status", path, () =>
        {
            var f = Find(path);
            if (f == null && Not(path)) return Bad(503, "Helios has not read this vault yet.", "vault_not_read");
            if (f == null) return Ok(new { tracked = false, path });
            return Ok(new
            {
                tracked = true, path, name = f.Name, checkedOut = f.Out, checkedOutByMe = f.Out && f.Mine, @lock = f.Lock,
                here = Api < 2 ? null : f.Here, localVersion = Api < 2 ? (int?)null : f.Local == 0 ? (int?)null : f.Local,
                autoSync = Api < 3 || AutoSyncOf == null ? (bool?)null : AutoSyncOf == "on", leftOut = f.LeftOut,
                latest = new { versionNum = f.Latest, sha256 = "abc", author = "Ann Lee", size = 4400000 },
            });
        });

        public Task<BridgeResult> StatusBatch(IEnumerable<string> paths) => Say("status-batch", null, () =>
            Ok(new { items = paths.Select(p => { var f = Find(p); return f == null ? Not(p) ? new { path = p, unread = true } : (object)new { path = p, tracked = false } : new { path = p, tracked = true, name = f.Name, checkedOut = f.Out, checkedOutByMe = f.Out && f.Mine, @lock = f.Lock }; }).ToArray() }));

        public Task<BridgeResult> Local(IEnumerable<string> paths) => New("local", null, () =>
            Ok(new { items = paths.Select(Find).Where(f => f != null).Select(f => new { path = f.Path, here = f.Here, localVersion = f.Local == 0 ? (int?)null : f.Local, latestNum = f.Latest, savedIn = f.Year }).ToArray() }));

        public Task<BridgeResult> Versions(string path) => Say("versions", path, () => Ok(new { versions = Find(path)?.Versions ?? new List<object>() }));
        public Task<BridgeResult> Files() => Say("files", null, () => Ok(new { vaultRoot = "C:/Helios", files = All.Select(f => new { path = f.Path, name = f.Name, vault = "CAR1", checkedOut = f.Out, checkedOutByMe = f.Out && f.Mine }).ToArray() }));

        public Task<BridgeResult> Browse(string dir) => New("browse", null, () =>
        {
            var under = All.Where(f => dir == "" || f.Folder == dir || f.Folder.StartsWith(dir + "/")).ToList();
            return Ok(new
            {
                vaultRoot = "C:/Helios", dir,
                folders = under.Where(f => f.Folder != dir).GroupBy(f => (dir == "" ? f.Folder : f.Folder.Substring(dir.Length + 1)).Split('/')[0])
                    .Select(g => new { name = g.Key, files = g.Count(), mine = g.Count(f => f.Out && f.Mine), others = g.Count(f => f.Out && !f.Mine), leftOut = g.All(f => f.LeftOut) }).ToArray(),
                files = under.Where(f => f.Folder == dir).Select(Item).ToArray(),
            });
        });

        public Task<BridgeResult> Search(string text) => New("search", null, () =>
        {
            var hits = All.Where(f => text.ToLowerInvariant().Split(' ').All(w => (f.Name + " " + f.Folder).ToLowerInvariant().Contains(w))).ToList();
            return Ok(new { total = hits.Count, items = hits.Select(Item).ToArray() });
        });

        public Task<BridgeResult> Mine() => New("mine", null, () => Ok(new { items = All.Where(f => f.Out && f.Mine).Select(Item).ToArray() }));
        public Task<BridgeResult> Show(string path) => New("show", path, () => Ok(new { ok = true }));
        public int Told;
        public Task<BridgeResult> SwDocs(IEnumerable<SwDocState> docs, int year = 0)
        {
            Told = year;
            return SwDocs1();
        }
        private Task<BridgeResult> SwDocs1() => Say("sw-docs", null, () => Ok(new { items = Unsaved.ToArray() }));

        public Task<BridgeResult> CheckOut(string path) => Say("checkout", path, () =>
        {
            var f = Find(path);
            f.Out = f.Mine = true;
            f.Since = new DateTime(2026, 12, 1, 9, 0, 0);
            bool fetched = f.Here == "behind";
            if (fetched) { f.Here = "current"; f.Local = f.Latest; f.Bytes++; }
            return Ok(new { ok = true, fetched });
        });

        public Task<BridgeResult> CheckIn(string path, string note) => Say("checkin [" + note + "]", path, () =>
        {
            var f = Find(path);
            f.Out = f.Mine = false;
            f.Here = "current";
            f.Local = ++f.Latest;
            return Ok(new { ok = true, result = new { ok = true, versionNum = f.Latest } });
        });

        private Task<BridgeResult> New3(string call, string path, Func<BridgeResult> answer) =>
            Say(call, path, Api < 3 ? (Func<BridgeResult>)(() => HeliosBridge.Read(404, "")) : answer);

        public Task<BridgeResult> People() => New3("people", null, () => Ok(new { faces = new Dictionary<string, string> { { "Ann Lee", "#735A97" }, { "Sam Reed", "#3F6A8C" }, { "Dan Ortiz", "#2F747C" }, { "Priya Shah", "#8B4770" } } }));
        public Task<BridgeResult> Picture(string path, string sha, string size) => New3("picture", path, () =>
        {
            var b = Pictures?.Invoke(VaultItem.FileName(path));
            return b == null ? Ok(new { status = "none" }) : Ok(new { status = "ready", preview = new { url = "data:image/png;base64," + Convert.ToBase64String(b), width = 100, height = 80, kind = "cutout", luma = 128 } });
        });
        public Task<BridgeResult> Home() => New3("home", null, () => Ok(new { known = UpdatesKnown, updatesFor = "CAR1", updates = All.Where(f => f.Here == "behind").Select(Item).ToArray() }));
        public readonly List<object> Team = new List<object>();
        public Task<BridgeResult> Recent() => New3("recent", null, () => Ok(new { items = Team.ToArray() }));
        public readonly Dictionary<string, object> RefsOf = new Dictionary<string, object>();
        public Task<BridgeResult> Refs(string path) => New3("refs", path, () => Ok(RefsOf.TryGetValue(VaultItem.FileName(path), out var r) ? r : new { usedIn = new object[0], uses = new object[0], lost = new string[0], related = new object[0] }));
        /// <summary>What a lost path meant: the path of a vault file, "name:" before it, "many", or nothing.</summary>
        public readonly Dictionary<string, string> Meant = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public Task<BridgeResult> Resolve(IEnumerable<string> paths) => New3("resolve", null, () => Ok(new
        {
            items = paths.Select(p =>
            {
                if (!Meant.TryGetValue(p, out var m)) return (object)new { path = p, match = "none" };
                if (m == "many") return new { path = p, match = "many", count = 2 };
                bool name = m.StartsWith("name:");
                return new { path = p, match = name ? "name" : "place", file = Item(Find(name ? m.Substring(5) : m)) };
            }).ToArray(),
        }));
        public object ItemOf(string path) => Item(Find(path));
        public Task<BridgeResult> VersionCopy(string path, long num) => New3("version-copy v" + num, path, () => Ok(new { ok = true, path = "C:/Temp/Helios versions/abc/" + VaultItem.FileName(path).Replace(".", " (v" + num + ").") }));

        public Task<BridgeResult> CancelCheckOut(string path, bool discard, bool check = false) => Say("cancel " + discard + (check ? " check" : ""), path, () =>
        {
            var f = Find(path);
            if (check) return Ok(new { ok = true, @checked = true });
            if (f.Here == "edited" && !discard) return Bad(409, "changes", "local_changes");
            if (f.Here == "edited") f.Bytes++;
            f.Out = f.Mine = false;
            f.Here = "current";
            return Ok(new { ok = true });
        });

        public Task<BridgeResult> GetLatest(string path) => Say("get", path, () =>
        {
            var f = Find(path);
            if (f.Here != "current") f.Bytes++;
            f.Here = "current";
            f.Local = f.Latest;
            return Ok(new { ok = true });
        });

        public Task<BridgeResult> Add(string path) => Say("add", path, () => { All.Add(new F { Path = path, Out = true, Mine = true, Here = "current", Local = 1 }); return Ok(new { ok = true }); });
    }

    /// <summary>SolidWorks, without SolidWorks. Writes down everything that was done to a document.</summary>
    internal sealed class FakeSw : ISwHost
    {
        public DocInfo Front;
        public List<PartInfo> Components;
        public readonly HashSet<string> OpenDocs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        public readonly HashSet<string> Dirty = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        public readonly List<string> Did = new List<string>();
        public bool SaveWorks = true, ReloadWorks = true;
        public bool? DarkUi = false;
        public bool HeliosThere = true;
        /// <summary>Runs when the file is let go of: what somebody does meanwhile.</summary>
        public Action Meanwhile;

        /// <summary>The bytes on disk, by Helios's file. With it, what SolidWorks shows is compared with them.</summary>
        public Func<string, F> Disk;
        private readonly Dictionary<string, int> _shows = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        /// <summary>What would have lost somebody's work: an older model that can be saved over newer bytes, or was.</summary>
        public readonly List<string> Unsafe = new List<string>();
        private bool Older(string path) => Disk?.Invoke(path) is F f && _shows.TryGetValue(path, out var b) && b != f.Bytes;
        public void Shut(string path) { OpenDocs.Remove(path); Dirty.Remove(path); _shows.Remove(path); if (Front?.Path == path) Front = null; }

        public FakeSw Bring(string path, bool dirty = false)
        {
            if (!OpenDocs.Contains(path) && Disk?.Invoke(path) is F f) _shows[path] = f.Bytes;
            Front = new DocInfo { Path = path, Title = VaultItem.FileName(path), Dirty = dirty, IsAssembly = path.EndsWith(".SLDASM", StringComparison.OrdinalIgnoreCase), Virtual = VaultItem.FileName(path).Contains("^") };
            OpenDocs.Add(path);
            if (dirty) Dirty.Add(path);
            return this;
        }

        private void Log(string what, string path) => Did.Add(what + " " + VaultItem.FileName(path));
        /// <summary>How often anything at all was asked of it.</summary>
        public int Asked;
        public DocInfo Active() => Asked++ < 0 ? null : Front == null ? null : new DocInfo { Path = Front.Path, Title = Front.Title, Dirty = Front.Path != null && Dirty.Contains(Front.Path), IsAssembly = Front.IsAssembly, Virtual = Front.Virtual };
        public List<PartInfo> Parts() { PartsCalls++; return Components; }
        public List<SwDocState> Unsaved(bool all = false) => Asked++ < 0 ? null : Dirty.Select(p => new SwDocState { Path = p, Dirty = true }).ToList();
        public bool IsOpen(string path) => Asked++ >= 0 && OpenDocs.Contains(path);
        public bool? IsDirty(string path) => Dirty.Contains(path);
        public bool Save(string path)
        {
            if (!Dirty.Contains(path)) return true;
            Log("save", path);
            InCall?.Invoke();
            if (Older(path)) Unsafe.Add("saved an older " + VaultItem.FileName(path) + " over the newest");
            if (SaveWorks) Dirty.Remove(path);
            return SaveWorks;
        }
        public void SetWritable(string path, bool writable)
        {
            Log(writable ? "writable" : "readonly", path);
            if (writable && Older(path)) Unsafe.Add("an older " + VaultItem.FileName(path) + " can be saved over the newest");
        }
        public bool ReleaseFile(string path) { Log("release", path); Meanwhile?.Invoke(); return true; }
        public bool Reload(string path, bool readOnly, bool discard)
        {
            if (!discard && Dirty.Contains(path)) { Log("reload-refused", path); return false; }
            Log("reload" + (readOnly ? " ro" : " rw") + (discard ? " discard" : ""), path);
            if (discard) Dirty.Remove(path);
            if (!discard && !path.EndsWith(".SLDPRT", StringComparison.OrdinalIgnoreCase) && Dirty.Any(d => !string.Equals(d, path, StringComparison.OrdinalIgnoreCase)))
                Unsafe.Add("read " + VaultItem.FileName(path) + " again over unsaved " + string.Join(", ", Dirty.Select(VaultItem.FileName)));
            if (ReloadWorks && Disk?.Invoke(path) is F f) _shows[path] = f.Bytes;
            return ReloadWorks;
        }
        string ISwHost.Open(string path) { Log("open", path); return null; }
        public string Insert(string path) { Log("insert", path); return null; }
        public bool? IsDark() => DarkUi;
        public void ShowInExplorer(string path) => Log("explorer", path);
        public void Copy(string text) => Did.Add("copy " + text);
        public List<string> RecentDocs = new List<string>();
        public List<KeyValuePair<string, string>> Written = new List<KeyValuePair<string, string>>();
        public List<ExportKind> Kinds = new List<ExportKind>();
        public string Folder, ExportFails;
        public readonly HashSet<string> OnDisk = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        public List<string> Recent() => RecentDocs;
        public byte[] Preview(string path) => null;
        public List<KeyValuePair<string, string>> Facts() => Written;
        public string Mass() { Did.Add("mass"); return "412.6 g"; }
        public List<ExportKind> Exports() => Kinds;
        public string Export(ExportKind kind, string to) { Did.Add("export " + to); return ExportFails; }
        public string PickFolder(string title, string from) => Folder;
        public bool FileExists(string path) => OnDisk.Contains((path ?? "").Replace('/', '\\')) || OnDisk.Contains((path ?? "").Replace('\\', '/'));
        /// <summary>What happens in the middle of a call: timers, which SolidWorks lets through.</summary>
        public Action InCall;
        public bool CalmNow = true;
        /// <summary>It says when it rests, and has not.</summary>
        public TaskCompletionSource<bool> Resting;
        public bool Calm => CalmNow;
        public bool RestedNow => CalmNow && Resting == null;
        public Task Idle() => Resting?.Task ?? Task.CompletedTask;
        public bool Cut;
        public bool PartsCut => Cut;
        public int SwYear = 2025;
        public string ModeNow;
        public int Year() => SwYear;
        public string Mode() => ModeNow;
        public int PartsCalls;
        public bool CanStartHelios => HeliosThere;
        public void StartHelios() => Did.Add("start");
    }
}

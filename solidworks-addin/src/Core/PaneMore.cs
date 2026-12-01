using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;

namespace HeliosVault
{
    /// <summary>A part's picture, as bytes: what draws it is not this code's business.</summary>
    internal sealed class Pic
    {
        public byte[] Bytes;
        /// <summary>cutout, sheet or plain, as Helios has them.</summary>
        public string Kind = "plain";
        public int Luma = 128;
    }

    internal sealed class RefList
    {
        public List<VaultItem> UsedIn = new List<VaultItem>(), Uses = new List<VaultItem>(), Related = new List<VaultItem>();
        /// <summary>Names it refers to that no vault file has.</summary>
        public List<string> Lost = new List<string>();
    }

    /// <summary>A check-in by somebody.</summary>
    internal sealed class CheckInItem
    {
        public VaultItem Item;
        public long Num;
        public string Author, Note;
        public DateTime? At;
    }

    /// <summary>Progress of Helios's own sync.</summary>
    internal sealed class SyncNow { public int Done, Total; }

    /// <summary>What the pane knows beyond the file itself: the line to Helios, pictures,
    /// people, the page with nothing open, references, what is watched.</summary>
    internal sealed partial class PaneController
    {
        // -- the line to Helios ---------------------------------------------------

        /// <summary>When Helios last answered anything.</summary>
        public DateTime? Answered { get; private set; }
        public bool? ServerOk { get; private set; }
        public SyncNow Sync { get; private set; }
        private void Heard(BridgeResult r)
        {
            if (r != null && !r.Unreachable && !r.TimedOut && !r.Dropped && !r.Stranger && r.HttpStatus > 0) Answered = Now;
        }

        public Verdict Verdict => Doc == null ? null
            : File != null && Live && StillUnsure(File) != null ? new Verdict { Kind = VerdictKind.Unknown, Title = "Not known yet", Sub = StillUnsure(File), Checks = { new Check(Mark.Dash, "Newest version here"), new Check(Mark.Dash, "Checked in"), new Check(Mark.Dash, "Who has it") } }
            : File != null && Live && Busy == null && _owed.Contains(Key(File.Path)) ? new Verdict
            {
                Kind = VerdictKind.Loose, Title = "SolidWorks shows an older one", Sub = "A newer one is on disk, and SolidWorks still shows the older one. Close it without saving and open it again.",
                Checks = { new Check(Mark.Yes, "In the vault"), new Check(Mark.Warn, "SolidWorks shows an older version"), File.Dirty ? new Check(Mark.Warn, "Unsaved changes in SolidWorks, made on the older one") : new Check(Mark.Yes, "Saved in SolidWorks") },
            }
            : !FileFresh && Live ? HeliosVault.Verdict.Of(File, Latest, InRoot, Link.Stale, FileAt, null, false, Now)
            : HeliosVault.Verdict.Of(File, Latest, InRoot, Link, Answered, Busy, Asking, Now);

        /// <summary>Being edited with nobody's name on it.</summary>
        public bool EditingUnclaimed => File != null && File.Tracked && !File.Virtual && File.Dirty && File.Who == Who.Nobody && Link == Link.On
            && (File.Here == Here.Current || File.Here == Here.Unknown);

        // -- people ----------------------------------------------------------------

        private readonly Dictionary<string, string> _faces = new Dictionary<string, string>();
        private DateTime _facesAt = DateTime.MinValue;
        private static readonly string[] Fills = { "#8A4B3C", "#3F6A8C", "#3E7358", "#735A97", "#8A6420", "#2F747C", "#8B4770", "#5E6F36", "#505C93", "#7A5360" };

        /// <summary>The colour of somebody's face, as Helios has it; else from their name, as Helios would.</summary>
        public string FaceOf(string name)
        {
            if (name != null && _faces.TryGetValue(name, out var c)) return c;
            unchecked
            {
                uint x = 2166136261;
                foreach (var ch in name ?? "") x = (x ^ ch) * 16777619;
                x ^= x >> 15;
                x *= 2246822519;
                x ^= x >> 13;
                return Fills[x % (uint)Fills.Length];
            }
        }

        private async Task LookPeople()
        {
            if (Api < 3 || Conn != Conn.On || Now - _facesAt < TimeSpan.FromMinutes(5)) return;
            _facesAt = Now;
            var r = await _b.People();
            var f = Json.Obj(r.Json, "faces");
            if (!r.Ok || f == null) { _facesAt = Now - TimeSpan.FromMinutes(4); return; }
            _faces.Clear();
            foreach (var kv in f)
                if (kv.Value is string s && System.Text.RegularExpressions.Regex.IsMatch(s, "^#[0-9A-Fa-f]{6}$")) _faces[kv.Key] = s;
        }

        // -- pictures ---------------------------------------------------------------

        private sealed class PicSlot { public Pic Pic; public bool Done; public DateTime At; }
        private readonly Dictionary<string, PicSlot> _pics = new Dictionary<string, PicSlot>();
        private readonly LinkedList<(string Key, VaultItem Item, bool Large, string Sha)> _picQueue = new LinkedList<(string, VaultItem, bool, string)>();
        private int _picRuns;
        /// <summary>Some picture came: what shows one looks again.</summary>
        public event Action PictureCame;

        /// <summary>Its picture, or null: not known yet (then it is asked for) or there is none.</summary>
        public Pic Picture(VaultItem i, bool large = false, string sha = null)
        {
            if (i?.Path == null || i.Virtual || !Draws(i.Path)) return null;
            // Another version here is another picture.
            var key = Key(i.Path) + "|" + (large ? "f" : "t") + "|" + (sha ?? i.Here + "." + i.LocalVersion + "." + i.LatestNum);
            if (_pics.TryGetValue(key, out var s))
            {
                // One that could not be read may be readable now.
                if (!s.Done || s.Pic != null || Now - s.At < TimeSpan.FromMinutes(1)) return s.Pic;
            }
            if (_pics.Count > 400) _pics.Clear();
            _pics[key] = new PicSlot { At = Now };
            // Asked for last is looked at now.
            _picQueue.AddFirst((key, i, large, sha));
            while (_picQueue.Count > 120) { _pics.Remove(_picQueue.Last.Value.Key); _picQueue.RemoveLast(); }
            _ = Run(PumpPictures);
            return null;
        }

        private static bool Draws(string path)
        {
            var p = path.ToLowerInvariant();
            return p.EndsWith(".sldprt") || p.EndsWith(".sldasm") || p.EndsWith(".slddrw");
        }

        private async Task PumpPictures()
        {
            if (_picRuns >= 2) return; // the two under way take the rest
            _picRuns++;
            try
            {
                while (_picQueue.Count > 0)
                {
                    var (key, item, large, sha) = _picQueue.First.Value;
                    _picQueue.RemoveFirst();
                    Pic pic = null;
                    if (Api >= 3 && Conn == Conn.On && (item.Tracked || sha != null))
                    {
                        var r = await _b.Picture(item.Path, sha, large ? "full" : "thumb");
                        pic = PicOf(r);
                    }
                    // Not from Helios: what SolidWorks itself shows for the one in front.
                    if (pic == null && sha == null && large && Doc != null && Same(Doc.Path, item.Path) && await Rest(1500))
                    {
                        var b = _sw.Preview(item.Path);
                        if (b != null) pic = new Pic { Bytes = b, Kind = "plain" };
                    }
                    _pics[key] = new PicSlot { Pic = pic, Done = true, At = Now };
                    if (pic != null && Dragging) PicturesAfter = true;
                    else if (pic != null) try { PictureCame?.Invoke(); } catch { /* drawn with the next change */ }
                }
            }
            finally { _picRuns--; }
        }

        internal static Pic PicOf(BridgeResult r)
        {
            var p = Json.Obj(r?.Json, "preview");
            var url = Json.Str(p, "url");
            const string head = "data:image/png;base64,";
            if (r == null || !r.Ok || url == null || !url.StartsWith(head, StringComparison.Ordinal)) return null;
            try { return new Pic { Bytes = Convert.FromBase64String(url.Substring(head.Length)), Kind = Json.Str(p, "kind") ?? "plain", Luma = (int)(Json.Long(p, "luma") ?? 128) }; }
            catch { return null; }
        }

        // -- nothing open ------------------------------------------------------------

        /// <summary>Null: Helios has not said (no Vault is open there, or it is an older one).</summary>
        public List<VaultItem> Updates { get; private set; }
        public string UpdatesFor { get; private set; }
        public List<VaultItem> Recents { get; private set; }
        /// <summary>The vaults, as the folders they are.</summary>
        public List<FolderItem> Roots { get; private set; }
        public List<CheckInItem> TeamCheckIns { get; private set; }
        private DateTime _homeAt = DateTime.MinValue;

        /// <summary>The page with nothing open is on show.</summary>
        public bool AtHome => Tab == Tab.File && Doc == null && Conn != Conn.Off && Conn != Conn.SignedOut;

        private async Task LookHome(bool now)
        {
            if (Conn != Conn.On || (!now && Now - _homeAt < TimeSpan.FromSeconds(15))) return;
            _homeAt = Now;
            await LookRecents();
            Draw();
            await LookYours();
            Draw();
            await LookTeam();
            if (Api >= 3)
            {
                var h = await _b.Home();
                if (h.Ok)
                {
                    UpdatesFor = Json.Str(h.Json, "updatesFor");
                    Updates = Json.Bool(h.Json, "known") ? Json.List(h.Json, "updates").Select(VaultItem.From).ToList() : null;
                    foreach (var u in Updates ?? new List<VaultItem>()) u.Here = Here.Behind;
                    if (Updates != null && Updates.Count > 0)
                    {
                        var some = Updates.Take(6).ToList();
                        var l = await _b.Local(some.Select(u => u.Path));
                        if (l.Ok) ReadLocal(some, l);
                        // Got meanwhile.
                        Updates.RemoveAll(u => u.Here != Here.Behind);
                    }
                }
                var top = await _b.Browse("");
                if (top.Ok) Roots = FoldersOf(top, "");
            }
            Draw();
        }

        /// <summary>A whole path. SolidWorks's list has the bare name of each file after its path, and that is no file.</summary>
        private static bool Whole(string p)
        {
            p = (p ?? "").Replace('/', '\\');
            return p.Length > 3 && (p.StartsWith("\\\\", StringComparison.Ordinal) || (p[1] == ':' && p[2] == '\\'));
        }

        private async Task LookRecents()
        {
            var paths = _sw.Recent();
            if (paths == null) return;
            var list = paths.Where(Whole).Distinct(StringComparer.OrdinalIgnoreCase).Take(8).Select(p => new VaultItem { Path = p, Name = VaultItem.FileName(p) }).ToList();
            if (list.Count > 0)
            {
                var r = await _b.StatusBatch(list.Select(p => p.Path));
                if (!r.Ok) return;
                var by = ByPath(r);
                foreach (var p in list) if (by.TryGetValue(Key(p.Path), out var d)) p.ReadState(d);
                if (Api >= 2)
                {
                    var l = await _b.Local(list.Where(p => p.Tracked).Select(p => p.Path));
                    if (l.Ok) ReadLocal(list, l);
                }
            }
            foreach (var p in list) p.Outside = !p.Tracked && !p.Unread && !UnderRoot(p.Path);
            Recents = list;
        }

        private DateTime _teamAt = DateTime.MinValue;
        private async Task LookTeam()
        {
            // Ten minutes: it is a page of every vault, from the server.
            if (Api < 3 || Now - _teamAt < TimeSpan.FromMinutes(10)) return;
            var r = await _b.Recent();
            if (!r.Ok) return;
            _teamAt = Now;
            TeamCheckIns = Json.List(r.Json, "items").Select(d => new CheckInItem
            {
                Item = VaultItem.From(d), Num = Json.Long(d, "versionNum") ?? 0, Author = Json.Str(d, "author"), At = Json.Date(d, "at"), Note = Words.Note(Json.Str(d, "note")),
            }).ToList();
        }

        /// <summary>The team's check-ins of the parts of the open assembly.</summary>
        public List<CheckInItem> CheckInsHere()
        {
            if (TeamCheckIns == null || Parts == null) return new List<CheckInItem>();
            var mine = new HashSet<string>(Parts.Select(p => Key(p.Path)));
            return TeamCheckIns.Where(c => mine.Contains(Key(c.Item.Path))).ToList();
        }

        /// <summary>Who has parts of the open assembly, with how many.</summary>
        public List<(string Name, int Count)> Workers() =>
            (Parts ?? new List<VaultItem>()).Where(p => p.Who == Who.Other && p.Holder != null).GroupBy(p => p.Holder)
                .Select(g => (g.Key, g.Count())).OrderByDescending(x => x.Item2).ThenBy(x => x.Key).ToList();

        public bool IsInRoot(VaultItem i) => i != null && UnderRoot(i.Path);
        public Tally PartsTally => Parts == null ? null : Tally.Of(Parts, IsInRoot);

        // -- what uses what -----------------------------------------------------------

        public RefList Refs { get; private set; }
        private string _refsFor;

        private async Task LookRefs(VaultItem f)
        {
            if (Api < 3 || Conn != Conn.On || Tab != Tab.File) return;
            var key = Key(f.Path) + "|" + f.LatestNum;
            if (_refsFor == key) return;
            _refsFor = key;
            var r = await _b.Refs(f.Path);
            if (!Same(File?.Path, f.Path)) return;
            if (!r.Ok) { _refsFor = null; return; }
            var refs = new RefList
            {
                UsedIn = Json.List(r.Json, "usedIn").Select(VaultItem.From).ToList(),
                Uses = Json.List(r.Json, "uses").Select(VaultItem.From).ToList(),
                Related = Json.List(r.Json, "related").Select(VaultItem.From).ToList(),
            };
            if (r.Json.TryGetValue("lost", out var l) && l is System.Collections.IEnumerable all && !(l is string))
                foreach (var o in all) if (o is string s) refs.Lost.Add(s);
            Refs = refs;
            _counterpartFor = null;
            await LookCounterpart();
            Draw();
        }

        /// <summary>The drawing of the part in front, or the part of the drawing: from the vault, else the one beside it on disk.</summary>
        public string Counterpart() => _counterpart;
        private string _counterpart, _counterpartFor;
        private DateTime _counterpartAt;
        private bool _counterpartRun;

        /// <summary>On a disk or a share: off this thread, and no longer waited for than a moment.</summary>
        private async Task LookCounterpart()
        {
            var doc = Doc;
            if (doc?.Path == null || doc.Virtual) { _counterpart = null; _counterpartFor = null; return; }
            if (_counterpartRun || (_counterpartFor == doc.Path && Now - _counterpartAt < TimeSpan.FromSeconds(30))) return;
            _counterpartRun = true;
            _counterpartAt = Now;
            var look = Task.Run(() => FindCounterpart(doc.Path));
            if (await Task.WhenAny(look, Task.Delay(700)) != look)
            {
                // Said when it comes.
                _ = Run(async () => { var late = await look; _counterpartRun = false; if (Doc?.Path == doc.Path) { _counterpart = late; _counterpartFor = doc.Path; Draw(); } });
                return;
            }
            _counterpartRun = false;
            if (Doc?.Path != doc.Path) return;
            _counterpart = look.Result;
            _counterpartFor = doc.Path;
        }

        private string FindCounterpart(string path)
        {
            var v = Refs?.Related.FirstOrDefault(i => _sw.FileExists(i.Path));
            if (v != null) return v.Path;
            int dot = path.LastIndexOf('.');
            if (dot < 0) return null;
            var stem = path.Substring(0, dot);
            foreach (var e in IsDrawing(path) ? new[] { ".SLDPRT", ".SLDASM" } : new[] { ".SLDDRW" })
                if (_sw.FileExists(stem + e)) return stem + e;
            return null;
        }

        internal static bool IsDrawing(string path) => path != null && path.EndsWith(".slddrw", StringComparison.OrdinalIgnoreCase);

        // -- what is watched -----------------------------------------------------------

        private readonly Dictionary<string, string> _watch = new Dictionary<string, string>();
        /// <summary>The list changed: it is kept for the next time SolidWorks starts.</summary>
        public event Action WatchChanged;
        public IEnumerable<string> Watched => _watch.Keys;
        public bool IsWatched(string path) => path != null && _watch.ContainsKey(Key(path));

        public void SetWatched(IEnumerable<string> paths)
        {
            foreach (var p in paths) if (!string.IsNullOrEmpty(p)) _watch[Key(p)] = null;
        }

        public void Watch(string path, bool on)
        {
            if (on) _watch[Key(path)] = Find(path).Holder;
            else _watch.Remove(Key(path));
            try { WatchChanged?.Invoke(); } catch { /* kept until SolidWorks closes */ }
            if (on) Say("You will be told here when " + VaultItem.FileName(path) + " is checked in.", Tone.Plain);
            Draw();
        }

        private async Task LookWatched()
        {
            if (_watch.Count == 0 || Conn != Conn.On) return;
            var asked = _watch.Keys.ToList();
            var r = await _b.StatusBatch(asked);
            if (!r.Ok) return;
            foreach (var d in Json.List(r.Json, "items"))
            {
                var i = VaultItem.From(d);
                var key = Key(i.Path);
                if (!_watch.TryGetValue(key, out var was)) continue;
                if (i.Tracked && i.Who == Who.Other) { _watch[key] = i.Holder ?? was; continue; }
                _watch.Remove(key);
                try { WatchChanged?.Invoke(); } catch { /* kept until SolidWorks closes */ }
                // Yours now, or gone from the vault: there is nothing to wait for.
                if (!i.Tracked || i.Who != Who.Nobody) continue;
                Say(i.Name + " is free. " + (was != null ? was + " no longer has it." : "Nobody has it checked out now."), Tone.Good);
            }
        }

        // -- facts of the part ----------------------------------------------------------

        public List<KeyValuePair<string, string>> Facts { get; private set; }
        public string Mass { get; private set; }
        public bool MassAsked { get; private set; }
        private string _factsFor;

        private void LookFacts(bool force)
        {
            if (Doc?.Path == null) { Facts = null; _factsFor = null; return; }
            if (!force && Same(_factsFor, Doc.Path) && _factsFor != null) return;
            if (_sw.Hold || !_sw.Calm) return; // next time
            _factsFor = Doc.Path;
            Mass = null;
            MassAsked = false;
            Facts = _sw.Facts();
        }

        /// <summary>SolidWorks has to compute it, so only when asked.</summary>
        public void AskMass()
        {
            _ = AtRest(() =>
            {
                MassAsked = true;
                Mass = _sw.Mass() ?? "SolidWorks did not say";
            });
        }
    }
}

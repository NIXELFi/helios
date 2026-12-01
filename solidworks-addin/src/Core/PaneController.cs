using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace HeliosVault
{
    internal enum Conn { Asking, Off, SignedOut, On }
    internal enum Tab { File, Parts, Yours, Vault }
    internal enum Tone { Plain, Good, Bad }
    /// <summary>What the pane looks like. Match: as SolidWorks does.</summary>
    internal enum ThemeChoice { Match, Light, Dark }

    /// <summary>A sentence that stays until somebody reads it: the next poll must not replace it.</summary>
    internal sealed class Message
    {
        public string Text;
        public Tone Tone;
        /// <summary>The file it is about. Null: a run over several.</summary>
        public string Path;
        /// <summary>What can be done about it, in a word, and that.</summary>
        public string ActText;
        public Action Act;
    }

    /// <summary>An open question in the pane, in place of a message box.</summary>
    internal sealed class Line
    {
        public enum Kinds { CheckIn, Undo, UndoLosing }
        public Kinds Kind;
        public List<string> Paths = new List<string>();
        public string Note = "";
        /// <summary>For an undo: what is lost, in words.</summary>
        public string Why;
    }

    /// <summary>
    /// What the pane knows and does. No WPF and no SolidWorks types: the first is asked to
    /// draw (<see cref="Changed"/>), the second is behind <see cref="ISwHost"/>, so all of
    /// it runs in a test. Everything here runs on one thread, SolidWorks's own: after an
    /// await it comes back through the context it was started with.
    /// </summary>
    internal sealed partial class PaneController
    {
        private IBridge _b;
        private readonly GuardedSw _sw;
        private readonly SynchronizationContext _ctx;
        private readonly Func<DateTime> _now;

        public event Action Changed;

        // -- what is shown -------------------------------------------------------
        public Conn Conn { get; private set; } = Conn.Asking;
        public string User { get; private set; }
        public string VaultRoot { get; internal set; }
        public string HeliosTheme { get; private set; }
        /// <summary>2: it has /browse, /search, /mine, /local and /show.</summary>
        public int Api { get; private set; }
        public Tab Tab { get; private set; } = Tab.File;
        public DocInfo Doc { get; private set; }
        public VaultItem File { get; private set; }
        public VersionInfo Latest { get; private set; }
        public bool Asking { get; private set; }
        public Message Note { get; private set; }
        public Line Line { get; private set; }
        /// <summary>Work under way, in words. One at a time.</summary>
        public string Busy { get; private set; }
        public bool CanStop { get; private set; }
        private bool _stop;
        /// <summary>Documents with unsaved changes the person has not checked out.</summary>
        public List<VaultItem> Unsaved { get; private set; } = new List<VaultItem>();

        public List<VersionInfo> Versions { get; private set; }
        public string VersionsError { get; private set; }
        private string _versionsFor;
        private long? _versionsAt;

        public List<VaultItem> Parts { get; private set; }
        public bool PartsAttention { get; private set; }
        /// <summary>How many of them have not been looked at on disk yet.</summary>
        public int PartsLooking { get; private set; }
        private string _partsFor;
        private DateTime _partsAt, _yoursAt, _vaultAt;
        /// <summary>The list on show is live: what it says was asked for not long ago.</summary>
        public bool ListLive => Live && (Busy != null || Now - (Tab == Tab.Parts ? _partsAt : Tab == Tab.Yours ? _yoursAt : Tab == Tab.Vault ? _vaultAt : Now) < TimeSpan.FromSeconds(75));

        public List<VaultItem> Yours { get; private set; }
        public string YoursError { get; private set; }

        public string Dir { get; private set; } = "";
        public List<FolderItem> Folders { get; private set; }
        public List<VaultItem> Files { get; private set; }
        public string VaultError { get; private set; }
        public string Query { get; private set; } = "";
        public List<VaultItem> Hits { get; private set; }
        public int HitTotal { get; private set; }
        private List<VaultItem> _all; // an older Helios: the whole list, once

        public DateTime Now => _now();
        private int _docSeq, _searchSeq, _dirSeq, _partsSeq, _tick;
        private bool _polling;
        /// <summary>What had unsaved changes when SolidWorks last said. Asked once for all of them, not per file.</summary>
        private HashSet<string> _dirtyNow = new HashSet<string>();

        public PaneController(IBridge bridge, ISwHost sw, SynchronizationContext ctx = null, Func<DateTime> now = null)
        {
            _b = bridge;
            _sw = new GuardedSw(sw);
            _ctx = ctx;
            _now = now ?? (() => DateTime.Now);
        }

        // -- running -------------------------------------------------------------

        /// <summary>
        /// Start something from an event. What comes after its awaits runs on this thread
        /// again, whatever SolidWorks left as the current context, and nothing it throws
        /// gets out: an exception in SolidWorks's own message loop would end SolidWorks.
        /// </summary>
        public Task Run(Func<Task> work)
        {
            if (_closed) return Task.CompletedTask;
            var was = SynchronizationContext.Current;
            try
            {
                if (_ctx != null) SynchronizationContext.SetSynchronizationContext(_ctx);
                return Guard(work);
            }
            finally
            {
                if (_ctx != null) SynchronizationContext.SetSynchronizationContext(was);
            }
        }

        private async Task Guard(Func<Task> work)
        {
            try { await work(); }
            catch (Exception ex)
            {
                Busy = null;
                _busyPath = null;
                CanStop = false;
                Asking = false;
                Say("The Helios pane had a problem: " + ex.Message, Tone.Bad);
                Draw();
            }
        }

        private void Draw()
        {
            // The row that is dragged stays as it is, and so does the list it is in.
            if (Dragging) { _drawAfter = true; return; }
            try { Changed?.Invoke(); } catch { /* the next change draws */ }
        }

        private void Say(string text, Tone tone = Tone.Plain, string path = null) =>
            Note = text == null ? null : new Message { Text = text, Tone = tone, Path = path };

        public void Dismiss() { Note = null; Draw(); }

        private static bool Same(string a, string b) =>
            string.Equals((a ?? "").Replace('\\', '/').TrimEnd('/'), (b ?? "").Replace('\\', '/').TrimEnd('/'), StringComparison.OrdinalIgnoreCase);

        private static string Key(string path) => (path ?? "").Replace('\\', '/').ToLowerInvariant();

        private bool UnderRoot(string path) => !string.IsNullOrEmpty(VaultRoot) && !string.IsNullOrEmpty(path)
            && path.Replace('\\', '/').StartsWith(VaultRoot.Replace('\\', '/').TrimEnd('/') + "/", StringComparison.OrdinalIgnoreCase);

        /// <summary>The document is in the Helios folder.</summary>
        public bool InRoot => Doc?.Path != null && UnderRoot(Doc.Path);
        public bool CanAdd => InRoot && !Doc.Virtual && File != null && !File.Tracked;

        // -- looking -------------------------------------------------------------

        /// <summary>Every few seconds.</summary>
        public Task Poll() => Run(async () =>
        {
            // The last one is still waiting: what is on show grows old all the same.
            if (_polling) { Draw(); return; }
            _polling = true;
            try
            {
                // Only while SolidWorks rests: in the middle of a load, a rebuild, a question or
                // its own closing it is not asked anything.
                await Rest(1500);
                // Every other time (8 s): a large assembly holds hundreds of documents.
                var unsaved = _tick++ % 2 == 0 ? _sw.Unsaved()?.Where(d => Whole(d.Path)).ToList() : null;
                if (unsaved != null) _dirtyNow = new HashSet<string>(unsaved.Where(d => d.Dirty).Select(d => Key(d.Path)));
                await Look();
                if (_closed) return;
                if (Conn == Conn.On && unsaved != null) await Report(unsaved);
                if (Busy == null)
                {
                    if (Due && Live) await CatchUp();
                    else await LookDoc(quiet: true);
                    await LookCounterpart();
                    await SettleUnsure();
                    if (AtHome && Visible) await LookHome(now: false);
                    if (_tick % 8 == 1) await LookWatched();
                    await LookPeople();
                    if (_tick % 3 == 0)
                    {
                        if (Tab == Tab.Parts) await LookParts(quiet: true);
                        else if (Tab == Tab.Yours) await LookYours();
                        else if (Tab == Tab.Vault && Visible && _tick % 9 == 0) await LookTab();
                    }
                    else if (Tab != Tab.File && LookedAtNothing) await LookTab();
                }
                Draw();
            }
            finally { _polling = false; }
        });

        /// <summary>The place on show was opened before Helios was there.</summary>
        private bool LookedAtNothing => Tab == Tab.Parts ? Parts == null : Tab == Tab.Yours ? Yours == null : Tab == Tab.Vault && Files == null && Hits == null;

        /// <summary>SolidWorks brought another document to the front, opened or saved one.</summary>
        public Task DocChanged() => Run(async () =>
        {
            await Rest(3000);
            if (_closed) return;
            await LookDoc(quiet: false);
            await LookCounterpart();
            if (Tab == Tab.Parts) await LookParts(quiet: false);
            if (AtHome) await LookHome(now: false);
            Draw();
        });

        public Task Refresh() => Run(async () =>
        {
            await Rest(1500);
            _versionsFor = null;
            _refsFor = null;
            _all = null;
            await Look();
            Due = false;
            await LookDoc(quiet: false);
            _counterpartFor = null;
            await LookCounterpart();
            await SettleUnsure();
            LookFacts(force: true);
            await LookTab();
            if (AtHome) await LookHome(now: true);
            Draw();
        });

        public Task Go(Tab tab) => Run(async () =>
        {
            Tab = tab;
            Draw();
            await Rest(1500);
            await LookTab();
            if (AtHome) await LookHome(now: false);
            else if (tab == Tab.File && File != null && File.Tracked) await LookRefs(File);
            Draw();
        });

        private Task LookTab()
        {
            switch (Tab)
            {
                case Tab.Parts: return LookParts(quiet: false);
                case Tab.Yours: return LookYours();
                case Tab.Vault: return Query.Length > 0 ? LookSearch() : LookDir();
                default: return Task.CompletedTask;
            }
        }

        private async Task Report(List<SwDocState> docs)
        {
            var r = await _b.SwDocs(docs, _sw.Year());
            if (!r.Ok) return;
            Unsaved = Json.List(r.Json, "items").Select(d => new VaultItem
            {
                Path = Json.Str(d, "path"),
                Name = Json.Str(d, "name"),
                Tracked = true,
                Dirty = true,
                Who = Json.Bool(d, "checkedOut") ? Who.Other : Who.Nobody,
            }).Where(i => i.Name != null).ToList();
            var dirty = new HashSet<string>(docs.Where(d => d.Dirty).Select(d => Key(d.Path)));
            foreach (var p in Parts ?? new List<VaultItem>()) p.Dirty = dirty.Contains(Key(p.Path));
            foreach (var p in Yours ?? new List<VaultItem>()) p.Dirty = dirty.Contains(Key(p.Path));
        }

        /// <summary>When Helios last answered for the file in front.</summary>
        public DateTime FileAt { get; private set; }
        /// <summary>What is said of the file in front is not old.</summary>
        public bool FileFresh => File == null || Busy != null || Now - FileAt < TimeSpan.FromSeconds(30);

        private async Task LookDoc(bool quiet)
        {
            var doc = _sw.Active();
            var was = Doc?.Path;
            if (!Same(doc?.Path, was) || (doc == null) != (Doc == null))
            {
                File = null;
                Latest = null;
                Versions = null;
                VersionsError = null;
                _versionsFor = null;
                Parts = null;
                _partsFor = null;
                _partsSeq++;
                PartsLooking = 0;
                Refs = null;
                _refsFor = null;
                _synced = null;
                // What was said or asked about the document before is not about this one.
                if (Note?.Path != null && Same(Note.Path, was)) Note = null;
                if (Line != null && Line.Paths.Count == 1 && Same(Line.Paths[0], was)) Line = null;
            }
            Doc = doc;
            if (_counterpartFor != doc?.Path) _counterpart = null;
            LookFacts(force: false);
            // Asked before Helios has its list, everything would be "not in the vault".
            if (doc?.Path == null || doc.Virtual || Conn == Conn.Off || Conn == Conn.SignedOut || NoFolder || !ListThere)
            {
                if (doc != null && doc.Virtual) File = new VaultItem { Path = doc.Path, Name = PartName(new PartInfo { Path = doc.Path, Virtual = true }), Virtual = true, Dirty = doc.Dirty };
                else if (doc?.Path == null) File = null;
                Asking = false;
                if (!quiet) Draw();
                return;
            }
            Asking = File == null;
            if (!quiet) Draw();

            int seq = ++_docSeq;
            var r = await _b.Status(doc.Path);
            Heard(r);
            if (seq != _docSeq) return; // another document meanwhile
            Asking = false;
            if (r.Code == "vault_not_read")
            {
                // Its vault could not be read: nothing is known of it, which is not "not in the vault".
                File = null;
                Latest = null;
                return;
            }
            if (!r.Ok || r.Json == null) return; // what was known stands, and ages
            FileAt = Now;
            var f = VaultItem.From(r.Json);
            f.Path = doc.Path;
            f.Name = VaultItem.FileName(doc.Path);
            f.Dirty = doc.Dirty;
            f.Here = VaultItem.HereOf(Json.Str(r.Json, "here"));
            f.LocalVersion = Json.Long(r.Json, "localVersion");
            var latest = Json.Obj(r.Json, "latest");
            Latest = latest == null ? null : VersionInfo.From(latest);
            f.LatestNum = Latest?.Num;
            f.AutoSync = Json.Has(r.Json, "autoSync") ? Json.Bool(r.Json, "autoSync") : (bool?)null;
            File = f;
            SyncReadOnly(f);
            Draw();
            if (f.Tracked && (!Same(_versionsFor, f.Path) || _versionsFor == null || _versionsAt != f.LatestNum
                // The names came after the versions did.
                || (Api >= 3 && _tick % 6 == 0 && Versions != null && Versions.Any(v => v.Author == null)))) await LookVersions(f);
            if (f.Tracked) await LookRefs(f);
        }

        // A lock that changed in the Helios window while the document stays open here.
        private string _synced;
        private bool _syncedMine;
        private long? _syncedVersion;
        private void SyncReadOnly(VaultItem f)
        {
            bool mine = f.Who == Who.Me;
            if (_sw.Hold || !_sw.Calm) return; // next time
            bool known = _synced != null && Same(_synced, f.Path) && Busy == null && !_unsure.Any(u => Same(u.Path, f.Path));
            // Another version came under it while it stood open: SolidWorks may show the one before.
            if (known && f.LocalVersion != null && _syncedVersion != null && f.LocalVersion != _syncedVersion) Owe(f.Path);
            if (known && mine != _syncedMine)
            {
                if (!mine) _sw.SetWritable(f.Path, false);
                else if (!_owed.Contains(Key(f.Path))) _sw.SetWritable(f.Path, true);
                else if (!Reread(f, false, discard: false)) Say(TakenOlder(f), Tone.Bad, f.Path);
            }
            _synced = f.Path;
            _syncedMine = mine;
            _syncedVersion = f.LocalVersion;
        }

        private async Task LookVersions(VaultItem f)
        {
            var r = await _b.Versions(f.Path);
            if (!Same(File?.Path, f.Path)) return;
            if (!r.Ok || r.Json == null)
            {
                VersionsError = Versions == null ? Words.Refusal(r.Error) : null;
                return;
            }
            VersionsError = null;
            Versions = Json.List(r.Json, "versions").Select(VersionInfo.From).OrderByDescending(v => v.Num).ToList();
            _versionsFor = f.Path;
            _versionsAt = f.LatestNum;
        }

        // -- the open assembly ---------------------------------------------------

        public void SetAttention(bool on) { PartsAttention = on; Draw(); }

        public List<VaultItem> ShownParts => Parts == null ? null : PartsAttention ? Parts.Where(p => p.NeedsAttention).ToList() : Parts;

        private async Task LookParts(bool quiet)
        {
            var doc = Doc;
            if (doc?.Path == null || !doc.IsAssembly) { Parts = null; return; }
            if (Conn != Conn.On) return;
            int seq = ++_partsSeq;
            List<VaultItem> list;
            if (quiet && Parts != null && Same(_partsFor, doc.Path)) list = Parts;
            else
            {
                var found = _sw.Parts();
                PartsCut = found != null && _sw.PartsCut;
                if (found == null) return; // SolidWorks is busy: what was known stands
                // As its list of recent files does it: a bare name after the path is no second
                // file. One that comes alone says nothing of where it is.
                var named = new HashSet<string>(found.Where(p => Whole(p.Path)).Select(p => VaultItem.FileName(p.Path)), StringComparer.OrdinalIgnoreCase);
                found = found.Where(p => !string.IsNullOrEmpty(p.Path) && (p.Virtual || Whole(p.Path) || !named.Contains(p.Path))).ToList();
                foreach (var p in found.Where(p => !p.Virtual && !Whole(p.Path))) p.Load = Load.NotLoaded;
                list = new List<VaultItem> { new VaultItem { Path = doc.Path, Name = VaultItem.FileName(doc.Path), Count = 1, Dirty = doc.Dirty } };
                list.AddRange(found.Where(p => !Same(p.Path, doc.Path))
                    .Select(p => new VaultItem { Path = p.Path, Name = PartName(p), Count = p.Count, Virtual = p.Virtual, Load = p.Load })
                    .OrderBy(p => p.Virtual).ThenBy(p => p.Name, StringComparer.OrdinalIgnoreCase));
                KeepLocal(Parts, list);
            }
            PartsMode = quiet ? PartsMode : _sw.Mode();
            var ask = list.Where(p => !p.Virtual && !p.Lost).ToList();
            foreach (var part in Portions(ask, 400))
            {
                var r = await _b.StatusBatch(part.Select(p => p.Path));
                if (seq != _partsSeq || !Same(Doc?.Path, doc.Path)) return;
                if (!r.Ok) return;
                var by = ByPath(r);
                foreach (var p in part) if (by.TryGetValue(Key(p.Path), out var d)) p.ReadState(d);
            }
            if (!quiet || Parts == null)
            {
                list = await FindLost(list);
                if (seq != _partsSeq || !Same(Doc?.Path, doc.Path)) return;
                ask = list.Where(p => !p.Virtual && !p.Lost).ToList();
            }
            foreach (var p in list) p.ShowsOlder = _owed.Contains(Key(p.Path));
            // Only what SolidWorks really has from elsewhere is outside: a path it did not find is no place.
            foreach (var p in list) p.Outside = !p.Tracked && !p.Unread && !p.Virtual && !p.Lost && p.Load == Load.Loaded && !UnderRoot(p.Path);
            Parts = list;
            _partsAt = Now;
            _partsFor = doc.Path;
            Draw();
            // Which of them are older takes reading them, so it comes in portions.
            if (Api < 2) return;
            var look = ask.Where(p => p.Tracked).ToList();
            PartsLooking = quiet ? 0 : look.Count;
            foreach (var part in Portions(look, 40))
            {
                var r = await _b.Local(part.Select(p => p.Path));
                if (seq != _partsSeq || !Same(Doc?.Path, doc.Path)) return;
                if (r.Ok) ReadLocal(part, r);
                PartsLooking = Math.Max(0, PartsLooking - part.Count);
                Draw();
            }
            PartsLooking = 0;
        }

        /// <summary>How the assembly was opened, when that is not as usual.</summary>
        public string PartsMode { get; private set; }
        /// <summary>It is so large that only a part of it was read.</summary>
        public bool PartsCut { get; private set; }

        /// <summary>
        /// Components that SolidWorks did not load, under paths no vault has: those are the
        /// paths of whoever saved the assembly. What they meant is asked of Helios. Nothing is
        /// looked for on the disk outside the Helios folder.
        /// </summary>
        private async Task<List<VaultItem>> FindLost(List<VaultItem> list)
        {
            var odd = list.Where(p => !p.Virtual && !p.Tracked && !p.Unread && p.Load != Load.Loaded).ToList();
            var there = await OnDisk(odd.Where(p => UnderRoot(p.Path)).Select(p => p.Path));
            foreach (var p in odd) p.OnDisk = there.Contains(Key(p.Path));
            var lost = odd.Where(p => !p.OnDisk).ToList();
            if (lost.Count == 0 || Api < 3) return list;
            foreach (var part in Portions(lost, 500))
            {
                var r = await _b.Resolve(part.Select(p => p.Path));
                if (!r.Ok) return list;
                var by = ByPath(r);
                foreach (var p in part)
                {
                    if (!by.TryGetValue(Key(p.Path), out var d)) continue;
                    var file = Json.Obj(d, "file");
                    switch (Json.Str(d, "match"))
                    {
                        case "place": p.Match = Match.Place; break;
                        case "name": p.Match = Match.Name; break;
                        case "many": p.Match = Match.Many; p.Places = (int)(Json.Long(d, "count") ?? 2); break;
                        default: p.Match = Match.None; break;
                    }
                    p.Stored = p.Path;
                    if (file == null) continue;
                    p.Path = Json.Str(file, "path") ?? p.Path;
                    p.Folder = Json.Str(file, "folder") ?? "";
                    p.LeftOut = Json.Bool(file, "leftOut");
                    p.ReadState(file);
                }
            }
            // Two paths may have meant one file; what SolidWorks has comes first.
            var seen = new Dictionary<string, VaultItem>();
            var result = new List<VaultItem>();
            foreach (var p in list.OrderBy(p => p.Match))
            {
                var key = p.Lost || p.Virtual ? null : Key(p.Path);
                if (key != null && seen.TryGetValue(key, out var first)) { first.Count += p.Count; continue; }
                if (key != null) seen[key] = p;
                result.Add(p);
            }
            return list.Where(new HashSet<VaultItem>(result).Contains).ToList();
        }

        private static void KeepLocal(List<VaultItem> was, List<VaultItem> now)
        {
            var old = new Dictionary<string, VaultItem>();
            foreach (var o in was ?? new List<VaultItem>()) old[Key(o.Path)] = o;
            foreach (var p in now)
                if (old.TryGetValue(Key(p.Path), out var o)) { p.Here = o.Here; p.LocalVersion = o.LocalVersion; p.LatestNum = o.LatestNum; }
        }

        private static Dictionary<string, Dictionary<string, object>> ByPath(BridgeResult r)
        {
            var by = new Dictionary<string, Dictionary<string, object>>();
            foreach (var d in Json.List(r.Json, "items")) by[Key(Json.Str(d, "path"))] = d;
            return by;
        }

        private void ReadLocal(List<VaultItem> items, BridgeResult r)
        {
            int year = _sw.Year();
            var by = ByPath(r);
            foreach (var p in items)
            {
                if (!by.TryGetValue(Key(p.Path), out var d)) continue;
                p.Here = VaultItem.HereOf(Json.Str(d, "here"));
                p.LocalVersion = Json.Long(d, "localVersion");
                p.LatestNum = Json.Long(d, "latestNum");
                p.SavedIn = (int?)Json.Long(d, "savedIn");
                p.TooNew = year > 0 && p.SavedIn > year;
            }
        }

        /// <summary>`Part1^Assembly.SLDPRT` is SolidWorks's name for a part saved inside an assembly.</summary>
        private static string PartName(PartInfo p)
        {
            var n = VaultItem.FileName(p.Path);
            int i = n.IndexOf('^');
            return p.Virtual && i > 0 ? n.Substring(0, i) : n;
        }

        private static IEnumerable<List<T>> Portions<T>(List<T> all, int n)
        {
            for (int i = 0; i < all.Count; i += n) yield return all.GetRange(i, Math.Min(n, all.Count - i));
        }

        // -- checked out by you --------------------------------------------------

        private async Task LookYours()
        {
            if (Conn != Conn.On) return;
            List<VaultItem> list;
            if (Api < 2)
            {
                if (!await LoadAll(true)) { YoursError = Yours == null ? "Helios did not answer." : null; return; }
                list = _all.Where(f => f.Who == Who.Me).OrderBy(f => f.Name, StringComparer.OrdinalIgnoreCase).ToList();
            }
            else
            {
                var r = await _b.Mine();
                if (!r.Ok) { YoursError = Yours == null ? Words.Refusal(r.Error) : null; return; }
                list = Json.List(r.Json, "items").Select(VaultItem.From).ToList();
            }
            YoursError = null;
            KeepLocal(Yours, list);
            foreach (var f in list) f.Dirty = _dirtyNow.Contains(Key(f.Path));
            Yours = list;
            _yoursAt = Now;
            Draw();
            if (Api < 2) return;
            foreach (var part in Portions(list, 40))
            {
                var l = await _b.Local(part.Select(p => p.Path));
                if (Yours != list) return;
                if (l.Ok) ReadLocal(part, l);
            }
        }

        // -- the vaults ----------------------------------------------------------

        public Task OpenDir(string dir) => Run(async () =>
        {
            Dir = dir ?? "";
            Query = "";
            Hits = null;
            Folders = null;
            Files = null;
            VaultError = null;
            Draw();
            await LookDir();
            Draw();
        });

        public Task Search(string text) => Run(async () =>
        {
            Query = (text ?? "").Trim();
            if (Query.Length == 0)
            {
                Hits = null;
                _searchSeq++;
                VaultError = null;
                Draw();
                if (Files == null) await LookDir();
            }
            else await LookSearch();
            Draw();
        });

        private async Task LookSearch()
        {
            if (Conn != Conn.On) return;
            int seq = ++_searchSeq;
            if (Api < 2)
            {
                if (!await LoadAll(false) || seq != _searchSeq) return;
                var words = Query.ToLowerInvariant().Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
                var hits = _all.Where(f => words.All(w => f.Name.ToLowerInvariant().Contains(w) || f.Folder.ToLowerInvariant().Contains(w))).ToList();
                HitTotal = hits.Count;
                Hits = hits.OrderBy(f => words.All(w => f.Name.ToLowerInvariant().Contains(w)) ? 0 : 1).ThenBy(f => f.Name, StringComparer.OrdinalIgnoreCase).Take(100).ToList();
                return;
            }
            var r = await _b.Search(Query);
            if (seq != _searchSeq) return;
            if (!r.Ok) { VaultError = Words.Refusal(r.Error); return; }
            VaultError = null;
            Hits = Json.List(r.Json, "items").Select(VaultItem.From).ToList();
            HitTotal = (int)(Json.Long(r.Json, "total") ?? Hits.Count);
            _vaultAt = Now;
            var hitsNow = Hits;
            Draw();
            foreach (var part in Portions(hitsNow, 40))
            {
                var l = await _b.Local(part.Select(p => p.Path));
                if (seq != _searchSeq || Hits != hitsNow) return;
                if (l.Ok) ReadLocal(part, l);
                Draw();
            }
        }

        private async Task LookDir()
        {
            if (Conn != Conn.On) return;
            int seq = ++_dirSeq;
            var dir = Dir;
            if (Api < 2)
            {
                if (!await LoadAll(false)) { VaultError = "Helios did not answer."; return; }
                if (seq != _dirSeq) return;
                VaultError = null;
                var under = _all.Where(f => Under(f.Folder, dir)).ToList();
                Files = under.Where(f => Same(f.Folder, dir)).OrderBy(f => f.Name, StringComparer.OrdinalIgnoreCase).ToList();
                Folders = under.Where(f => !Same(f.Folder, dir))
                    .GroupBy(f => Rest(f.Folder, dir).Split('/')[0], StringComparer.OrdinalIgnoreCase)
                    .OrderBy(g => g.Key, StringComparer.OrdinalIgnoreCase)
                    .Select(g => new FolderItem { Name = g.Key, Dir = Join(dir, g.Key), Files = g.Count(), Mine = g.Count(f => f.Who == Who.Me), Others = g.Count(f => f.Who == Who.Other) }).ToList();
                return;
            }
            var r = await _b.Browse(dir);
            if (seq != _dirSeq) return;
            if (!r.Ok) { VaultError = Words.Refusal(r.Error); return; }
            VaultError = null;
            Folders = FoldersOf(r, dir);
            var files = Json.List(r.Json, "files").Select(VaultItem.From).ToList();
            KeepLocal(Files, files);
            Files = files;
            _vaultAt = Now;
            Draw();
            foreach (var part in Portions(files, 40))
            {
                var l = await _b.Local(part.Select(p => p.Path));
                if (seq != _dirSeq) return;
                if (l.Ok) ReadLocal(part, l);
                Draw();
            }
        }

        private static List<FolderItem> FoldersOf(BridgeResult r, string dir) => Json.List(r.Json, "folders").Select(d => new FolderItem
        {
            Name = Json.Str(d, "name") ?? "",
            Dir = Join(dir, Json.Str(d, "name") ?? ""),
            Files = (int)(Json.Long(d, "files") ?? 0),
            Mine = (int)(Json.Long(d, "mine") ?? 0),
            Others = (int)(Json.Long(d, "others") ?? 0),
            LeftOut = Json.Bool(d, "leftOut"),
        }).OrderBy(x => x.Name, StringComparer.OrdinalIgnoreCase).ToList();

        private static string Join(string dir, string name) => dir.Length == 0 ? name : dir + "/" + name;
        private static bool Under(string folder, string dir) =>
            dir.Length == 0 || Same(folder, dir) || folder.StartsWith(dir + "/", StringComparison.OrdinalIgnoreCase);
        private static string Rest(string folder, string dir) => dir.Length == 0 ? folder : folder.Substring(dir.Length + 1);

        private async Task<bool> LoadAll(bool again)
        {
            if (_all != null && !again) return true;
            var r = await _b.Files();
            if (!r.Ok || r.Json == null) return _all != null;
            var root = (Json.Str(r.Json, "vaultRoot") ?? "").Replace('\\', '/').TrimEnd('/');
            var all = new List<VaultItem>();
            foreach (var d in Json.List(r.Json, "files"))
            {
                var i = VaultItem.From(d);
                if (i.Path == null) continue;
                var p = i.Path.Replace('\\', '/');
                if (root.Length > 0 && p.StartsWith(root + "/", StringComparison.OrdinalIgnoreCase)) p = p.Substring(root.Length + 1);
                int cut = p.LastIndexOf('/');
                i.Folder = cut < 0 ? "" : p.Substring(0, cut);
                all.Add(i);
            }
            _all = all;
            return true;
        }

        /// <summary>What the pane should look like now.</summary>
        public bool Dark(ThemeChoice choice)
        {
            if (choice != ThemeChoice.Match) return choice == ThemeChoice.Dark;
            return _sw.IsDark() ?? HeliosTheme == "dark";
        }

        public void LookChanged() => _sw.ForgetLook();
    }
}

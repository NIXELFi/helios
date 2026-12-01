using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;

namespace HeliosVault
{
    /// <summary>Something sent to Helios that nobody knows the end of.</summary>
    internal sealed class Unsure
    {
        public enum Kinds { CheckOut, CheckIn, Get, Undo, Add }
        public Kinds Kind;
        public string Path, Name, Note;
        public long? Latest;
        public bool Older, Current;
        /// <summary>When it was cut off, and when a list of check-outs read after that was first seen.</summary>
        public DateTime At;
        public DateTime? Seen;
    }

    /// <summary>Whether Helios is there and what it says is live; and what happens to
    /// work that the line was cut under.</summary>
    internal sealed partial class PaneController
    {
        // -- whether it is there --------------------------------------------------

        /// <summary>A list of the person who is signed in has come. An older Helios does not say.</summary>
        public bool ListThere { get; private set; } = true;
        public bool NoFolder { get; private set; }
        public bool Stranger { get; private set; }
        public bool SignInRanOut { get; private set; }
        private TimeSpan? _uiAge, _locksAge;
        private DateTime _agesAt;
        private int _misses;
        private bool _beating;
        private string _person, _instance;
        /// <summary>What Helios is at: path to how long.</summary>
        private Dictionary<string, TimeSpan> _working = new Dictionary<string, TimeSpan>();
        /// <summary>Everything is to be looked at again: Helios is back, or it is another one.</summary>
        public bool Due { get; private set; }

        private static readonly TimeSpan StaleAfter = TimeSpan.FromSeconds(14);
        /// <summary>Check-outs read longer ago than this are no news.</summary>
        private static readonly TimeSpan OldAfter = TimeSpan.FromMinutes(2);
        private static readonly TimeSpan WindowAfter = TimeSpan.FromSeconds(50);

        private TimeSpan? Aged(TimeSpan? age) => age == null ? (TimeSpan?)null : age.Value + (Now - _agesAt);

        /// <summary>When the check-outs were last read from the server.</summary>
        public DateTime? AsOf => _locksAge == null ? (DateTime?)null : _agesAt - _locksAge.Value;

        public Link Link =>
            Conn == Conn.Asking ? Link.Asking
            : Conn == Conn.Off ? Stranger ? Link.Stranger : Link.Off
            : Conn == Conn.SignedOut ? Link.SignedOut
            : _misses > 0 ? Link.Reconnecting
            : Answered == null || Now - Answered.Value > StaleAfter ? Link.Stale
            : SignInRanOut ? Link.SignInRanOut
            : NoFolder ? Link.NoFolder
            : !ListThere && ServerOk == false ? Link.NoServer
            : !ListThere ? Link.Starting
            : Aged(_uiAge) > WindowAfter ? Link.NoWindow
            : ServerOk == false ? Link.NoServer
            : Aged(_locksAge) > OldAfter ? Link.Old : Link.On;

        /// <summary>What is on show is live, so it may be acted on.</summary>
        public bool Live => Link == Link.On;
        public bool CanAct => Busy == null && Live && !Dragging;

        /// <summary>Why nothing can be done now, or null.</summary>
        public string NotNow
        {
            get
            {
                switch (Link)
                {
                    case Link.On: return null;
                    case Link.Asking: return "Helios has not answered yet.";
                    case Link.Off: return "Helios is not running.";
                    case Link.Stranger: return "Another Helios, or another program, answers in Helios's place. Restart Helios.";
                    case Link.SignedOut: return "Nobody is signed in to Helios.";
                    case Link.SignInRanOut: return "Your sign in to Helios ran out.";
                    case Link.Reconnecting: case Link.Stale: return "Helios is not answering.";
                    case Link.Starting: return "Helios is still starting.";
                    case Link.NoFolder: return "No Helios folder is chosen.";
                    case Link.NoWindow: return "Helios's window is not answering.";
                    case Link.NoServer: return "Helios cannot reach the server.";
                    default: return "What Helios knows is from " + Words.Date(AsOf, Now) + ".";
                }
            }
        }

        private bool Blocked()
        {
            if (Busy != null || Dragging) return true;
            var why = NotNow;
            if (why == null) return false;
            Say(why + " Nothing was done.", Tone.Bad);
            Draw();
            return true;
        }

        /// <summary>Ask whether Helios is there. By its own timer, never behind other work.</summary>
        public Task Beat() => Run(async () =>
        {
            var was = Link;
            await Look();
            if (Link != was) Draw();
        });

        private async Task Look()
        {
            // The last one is still waiting: what is on show grows old all the same.
            if (_beating) { Draw(); return; }
            _beating = true;
            var was = Link;
            var instance = _instance;
            try { await LookHealth(); }
            finally { _beating = false; }
            if (Live && (was != Link.On || (instance != null && _instance != instance))) Due = true;
        }

        private async Task LookHealth()
        {
            var r = await _b.Health();
            Heard(r);
            if (r.TimedOut) return; // busy, not gone: it grows old
            if (r.Stranger || r.Gone || !r.Ok || r.Json == null)
            {
                // One refusal may be a Helios that is starting again. Nothing to keep, or
                // certain: no need to wait for a second.
                _misses++;
                Stranger = r.Stranger;
                if (r.Stranger || r.Gone || _misses >= 2 || Conn != Conn.On) Conn = Conn.Off;
                return;
            }
            _misses = 0;
            Stranger = false;
            var j = r.Json;
            var u = Json.Obj(j, "user");
            User = Json.Str(u, "displayName") ?? Json.Str(u, "email");
            bool signedIn = Json.Bool(j, "hasSession");
            var person = signedIn ? Json.Str(u, "userId") ?? User ?? "" : null;
            // What one person has is nothing about another, nor about nobody.
            if (_person != null && person != _person) ForgetPerson();
            if (person != null) _person = person;
            Conn = signedIn ? Conn.On : Conn.SignedOut;
            ListThere = !j.ContainsKey("ready") || Json.Bool(j, "ready");
            VaultRoot = Json.Str(j, "vaultRoot") ?? (ListThere ? null : VaultRoot);
            NoFolder = signedIn && (j.ContainsKey("noFolder") ? Json.Bool(j, "noFolder") && !Json.Bool(j, "ready") : VaultRoot == null);
            SignInRanOut = Json.Bool(j, "signInRanOut");
            HeliosTheme = Json.Str(j, "theme") ?? HeliosTheme;
            ServerOk = Json.Has(j, "serverOk") ? Json.Bool(j, "serverOk") : (bool?)null;
            _agesAt = Now;
            _uiAge = Age(j, "uiAgeMs");
            _locksAge = Age(j, "locksAgeMs");
            _instance = Json.Str(j, "pid");
            _working = new Dictionary<string, TimeSpan>();
            foreach (var w in Json.List(j, "working")) _working[Key(Json.Str(w, "path"))] = Age(w, "forMs") ?? TimeSpan.Zero;
            var s = Json.Obj(j, "sync");
            Sync = s == null ? null : new SyncNow { Done = (int)(Json.Long(s, "done") ?? 0), Total = (int)(Json.Long(s, "total") ?? 0) };
            Api = (int)(Json.Long(j, "api") ?? 1);
        }

        private static TimeSpan? Age(Dictionary<string, object> d, string k)
        {
            var ms = Json.Long(d, k);
            return ms == null ? (TimeSpan?)null : TimeSpan.FromMilliseconds(ms.Value);
        }

        private void ForgetPerson()
        {
            _person = null;
            File = null;
            Latest = null;
            Versions = null;
            VersionsError = null;
            _versionsFor = null;
            Parts = null;
            _partsFor = null;
            _partsSeq++;
            _docSeq++;
            Yours = null;
            Files = null;
            Folders = null;
            Hits = null;
            Updates = null;
            Recents = null;
            Roots = null;
            TeamCheckIns = null;
            Refs = null;
            _refsFor = null;
            _all = null;
            _synced = null;
            Unsaved = new List<VaultItem>();
            _homeAt = _facesAt = _teamAt = DateTime.MinValue;
            _owed.Clear();
        }

        /// <summary>Everything on show again, as it was left: the place, the picks, what is being typed.</summary>
        private async Task CatchUp()
        {
            Due = false;
            _versionsFor = null;
            _refsFor = null;
            _all = null;
            _homeAt = _facesAt = DateTime.MinValue;
            await LookDoc(quiet: true);
            await SettleUnsure();
            if (Tab == Tab.Parts) await LookParts(quiet: Parts != null);
            else await LookTab();
        }

        /// <summary>The work under way, and how long Helios has been at it.</summary>
        public string BusyMore
        {
            get
            {
                // Nothing is done to a document while SolidWorks is at something of its own.
                if (Busy != null && _waitSince != null && Now - _waitSince.Value > TimeSpan.FromSeconds(10)) return "Waiting for SolidWorks, which is busy.";
                if (Busy == null || _busyPath == null || !_working.TryGetValue(Key(_busyPath), out var t)) return null;
                if (!Live && Link != Link.NoServer && Link != Link.Old) return "Helios is not answering.";
                return t < TimeSpan.FromSeconds(20) ? null : "Helios is still at it, " + (t.TotalMinutes < 1 ? (int)t.TotalSeconds / 10 * 10 + " s" : (int)t.TotalMinutes + " min") + " so far.";
            }
        }
        private string _busyPath;
        private DateTime? _waitSince;

        /// <summary>What is sent to Helios now: should the pane be put to rest under it, it is looked at after.</summary>
        private Unsure _sent;
        private void Now_(Unsure.Kinds kind, VaultItem f, string note = null) => _sent = Pending(kind, f, note);
        private void Done_()
        {
            Busy = null;
            _busyPath = null;
            if (!_closed) _sent = null;
        }
        private Unsure Pending(Unsure.Kinds kind, VaultItem f, string note) =>
            new Unsure { Kind = kind, Path = f.Path, Name = f.Name, Note = note, Latest = f.LatestNum, Older = f.Here == Here.Behind, Current = f.Here == Here.Current, At = Now };

        // -- when SolidWorks can be asked ---------------------------------------------

        /// <summary>For tests, which do not wait.</summary>
        internal Func<int, Task> Wait = ms => Task.Delay(ms);

        /// <summary>Until it rests, but not longer than this. False: it is at something, and is not asked.</summary>
        private async Task<bool> Rest(int ms)
        {
            var idle = _sw.Idle();
            if (!idle.IsCompleted) await Task.WhenAny(idle, Wait(ms));
            bool ok = idle.IsCompleted && _sw.Calm && !_closed;
            _sw.Hold = !ok;
            return ok;
        }

        /// <summary>For what has to be done to a document: as long as it takes. Closed meanwhile: at once, and nothing is done.</summary>
        private async Task Settled()
        {
            try
            {
                while (!_closed && !await Rest(1000))
                {
                    if (_waitSince == null) _waitSince = Now;
                    Draw();
                    await Wait(300);
                }
            }
            finally { _waitSince = null; }
        }

        private bool SwBusy()
        {
            if (_sw.Calm) return false;
            Say("SolidWorks is busy. Try again in a moment.", Tone.Bad);
            Draw();
            return true;
        }

        private readonly Dictionary<string, bool> _there = new Dictionary<string, bool>();

        /// <summary>Which of these are on this computer. A disk or a share, so never on SolidWorks's thread.</summary>
        private async Task<HashSet<string>> OnDisk(IEnumerable<string> paths)
        {
            var all = paths.ToList();
            if (all.Count == 0) return new HashSet<string>();
            return await Task.Run(() => new HashSet<string>(all.Where(_sw.FileExists).Select(Key)));
        }

        // -- what is not known -----------------------------------------------------

        private readonly List<Unsure> _unsure = new List<Unsure>();

        private static string Doing(Unsure.Kinds k) =>
            k == Unsure.Kinds.CheckOut ? "checking out" : k == Unsure.Kinds.CheckIn ? "checking in" : k == Unsure.Kinds.Get ? "getting" : k == Unsure.Kinds.Undo ? "undoing the check-out of" : "adding";

        /// <summary>Remember it, and say so. Null: it is known.</summary>
        private string NotKnown(BridgeResult r, Unsure.Kinds kind, VaultItem f, string note = null)
        {
            if (!r.Unsure) return null;
            _unsure.RemoveAll(u => Same(u.Path, f.Path));
            _unsure.Add(Pending(kind, f, note));
            _cut = true;
            return (r.TimedOut ? "Helios stopped answering while " : "Helios stopped while ") + Doing(kind) + " " + f.Name
                + ". It may or may not have gone through. This says which as soon as Helios answers.";
        }
        private bool _cut;

        internal string StillUnsure(VaultItem f) =>
            _unsure.Any(u => Same(u.Path, f.Path)) ? "It is not known yet whether " + Doing(_unsure.First(u => Same(u.Path, f.Path)).Kind) + " " + f.Name + " went through." : null;

        /// <summary>
        /// Who has what is known from a list that is read every half minute. One that was read
        /// before this ended says nothing about it. And it is on its way from the window to
        /// here for a moment after it was read. An older Helios does not say when it read it.
        /// </summary>
        private bool ListKnows(Unsure u)
        {
            if (AsOf == null) return Now - u.At >= TimeSpan.FromSeconds(35);
            if (AsOf.Value <= u.At) return false;
            if (u.Seen == null) u.Seen = Now;
            return Now - u.Seen.Value >= TimeSpan.FromSeconds(2);
        }

        /// <summary>Helios answers again: which of it went through, and SolidWorks is brought in step with that.</summary>
        private async Task SettleUnsure()
        {
            if (_unsure.Count == 0 || !Live || Busy != null || _sw.Hold || !_sw.Calm) return;
            foreach (var u in _unsure.ToList())
            {
                // It is still at it.
                if (_working.ContainsKey(Key(u.Path))) { u.At = Now; u.Seen = null; continue; }
                if (!ListKnows(u)) continue;
                var r = await _b.Status(u.Path);
                // Only with SolidWorks at rest can its document be brought in step.
                if (!r.Ok || r.Json == null || !await Rest(1500) || !_unsure.Remove(u)) continue;
                var f = VaultItem.From(r.Json);
                var here = VaultItem.HereOf(Json.Str(r.Json, "here"));
                var now = Json.Long(Json.Obj(r.Json, "latest"), "versionNum");
                bool mine = f.Tracked && f.Who == Who.Me, open = _sw.IsOpen(u.Path), through;
                var item = new VaultItem { Path = u.Path, Name = u.Name };
                string said, undone = null;
                switch (u.Kind)
                {
                    case Unsure.Kinds.CheckOut:
                        through = mine;
                        said = mine ? u.Name + " is checked out to you: it went through." : u.Name + " was not checked out.";
                        if (through && open)
                        {
                            // It may have got the newest version first. Only what was the newest
                            // before is sure to be what SolidWorks shows.
                            if (u.Current && !_owed.Contains(Key(u.Path))) _sw.SetWritable(u.Path, true);
                            else if (!Reread(item, false, discard: false))
                            {
                                Owe(u.Path);
                                undone = " SolidWorks still shows the older one: close it without saving and open it again.";
                            }
                        }
                        break;
                    case Unsure.Kinds.CheckIn:
                        through = f.Tracked && !mine;
                        said = mine ? u.Name + " was not checked in. It is still checked out to you."
                            : now != null && u.Latest != null && now <= u.Latest ? u.Name + " is no longer checked out to you, and the vault has no newer version of it. Look at it in Helios."
                            : u.Name + " was checked in" + (now != null ? " as v" + now : "") + ": it went through.";
                        // Saved again meanwhile: that newer edit stays the person's.
                        if (through && open && here != Here.Edited) _sw.SetWritable(u.Path, false);
                        if (mine && u.Note != null && Line == null) Line = new Line { Kind = Line.Kinds.CheckIn, Paths = { u.Path }, Note = u.Note };
                        break;
                    case Unsure.Kinds.Get:
                        through = here == Here.Current;
                        said = through ? "The newest version of " + u.Name + " is here: it went through." : u.Name + " is as it was: the newest version did not come.";
                        if (through && open && !Reread(item, !mine, discard: false))
                        {
                            Owe(u.Path);
                            said = "The newest version of " + u.Name + " is on disk.";
                            undone = " SolidWorks still shows the older one: close it without saving and open it again.";
                        }
                        // It is as it was, and so is what SolidWorks shows.
                        else if (!through && here != Here.Unknown) _owed.Remove(Key(u.Path));
                        break;
                    case Unsure.Kinds.Undo:
                        through = !mine;
                        said = mine ? "The check-out of " + u.Name + " was not undone. It is still yours." : "The check-out of " + u.Name + " is undone: it went through.";
                        if (through && open && here != Here.Edited) _sw.SetWritable(u.Path, false);
                        break;
                    default:
                        through = f.Tracked;
                        said = through ? u.Name + " is in the vault, checked out to " + (mine ? "you" : "somebody else") + ": it went through." : u.Name + " was not added.";
                        break;
                }
                _synced = null;
                Say(said + undone, through && undone == null ? Tone.Good : Tone.Bad, u.Path);
                await LookDoc(quiet: true);
                Draw();
            }
        }

        // -- the end -----------------------------------------------------------------

        private readonly List<string> _released = new List<string>();
        private bool _closed;

        private bool _paused;
        private IBridge _real;

        /// <summary>SolidWorks begins to close: nothing is asked of it, nothing is read again.</summary>
        public void Pause()
        {
            if (_closed) return;
            _paused = true;
            _closed = true;
            _sw.Closed = true;
            _real = _b;
            try { _b.Stop(); } catch { /* it is gone */ }
            _b = new ClosedBridge();
        }

        /// <summary>It did not after all. What was under way is not known, and what SolidWorks had let go of is to be read again.</summary>
        public void Resume()
        {
            if (!_paused) return;
            _paused = false;
            _closed = false;
            _sw.Closed = false;
            _sw.Hold = false;
            _b = _real;
            try { _b.Start(); } catch { /* it looks gone then */ }
            foreach (var p in _released) Owe(p);
            _released.Clear();
            Busy = null;
            _busyPath = null;
            CanStop = false;
            _polling = _beating = false;
            if (_sent != null)
            {
                _sent.At = Now;
                _unsure.RemoveAll(u => Same(u.Path, _sent.Path));
                _unsure.Add(_sent);
                Say("SolidWorks was closing while " + Doing(_sent.Kind) + " " + _sent.Name + ". It may or may not have gone through. This says which as soon as Helios answers.", Tone.Bad, _sent.Path);
                _sent = null;
            }
            Due = true;
            Draw();
        }

        /// <summary>It can be seen: somebody may be looking at it.</summary>
        public bool Visible = true;

        /// <summary>The pane is closing, on SolidWorks's thread. What SolidWorks had let go of it gets
        /// back; after that nothing here touches it, whatever still comes back from Helios.</summary>
        public void Close()
        {
            if (_closed && !_paused) return;
            bool ending = _paused;
            _paused = false;
            _closed = true;
            if (ending) _released.Clear();
            // Only while it can be asked: on its way out it has nothing to give back to.
            if (_released.Count > 0 && _sw.Calm)
                foreach (var p in _released.ToList())
                    Reread(new VaultItem { Path = p, Name = VaultItem.FileName(p) }, false, discard: false);
            _released.Clear();
            _sw.Closed = true;
            Changed = null;
            PictureCame = null;
            WatchChanged = null;
            try { _b.Stop(); } catch { /* it is gone */ }
            // What comes back now asks nothing more.
            _b = new ClosedBridge();
        }
    }
}

using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;

namespace HeliosVault
{
    /// <summary>What a drag takes along, or why there is none.</summary>
    internal sealed class DragAsk
    {
        public List<string> Paths = new List<string>();
        /// <summary>Why it cannot be dragged. Null: it can.</summary>
        public string Why;
        /// <summary>It can, and this is said first.</summary>
        public string Warn;
        /// <summary>What getting would help with.</summary>
        public List<string> Get = new List<string>();
    }

    /// <summary>
    /// Dragging files out of the pane, into an assembly or wherever else files are taken.
    ///
    /// Windows runs a message loop of its own for as long as the button is down, on
    /// SolidWorks's thread: our timers, what comes back from Helios and SolidWorks's own events
    /// all go on in there, inside SolidWorks's handling of the drop too. So nothing of ours
    /// touches SolidWorks or redraws the row that is dragged until it is over: it counts as a
    /// call that is under way (<see cref="GuardedSw"/>). Only whether Helios is there is still
    /// asked. Closing ends the drag, and what comes after it finds a pane that is gone.
    /// </summary>
    internal sealed partial class PaneController
    {
        public bool Dragging { get; private set; }
        /// <summary>The one under way is to be called off.</summary>
        public bool DragOver => _closed;
        private bool _drawAfter;

        private const int MaxDragged = 500;
        /// <summary>Windows gives no item for a longer path.</summary>
        private const int MaxDragPath = 259;

        /// <summary>`folders`: picked along with them.</summary>
        public DragAsk AskDrag(IEnumerable<VaultItem> items, int folders = 0)
        {
            var all = items.Where(i => i?.Path != null).ToList();
            var a = new DragAsk();
            if (all.Count == 0) { a.Why = folders > 0 ? "Only files are dragged out, not folders." : "There is no file to drag."; return a; }
            if (folders > 0) { a.Why = folders == 1 ? "A folder is picked as well. Only files are dragged out: pick them without it." : folders + " folders are picked as well. Only files are dragged out: pick them without those."; return a; }
            if (all.Count > MaxDragged) { a.Why = "These are " + all.Count + " files. " + MaxDragged + " can be dragged at a time."; return a; }
            if (VaultRoot != null && System.Text.RegularExpressions.Regex.IsMatch(VaultRoot, "^[A-Za-z]:[/\\\\]*$")) { a.Why = "The Helios folder is a whole drive, so nothing is dragged out of it. Choose a folder on it in Helios."; return a; }
            VaultItem First(Func<VaultItem, bool> f) => all.FirstOrDefault(f);

            var inside = First(i => i.Virtual);
            if (inside != null) { a.Why = inside.Name + " is saved inside the assembly. It is no file of its own."; return a; }
            var lost = First(i => i.Lost);
            if (lost != null) { a.Why = lost.Name + " was not found."; return a; }
            var self = First(i => Doc != null && Doc.IsAssembly && Same(i.Path, Doc.Path));
            if (self != null) { a.Why = self.Name + " is the open assembly. It cannot be put in itself."; return a; }
            var away = all.Where(i => i.Tracked && i.Here == Here.NotHere).ToList();
            if (away.Count > 0)
            {
                a.Why = away.Count == 1 ? away[0].Name + " is not on this computer." : away.Count + " of these " + all.Count + " files are not on this computer.";
                a.Get = away.Select(i => i.Path).ToList();
                return a;
            }
            var odd = First(i => i.Unread || (i.Tracked && i.Here == Here.Unknown) || (!i.Tracked && i.Load != Load.Loaded && !i.OnDisk));
            if (odd != null) { a.Why = "It is not known yet whether " + odd.Name + " is on this computer."; return a; }
            var outside = First(i => !UnderRoot(i.Path));
            if (outside != null) { a.Why = outside.Name + " is outside the Helios folder. Teammates would open the assembly with it missing."; return a; }
            var tooLong = First(i => i.Path.Length > MaxDragPath);
            if (tooLong != null) { a.Why = "The path of " + tooLong.Name + " has " + tooLong.Path.Length + " characters. Windows drags no path longer than " + MaxDragPath + "."; return a; }
            var newer = First(i => i.TooNew);
            if (newer != null) { a.Why = newer.Name + " was saved in SolidWorks " + newer.SavedIn + ". This one is " + SwYear() + " and cannot open it."; return a; }

            a.Paths = all.Select(i => i.Path).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
            var older = all.Where(i => i.Here == Here.Behind).ToList();
            if (older.Count > 0)
            {
                a.Get = older.Select(i => i.Path).ToList();
                a.Warn = older.Count > 1 ? older.Count + " of these are older here than in the vault."
                    : older[0].Name + " is older here" + (older[0].LocalVersion != null && older[0].LatestNum != null ? ": v" + older[0].LocalVersion + ", and the vault has v" + older[0].LatestNum + "." : " than in the vault.");
            }
            else if (First(i => i.Match == Match.Name) is VaultItem named) a.Warn = named.Name + " was found by its name only, so it may be another part.";
            else if (!Live) a.Warn = NotNow + " This may not be the newest.";
            return a;
        }

        /// <summary>SolidWorks rests. Asked when the button goes down: while it is down SolidWorks may say nothing more.</summary>
        public bool Rests => _sw.RestedNow;

        /// <summary>Why none can begin this moment, or null. Asked with the button down, so there is nothing to wait for.</summary>
        private string NoDragNow(bool rested) => Busy != null ? "Wait until this is done: " + Busy + "." : !_sw.Calm || !(rested || _sw.RestedNow) ? "SolidWorks is busy. Try again in a moment." : null;

        /// <summary>
        /// What is in the way is said before it begins, and nothing is got or checked out by it.
        /// `run` is Windows's own drag: it comes back when the files were let go of (true) or not.
        /// `rested`: SolidWorks did when the button went down.
        /// </summary>
        public bool Drag(IEnumerable<VaultItem> items, Func<List<string>, bool> run, int folders = 0, bool rested = false)
        {
            if (_closed || Dragging) return false;
            var a = AskDrag(items, folders);
            var now = NoDragNow(rested);
            var why = now ?? a.Why;
            if (why != null)
            {
                Say(why, Tone.Bad);
                if (now == null && a.Get.Count > 0) Offer(a.Get.Count == 1 ? "Get it" : "Get " + a.Get.Count, a.Get);
                Draw();
                return false;
            }
            if (a.Warn != null)
            {
                Say(a.Warn, Tone.Plain);
                if (a.Get.Count > 0) Offer("Get newest", a.Get);
                Draw();
            }
            bool dropped = false;
            Dragging = true;
            _sw.Enter();
            try { dropped = run(a.Paths); }
            catch { /* Windows would not: nothing was dropped */ }
            finally
            {
                _sw.Leave();
                Dragging = false;
            }
            if (_closed) return dropped;
            if (_drawAfter || a.Warn != null) { _drawAfter = false; Draw(); }
            try { if (PicturesAfter) { PicturesAfter = false; PictureCame?.Invoke(); } } catch { /* drawn with the next change */ }
            if (dropped) _ = AfterDrop();
            return dropped;
        }

        private bool PicturesAfter;

        private void Offer(string text, List<string> paths)
        {
            if (Note == null) return;
            Note.ActText = text;
            Note.Act = () => { _ = Get(paths); };
        }

        /// <summary>What SolidWorks made of it: soon, and once more, as a large part takes a moment to come in.</summary>
        private Task AfterDrop() => Run(async () =>
        {
            foreach (var ms in new[] { 300, 2500 })
            {
                await Wait(ms);
                if (_closed || Dragging) return;
                await Settled();
                if (_closed || Dragging) return;
                await LookDoc(quiet: true);
                if (Tab == Tab.Parts) await LookParts(quiet: false);
                Draw();
            }
        });
    }
}

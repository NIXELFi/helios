using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;

namespace HeliosVault
{
    /// <summary>What the pane does. Helios decides and refuses; this keeps SolidWorks in step.</summary>
    internal sealed partial class PaneController
    {
        private VaultItem Find(string path) =>
            (File != null && Same(File.Path, path) ? File : null)
            // Chosen in the vault itself, it is that file, whatever an assembly guessed.
            ?? (Tab == Tab.Vault ? Hits?.FirstOrDefault(p => Same(p.Path, path)) ?? Files?.FirstOrDefault(p => Same(p.Path, path)) : null)
            ?? Parts?.FirstOrDefault(p => Same(p.Path, path)) ?? Yours?.FirstOrDefault(p => Same(p.Path, path))
            ?? Hits?.FirstOrDefault(p => Same(p.Path, path)) ?? Files?.FirstOrDefault(p => Same(p.Path, path))
            ?? new VaultItem { Path = path, Name = VaultItem.FileName(path), Tracked = true };

        /// <summary>Nothing is done to a file that was only found by its name, from the list that found it.</summary>
        private string Guess(VaultItem f) =>
            f.Lost ? f.Name + " was not found, so there is nothing to act on."
            : f.Match == Match.Name ? f.Name + " was found by its name only, so it may be another part. Find it in Vault to be sure, and do it there." : null;

        public Task CheckOut(IEnumerable<string> paths) => Over(paths, "Checking out", "Checked out", CheckOutOne);
        public Task Get(IEnumerable<string> paths) => Over(paths, "Getting", "Got", GetOne);

        /// <summary>One file or many, one after the other. What went wrong stays in the note.</summary>
        private Task Over(IEnumerable<string> paths, string doing, string done, Func<VaultItem, Task<string>> one) => Run(async () =>
        {
            if (Busy != null) return;
            var all = paths.Select(Find).Where(i => !i.Virtual).ToList();
            if (all.Count == 0) return;
            Note = null;
            Line = null;
            _stop = false;
            _done = null;
            CanStop = all.Count > 1;
            int ok = 0;
            var bad = new List<string>();
            try
            {
                for (int i = 0; i < all.Count && !_stop; i++)
                {
                    Busy = all.Count == 1 ? doing + " " + all[i].Name : doing + " " + (i + 1) + " of " + all.Count;
                    Draw();
                    var why = await one(all[i]);
                    if (why == null) ok++;
                    else bad.Add(all.Count == 1 || why.StartsWith(all[i].Name, StringComparison.OrdinalIgnoreCase) ? why : all[i].Name + ": " + why);
                    if (Conn == Conn.Off) break;
                }
            }
            finally
            {
                Busy = null;
                CanStop = false;
            }
            var said = Note; // a document SolidWorks could not read again comes before a success
            if (all.Count > 1) Say(Words.RunResult(done, ok, all.Count, bad, _stop) + (said != null ? " " + said.Text : ""), bad.Count > 0 || said != null ? Tone.Bad : Tone.Good);
            else if (bad.Count > 0) Say(bad[0], Tone.Bad, all[0].Path);
            else if (said == null && _done != null) Say(_done, Tone.Good, all[0].Path);
            _done = null;
            _all = null;
            // What was done here is in step already, and a file saved again meanwhile must stay writable.
            _synced = null;
            await LookDoc(quiet: true);
            await LookTab();
            Draw();
        });
        /// <summary>What a single run has to say when it went well.</summary>
        private string _done;

        public void Stop()
        {
            _stop = true;
            CanStop = false;
            Draw();
        }

        private string Why(BridgeResult r)
        {
            if (r.Unreachable)
            {
                Conn = Conn.Off;
                return "Helios is not running. Open it and try again.";
            }
            return Words.Refusal(r.Error);
        }

        /// <summary>
        /// Run something that may put a newer copy on disk. SolidWorks holds the file of a
        /// document it has open, so that could never work: it lets go first, and reads the
        /// file again after, whichever way it went. Only for a document with no unsaved
        /// changes, which is looked at again right before it is read.
        /// </summary>
        private async Task<BridgeResult> Replacing(VaultItem f, Func<Task<BridgeResult>> work, Func<BridgeResult, bool> readOnlyAfter)
        {
            bool let = _sw.IsOpen(f.Path) && _sw.IsDirty(f.Path) == false && _sw.ReleaseFile(f.Path);
            BridgeResult r = null;
            try { r = await work(); }
            finally
            {
                if (let && !_sw.Reload(f.Path, r == null || readOnlyAfter(r), discard: false))
                    Say(f.Name + " could not be read again by SolidWorks. Close it and open it.", Tone.Bad, f.Path);
            }
            return r;
        }

        /// <summary>
        /// Reading an assembly or a drawing again may read what it uses again as well, and
        /// with it what somebody changed there and did not save. Not known counts as changed.
        /// </summary>
        private bool MayLoseOthers(VaultItem f)
        {
            if ((f.Name ?? "").EndsWith(".sldprt", StringComparison.OrdinalIgnoreCase) || !_sw.IsOpen(f.Path)) return false;
            var all = _sw.Unsaved();
            return all == null || all.Any(d => d.Dirty && !Same(d.Path, f.Path));
        }

        private static string SaveOthers(VaultItem f) =>
            "Other files have unsaved changes in SolidWorks, and reading " + f.Name + " again could lose them. Save or close them first.";

        private async Task<string> CheckOutOne(VaultItem f)
        {
            if (f.Here == Here.Behind && MayLoseOthers(f)) return SaveOthers(f);
            if (Guess(f) != null) return Guess(f);
            // Older here: the check-out gets the newest version first.
            bool older = f.Here == Here.Behind;
            var r = older ? await Replacing(f, () => _b.CheckOut(f.Path), x => !x.Ok) : await _b.CheckOut(f.Path);
            if (!r.Ok) return Why(r);
            bool fetched = Json.Bool(r.Json, "fetched");
            if (fetched && !older && _sw.IsOpen(f.Path))
            {
                // It was older and nobody had said so yet: what SolidWorks shows is the older one.
                if (_sw.IsDirty(f.Path) != false || MayLoseOthers(f) || !_sw.Reload(f.Path, false, discard: false))
                    return f.Name + " is checked out to you and the newest version is on disk, but SolidWorks still shows the older one. Close it without saving and open it again.";
            }
            else if (_sw.IsOpen(f.Path)) _sw.SetWritable(f.Path, true);
            if (fetched) _done = "Got the newest version and checked it out.";
            return null;
        }

        private async Task<string> GetOne(VaultItem f)
        {
            if (f.Lost) return Guess(f);
            if (_sw.IsOpen(f.Path) && _sw.IsDirty(f.Path) != false)
                return f.Name + " has unsaved changes in SolidWorks, so it was left as it is.";
            if (MayLoseOthers(f)) return SaveOthers(f);
            var r = await Replacing(f, () => _b.GetLatest(f.Path), _ => f.Who != Who.Me);
            if (!r.Ok) return Why(r);
            _done = "Got the newest version.";
            return null;
        }

        public Task Add() => Run(async () =>
        {
            var f = File;
            if (f == null || Busy != null || !CanAdd) return;
            Note = null;
            if (!_sw.Save(f.Path))
            {
                Say("SolidWorks could not save it, so it was not added.", Tone.Bad, f.Path);
                Draw();
                return;
            }
            Busy = "Adding " + f.Name;
            Draw();
            BridgeResult r;
            try { r = await _b.Add(f.Path); }
            finally { Busy = null; }
            Say(r.Ok ? "It is in the vault, checked out to you. Check it in so others see it." : Why(r), r.Ok ? Tone.Good : Tone.Bad, f.Path);
            _all = null;
            // What was done here is in step already, and a file saved again meanwhile must stay writable.
            _synced = null;
            await LookDoc(quiet: true);
            Draw();
        });

        // -- check in ------------------------------------------------------------

        public void AskCheckIn(IEnumerable<string> paths)
        {
            if (Busy != null) return;
            Line = new Line { Kind = Line.Kinds.CheckIn, Paths = paths.ToList() };
            Note = null;
            Draw();
        }

        public void AskUndo(string path)
        {
            if (Busy != null) return;
            var f = Find(path);
            bool dirty = _sw.IsOpen(path) && _sw.IsDirty(path) != false;
            // Not known counts as changed: nothing may be lost that nobody was told of.
            bool changed = dirty || f.Here != Here.Current;
            var to = f.LatestNum != null ? "v" + f.LatestNum : "the vault version";
            Line = new Line
            {
                Kind = changed ? Line.Kinds.UndoLosing : Line.Kinds.Undo,
                Paths = { path },
                Why = !changed ? f.Name + " has no changes. Others can check it out again."
                    : f.Here == Here.Current ? "Your unsaved changes in SolidWorks are lost. " + f.Name + " goes back to " + to + "."
                    : f.Here == Here.Unknown ? "Any edits you made to " + f.Name + " are deleted. It goes back to " + to + "."
                    : "Your edits to " + f.Name + " are deleted from this computer. It goes back to " + to + ".",
            };
            Note = null;
            Draw();
        }

        public void CancelLine()
        {
            Line = null;
            Draw();
        }

        public Task CommitLine() => Line == null ? Task.CompletedTask
            : Line.Kind == Line.Kinds.CheckIn ? CommitCheckIn(Line) : CommitUndo(Line);

        private Task CommitCheckIn(Line line)
        {
            var note = line.Note;
            return Over(line.Paths, "Checking in", "Checked in", async f =>
            {
                if (Guess(f) != null) return Guess(f);
                // A check-in reads the disk. Not saved means not in it, so that is no check-in.
                if (_sw.IsOpen(f.Path) && !_sw.Save(f.Path)) return "SolidWorks could not save it, so it was not checked in.";
                var r = await _b.CheckIn(f.Path, note);
                if (!r.Ok) return Why(r);
                var res = Json.Obj(r.Json, "result");
                if (Json.Bool(res, "savedAgain"))
                {
                    _done = f.Name + " was saved again during the check-in. The newer edit is still writable here: check it out and in again to keep it.";
                    return null;
                }
                if (_sw.IsOpen(f.Path)) _sw.SetWritable(f.Path, false);
                var n = Json.Long(res, "versionNum");
                _done = n != null ? "Checked in v" + n + "." : "Checked in.";
                return null;
            });
        }

        private Task CommitUndo(Line line) => Run(async () =>
        {
            if (Busy != null) return;
            var f = Find(line.Paths[0]);
            bool losing = line.Kind == Line.Kinds.UndoLosing;
            bool open = _sw.IsOpen(f.Path);
            if (losing && MayLoseOthers(f))
            {
                Say(SaveOthers(f), Tone.Bad, f.Path);
                Draw();
                return;
            }
            // Asked before SolidWorks lets go of anything: a refusal then costs nothing.
            if (losing && open && Api >= 3)
            {
                Busy = "Undoing the check-out of " + f.Name;
                Draw();
                var c = await _b.CancelCheckOut(f.Path, true, check: true);
                Busy = null;
                if (!c.Ok)
                {
                    Line = null;
                    Say(Why(c), Tone.Bad, f.Path);
                    Draw();
                    return;
                }
            }
            // Changed since the question was asked: that is another question.
            if (!losing && open && _sw.IsDirty(f.Path) != false) { AskUndo(f.Path); return; }
            Line = null;
            Note = null;
            Busy = "Undoing the check-out of " + f.Name;
            Draw();
            // Yes was said to losing it, so SolidWorks lets go of it too. Otherwise nothing on disk changes.
            bool let = losing && open && _sw.ReleaseFile(f.Path);
            BridgeResult r = null;
            try { r = await _b.CancelCheckOut(f.Path, losing); }
            finally
            {
                Busy = null;
                bool gone = r != null && r.Ok && !Json.Bool(r.Json, "savedAgain");
                // Discarded only what was agreed to, and only when it really went back.
                if (let && (gone || _sw.IsDirty(f.Path) == false))
                {
                    if (!_sw.Reload(f.Path, gone, discard: gone))
                        Say(f.Name + " could not be read again by SolidWorks. Close it and open it.", Tone.Bad, f.Path);
                }
                // Refused, with unsaved changes: saved, they are kept and SolidWorks has its file
                // again. It is still checked out, so its copy is the person's to write.
                else if (let && !_sw.Save(f.Path))
                    Say(f.Name + " could not be saved again by SolidWorks. Save it under another name to keep your changes.", Tone.Bad, f.Path);
            }
            if (r.Ok)
            {
                if (Json.Bool(r.Json, "savedAgain"))
                    Say(f.Name + " was saved again meanwhile. It is no longer checked out to you, and the newer edit is still writable here.", Tone.Bad, f.Path);
                else if (open && !let) _sw.SetWritable(f.Path, false);
                if (Note == null) Say("The check-out is undone.", Tone.Good, f.Path);
            }
            else if (!losing && r.Code == "local_changes")
            {
                Line = new Line
                {
                    Kind = Line.Kinds.UndoLosing,
                    Paths = { f.Path },
                    Why = f.Name + " has changes after all. They are deleted from this computer. It goes back to the vault version.",
                };
            }
            else Say(Why(r) + (Note != null ? " " + Note.Text : ""), Tone.Bad, f.Path);
            _all = null;
            // What was done here is in step already, and a file saved again meanwhile must stay writable.
            _synced = null;
            await LookDoc(quiet: true);
            await LookTab();
            Draw();
        });

        // -- going somewhere -----------------------------------------------------

        public void Open(string path)
        {
            var why = _sw.Open(path);
            if (why != null) Say(why, Tone.Bad);
            Draw();
        }

        public void Insert(string path)
        {
            var why = _sw.Insert(path);
            Say(why ?? VaultItem.FileName(path) + " is in the assembly, at its origin.", why == null ? Tone.Good : Tone.Bad);
            Draw();
        }

        /// <summary>Why this cannot go in the open assembly, or null.</summary>
        public string InsertWhy(VaultItem i)
        {
            if (Doc == null || !Doc.IsAssembly) return "Open an assembly first";
            var n = (i.Name ?? "").ToLowerInvariant();
            if (!n.EndsWith(".sldprt") && !n.EndsWith(".sldasm")) return "Only parts and assemblies";
            if (Same(i.Path, Doc.Path)) return "It is the open assembly";
            return i.Here == Here.NotHere ? "It is not on this computer" : null;
        }

        public Task Show(string path) => Run(async () =>
        {
            var r = await _b.Show(path);
            if (r.Unknown) Say("This needs a newer Helios.", Tone.Bad);
            else if (!r.Ok) Say(Why(r), Tone.Bad);
            Draw();
        });

        public void Explorer(string path) => _sw.ShowInExplorer(path);
        public void Copy(string text) => _sw.Copy(text);
        public bool CanStartHelios => _sw.CanStartHelios;
        public void StartHelios() => _sw.StartHelios();
    }
}

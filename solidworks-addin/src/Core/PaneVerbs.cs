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
            // Where it was pressed comes first: the file in front, or in the list on show. What an
            // assembly guessed from a name says nothing of a file chosen elsewhere.
            (Tab == Tab.Parts ? Parts?.FirstOrDefault(p => Same(p.Path, path))
                : Tab == Tab.Yours ? Yours?.FirstOrDefault(p => Same(p.Path, path))
                : Tab == Tab.Vault ? Hits?.FirstOrDefault(p => Same(p.Path, path)) ?? Files?.FirstOrDefault(p => Same(p.Path, path)) : null)
            ?? (File != null && Same(File.Path, path) ? File : null)
            ?? (Tab == Tab.File ? Yours?.FirstOrDefault(p => Same(p.Path, path)) : null)
            ?? Parts?.FirstOrDefault(p => Same(p.Path, path)) ?? Yours?.FirstOrDefault(p => Same(p.Path, path))
            ?? Hits?.FirstOrDefault(p => Same(p.Path, path)) ?? Files?.FirstOrDefault(p => Same(p.Path, path))
            ?? new VaultItem { Path = path, Name = VaultItem.FileName(path), Tracked = true };

        /// <summary>Nothing is done to a file that was only found by its name, from the list that found it.</summary>
        private string Guess(VaultItem f) =>
            f.Lost ? f.Name + " was not found, so there is nothing to act on."
            : f.Match == Match.Name ? f.Name + " was found by its name only, so it may be another part. Find it in Vault to be sure, and do it there." : null;

        public Task CheckOut(IEnumerable<string> paths) => Over(paths, "Checking out", "Checked out", CheckOutOne);
        public Task Get(IEnumerable<string> paths) => Over(paths, "Getting", "Got", GetOne);

        /// <summary>What was asked for and cannot be sent is kept as it was asked.</summary>
        private void AskAgain(Line line, List<string> paths)
        {
            if (line == null || paths.Count == 0 || Line != null) return;
            Line = new Line { Kind = line.Kind, Paths = paths, Note = line.Note, Why = line.Why };
        }

        /// <summary>One file or many, one after the other. What went wrong stays in the note.</summary>
        private Task Over(IEnumerable<string> paths, string doing, string done, Func<VaultItem, Task<string>> one, Line asked = null) => Run(async () =>
        {
            if (Blocked()) return;
            var all = paths.Select(Find).Where(i => !i.Virtual).ToList();
            if (all.Count == 0) return;
            Note = null;
            Line = null;
            _stop = false;
            _done = null;
            _cut = false;
            _refused = false;
            CanStop = all.Count > 1;
            int ok = 0, at = 0;
            var bad = new List<string>();
            var notSent = new List<string>();
            try
            {
                for (int i = 0; i < all.Count && !_stop; i++)
                {
                    at = i + 1;
                    _busyPath = all[i].Path;
                    Busy = all.Count == 1 ? doing + " " + all[i].Name : doing + " " + (i + 1) + " of " + all.Count;
                    Draw();
                    await Settled();
                    if (_closed) return;
                    var why = StillUnsure(all[i]) ?? await one(all[i]);
                    if (_closed) return;
                    if (why == null) ok++;
                    else bad.Add(all.Count == 1 || why.IndexOf(all[i].Name, StringComparison.OrdinalIgnoreCase) >= 0 ? why : all[i].Name + ": " + why);
                    // Cut off, or nobody there: the rest is not tried into the dark.
                    if (_refused) notSent.Add(all[i].Path);
                    if (_cut || _refused) break;
                }
            }
            finally
            {
                Done_();
                CanStop = false;
            }
            var said = Note; // a document SolidWorks could not read again comes before a success
            if (all.Count > 1) Say(Words.RunResult(done, ok, all.Count, bad, _stop, _cut || _refused ? all.Skip(at).Select(f => f.Name).ToList() : null) + (said != null ? " " + said.Text : ""), bad.Count > 0 || said != null ? Tone.Bad : Tone.Good);
            else if (bad.Count > 0) Say(bad[0], Tone.Bad, all[0].Path);
            else if (said == null && _done != null) Say(_done, Tone.Good, all[0].Path);
            _done = null;
            _all = null;
            if (_cut || _refused) { notSent.AddRange(all.Skip(at).Select(f => f.Path)); AskAgain(asked, notSent); }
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

        /// <summary>Nobody was there to be asked: nothing was done, and the next one would go the same way.</summary>
        private bool _refused;

        private string Why(BridgeResult r)
        {
            if (r.Unreachable || r.Stranger)
            {
                _refused = true;
                return r.Stranger ? r.Error + " Nothing was done." : "Helios is not running, so nothing was done.";
            }
            // Where Helios says itself that it cannot: the same for the next one.
            if (r.Code == "ui_not_ready" || r.Code == "not_ready" || r.Code == "no_session" || r.Code == "sign_in_ran_out") _refused = true;
            return Words.Refusal(r.Error);
        }

        /// <summary>
        /// Run something that may put a newer copy on disk. SolidWorks holds the file of a
        /// document it has open, so that could never work: it lets go first, and reads the
        /// file again after, whichever way it went. Only for a document with no unsaved
        /// changes, which is looked at again right before it is read.
        /// </summary>
        private async Task<(BridgeResult R, bool Shown)> Replacing(VaultItem f, Func<Task<BridgeResult>> work, Func<BridgeResult, bool> readOnlyAfter)
        {
            bool let = _sw.IsOpen(f.Path) && _sw.IsDirty(f.Path) == false && _sw.ReleaseFile(f.Path);
            if (let) _released.Add(f.Path);
            BridgeResult r = null;
            bool shown = false;
            try { r = await work(); }
            finally
            {
                // Never in the middle of something of its own.
                await Settled();
                // Not known whether it was done counts as done: the disk may be newer.
                bool newer = r == null || r.Ok || r.Unsure;
                if (!_closed)
                {
                    if (let) _released.Remove(f.Path);
                    // Closed meanwhile: there is nothing to read again.
                    bool open = _sw.IsOpen(f.Path);
                    shown = !open || ((let || newer) && Reread(f, r == null || readOnlyAfter(r), discard: false));
                    if (open && !shown && newer) Owe(f.Path);
                    else if (open && !shown && let) Say(f.Name + " could not be read again by SolidWorks. Close it and open it.", Tone.Bad, f.Path);
                }
            }
            return (r, shown);
        }

        /// <summary>
        /// Reading an assembly or a drawing again may read what it uses again as well, and
        /// with it what somebody changed there and did not save. Not known counts as changed.
        /// </summary>
        private bool MayLoseOthers(VaultItem f)
        {
            if ((f.Name ?? "").EndsWith(".sldprt", StringComparison.OrdinalIgnoreCase) || !_sw.IsOpen(f.Path)) return false;
            var all = _sw.Unsaved(all: true);
            return all == null || all.Any(d => d.Dirty && !Same(d.Path, f.Path));
        }

        private static string SaveOthers(VaultItem f) =>
            "Other files have unsaved changes in SolidWorks, and reading " + f.Name + " again could lose them. Save or close them first.";

        private async Task<string> CheckOutOne(VaultItem f)
        {
            var owes = await Owes(f);
            if (owes != null) return owes;
            if (f.Here == Here.Behind && MayLoseOthers(f)) return SaveOthers(f);
            if (Guess(f) != null) return Guess(f);
            // Older here: the check-out gets the newest version first.
            bool older = f.Here == Here.Behind, shown = true;
            BridgeResult r;
            Now_(Unsure.Kinds.CheckOut, f);
            if (older) (r, shown) = await Replacing(f, () => _b.CheckOut(f.Path), x => !x.Ok);
            else r = await _b.CheckOut(f.Path);
            if (!r.Ok) return NotKnown(r, Unsure.Kinds.CheckOut, f) ?? Why(r);
            bool fetched = Json.Bool(r.Json, "fetched");
            // `reload`: newer bytes were put here before, and SolidWorks may hold the older ones.
            bool newer = older || fetched || Json.Bool(r.Json, "reload");
            await Settled();
            if (_closed) return null;
            if (_sw.IsOpen(f.Path))
            {
                if (newer && !older) shown = Reread(f, false, discard: false);
                if (newer && !shown)
                {
                    Owe(f.Path);
                    return TakenOlder(f);
                }
                if (older || !newer) _sw.SetWritable(f.Path, true);
            }
            if (fetched) _done = "Got the newest version and checked it out.";
            return null;
        }

        private async Task<string> GetOne(VaultItem f)
        {
            if (f.Lost) return Guess(f);
            if (_sw.IsOpen(f.Path) && _sw.IsDirty(f.Path) != false)
                return f.Name + " has unsaved changes in SolidWorks, so it was left as it is.";
            if (MayLoseOthers(f)) return SaveOthers(f);
            Now_(Unsure.Kinds.Get, f);
            var (r, shown) = await Replacing(f, () => _b.GetLatest(f.Path), _ => f.Who != Who.Me);
            if (!r.Ok) return NotKnown(r, Unsure.Kinds.Get, f) ?? Why(r);
            if (!shown) return "The newest version of " + f.Name + " is on disk, but SolidWorks still shows the older one. Close it without saving and open it again.";
            _done = "Got the newest version.";
            return null;
        }

        public Task Add() => Run(async () =>
        {
            var f = File;
            if (f == null || !CanAdd || Blocked()) return;
            if (StillUnsure(f) != null) { Say(StillUnsure(f), Tone.Bad, f.Path); Draw(); return; }
            // Before the first wait: pressed again meanwhile, it is under way.
            Busy = "Adding " + f.Name;
            _busyPath = f.Path;
            Note = null;
            Draw();
            BridgeResult r;
            try
            {
                await Settled();
                if (_closed) return;
                if (!_sw.Save(f.Path))
                {
                    Say("SolidWorks could not save it, so it was not added.", Tone.Bad, f.Path);
                    return;
                }
                Now_(Unsure.Kinds.Add, f);
                r = await _b.Add(f.Path);
            }
            finally { Done_(); Draw(); }
            if (_closed) return;
            Say(r.Ok ? "It is in the vault, checked out to you. Check it in so others see it." : NotKnown(r, Unsure.Kinds.Add, f) ?? Why(r), r.Ok ? Tone.Good : Tone.Bad, f.Path);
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
            if (Busy != null || SwBusy()) return;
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
                var owes = await Owes(f);
                if (owes != null) return owes;
                // A check-in reads the disk. Not saved means not in it, so that is no check-in.
                if (_sw.IsOpen(f.Path) && !_sw.Save(f.Path)) return "SolidWorks could not save it, so it was not checked in.";
                Now_(Unsure.Kinds.CheckIn, f, note);
                var r = await _b.CheckIn(f.Path, note);
                if (!r.Ok) return NotKnown(r, Unsure.Kinds.CheckIn, f, note) ?? Why(r);
                await Settled();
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
            }, line);
        }

        private Task CommitUndo(Line line) => Run(async () =>
        {
            if (Blocked()) return;
            var f = Find(line.Paths[0]);
            if (StillUnsure(f) != null) { Say(StillUnsure(f), Tone.Bad, f.Path); Draw(); return; }
            bool losing = line.Kind == Line.Kinds.UndoLosing, open, let = false, shown = true, askAgain = false;
            BridgeResult r = null;
            // Before the first wait, and until the end: pressed again, or another one, it is under way.
            Busy = "Undoing the check-out of " + f.Name;
            _busyPath = f.Path;
            Draw();
            try
            {
                await Settled();
                if (_closed) return;
                open = _sw.IsOpen(f.Path);
                if (losing && MayLoseOthers(f)) { Say(SaveOthers(f), Tone.Bad, f.Path); return; }
                // Asked before SolidWorks lets go of anything: a refusal then costs nothing.
                if (losing && open && Api >= 3)
                {
                    var c = await _b.CancelCheckOut(f.Path, true, check: true);
                    await Settled();
                    if (_closed) return;
                    if (!c.Ok)
                    {
                        // Only asked: whatever came of that, nothing was done. The question stays
                        // when it could not be answered.
                        bool answered = !c.Unsure && !c.Unreachable && !c.Stranger;
                        if (answered) Line = null;
                        Say(answered ? Why(c) : "Helios did not answer, so nothing was done.", Tone.Bad, f.Path);
                        return;
                    }
                }
                // Changed since the question was asked: that is another question.
                if (!losing && open && _sw.IsDirty(f.Path) != false) { askAgain = true; return; }
                Line = null;
                Note = null;
                // Yes was said to losing it, so SolidWorks lets go of it too. Otherwise nothing on disk changes.
                let = losing && open && _sw.ReleaseFile(f.Path);
                if (let) _released.Add(f.Path);
                Now_(Unsure.Kinds.Undo, f);
                try { r = await _b.CancelCheckOut(f.Path, losing); }
                finally
                {
                    await Settled();
                    if (!_closed)
                    {
                        if (let) _released.Remove(f.Path);
                        // Closed meanwhile: there is nothing to read again.
                        bool still = open && _sw.IsOpen(f.Path);
                        bool gone = r != null && r.Ok && !Json.Bool(r.Json, "savedAgain");
                        // Discarded only what was agreed to, and only when it really went back.
                        if (still && losing && (gone || (let && _sw.IsDirty(f.Path) == false)))
                        {
                            shown = Reread(f, gone, discard: gone);
                            if (!shown)
                            {
                                Say(f.Name + " could not be read again by SolidWorks. Close it and open it.", Tone.Bad, f.Path);
                                if (gone || r == null || r.Unsure) Owe(f.Path);
                            }
                        }
                        // Refused, with unsaved changes: saved, they are kept and SolidWorks has its file
                        // again. It is still checked out, so its copy is the person's to write.
                        else if (still && let && !_sw.Save(f.Path))
                            Say(f.Name + " could not be saved again by SolidWorks. Save it under another name to keep your changes.", Tone.Bad, f.Path);
                    }
                }
            }
            finally
            {
                Done_();
                Draw();
                if (askAgain) AskUndo(f.Path);
            }
            if (_closed) return;
            if (r.Ok)
            {
                if (Json.Bool(r.Json, "savedAgain"))
                    Say(f.Name + " was saved again meanwhile. It is no longer checked out to you, and the newer edit is still writable here.", Tone.Bad, f.Path);
                // Not read again, it shows what was undone: nobody may save that.
                else if (open && (!losing || !shown) && _sw.IsOpen(f.Path)) _sw.SetWritable(f.Path, false);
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
            else Say((NotKnown(r, Unsure.Kinds.Undo, f) ?? Why(r)) + (Note != null ? " " + Note.Text : ""), Tone.Bad, f.Path);
            _all = null;
            // What was done here is in step already, and a file saved again meanwhile must stay writable.
            _synced = null;
            await LookDoc(quiet: true);
            await LookTab();
            Draw();
        });

        // -- going somewhere -----------------------------------------------------

        /// <summary>Only with SolidWorks at rest, which it is right after a press.</summary>
        private Task AtRest(Action act) => Run(async () =>
        {
            if (!await Rest(1500)) { if (!_closed) { Say("SolidWorks is busy. Try again in a moment.", Tone.Bad); Draw(); } return; }
            act();
            Draw();
        });

        /// <summary>SolidWorks opens what is its own. Anything else in a vault is only shown where it is: never run.</summary>
        public void Open(string path)
        {
            if (!Draws(path ?? "")) { _sw.ShowInExplorer(path); return; }
            _ = AtRest(() =>
            {
                var why = _sw.Open(path);
                if (why != null) Say(why, Tone.Bad);
            });
        }

        public void Insert(string path) => _ = AtRest(() =>
        {
            var why = _sw.Insert(path);
            Say(why ?? VaultItem.FileName(path) + " is in the assembly, at its origin.", why == null ? Tone.Good : Tone.Bad);
        });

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

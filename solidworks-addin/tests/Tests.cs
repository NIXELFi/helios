using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace HeliosVault.Tests
{
    /// <summary>
    /// `HeliosVault.Tests.exe` runs these; `HeliosVault.Tests.exe shots DIR` draws the pane
    /// to pictures, with no window. No packages: it builds wherever the add-in does.
    /// </summary>
    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            if (args.Length > 1 && args[0] == "shots") return Shots.All(args[1], args.Length > 2 ? args[2] : null);
            int ok = 0, bad = 0;
            foreach (var m in typeof(Tests).GetMethods(BindingFlags.Public | BindingFlags.Static | BindingFlags.DeclaredOnly))
            {
                Tests.Later = 0;
                if (args.Length > 0 && !m.Name.StartsWith(args[0], StringComparison.Ordinal)) continue;
                try { m.Invoke(null, null); ok++; }
                catch (Exception ex) { bad++; Console.WriteLine("FAIL " + m.Name + ": " + (ex.InnerException ?? ex).Message); }
            }
            Console.WriteLine(ok + " passed, " + bad + " failed");
            return bad == 0 ? 0 : 1;
        }
    }

    internal static partial class Tests
    {
        private static readonly DateTime Now = new DateTime(2026, 12, 1, 14, 0, 0);
        private const string P = "C:/Helios/CAR1/Chassis/Tab.SLDPRT", A = "C:/Helios/CAR1/Chassis/Frame.SLDASM";

        private static void Is(object got, object want, string what = "")
        {
            if (!Equals(got, want)) throw new Exception(what + " got <" + got + "> want <" + want + ">");
        }
        private static void Yes(bool b, string what) { if (!b) throw new Exception(what); }
        private static void Did(FakeSw sw, params string[] want) => Is(string.Join("; ", sw.Did), string.Join("; ", want), "SolidWorks");
        private static List<string> Writes(FakeBridge b) => b.Calls.Where(c => "checkout checkin cancel get add".Split(' ').Contains(c.Split(' ')[0])).ToList();

        /// <summary>How much later it is.</summary>
        internal static double Later;
        private static (PaneController, FakeBridge, FakeSw) New(params F[] files)
        {
            var b = new FakeBridge();
            b.All.AddRange(files);
            var sw = new FakeSw { Disk = b.Find };
            return (new PaneController(b, sw, null, () => Now.AddSeconds(Later)), b, sw);
        }
        private static F File(string path = P, string here = "current", int latest = 3, int local = 3) =>
            new F { Path = path, Folder = "CAR1/Chassis", Here = here, Latest = latest, Local = local };
        private static F Mine(F f) { f.Out = f.Mine = true; f.Since = Now.AddHours(-2); return f; }
        private static F Theirs(F f, string name = "Ann Lee") { f.Out = true; f.Holder = name; f.Since = Now.AddHours(-2); return f; }

        // -- the reason the tree was empty and the assembly all grey --------------

        public static void The_old_reading_of_a_list_read_nothing()
        {
            var text = "{\"items\":[{\"path\":\"a\"}]}";
            // As VaultTreePanel and the assembly branch read it, up to 3.9.1.
            var old = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(text);
            Yes(!(old["items"] is object[]), "a nested list is not an object[]");
            Yes(old["items"] is System.Collections.ArrayList, "it is an ArrayList");
            Is(Json.List(Json.Parse(text), "items").Count, 1);
        }

        public static void A_list_of_more_than_two_megabytes_is_read()
        {
            var text = Json.Write(new { files = Enumerable.Range(0, 20000).Select(i => new { path = "C:/Helios/CAR1/Folder/A part with a long name " + i + ".SLDPRT", name = "n", checkedOut = false, checkedOutByMe = false }).ToArray() });
            Yes(text.Length > 2 * 1024 * 1024, "bigger than the old limit");
            bool threw = false;
            try { new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(text); } catch (InvalidOperationException) { threw = true; }
            catch (ArgumentException) { threw = true; }
            Yes(threw, "the default limit refuses it");
            Is(Json.List(Json.Parse(text), "files").Count, 20000);
        }

        public static void The_parts_of_the_assembly_have_their_state()
        {
            var (c, b, sw) = New(File(A), File(), Theirs(File("C:/Helios/CAR1/Chassis/Node.SLDPRT")), File("C:/Helios/CAR1/Chassis/Old.SLDPRT", "behind", 5, 4));
            sw.Bring(A);
            sw.Components = new List<PartInfo>
            {
                new PartInfo { Path = P, Count = 4 }, new PartInfo { Path = "C:/Helios/CAR1/Chassis/Node.SLDPRT", Count = 1 }, new PartInfo { Path = "C:/Helios/CAR1/Chassis/Old.SLDPRT", Count = 1 },
                new PartInfo { Path = "C:/Temp/swx1/Part1^Frame.SLDPRT", Count = 1, Virtual = true }, new PartInfo { Path = "C:/Users/x/Desktop/Loose.SLDPRT", Count = 1 },
            };
            c.Poll().Wait();
            c.Go(Tab.Parts).Wait();
            Is(string.Join("; ", c.Parts.Select(p => p.Name + "=" + Words.RowFact(p, Now))),
                "Frame.SLDASM=; Loose.SLDPRT=Outside; Node.SLDPRT=Ann 2 hours; Old.SLDPRT=Update to v5; Tab.SLDPRT=; Part1=In assembly");
            Is(c.Parts.First(p => p.Name == "Tab.SLDPRT").Count, 4);
            c.SetAttention(true);
            Is(string.Join(",", c.ShownParts.Select(p => p.Name)), "Loose.SLDPRT,Old.SLDPRT");
            Is(c.PartsTally.Synced + " of " + c.PartsTally.Total + ". " + c.PartsTally.Rest(), "3 of 5. 1 older, 1 outside the Helios folder.");
            Is(string.Join(",", c.Workers().Select(w => w.Name + w.Count)), "Ann Lee1");
        }

        public static void A_virtual_part_is_never_asked_about_or_acted_on()
        {
            var (c, b, sw) = New();
            sw.Bring("C:/Temp/swx1/Part1^Frame.SLDPRT");
            c.Poll().Wait();
            Yes(!b.Calls.Any(x => x.StartsWith("status")), "Helios was asked about it");
            Is(Words.Fact(c.File, null, Now), "Saved inside the assembly. It is checked in with it.");
            c.CheckOut(new[] { sw.Front.Path }).Wait();
            c.Get(new[] { sw.Front.Path }).Wait();
            Is(Writes(b).Count, 0);
            Yes(!c.CanAdd, "it cannot be added");
        }

        // -- what is said ----------------------------------------------------------

        public static void Facts()
        {
            string Say(F f, bool dirty = false, int? latest = null)
            {
                var (c, b, sw) = New(f);
                sw.Bring(f.Path, dirty);
                c.Poll().Wait();
                return Words.Fact(c.File, c.Latest, Now);
            }
            Is(Say(File()), "Synced, v3. 4.2 MB.");
            Is(Say(File(here: "behind", local: 2)), "You have v2. The vault has v3.");
            Is(Say(Theirs(File())), "Ann Lee, 2 hours. v3.");
            Is(Say(Theirs(File(), null)), "Another member, 2 hours. v3.");
            Is(Say(Mine(File())), "v3, yours since 12:00 PM.");
            Is(Say(Mine(File(here: "edited", local: 0))), "v3, edited. Yours since 12:00 PM.");
            Is(Say(Mine(File()), dirty: true), "v3, unsaved in SolidWorks. Yours since 12:00 PM.");
            Is(Say(File(here: "edited", local: 0)), "Edited on this computer, not checked out.");
            Is(Say(Theirs(File(here: "edited", local: 0))), "Edited on this computer, not checked out. Ann Lee has it.");
            Is(Say(File(here: null, local: 0)), "v3.");
            Is(Words.Fact(new VaultItem { Tracked = true, Who = Who.Other }, null, Now), "Checked out by another member.");
        }

        public static void Notes_are_shown_as_people_wrote_them()
        {
            Is(Words.Note("bulk check-in"), null);
            Is(Words.Note("  "), null);
            Is(Words.Note("Moved the tab \u2014 clears the hub"), "Moved the tab, clears the hub");
            Is(Words.Note("restored from v4: wrong bolt"), "v4 put back, wrong bolt");
        }

        public static void Refusals_are_sentences()
        {
            Is(Words.Refusal("no active lock held by caller"), "You no longer have it checked out.");
            Is(Words.Refusal("the download did not complete"), "The download did not complete.");
            Is(Words.Refusal("duplicate key value violates unique constraint"), "Somebody else has just checked it out.");
            Is(Words.Refusal(null), "Helios did not say why.");
        }

        // -- a check-in -------------------------------------------------------------

        public static void A_check_in_saves_first_and_sends_the_note()
        {
            var (c, b, sw) = New(Mine(File(here: "edited")));
            sw.Bring(P, dirty: true);
            c.Poll().Wait();
            c.AskCheckIn(new[] { P });
            c.Line.Note = " Wider slot ";
            c.CommitLine().Wait();
            Is(string.Join("; ", Writes(b)), "checkin [ Wider slot ] Tab.SLDPRT");
            Did(sw, "save Tab.SLDPRT", "readonly Tab.SLDPRT");
            Is(c.Note.Text, "Checked in v4.");
            Is(c.Line, null);
        }

        public static void What_could_not_be_saved_is_not_checked_in()
        {
            var (c, b, sw) = New(Mine(File(here: "edited")));
            sw.Bring(P, dirty: true).SaveWorks = false;
            c.Poll().Wait();
            c.AskCheckIn(new[] { P });
            c.CommitLine().Wait();
            Is(Writes(b).Count, 0);
            Is(c.Note.Text, "SolidWorks could not save it, so it was not checked in.");
        }

        public static void Saved_again_during_a_check_in_stays_writable()
        {
            var (c, b, sw) = New(Mine(File(here: "edited")));
            sw.Bring(P);
            c.Poll().Wait();
            b.Next["checkin"] = p => FakeBridge.Ok(new { ok = true, result = new { ok = true, versionNum = 4, savedAgain = true } });
            c.AskCheckIn(new[] { P });
            c.CommitLine().Wait();
            Did(sw);
            Yes(c.Note.Text.Contains("saved again"), c.Note.Text);
        }

        public static void Several_go_one_after_the_other_and_say_what_failed()
        {
            string q = "C:/Helios/CAR1/Chassis/Node.SLDPRT";
            var (c, b, sw) = New(File(), File(q));
            c.Poll().Wait();
            b.Next["checkout"] = p => p == q ? FakeBridge.Bad(409, "file is already checked out") : null;
            c.CheckOut(new[] { P, q }).Wait();
            Is(string.Join("; ", Writes(b)), "checkout Tab.SLDPRT; checkout Node.SLDPRT");
            Is(c.Note.Text, "Checked out 1 of 2. Node.SLDPRT: File is already checked out.");
            Is(c.Note.Tone, Tone.Bad);
        }

        public static void Stop_ends_a_run_after_the_file_under_way()
        {
            string q = "C:/Helios/CAR1/Chassis/Node.SLDPRT";
            var (c, b, sw) = New(File(), File(q));
            c.Poll().Wait();
            b.Next["checkout"] = p => { c.Stop(); return null; };
            c.CheckOut(new[] { P, q }).Wait();
            Is(Writes(b).Count, 1);
            Is(c.Note.Text, "Stopped. Checked out 1 of 2.");
        }

        // -- nothing is lost --------------------------------------------------------

        public static void Getting_a_newer_version_lets_go_and_reads_again()
        {
            var (c, b, sw) = New(File(here: "behind", local: 2));
            sw.Bring(P);
            c.Poll().Wait();
            c.Get(new[] { P }).Wait();
            Did(sw, "release Tab.SLDPRT", "reload ro Tab.SLDPRT");
            Is(c.File.Here, Here.Current);
        }

        public static void Unsaved_changes_are_never_got_over()
        {
            var (c, b, sw) = New(File(here: "behind", local: 2));
            sw.Bring(P, dirty: true);
            c.Poll().Wait();
            c.Get(new[] { P }).Wait();
            Is(Writes(b).Count, 0);
            Did(sw);
            Yes(c.Note.Text.Contains("unsaved changes"), c.Note.Text);
        }

        public static void An_edit_made_while_the_file_was_on_its_way_stays()
        {
            var (c, b, sw) = New(File(here: "behind", local: 2));
            sw.Bring(P);
            sw.Meanwhile = () => sw.Dirty.Add(P);
            c.Poll().Wait();
            c.Get(new[] { P }).Wait();
            Did(sw, "release Tab.SLDPRT");
            Yes(sw.Dirty.Contains(P), "the edit is still there");
            Yes(c.Note.Text.Contains("still shows the older one"), c.Note.Text);
        }

        public static void A_failed_get_still_gives_the_file_back_to_solidworks()
        {
            var (c, b, sw) = New(File(here: "behind", local: 2));
            sw.Bring(P);
            c.Poll().Wait();
            b.Next["get"] = p => FakeBridge.Bad(502, "download failed");
            c.Get(new[] { P }).Wait();
            Did(sw, "release Tab.SLDPRT", "reload ro Tab.SLDPRT");
            Is(c.Note.Text, "Download failed.");
        }

        public static void A_check_out_of_an_older_copy_reads_the_newest_writable()
        {
            var (c, b, sw) = New(File(here: "behind", local: 2));
            sw.Bring(P);
            c.Poll().Wait();
            c.CheckOut(new[] { P }).Wait();
            Did(sw, "release Tab.SLDPRT", "reload rw Tab.SLDPRT", "writable Tab.SLDPRT");
            Is(c.Note.Text, "Got the newest version and checked it out.");
        }

        public static void Helios_fetched_although_nobody_knew_it_was_older()
        {
            var (c, b, sw) = New(File());
            sw.Bring(P);
            c.Poll().Wait();
            b.Next["checkout"] = p => FakeBridge.Ok(new { ok = true, fetched = true });
            c.CheckOut(new[] { P }).Wait();
            Did(sw, "reload rw Tab.SLDPRT");
        }

        public static void An_assembly_is_not_read_again_while_a_part_of_it_is_unsaved()
        {
            var (c, b, sw) = New(File(A, "behind", 3, 2), File());
            sw.Bring(P, dirty: true);
            sw.Bring(A);
            c.Poll().Wait();
            c.Get(new[] { A }).Wait();
            c.CheckOut(new[] { A }).Wait();
            Is(Writes(b).Count, 0);
            Did(sw);
            Yes(c.Note.Text.Contains("Save or close them first"), c.Note.Text);
            Mine(b.Find(A)).Here = "edited";
            c.Poll().Wait();
            c.AskUndo(A);
            c.CommitLine().Wait();
            Is(Writes(b).Count, 0);
            Did(sw, "writable Frame.SLDASM"); // the lock came from elsewhere
        }

        public static void A_plain_check_out_does_not_reload()
        {
            var (c, b, sw) = New(File());
            sw.Bring(P);
            c.Poll().Wait();
            c.CheckOut(new[] { P }).Wait();
            Did(sw, "writable Tab.SLDPRT");
            Is(c.File.Who, Who.Me);
        }

        public static void An_undo_without_changes_never_asks_to_discard()
        {
            var (c, b, sw) = New(Mine(File()));
            sw.Bring(P);
            c.Poll().Wait();
            c.AskUndo(P);
            Is(c.Line.Kind, Line.Kinds.Undo);
            c.CommitLine().Wait();
            Is(string.Join("; ", Writes(b)), "cancel False Tab.SLDPRT");
            Did(sw, "readonly Tab.SLDPRT");
        }

        public static void An_undo_says_what_is_deleted_before_it_discards()
        {
            var (c, b, sw) = New(Mine(File(here: "edited")));
            sw.Bring(P);
            c.Poll().Wait();
            c.AskUndo(P);
            Is(c.Line.Kind, Line.Kinds.UndoLosing);
            Yes(c.Line.Why.Contains("deleted from this computer") && c.Line.Why.Contains("v3"), c.Line.Why);
            Is(Writes(b).Count, 0, "nothing before the yes");
            c.CommitLine().Wait();
            Is(string.Join("; ", Writes(b)), "cancel True check Tab.SLDPRT; cancel True Tab.SLDPRT");
            Did(sw, "release Tab.SLDPRT", "reload ro discard Tab.SLDPRT");
        }

        public static void Changes_found_only_by_helios_are_another_question()
        {
            var (c, b, sw) = New(Mine(File()));
            sw.Bring(P);
            c.Poll().Wait();
            c.AskUndo(P);
            b.Find(P).Here = "edited"; // saved from elsewhere after the question
            c.CommitLine().Wait();
            Is(string.Join("; ", Writes(b)), "cancel False Tab.SLDPRT");
            Is(c.Line.Kind, Line.Kinds.UndoLosing);
            Yes(b.Find(P).Mine, "still checked out");
        }

        public static void Edited_in_solidworks_after_the_question_is_another_question()
        {
            var (c, b, sw) = New(Mine(File()));
            sw.Bring(P);
            c.Poll().Wait();
            c.AskUndo(P);
            sw.Dirty.Add(P);
            c.CommitLine().Wait();
            Is(Writes(b).Count, 0);
            Is(c.Line.Kind, Line.Kinds.UndoLosing);
        }

        public static void A_refused_undo_leaves_unsaved_changes_in_solidworks()
        {
            var (c, b, sw) = New(Mine(File(here: "edited")));
            sw.Bring(P, dirty: true);
            c.Poll().Wait();
            c.AskUndo(P);
            int asked = 0;
            b.Next["cancel"] = p => asked++ == 0 ? null : FakeBridge.Bad(502, "Tab could not be put back", "restore_failed");
            c.CommitLine().Wait();
            // Saved: kept, and SolidWorks has its file again.
            Did(sw, "release Tab.SLDPRT", "save Tab.SLDPRT");
            Is(c.Note.Text, "Tab could not be put back.");
        }

        public static void An_undo_that_would_be_refused_touches_nothing_in_solidworks()
        {
            var (c, b, sw) = New(Mine(File(here: "edited")));
            sw.Bring(P, dirty: true);
            c.Poll().Wait();
            c.AskUndo(P);
            b.Next["cancel"] = p => FakeBridge.Bad(409, "Tab could not be read", "local_state_unknown");
            c.CommitLine().Wait();
            Did(sw);
            Is(string.Join("; ", Writes(b)), "cancel True check Tab.SLDPRT");
            Yes(sw.Dirty.Contains(P), "the changes are still there");
        }

        public static void An_older_Helios_is_never_asked_to_only_check()
        {
            // It does not know the word, and would undo.
            var (c, b, sw) = New(Mine(File(here: "edited")));
            b.Api = 2;
            sw.Bring(P);
            c.Poll().Wait();
            c.AskUndo(P);
            c.CommitLine().Wait();
            Is(string.Join("; ", Writes(b)), "cancel True Tab.SLDPRT");
        }

        public static void Not_knowing_counts_as_changed()
        {
            var (c, b, sw) = New(Mine(File(here: null)));
            sw.Bring(P);
            c.Poll().Wait();
            c.AskUndo(P);
            Is(c.Line.Kind, Line.Kinds.UndoLosing);
        }

        // -- is it synced --------------------------------------------------------------

        private static Verdict Look(F f, bool dirty = false, Action<FakeBridge> with = null, string path = null)
        {
            var (c, b, sw) = New(f == null ? new F[0] : new[] { f });
            with?.Invoke(b);
            sw.Bring(path ?? f.Path, dirty);
            c.Poll().Wait();
            return c.Verdict;
        }
        private static string Marks(Verdict v) => string.Join(" ", v.Checks.Select(k => k.Mark.ToString()));

        public static void The_verdict_of_each_state()
        {
            var v = Look(File());
            Is(v.Kind, VerdictKind.Synced);
            Is(v.Title, "Synced");
            Is(Marks(v), "Yes Yes Yes Yes Yes");
            Is(v.Checks[1].Text, "Newest version here, v3");
            v = Look(File(here: "behind", local: 2));
            Is(v.Title, "Newer version in the vault");
            Is(Marks(v), "Yes Warn Yes Yes Yes");
            v = Look(Mine(File(here: "edited", local: 0)));
            Is(v.Title, "Edited, not checked in");
            Is(Marks(v), "Yes Edit Yes Warn Gold");
            v = Look(Mine(File()), dirty: true);
            Is(v.Title, "Unsaved in SolidWorks");
            Is(Marks(v), "Yes Yes Warn Warn Gold");
            v = Look(File(here: "edited", local: 0));
            Is(v.Title, "Edited, not checked out");
            v = Look(Theirs(File()));
            Is(v.Title, "Synced");
            Is(v.Checks[4].Text, "Ann Lee has it, 2 hours");
            v = Look(File(here: "notHere", local: 0));
            Is(v.Title, "Not on this computer");
            Is(Look(null, path: "C:/Helios/CAR1/New.SLDPRT").Title, "Not in the vault");
            Is(Look(null, path: "C:/Users/x/New.SLDPRT").Title, "Outside the Helios folder");
            Is(Look(null, path: "C:/Temp/Part1^A.SLDPRT").Title, "Inside the assembly");
        }

        public static void What_is_not_known_is_never_a_check()
        {
            // An older Helios says nothing about the copy here.
            var v = Look(File(), with: b => b.Api = 1);
            Is(v.Kind, VerdictKind.Unknown);
            Is(v.Checks[1].Mark, Mark.Dash);
            Is(v.Checks[3].Mark, Mark.Dash);
            foreach (var here in new[] { null, "behind", "edited", "notHere" })
                foreach (var dirty in new[] { false, true })
                    foreach (var f in new[] { File(here: here), Mine(File(here: here)), Theirs(File(here: here)) })
                        Yes(Look(f, dirty).Kind != VerdictKind.Synced, "synced for " + here + " " + dirty);
            Yes(Look(File(), dirty: true).Kind != VerdictKind.Synced, "unsaved is not synced");
        }

        public static void A_stale_answer_never_looks_live()
        {
            var now = Now;
            var b = new FakeBridge();
            b.All.Add(File());
            var sw = new FakeSw().Bring(P);
            var c = new PaneController(b, sw, null, () => now);
            c.Poll().Wait();
            Is(c.Link, Link.On);
            Is(c.Verdict.Kind, VerdictKind.Synced);
            now = now.AddSeconds(30);
            Is(c.Link, Link.Stale);
            Is(c.Verdict.Kind, VerdictKind.Unknown);
            Yes(c.Verdict.Sub.Contains("has not answered since 2:00") && c.Verdict.Sub.Contains("Last known"), c.Verdict.Sub);
            Yes(c.Verdict.Checks.Take(2).All(k => k.Mark == Mark.Dash), Marks(c.Verdict));
            c.Poll().Wait();
            Is(c.Verdict.Kind, VerdictKind.Synced);
            b.Running = false;
            c.Poll().Wait();
            Is(c.Link, Link.Reconnecting);
            c.Poll().Wait();
            Is(c.Link, Link.Off);
            Is(c.Verdict.Kind, VerdictKind.Unknown);
            b.Running = true;
            b.ServerOk = false;
            c.Poll().Wait();
            Is(c.Link, Link.NoServer);
            Yes(c.Verdict.Kind == VerdictKind.Unknown && c.Verdict.Sub.StartsWith("Helios cannot reach the server."), c.Verdict.Sub);
        }

        public static void A_helios_that_hangs_grows_stale_while_it_is_waited_for()
        {
            var now = Now;
            var b = new FakeBridge();
            b.All.Add(File());
            var c = new PaneController(b, new FakeSw().Bring(P), null, () => now);
            c.Poll().Wait();
            var hold = new TaskCompletionSource<bool>();
            b.Hold = hold.Task;
            _ = c.Poll();
            int drawn = 0;
            c.Changed += () => drawn++;
            now = now.AddSeconds(20);
            _ = c.Poll(); // the timer comes again and again
            Yes(drawn > 0, "nobody was told");
            Is(c.Link, Link.Stale);
            hold.SetResult(true);
        }

        // -- nothing open ---------------------------------------------------------------

        public static void The_page_with_nothing_open()
        {
            var (c, b, sw) = New(Mine(File(here: "edited")), File(A, "behind", 5, 4));
            // SolidWorks answers with each path and then the bare name of it.
            sw.RecentDocs = new List<string> { P, "Tab.SLDPRT", "C:\\Users\\x\\Desktop\\Old.SLDPRT", "Old.SLDPRT", "", "C:relative.SLDPRT" };
            b.Team.Add(new { path = A, name = "Frame.SLDASM", folder = "CAR1/Chassis", tracked = true, versionNum = 5, author = "Ann Lee", at = "2026-12-01T18:00:00Z", note = "bulk check-in" });
            c.Poll().Wait();
            Yes(c.AtHome, "home");
            Is(c.Yours.Count, 1);
            Is(string.Join(",", c.Updates.Select(u => u.Name)) + " " + c.UpdatesFor, "Frame.SLDASM CAR1");
            Is(string.Join(",", c.Recents.Select(r => r.Name + (r.Tracked ? "+" : r.Outside ? "!" : "-"))), "Tab.SLDPRT+,Old.SLDPRT!");
            Is(c.TeamCheckIns[0].Author + c.TeamCheckIns[0].Num + c.TeamCheckIns[0].Note, "Ann Lee5");
            b.UpdatesKnown = false;
            c.Refresh().Wait();
            Is(c.Updates, null, "not known is not none");
        }

        public static void An_older_helios_has_a_smaller_page()
        {
            var (c, b, sw) = New(Mine(File()));
            b.Api = 1;
            c.Poll().Wait();
            Is(c.Yours.Count, 1);
            Is(c.Updates, null);
            Is(c.TeamCheckIns, null);
            Yes(!b.Calls.Any(x => x == "home" || x == "recent" || x == "people" || x.StartsWith("picture") || x.StartsWith("refs")), string.Join(",", b.Calls));
        }

        // -- doing more ------------------------------------------------------------------

        public static void Edited_without_a_check_out_is_offered_one()
        {
            var (c, b, sw) = New(File());
            sw.Bring(P, dirty: true);
            c.Poll().Wait();
            Yes(c.EditingUnclaimed, "the banner");
            c.CheckOut(new[] { P }).Wait();
            Yes(!c.EditingUnclaimed, "it is yours");
            Did(sw, "writable Tab.SLDPRT");
            Yes(sw.Dirty.Contains(P), "the edits stay");
        }

        private static (PaneController, FakeBridge, FakeSw) Assembly()
        {
            var t = New(Mine(File(A, "edited")), Mine(File(P, "edited")), Mine(File("C:/Helios/CAR1/Chassis/Same.SLDPRT")), File("C:/Helios/CAR1/Chassis/Old.SLDPRT", "behind", 5, 4));
            t.Item3.Bring(A);
            t.Item3.Components = new[] { P, "C:/Helios/CAR1/Chassis/Same.SLDPRT", "C:/Helios/CAR1/Chassis/Old.SLDPRT", "C:/Helios/CAR1/Chassis/New.SLDPRT", "C:/Users/x/Bolt.SLDPRT" }
                .Select(p => new PartInfo { Path = p, Count = 1 }).ToList();
            t.Item1.Poll().Wait();
            t.Item1.Go(Tab.Parts).Wait();
            return t;
        }

        public static void Everything_of_mine_in_an_assembly_goes_in_with_one_note_parts_first()
        {
            var (c, b, sw) = Assembly();
            Is(string.Join(",", c.PartsToCheckIn().Select(VaultItem.FileName)), "Tab.SLDPRT,Frame.SLDASM");
            c.AskCheckIn(c.PartsToCheckIn());
            c.Line.Note = "Wider tab";
            c.CommitLine().Wait();
            Is(string.Join("; ", Writes(b)), "checkin [Wider tab] Tab.SLDPRT; checkin [Wider tab] Frame.SLDASM");
            Is(c.Note.Text, "Checked in 2 files.");
        }

        public static void New_parts_are_added_and_outside_ones_only_named()
        {
            var (c, b, sw) = Assembly();
            Is(string.Join(",", c.PartsToAdd().Select(VaultItem.FileName)), "New.SLDPRT");
            Is(string.Join(",", c.PartsOutside().Select(p => p.Name)), "Bolt.SLDPRT");
            c.AddMany(c.PartsToAdd()).Wait();
            c.AddMany(new[] { "C:/Users/x/Bolt.SLDPRT" }).Wait();
            Is(string.Join("; ", Writes(b)), "add New.SLDPRT");
            Yes(c.Note.Text.Contains("not in the Helios folder"), c.Note.Text);
        }

        /// <summary>An assembly saved on somebody else's computer: none of its paths is here.</summary>
        private static (PaneController, FakeBridge, FakeSw) FromElsewhere()
        {
            const string H = "C:/Helios/CAR1/Chassis/";
            var t = New(File(A), File(H + "Here.SLDPRT"), File(H + "Newer.SLDPRT"), File(H + "Away.SLDPRT", "notHere", 2, 0), File(H + "Old.SLDPRT", "behind", 5, 4), Mine(File(H + "Mine.SLDPRT", "edited")), File("C:/Helios/CAR2/Hub.SLDPRT"));
            t.Item2.Find(H + "Newer.SLDPRT").Year = 2026;
            t.Item2.Find(H + "Here.SLDPRT").Year = 2025;
            t.Item3.Bring(A);
            const string E = "D:/Tool/CAR1/Chassis/";
            foreach (var n in new[] { "Here", "Newer", "Away", "Old", "Mine" }) t.Item2.Meant[E + n + ".SLDPRT"] = H + n + ".SLDPRT";
            t.Item2.Meant["D:/Tool/Hub.SLDPRT"] = "name:C:/Helios/CAR2/Hub.SLDPRT";
            t.Item2.Meant["D:/Tool/Bolt.SLDPRT"] = "many";
            t.Item3.Components = new[] { E + "Here.SLDPRT", E + "Newer.SLDPRT", E + "Away.SLDPRT", E + "Old.SLDPRT", E + "Mine.SLDPRT", "D:/Tool/Hub.SLDPRT", "D:/Tool/Bolt.SLDPRT", "D:/Tool/Gone.SLDPRT" }
                .Select(p => new PartInfo { Path = p, Count = 1, Load = Load.NotLoaded }).ToList();
            t.Item1.Poll().Wait();
            t.Item1.Go(Tab.Parts).Wait();
            return t;
        }

        public static void A_path_that_leads_nowhere_is_not_a_file_that_is_missing_from_the_vault()
        {
            var (c, b, sw) = FromElsewhere();
            Is(string.Join("; ", c.Parts.Select(p => p.Name + "=" + Words.RowFact(p, Now))),
                "Frame.SLDASM=; Away.SLDPRT=Not here; Bolt.SLDPRT=Found in 2 places; Gone.SLDPRT=Not found; Here.SLDPRT=Elsewhere; Hub.SLDPRT=Found by name; Mine.SLDPRT=Edited; Newer.SLDPRT=SolidWorks 2026; Old.SLDPRT=Update to v5");
            Yes(!c.Parts.Any(p => Words.RowFact(p, Now) == "Not in vault" || Words.RowFact(p, Now) == "Outside"), "said of a path that is no place");
            Is(c.PartsOutside().Count + c.PartsToAdd().Count, 0);
            // Only what is proven counts: the assembly itself.
            Is(c.PartsTally.Synced + " of " + c.PartsTally.Total + ". " + c.PartsTally.Rest(),
                "1 of 9. 1 older, 1 edited, 1 not here, 2 looked for in another folder, 1 found by name only, 2 not found.");
            Is(c.PartsTally.TooNew, 1);
            Yes(c.LooksElsewhere(), "most of them");
            Is(string.Join(",", c.PartsMissing().Select(VaultItem.FileName)), "Away.SLDPRT");
            // And it stays so from poll to poll.
            for (int i = 0; i < 6; i++) c.Poll().Wait();
            Is(c.PartsTally.Synced, 1);
            Is(c.Parts.Count(p => p.Match == Match.None), 1);
        }

        public static void A_guess_is_never_acted_on()
        {
            var (c, b, sw) = FromElsewhere();
            c.CheckOut(new[] { "C:/Helios/CAR2/Hub.SLDPRT" }).Wait();
            Yes(c.Note.Text.Contains("by its name only"), c.Note.Text);
            c.AskCheckIn(new[] { "C:/Helios/CAR2/Hub.SLDPRT" });
            c.CommitLine().Wait();
            c.AddMany(new[] { "D:/Tool/Gone.SLDPRT", "D:/Tool/Bolt.SLDPRT", "C:/Helios/CAR2/Hub.SLDPRT" }).Wait();
            c.CheckOut(new[] { "D:/Tool/Gone.SLDPRT", "D:/Tool/Bolt.SLDPRT" }).Wait();
            c.Get(new[] { "D:/Tool/Gone.SLDPRT" }).Wait();
            Is(Writes(b).Count, 0, string.Join(",", Writes(b)));
            // Chosen in the vault, it is that file.
            c.Go(Tab.Vault).Wait();
            c.Search("hub").Wait();
            c.CheckOut(new[] { "C:/Helios/CAR2/Hub.SLDPRT" }).Wait();
            Is(string.Join("; ", Writes(b)), "checkout Hub.SLDPRT");
        }

        public static void What_is_done_to_a_part_found_by_its_place_is_done_to_the_vault_file()
        {
            var (c, b, sw) = FromElsewhere();
            c.Get(c.PartsMissing()).Wait();
            c.Get(c.PartsToGet()).Wait();
            c.AskCheckIn(c.PartsToCheckIn());
            c.CommitLine().Wait();
            Is(string.Join("; ", Writes(b)), "get Away.SLDPRT; get Old.SLDPRT; checkin [] Mine.SLDPRT");
            var here = c.Parts.First(p => p.Name == "Here.SLDPRT");
            c.Open(here.Path);
            Yes(here.Path.StartsWith("C:/Helios/") && here.Stored.StartsWith("D:/Tool/"), here.Path);
        }

        public static void What_solidworks_has_of_a_part()
        {
            var (c, b, sw) = New(File(A), File(), File("C:/Helios/CAR1/Chassis/Off.SLDPRT"), File("C:/Helios/CAR1/Chassis/Light.SLDPRT"));
            sw.Bring(A);
            sw.ModeNow = "Large Design Review";
            sw.Components = new List<PartInfo>
            {
                new PartInfo { Path = P, Count = 1, Load = Load.NotLoaded }, new PartInfo { Path = "C:/Helios/CAR1/Chassis/Off.SLDPRT", Count = 1, Load = Load.Suppressed },
                new PartInfo { Path = "C:/Helios/CAR1/Chassis/Light.SLDPRT", Count = 1, Load = Load.Lightweight },
                new PartInfo { Path = "C:/Users/x/Real.SLDPRT", Count = 1, Load = Load.Loaded },
            };
            c.Poll().Wait();
            c.Go(Tab.Parts).Wait();
            Is(string.Join("; ", c.Parts.Select(p => p.Name + "=" + Words.RowFact(p, Now))), "Frame.SLDASM=; Light.SLDPRT=; Off.SLDPRT=Suppressed; Real.SLDPRT=Outside; Tab.SLDPRT=Not loaded");
            Is(c.PartsMode, "Large Design Review");
            Is(c.PartsTally.Total + " " + c.PartsTally.Suppressed, "4 1");
            Yes(Words.PartFact(c.Parts.First(p => p.Name == "Light.SLDPRT"), 2025, Now).EndsWith("Lightweight in SolidWorks."), "lightweight");
        }

        public static void An_older_helios_cannot_say_what_a_path_meant_so_nothing_is_claimed()
        {
            var (c, b, sw) = New(File(A));
            b.Api = 2;
            sw.Bring(A);
            sw.Components = new List<PartInfo> { new PartInfo { Path = "D:/Tool/CAR1/Tab.SLDPRT", Count = 1, Load = Load.NotLoaded } };
            c.Poll().Wait();
            c.Go(Tab.Parts).Wait();
            Is(Words.RowFact(c.Parts[1], Now), "Not loaded");
            Is(c.PartsTally.NotLoaded, 1);
        }

        public static void An_older_version_opens_as_a_copy()
        {
            var (c, b, sw) = New(File());
            sw.Bring(P);
            c.Poll().Wait();
            c.OpenVersion(2).Wait();
            Did(sw, "open Tab (v2).SLDPRT");
            Is(Writes(b).Count, 0);
            b.Api = 2;
            c.OpenVersion(1).Wait();
            Is(c.Note.Text, "This needs a newer Helios.");
        }

        public static void Told_when_it_is_free()
        {
            var (c, b, sw) = New(Theirs(File()));
            sw.Bring(P);
            c.Poll().Wait();
            c.Watch(P, true);
            c.Dismiss();
            for (int i = 0; i < 10; i++) c.Poll().Wait();
            Is(c.Note, null);
            b.Find(P).Out = false;
            for (int i = 0; i < 10; i++) c.Poll().Wait();
            Is(c.Note.Text, "Tab.SLDPRT is free. Ann Lee no longer has it.");
            Yes(!c.IsWatched(P), "once");
        }

        public static void The_drawing_of_the_part()
        {
            var (c, b, sw) = New(File());
            sw.Bring(P);
            c.Poll().Wait();
            Is(c.Counterpart(), null);
            sw.OnDisk.Add("C:/Helios/CAR1/Chassis/Tab.SLDDRW");
            // Not looked for on the disk at every poll.
            c.Refresh().Wait();
            Is(c.Counterpart(), "C:/Helios/CAR1/Chassis/Tab.SLDDRW");
            c.OpenCounterpart();
            Did(sw, "open Tab.SLDDRW");
        }

        public static void An_export_never_replaces_a_file()
        {
            var (c, b, sw) = New(File());
            sw.Bring(P);
            sw.Folder = null;
            c.Poll().Wait();
            c.Export(new ExportKind("STEP", ".step"));
            Did(sw); // no folder chosen
            sw.Folder = "C:\\Out";
            sw.OnDisk.Add("C:\\Out\\Tab.step");
            c.Export(new ExportKind("STEP", ".step"));
            Did(sw, "export C:\\Out\\Tab (2).step");
            sw.ExportFails = "SolidWorks could not export it.";
            c.Export(new ExportKind("STEP", ".step"));
            Is(c.Note.Tone, Tone.Bad);
        }

        public static void The_mass_is_worked_out_only_when_asked()
        {
            var (c, b, sw) = New(File());
            sw.Bring(P);
            for (int i = 0; i < 5; i++) c.Poll().Wait();
            Did(sw);
            c.AskMass();
            Did(sw, "mass");
            Is(c.Mass, "412.6 g");
        }

        private sealed class Plain : Ui.ThemeStore { public override ThemeChoice Choice { get; set; } = ThemeChoice.Light; }

        public static void Fifteen_hundred_parts()
        {
            var files = Enumerable.Range(0, 1500).Select(i => File("C:/Helios/CAR1/Chassis/Part " + i + ".SLDPRT")).ToArray();
            var (c, b, sw) = New(files.Concat(new[] { File(A) }).ToArray());
            sw.Bring(A);
            sw.Components = files.Select(f => new PartInfo { Path = f.Path, Count = 2 }).ToList();
            c.Poll().Wait();
            var watch = System.Diagnostics.Stopwatch.StartNew();
            c.Go(Tab.Parts).Wait();
            var first = watch.ElapsedMilliseconds;
            Is(c.PartsTally.Synced, 1501);
            // Looked at once: a poll asks SolidWorks for its documents, never for the parts again.
            int calls = sw.PartsCalls;
            watch.Restart();
            for (int i = 0; i < 30; i++) c.Poll().Wait();
            Is(sw.PartsCalls, calls);
            var polls = watch.ElapsedMilliseconds / 30;
            // The fake finds a file by walking its list, so this is an upper bound.
            var store = new Plain();
            var view = new Ui.PaneView(c, store);
            void Lay() { view.Measure(new System.Windows.Size(325, 700)); view.Arrange(new System.Windows.Rect(0, 0, 325, 700)); view.UpdateLayout(); }
            var draw = System.Diagnostics.Stopwatch.StartNew();
            view.Refresh();
            Lay();
            var firstDraw = draw.ElapsedMilliseconds;
            draw.Restart();
            for (int i = 0; i < 20; i++) { view.Refresh(); Lay(); }
            var same = draw.ElapsedMilliseconds / 20.0;
            draw.Restart();
            for (int i = 0; i < 20; i++) { b.All[i].Out = !b.All[i].Out; b.All[i].Holder = "Ann Lee"; c.Poll().Wait(); Lay(); }
            Console.WriteLine("  1,500 parts drawn: first " + firstDraw + " ms, again with nothing new " + same + " ms, a poll with its draw " + draw.ElapsedMilliseconds / 20 + " ms");
            Yes(firstDraw < 1500, "drawn in " + firstDraw + " ms");
            view.Detach();
            Console.WriteLine("  1,500 parts: first look " + first + " ms, a poll " + polls + " ms");
            Yes(first < 4000, "first look " + first + " ms");
        }

        // -- staying in step ---------------------------------------------------------

        public static void A_refusal_stays_until_it_is_read()
        {
            var (c, b, sw) = New(File());
            sw.Bring(P);
            c.Poll().Wait();
            b.Next["checkout"] = p => FakeBridge.Bad(409, "Tab is older than the vault's newest version.", "stale_copy");
            c.CheckOut(new[] { P }).Wait();
            for (int i = 0; i < 5; i++) c.Poll().Wait();
            Is(c.Note.Text, "Tab is older than the vault's newest version.");
            c.Dismiss();
            Is(c.Note, null);
        }

        public static void Another_document_takes_its_own_note_and_question()
        {
            var (c, b, sw) = New(Mine(File()), File(A));
            sw.Bring(P);
            c.Poll().Wait();
            c.AskCheckIn(new[] { P });
            c.Line.Note = "typed";
            c.Poll().Wait();
            Is(c.Line?.Note, "typed", "a poll keeps what was typed");
            sw.Bring(A);
            c.DocChanged().Wait();
            Is(c.Line, null);
            Is(c.File.Name, "Frame.SLDASM");
        }

        public static void An_answer_about_the_document_before_is_not_taken()
        {
            var (c, b, sw) = New(File(), Theirs(File(A)));
            c.Poll().Wait();
            var hold = new TaskCompletionSource<bool>();
            sw.Bring(P);
            b.Hold = hold.Task;
            var first = c.DocChanged();
            sw.Bring(A);
            var second = c.DocChanged();
            hold.SetResult(true);
            Task.WaitAll(first, second);
            Is(c.File.Name, "Frame.SLDASM");
            Is(c.File.Who, Who.Other);
        }

        public static void A_lock_changed_in_helios_flips_the_open_document()
        {
            var (c, b, sw) = New(File());
            sw.Bring(P);
            c.Poll().Wait();
            Did(sw); // the first look changes nothing
            Mine(b.Find(P));
            c.Poll().Wait();
            Did(sw, "writable Tab.SLDPRT");
        }

        public static void Helios_gone_and_back()
        {
            var (c, b, sw) = New(File());
            sw.Bring(P);
            c.Poll().Wait();
            Is(c.Conn, Conn.On);
            b.Running = false;
            c.Poll().Wait();
            c.Poll().Wait();
            Is(c.Conn, Conn.Off);
            b.Running = true;
            c.Poll().Wait();
            Is(c.Conn, Conn.On);
            Is(c.File.Who, Who.Nobody);
        }

        public static void Nothing_thrown_gets_out()
        {
            var (c, b, sw) = New(File());
            sw.Bring(P);
            c.Poll().Wait();
            b.Next["checkout"] = p => throw new InvalidOperationException("odd");
            c.CheckOut(new[] { P }).Wait();
            Is(c.Busy, null);
            Yes(c.Note.Text.Contains("odd"), c.Note.Text);
        }

        public static void One_write_at_a_time()
        {
            var (c, b, sw) = New(File());
            sw.Bring(P);
            c.Poll().Wait();
            var hold = new TaskCompletionSource<bool>();
            b.Hold = hold.Task;
            var first = c.CheckOut(new[] { P });
            var second = c.CheckOut(new[] { P });
            hold.SetResult(true);
            Task.WaitAll(first, second);
            Is(Writes(b).Count, 1);
        }

        // -- an older Helios ---------------------------------------------------------

        public static void An_older_Helios_still_works()
        {
            var (c, b, sw) = New(Mine(File()), Theirs(File("C:/Helios/CAR1/Chassis/Tabs/Node.SLDPRT"), null), File("C:/Helios/CAR0/Old.SLDPRT"));
            b.Api = 1;
            foreach (var f in b.All) f.Since = null;
            sw.Bring(P);
            c.Poll().Wait();
            Is(Words.Fact(c.File, c.Latest, Now), "v3, checked out by you.");
            c.Go(Tab.Yours).Wait();
            Is(string.Join(",", c.Yours.Select(y => y.Name)), "Tab.SLDPRT");
            c.Go(Tab.Vault).Wait();
            Is(string.Join(",", c.Folders.Select(f => f.Name + ":" + f.Files)), "CAR0:1,CAR1:2");
            c.OpenDir("CAR1/Chassis").Wait();
            Is(string.Join(",", c.Folders.Select(f => f.Name)) + "|" + string.Join(",", c.Files.Select(f => f.Name)), "Tabs|Tab.SLDPRT");
            c.Search("node").Wait();
            Is(string.Join(",", c.Hits.Select(f => f.Name)), "Node.SLDPRT");
            Yes(!b.Calls.Any(x => x.StartsWith("browse") || x.StartsWith("local") || x.StartsWith("mine")), "it was asked what it does not know");
            c.Show(P).Wait();
            Is(c.Note.Text, "This needs a newer Helios.");
        }

        // -- the vaults ----------------------------------------------------------------

        public static void Browsing_and_searching()
        {
            var left = File("C:/Helios/CAR1/Data/run.csv");
            left.Folder = "CAR1/Data";
            left.LeftOut = true;
            var (c, b, sw) = New(File(), File(A), left);
            c.Poll().Wait();
            c.Go(Tab.Vault).Wait();
            c.OpenDir("CAR1").Wait();
            Is(string.Join(",", c.Folders.Select(f => f.Name + (f.LeftOut ? "!" : ""))), "Chassis,Data!");
            c.Search("frame").Wait();
            Is(string.Join(",", c.Hits.Select(f => f.Name)), "Frame.SLDASM");
            c.Search("").Wait();
            Is(c.Hits, null);
            Is(c.Dir, "CAR1");
        }

        public static void Only_parts_and_assemblies_go_in_an_assembly()
        {
            var (c, b, sw) = New(File(A));
            VaultItem I(string path, Here h = Here.Current) => new VaultItem { Path = path, Name = VaultItem.FileName(path), Tracked = true, Here = h };
            Is(c.InsertWhy(I(P)), "Open an assembly first");
            sw.Bring(A);
            c.Poll().Wait();
            Is(c.InsertWhy(I(P)), null);
            Is(c.InsertWhy(I(A)), "It is the open assembly");
            Is(c.InsertWhy(I("C:/x.SLDDRW")), "Only parts and assemblies");
            Is(c.InsertWhy(I(P, Here.NotHere)), "It is not on this computer");
        }

        public static void Only_a_file_in_the_Helios_folder_can_be_added()
        {
            var (c, b, sw) = New();
            sw.Bring("C:/Users/x/Desktop/New.SLDPRT");
            c.Poll().Wait();
            Yes(!c.CanAdd, "outside");
            sw.Bring("C:/Helios/CAR1/New.SLDPRT", dirty: true);
            c.DocChanged().Wait();
            Yes(c.CanAdd, "inside");
            c.Add().Wait();
            Did(sw, "save New.SLDPRT");
            Is(c.File.Who, Who.Me);
        }

        // -- in its window --------------------------------------------------------------

        private sealed class Docked : System.Windows.Forms.NativeWindow
        {
            public Docked()
            {
                // As SolidWorks's task pane holds it, but message-only: never on the screen.
                CreateHandle(new System.Windows.Forms.CreateParams { Parent = new IntPtr(-3) });
            }
        }
        [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern IntPtr SetParent(IntPtr child, IntPtr parent);
        [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern IntPtr SendMessage(IntPtr hwnd, int msg, IntPtr w, IntPtr l);

        public static void It_lives_in_a_WinForms_window_and_wants_the_keys()
        {
            var (_, b, sw) = New(File());
            sw.Bring(P);
            var host = new Docked();
            var c = new HeliosVaultControl(sw, b) { Width = 325, Height = 700 };
            SetParent(c.Handle, host.Handle);
            for (int i = 0; i < 300 && !b.Calls.Contains("status Tab.SLDPRT"); i++) { System.Windows.Forms.Application.DoEvents(); System.Threading.Thread.Sleep(10); }
            var eh = c.Controls.OfType<System.Windows.Forms.Integration.ElementHost>().FirstOrDefault();
            Yes(eh != null, "WPF did not start: " + c.Controls[0].Text);
            var src = System.Windows.PresentationSource.FromVisual(eh.Child) as System.Windows.Interop.HwndSource;
            Yes(src != null, "the pane has no window");
            Yes(((System.Windows.FrameworkElement)eh.Child).IsLoaded, "it is loaded");
            Is((long)SendMessage(src.Handle, 0x87, IntPtr.Zero, IntPtr.Zero), 0x8FL, "the keys");
            Yes(b.Calls.Contains("status Tab.SLDPRT"), "the first look came by itself");
            c.DocChanged();
            c.ThemeChanged();
            c.Dispose();
            c.DocChanged(); // SolidWorks may still say so
            host.DestroyHandle();
        }

        public static void Every_name_means_one_thing()
        {
            // A style and a colour of one name: WPF throws while it lays out, which would end SolidWorks.
            foreach (var dark in new[] { false, true })
            {
                var all = Ui.Nx.Build(dark);
                foreach (var key in all.MergedDictionaries[0].Keys.OfType<string>()) Yes(!all.Keys.OfType<string>().Contains(key), key + " is both");
                foreach (var key in Ui.Nx.Build(false).MergedDictionaries[0].Keys) Yes(Ui.Nx.Build(true).MergedDictionaries[0].Contains(key), key + " is missing in the dark");
            }
        }

        // -- its size ------------------------------------------------------------------

        [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int ht, int flags);
        [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr h, out System.Drawing.Rectangle r);

        private sealed class Frame : System.Windows.Forms.NativeWindow, IDisposable
        {
            // A real window of its own, as SolidWorks's pane is one, and never shown.
            public Frame(int w, int h) { CreateHandle(new System.Windows.Forms.CreateParams { Style = unchecked((int)0x80000000), Width = w, Height = h, X = -20000, Y = -20000 }); }
            public void Size(int w, int h) { SetWindowPos(Handle, IntPtr.Zero, 0, 0, w, h, 0x2 | 0x4 | 0x10); }
            public void Dispose() { DestroyHandle(); }
        }

        private static string SizeOf(System.Windows.Forms.Control c)
        {
            GetClientRect(c.Handle, out var r); // a RECT: right and bottom stand where the size would
            return r.Width + "x" + r.Height;
        }
        private static void Pump()
        {
            for (int i = 0; i < 5; i++) System.Windows.Forms.Application.DoEvents();
        }

        private static void Pump(System.Windows.Forms.Control c, string until)
        {
            for (int i = 0; i < 200 && SizeOf(c) != until; i++) { System.Windows.Forms.Application.DoEvents(); System.Threading.Thread.Sleep(10); }
        }

        public static void It_fills_its_parent_whatever_size_that_gets()
        {
            var (_, b, sw) = New();
            using (var f = new Frame(328, 770))
            {
                var c = new HeliosVaultControl(sw, b);
                SetParent(c.Handle, f.Handle);
                c.Fit();
                Is(SizeOf(c), "328x770", "as it was measured with nothing open");
                foreach (var (w, h) in new[] { (333, 655), (240, 600), (900, 1200), (60, 900), (328, 770) })
                {
                    f.Size(w, h); // nobody says so to us: it looks by itself
                    Pump(c, w + "x" + h);
                    Is(SizeOf(c), w + "x" + h);
                }
                // Collapsed, and back.
                f.Size(0, 0);
                f.Size(400, 500);
                Pump(c, "400x500");
                Is(SizeOf(c), "400x500");
                // Put in a corner, as the default size does it.
                SetWindowPos(c.Handle, IntPtr.Zero, 0, 0, 150, 150, 0x4 | 0x10);
                Pump();
                Is(SizeOf(c), "400x500");
                c.Dispose();
                f.Size(410, 500); // the parent lives on without us
            }
        }

        public static void A_size_that_solidworks_gives_it_is_left_alone()
        {
            var (_, b, sw) = New();
            using (var f = new Frame(340, 700))
            {
                var c = new HeliosVaultControl(sw, b);
                SetParent(c.Handle, f.Handle);
                c.Fit();
                // Below a title of its own, say.
                SetWindowPos(c.Handle, IntPtr.Zero, 0, 26, 340, 674, 0x4 | 0x10);
                Pump();
                Is(SizeOf(c), "340x674");
                f.Size(360, 800);
                Pump(c, "360x774");
                Is(SizeOf(c), "360x774", "and kept when the pane grows");
                c.Dispose();
            }
        }

        public static void Two_that_want_different_sizes_do_not_fight_for_ever()
        {
            var (_, b, sw) = New();
            using (var f = new Frame(400, 700))
            {
                var c = new HeliosVaultControl(sw, b);
                SetParent(c.Handle, f.Handle);
                c.Fit();
                for (int i = 0; i < 12; i++)
                {
                    SetWindowPos(c.Handle, IntPtr.Zero, 0, 0, 200, 200, 0x4 | 0x10);
                    Pump();
                }
                Is(SizeOf(c), "200x200", "theirs stands");
                f.Size(401, 700);
                Pump(c, "401x700");
                Is(SizeOf(c), "401x700", "until the pane changes");
                c.Dispose();
            }
        }

        public static void Another_parent_is_filled_too()
        {
            var (_, b, sw) = New();
            using (var f = new Frame(300, 300))
            using (var g = new Frame(500, 600))
            {
                var c = new HeliosVaultControl(sw, b);
                SetParent(c.Handle, f.Handle);
                c.Fit();
                SetParent(c.Handle, g.Handle);
                c.Fit();
                Is(SizeOf(c), "500x600");
                f.Size(310, 300);
                g.Size(510, 600);
                Pump(c, "510x600");
                Is(SizeOf(c), "510x600");
                c.Dispose();
            }
        }

        [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern IntPtr GetNextDlgTabItem(IntPtr dlg, IntPtr ctl, bool previous);
        [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern IntPtr GetNextDlgGroupItem(IntPtr dlg, IntPtr ctl, bool previous);
        [System.Runtime.InteropServices.DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] private static extern IntPtr GetWindowLong(IntPtr h, int i);
        [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern IntPtr GetParent(IntPtr h);

        /// <summary>
        /// SolidWorks asks Windows for the next control of its dialogs. Windows looks for that
        /// for ever when the one it starts from is in a window that does not say that it holds
        /// controls: every window from ours to SolidWorks's has to say so, or none.
        /// </summary>
        public static void Windows_does_not_look_for_the_next_control_for_ever()
        {
            var (_, b, sw) = New(File());
            using (var f = new Frame(330, 700))
            {
                var c = new HeliosVaultControl(sw, b);
                SetParent(c.Handle, f.Handle);
                c.Fit();
                Pump();
                var eh = c.Controls.OfType<System.Windows.Forms.Integration.ElementHost>().First();
                var src = (System.Windows.Interop.HwndSource)System.Windows.PresentationSource.FromVisual(eh.Child);
                var chain = new List<string>();
                for (var h = src.Handle; h != IntPtr.Zero && h != f.Handle; h = GetParent(h)) chain.Add(((long)GetWindowLong(h, -20) & 0x10000) != 0 ? "holds" : "-");
                Is(string.Join(" ", chain.Skip(1)), "holds holds");
                bool done = false;
                var watch = new System.Threading.Thread(() =>
                {
                    for (int i = 0; i < 500 && !done; i++) System.Threading.Thread.Sleep(10);
                    if (!done) { Console.WriteLine("FAIL Windows_does_not_look_for_the_next_control_for_ever: it does. " + string.Join(" ", chain)); Environment.Exit(3); }
                }) { IsBackground = true };
                watch.Start();
                foreach (var from in new[] { src.Handle, eh.Handle, c.Handle, IntPtr.Zero })
                    foreach (var back in new[] { false, true })
                    {
                        GetNextDlgTabItem(f.Handle, from, back);
                        if (from != IntPtr.Zero) GetNextDlgGroupItem(f.Handle, from, back);
                    }
                done = true;
                c.Dispose();
            }
        }

        // -- the look ---------------------------------------------------------------

        public static void The_look_follows_SolidWorks_then_Helios_then_light()
        {
            var (c, b, sw) = New();
            sw.DarkUi = true;
            c.LookChanged();
            Yes(c.Dark(ThemeChoice.Match), "SolidWorks is dark");
            Yes(!c.Dark(ThemeChoice.Light), "chosen");
            sw.DarkUi = null;
            c.LookChanged();
            Yes(!c.Dark(ThemeChoice.Match), "nobody says: light");
            b.Theme = "dark";
            c.Poll().Wait();
            Yes(c.Dark(ThemeChoice.Match), "Helios is dark");
            sw.DarkUi = false;
            c.LookChanged();
            Yes(!c.Dark(ThemeChoice.Match), "SolidWorks comes first");
        }
    }
}

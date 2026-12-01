using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace HeliosVault.Tests
{
    /// <summary>What an independent reading of 4.1.0 found. Numbered as it was.</summary>
    internal static partial class Tests
    {
        private static void Safe(FakeSw sw) => Is(string.Join("; ", sw.Unsafe), "", "LOSS");
        private static F Newer(string path = P) => File(path, "behind", latest: 5, local: 4);

        // -- 1, 2, 3, 19: an older model over newer bytes ---------------------------------

        public static void R01_check_out_of_an_older_open_part_that_is_edited_meanwhile()
        {
            var (c, b, sw) = New(Newer());
            sw.Bring(P);
            c.Poll().Wait();
            sw.Meanwhile = () => sw.Dirty.Add(P);
            c.CheckOut(new[] { P }).Wait();
            Safe(sw);
            Yes(!sw.Did.Contains("writable Tab.SLDPRT"), string.Join("; ", sw.Did));
            Yes(c.Note.Tone == Tone.Bad && c.Note.Text.Contains("still shows the older one"), c.Note.Text);
        }

        public static void R01_check_out_of_an_older_open_assembly_whose_part_is_edited_meanwhile()
        {
            var (c, b, sw) = New(Newer(A), Mine(File()));
            sw.Bring(P);
            sw.Bring(A);
            c.Poll().Wait();
            sw.Meanwhile = () => sw.Dirty.Add(P);
            c.CheckOut(new[] { A }).Wait();
            Safe(sw);
            Yes(!sw.Did.Contains("writable Frame.SLDASM"), string.Join("; ", sw.Did));
            Yes(c.Note.Text.Contains("still shows the older one"), c.Note.Text);
        }

        public static void R01_check_out_of_an_older_part_that_was_dirty_all_along()
        {
            var (c, b, sw) = New(Newer());
            sw.Bring(P);
            c.Poll().Wait();
            sw.Dirty.Add(P); // Helios has not heard of it yet, so it fetches
            c.CheckOut(new[] { P }).Wait();
            Safe(sw);
            Yes(c.Note.Text.Contains("still shows the older one"), c.Note.Text);
        }

        public static void R01_solidworks_would_not_read_it_again()
        {
            var (c, b, sw) = New(Newer());
            sw.Bring(P);
            c.Poll().Wait();
            sw.ReloadWorks = false;
            c.CheckOut(new[] { P }).Wait();
            Safe(sw);
            Yes(c.Note.Text.Contains("still shows the older one"), c.Note.Text);
        }

        public static void R01_a_run_over_several()
        {
            const string Q = "C:/Helios/CAR1/Chassis/Other.SLDPRT";
            var (c, b, sw) = New(Newer(), Newer(Q));
            sw.Bring(Q);
            sw.Bring(P);
            c.Poll().Wait();
            sw.Meanwhile = () => sw.Dirty.Add(P);
            c.CheckOut(new[] { P, Q }).Wait();
            Safe(sw);
            Yes(c.Note.Text.Contains("Checked out 1 of 2") && c.Note.Text.Contains("still shows the older one"), c.Note.Text);
        }

        public static void R01_a_lock_taken_in_helios_does_not_unlock_an_older_model()
        {
            var (c, b, sw) = New(Newer());
            sw.Bring(P);
            c.Poll().Wait();
            // In the Helios window: the newest came and it is checked out. SolidWorks was edited meanwhile.
            var f = b.All[0];
            f.Here = "current";
            f.Local = 5;
            f.Bytes++;
            Mine(f);
            sw.Dirty.Add(P);
            c.Poll().Wait();
            c.Poll().Wait();
            Safe(sw);
            // With nothing unsaved it is read again, and is the person's.
            sw.Dirty.Clear();
            c.CheckIn1(P);
            Safe(sw);
        }

        public static void R01_settling_an_interrupted_check_out()
        {
            foreach (var here in new[] { "behind", "unknown" })
            {
                Later = 0;
                var f = Newer();
                f.Here = here;
                var (c, b, sw) = New(f);
                b.LocksAge = 500;
                sw.Bring(P);
                c.Poll().Wait();
                sw.Meanwhile = () => sw.Dirty.Add(P);
                b.Next["checkout"] = p => { Mine(f); f.Here = "current"; f.Local = 5; f.Bytes++; sw.Dirty.Add(P); return Cut; };
                c.CheckOut(new[] { P }).Wait();
                b.Next.Clear();
                for (int i = 0; i < 20; i++) { Later += 4; c.Poll().Wait(); }
                Safe(sw);
                Yes(c.Note.Text.Contains("older one"), c.Note.Text);
            }
        }

        public static void R02_get_then_check_out_of_a_document_that_was_not_read_again()
        {
            foreach (var api in new[] { 1, 3 })
            {
                var (c, b, sw) = New(Newer());
                b.Api = api;
                sw.Bring(P);
                c.Poll().Wait();
                sw.Meanwhile = () => sw.Dirty.Add(P);
                c.Get(new[] { P }).Wait();
                Yes(c.Note.Tone == Tone.Bad, c.Note.Text);
                sw.Meanwhile = null;
                c.Poll().Wait();
                // The disk is the newest now, so Helios fetches nothing: an old one says nothing more.
                c.CheckOut(new[] { P }).Wait();
                Safe(sw);
                Yes(c.Note.Text.Contains("older one"), c.Note.Text);
                // And nothing of it is saved or checked in.
                Mine(b.All[0]);
                c.Poll().Wait();
                c.AskCheckIn(new[] { P });
                c.CommitLine().Wait();
                Safe(sw);
                Yes(!Writes(b).Any(w => w.StartsWith("checkin")), string.Join(", ", Writes(b)));
                Yes(c.Note.Text.Contains("older one"), c.Note.Text);
            }
        }

        public static void R02_reload_in_the_answer_of_a_check_out_counts_as_fetched()
        {
            var (c, b, sw) = New(File());
            sw.Bring(P);
            c.Poll().Wait();
            b.All[0].Bytes++; // got in Helios a moment ago, and SolidWorks was not told
            b.Next["checkout"] = p => { Mine(b.All[0]); return FakeBridge.Ok(new { ok = true, fetched = false, reload = true }); };
            c.CheckOut(new[] { P }).Wait();
            Safe(sw);
            Did(sw, "reload rw Tab.SLDPRT");
        }

        public static void R02_it_is_over_when_the_document_was_closed_or_read_again()
        {
            var (c, b, sw) = New(Newer());
            sw.Bring(P);
            c.Poll().Wait();
            sw.Meanwhile = () => sw.Dirty.Add(P);
            c.Get(new[] { P }).Wait();
            sw.Meanwhile = null;
            sw.Shut(P);
            c.Poll().Wait();
            sw.Bring(P);
            c.Poll().Wait();
            sw.Did.Clear();
            c.CheckOut(new[] { P }).Wait();
            Safe(sw);
            Yes(b.All[0].Mine && c.Note?.Tone != Tone.Bad, c.Note?.Text);
            // Undone in SolidWorks instead: nothing unsaved, so it can be read again.
            (c, b, sw) = New(Newer());
            sw.Bring(P);
            c.Poll().Wait();
            sw.Meanwhile = () => sw.Dirty.Add(P);
            c.Get(new[] { P }).Wait();
            sw.Meanwhile = null;
            sw.Dirty.Clear();
            c.CheckOut(new[] { P }).Wait();
            Safe(sw);
            Yes(b.All[0].Mine && sw.Did.Last().StartsWith("writable"), string.Join("; ", sw.Did));
        }

        public static void R02_saved_by_hand_over_the_newest_is_not_checked_in()
        {
            var (c, b, sw) = New(Newer());
            sw.Bring(P);
            c.Poll().Wait();
            sw.Meanwhile = () => sw.Dirty.Add(P);
            c.CheckOut(new[] { P }).Wait();
            sw.Meanwhile = null;
            // SolidWorks let them save it all the same.
            sw.Dirty.Clear();
            b.All[0].Here = "edited";
            c.Poll().Wait();
            c.AskCheckIn(new[] { P });
            c.CommitLine().Wait();
            Yes(!Writes(b).Any(w => w.StartsWith("checkin")), string.Join(", ", Writes(b)));
            Yes(c.Note.Text.Contains("older"), c.Note.Text);
        }

        public static void R03_others_are_asked_right_before_an_assembly_is_read_again()
        {
            // Get.
            var (c, b, sw) = New(Newer(A), Mine(File()));
            sw.Bring(P);
            sw.Bring(A);
            c.Poll().Wait();
            sw.Meanwhile = () => sw.Dirty.Add(P);
            c.Get(new[] { A }).Wait();
            Safe(sw);
            // Undo, where losing the assembly's own changes was agreed to.
            (c, b, sw) = New(Mine(File(A, "edited")), Mine(File()));
            sw.Bring(P);
            sw.Bring(A);
            c.Poll().Wait();
            c.AskUndo(A);
            sw.Meanwhile = () => sw.Dirty.Add(P);
            c.CommitLine().Wait();
            Yes(!sw.Did.Any(d => d.StartsWith("reload")), string.Join("; ", sw.Did));
            Yes(c.Note.Tone == Tone.Bad, c.Note.Text);
            Safe(sw);
            // The helper, from outside.
            Yes(HeliosSwReadonly.Rules.MayReload("C:\\a\\top.SLDASM", new bool?[] { false, false }), "nothing unsaved");
            Yes(!HeliosSwReadonly.Rules.MayReload("C:\\a\\top.SLDASM", new bool?[] { false, true }), "the helper reads an assembly again over an unsaved part");
            Yes(!HeliosSwReadonly.Rules.MayReload("C:\\a\\top.slddrw", new bool?[] { null }), "not known counts as unsaved");
            Yes(HeliosSwReadonly.Rules.MayReload("C:\\a\\tab.sldprt", new bool?[] { true }), "a part brings nothing along");
        }

        public static void R19_undo_of_a_part_that_is_edited_meanwhile_loses_only_what_was_agreed_to()
        {
            var (c, b, sw) = New(Mine(File(here: "edited")));
            sw.Bring(P);
            c.Poll().Wait();
            c.AskUndo(P);
            sw.Meanwhile = () => sw.Dirty.Add(P);
            c.CommitLine().Wait();
            Safe(sw);
            Did(sw, "release Tab.SLDPRT", "reload ro discard Tab.SLDPRT");
        }

        // -- 4: at rest -----------------------------------------------------------------------

        public static void R04_a_long_load_is_never_taken_for_rest()
        {
            var now = Now;
            var g = new IdleGate(() => now);
            // Never heard one: there is nothing to go by.
            Yes(g.Next().IsCompleted, "before the first");
            g.Idled();
            var t = g.Next();
            Yes(!t.IsCompleted, "waits for the next");
            now = now.AddMinutes(10);
            Yes(!t.IsCompleted && !g.Next().IsCompleted, "ten minutes of loading were taken for rest");
            g.Idled();
            Yes(t.Wait(1000), "and then rests");
        }

        public static void R04_a_wait_that_long_says_so()
        {
            var (c, b, sw) = New(Newer());
            sw.Bring(P);
            c.Poll().Wait();
            var turns = new Queue<TaskCompletionSource<bool>>();
            c.Wait = ms => { var x = new TaskCompletionSource<bool>(); turns.Enqueue(x); return x.Task; };
            sw.Resting = new TaskCompletionSource<bool>();
            var going = c.Get(new[] { P });
            for (int i = 0; i < 40; i++) { Later += 4; if (turns.Count > 0) turns.Dequeue().SetResult(true); }
            Yes(c.BusyMore != null && c.BusyMore.Contains("Waiting for SolidWorks"), "says <" + c.BusyMore + ">");
            Did(sw);
            // Not while something is asked of it either.
            c.Open(P);
            c.Insert(P);
            Did(sw);
            sw.Resting.SetResult(true);
            for (int i = 0; i < 40 && !going.IsCompleted; i++) if (turns.Count > 0) turns.Dequeue().SetResult(true);
            Yes(going.Wait(2000), "goes on");
        }

        // -- 5, 7: SolidWorks closes, or does not -----------------------------------------------

        public static void R05_nothing_is_read_again_when_solidworks_begins_to_close()
        {
            var (c, b, sw) = New(Newer());
            sw.Bring(P);
            c.Poll().Wait();
            var slow = new TaskCompletionSource<bool>();
            b.HoldOn["get"] = slow.Task;
            var going = c.Get(new[] { P });
            sw.Did.Clear();
            c.Pause();
            slow.SetResult(true);
            going.Wait(2000);
            Did(sw);
        }

        public static void R05_it_comes_back_when_solidworks_lives_on()
        {
            var (c, b, sw) = New(Newer());
            b.LocksAge = 500;
            sw.Bring(P);
            c.Poll().Wait();
            var slow = new TaskCompletionSource<bool>();
            b.HoldOn["get"] = slow.Task;
            var going = c.Get(new[] { P });
            c.Pause();
            int asked = sw.Asked, calls = b.Calls.Count;
            c.Poll().Wait();
            c.Beat().Wait();
            Is(sw.Asked + " " + b.Calls.Count, asked + " " + calls, "asked while it closes");
            slow.SetResult(true);
            going.Wait(2000);
            b.HoldOn.Clear();
            c.Resume();
            for (int i = 0; i < 20; i++) { Later += 4; c.Poll().Wait(); }
            Yes(b.Calls.Count > calls && c.Link == Link.On, "still dead");
            Is(c.Busy, null);
            Yes(c.CanAct, c.NotNow);
            // What was under way is looked at, and the file SolidWorks had let go of is read again.
            Yes(c.Note != null && c.Note.Text.Contains("went through"), c.Note?.Text);
            Yes(sw.Did.Any(d => d.StartsWith("reload")), string.Join("; ", sw.Did));
            Safe(sw);
        }

        public static void R05_the_window_comes_back_too()
        {
            var (_, b, sw) = New(File());
            sw.Bring(P);
            using (var f = new Frame(330, 700))
            {
                var c = new HeliosVaultControl(sw, b);
                SetParent(c.Handle, f.Handle);
                void Wait(Func<bool> until) { for (int i = 0; i < 600 && !until(); i++) { System.Windows.Forms.Application.DoEvents(); Thread.Sleep(10); } }
                Wait(() => b.Calls.Contains("versions Tab.SLDPRT"));
                c.Pause();
                int calls = b.Calls.Count;
                for (int i = 0; i < 40; i++) { System.Windows.Forms.Application.DoEvents(); Thread.Sleep(10); }
                Is(b.Calls.Count, calls, "runs on");
                c.Resume();
                Wait(() => b.Calls.Count > calls);
                Yes(b.Calls.Count > calls, "its timers did not come back");
                f.Size(400, 500);
                Pump(c, "400x500");
                Is(SizeOf(c), "400x500");
                c.Dispose();
            }
        }

        public static void R07_a_quiet_window_is_left_alone()
        {
            var (_, b, sw) = New();
            using (var f = new Frame(330, 700))
            {
                var c = new HeliosVaultControl(sw, b);
                SetParent(c.Handle, f.Handle);
                c.Fit();
                c.Quiet();
                SetWindowPos(c.Handle, IntPtr.Zero, 0, 0, 150, 150, 0x4 | 0x10);
                Pump();
                c.Fit();
                Is(SizeOf(c), "150x150", "it sizes itself in a window that closes");
                c.Dispose();
            }
        }

        // -- 6: what is got from SolidWorks is given back --------------------------------------------

        private static string Source(string file)
        {
            var d = AppDomain.CurrentDomain.BaseDirectory;
            while (d != null && !System.IO.File.Exists(Path.Combine(d, "build-test.sh"))) d = Path.GetDirectoryName(d);
            return System.IO.File.ReadAllText(Path.Combine(d, "src", file));
        }

        public static void R06_every_document_is_got_in_one_place_which_gives_it_back()
        {
            var s = Source("SwHost.cs");
            var bad = s.Split('\n').Select((t, i) => (t, i)).Where(x => System.Text.RegularExpressions.Regex.IsMatch(x.t, @"\bFind\(|IActiveDoc2|CreateMassProperty\(|\.OpenDoc6\(|\.AddComponent5\(|get_CustomPropertyManager\(")
                && !x.t.Contains("// given back") && !x.t.Contains("private IModelDoc2 Find(")).Select(x => (x.i + 1) + ":" + x.t.Trim()).ToList();
            Yes(bad.Count == 0, bad.Count + " not given back: " + string.Join(" | ", bad.Take(3)));
        }

        // -- 8, 9: what is settled, and from what -------------------------------------------------------

        public static void R08_an_interrupted_op_is_not_settled_from_a_list_older_than_it()
        {
            var f = File();
            var (c, b, sw) = New(f);
            b.LocksAge = 25000;
            sw.Bring(P);
            c.Poll().Wait();
            // It did go through; the list Helios has is from before it.
            b.Next["checkout"] = p => FakeBridge.Bad(502, "The server did not answer. It may or may not have gone through.", "unknown");
            c.CheckOut(new[] { P }).Wait();
            b.Next.Clear();
            for (int i = 0; i < 3; i++) { Later += 1; b.LocksAge += 1000; c.Poll().Wait(); }
            Yes(c.Note.Text.Contains("may or may not"), "settled from the old list: " + c.Note.Text);
            // A new one.
            Mine(f);
            for (int i = 0; i < 6; i++) { Later += 4; b.LocksAge = 1000 + i * 4000; c.Poll().Wait(); }
            Is(c.Note.Text, "Tab.SLDPRT is checked out to you: it went through.");
        }

        public static void R09_a_get_that_solidworks_does_not_show_is_not_said_to_be_well()
        {
            var f = Newer();
            var (c, b, sw) = New(f);
            b.LocksAge = 500;
            sw.Bring(P);
            c.Poll().Wait();
            sw.Meanwhile = () => sw.Dirty.Add(P);
            b.Next["get"] = p => { f.Here = "current"; f.Local = 5; f.Bytes++; return Cut; };
            c.Get(new[] { P }).Wait();
            sw.Meanwhile = null;
            b.Next.Clear();
            for (int i = 0; i < 20; i++) { Later += 4; c.Poll().Wait(); }
            Yes(c.Note.Tone == Tone.Bad && c.Note.Text.Contains("older one"), c.Note.Tone + " " + c.Note.Text);
            c.CheckOut(new[] { P }).Wait();
            Safe(sw);
        }

        public static void R09_a_document_that_shows_an_older_one_is_never_said_to_be_synced()
        {
            var (c, b, sw) = New(Newer());
            sw.Bring(P);
            c.Poll().Wait();
            sw.ReloadWorks = false;
            c.Get(new[] { P }).Wait();
            c.Poll().Wait();
            Yes(c.Verdict.Kind != VerdictKind.Synced && c.Verdict.Sub.Contains("older one"), c.Verdict.Title + ": " + c.Verdict.Sub);
            Yes(!c.Verdict.Checks.Any(k => k.Mark == Mark.Yes && k.Text.StartsWith("Newest")), Marks(c.Verdict));
            b.All.Add(File(A));
            sw.Bring(A);
            sw.Components = new List<PartInfo> { new PartInfo { Path = P, Count = 1 } };
            c.Poll().Wait();
            c.Go(Tab.Parts).Wait();
            Is(c.PartsTally.Synced, 1, "the part in the assembly");
        }

        // -- 11: what is asked while nobody looks -----------------------------------------------------------

        private static void Hour(PaneController c, int step = 4) { for (int i = 0; i < 3600 / step; i++) { Later += step; c.Beat().Wait(); c.Poll().Wait(); } }

        public static void R11_the_home_page_asks_the_server_little_and_nothing_when_it_is_not_seen()
        {
            var (c, b, sw) = New(File());
            b.LocksAge = 500;
            c.Poll().Wait();
            b.Calls.Clear();
            Hour(c);
            Yes(b.Calls.Count(x => x == "recent") <= 12, b.Calls.Count(x => x == "recent") + " times the team's check-ins in an hour");
            c.Visible = false;
            b.Calls.Clear();
            Hour(c);
            Is(b.Calls.Count(x => x == "recent" || x == "home" || x == "mine"), 0, "asked unseen");
            // An assembly on show asks for what it has, not for the team's.
            c.Visible = true;
            b.Calls.Clear();
            sw.Bring(A);
            b.All.Add(File(A));
            sw.Components = new List<PartInfo> { new PartInfo { Path = P, Count = 1 } };
            c.Poll().Wait();
            c.Go(Tab.Parts).Wait();
            Is(b.Calls.Count(x => x == "recent"), 0, "asked for an assembly");
        }

        // -- 12, 14: what is not known -------------------------------------------------------------------------

        public static void R12_offline_at_the_start_says_that_the_server_does_not_answer()
        {
            var (c, b, sw) = New(File());
            sw.Bring(P);
            b.ListThere = false;
            b.ServerOk = false;
            c.Poll().Wait();
            Is(c.Link, Link.NoServer);
            b.ServerOk = null;
            c.Beat().Wait();
            Is(c.Link, Link.Starting);
        }

        public static void R12_a_vault_that_could_not_be_read_is_not_known_the_rest_is()
        {
            const string U = "C:/Helios/CAR2/Hubs/Hub.SLDPRT";
            var (c, b, sw) = New(File(), File(A));
            b.Unread = "C:/Helios/CAR2/";
            sw.Bring(U);
            c.Poll().Wait();
            Is(c.Link, Link.On);
            Is(c.Verdict.Kind, VerdictKind.Unknown, c.Verdict.Title);
            Yes(!c.CanAdd, "would be added");
            sw.Bring(A);
            sw.Components = new List<PartInfo> { new PartInfo { Path = U, Count = 1 }, new PartInfo { Path = P, Count = 1 } };
            c.Poll().Wait();
            c.Go(Tab.Parts).Wait();
            Is(string.Join("; ", c.Parts.Select(p => p.Name + "=" + Words.RowFact(p, Now))), "Frame.SLDASM=; Hub.SLDPRT=Not known; Tab.SLDPRT=");
            Is(c.PartsToAdd().Count, 0);
            Is(c.PartsTally.Synced + " " + c.PartsTally.Unknown + " " + c.PartsTally.NotInVault, "2 1 0");
        }

        public static void R14_synced_ages_when_the_file_is_not_answered_for()
        {
            var (c, b, sw) = New(File());
            sw.Bring(P);
            c.Poll().Wait();
            Is(c.Verdict.Kind, VerdictKind.Synced);
            b.Next["status"] = p => new BridgeResult { TimedOut = true };
            for (int i = 0; i < 10; i++) { Later += 4; c.Beat().Wait(); c.Poll().Wait(); }
            Is(c.Link, Link.On, "Helios itself answers");
            Is(c.Verdict.Kind, VerdictKind.Unknown, c.Verdict.Title);
            b.Next.Clear();
            c.Poll().Wait();
            Is(c.Verdict.Kind, VerdictKind.Synced);
        }

        // -- 16, 17, 18 --------------------------------------------------------------------------------------------

        public static void R16_pressed_twice_is_done_once()
        {
            var (c, b, sw) = New();
            sw.Bring(P);
            c.Poll().Wait();
            sw.Resting = new TaskCompletionSource<bool>();
            var two = new[] { c.Add(), c.Add() };
            sw.Resting.SetResult(true);
            Task.WaitAll(two);
            Is(b.Calls.Count(x => x.StartsWith("add")), 1, "adds");
            // An undo, and a check-in while it waits.
            (c, b, sw) = New(Mine(File(here: "edited")));
            sw.Bring(P);
            c.Poll().Wait();
            c.AskUndo(P);
            sw.Resting = new TaskCompletionSource<bool>();
            two = new[] { c.CommitLine(), c.CommitLine() };
            sw.Resting.SetResult(true);
            Task.WaitAll(two);
            Is(b.Calls.Count(x => x == "cancel True Tab.SLDPRT"), 1, "undos");
            (c, b, sw) = New(Mine(File(here: "edited")));
            sw.Bring(P);
            c.Poll().Wait();
            c.AskUndo(P);
            // Between its question to Helios and the undo itself.
            var ask = new TaskCompletionSource<bool>();
            b.HoldOn["cancel"] = ask.Task;
            var undo = c.CommitLine();
            sw.Resting = new TaskCompletionSource<bool>();
            ask.SetResult(true);
            Thread.Sleep(50);
            c.AskCheckIn(new[] { P });
            var check = c.CommitLine();
            sw.Resting.SetResult(true);
            Task.WaitAll(new[] { undo, check }, 3000);
            Is(Writes(b).Count(w => w.StartsWith("checkin")), 0, "checked in under an undo");
        }

        public static void R17_the_list_on_show_is_the_one_that_is_meant()
        {
            var (c, b, sw) = New(File(), File(A), Mine(File("C:/Helios/CAR1/Chassis/Mine.SLDPRT")));
            sw.Bring(A);
            sw.Components = new List<PartInfo> { new PartInfo { Path = "D:/Tool/Mine.SLDPRT", Count = 1, Load = Load.NotLoaded } };
            b.Meant["D:/Tool/Mine.SLDPRT"] = "name:C:/Helios/CAR1/Chassis/Mine.SLDPRT";
            c.Poll().Wait();
            c.Go(Tab.Parts).Wait();
            // In what the person has, it is that file. The assembly's guess does not count there.
            c.Go(Tab.Yours).Wait();
            c.AskUndo("C:/Helios/CAR1/Chassis/Mine.SLDPRT");
            Is(c.Line.Kind, HeliosVault.Line.Kinds.Undo, c.Line.Why);
            c.AskCheckIn(new[] { "C:/Helios/CAR1/Chassis/Mine.SLDPRT" });
            c.CommitLine().Wait();
            Is(Writes(b).Count, 1, c.Note.Text);
        }

        public static void R18_only_solidworks_files_are_opened()
        {
            var (c, b, sw) = New();
            foreach (var n in new[] { "Readme.txt", "setup.exe", "run.bat", "a.lnk", "part.SLDPRT.vbs" }) c.Open("C:/Helios/CAR1/" + n);
            Did(sw, "explorer Readme.txt", "explorer setup.exe", "explorer run.bat", "explorer a.lnk", "explorer part.SLDPRT.vbs");
            c.Open(P);
            Yes(sw.Did.Last() == "open Tab.SLDPRT", sw.Did.Last());
            var s = Source("SwHost.cs");
            var open = s.Substring(s.IndexOf("public string Open(string path)", StringComparison.Ordinal), 700);
            Yes(!open.Contains("UseShellExecute = true"), "SwHost runs a vault file");
        }
    }

    internal static class Presses
    {
        public static void CheckIn1(this PaneController c, string path) { c.AskCheckIn(new[] { path }); c.CommitLine().Wait(); }
    }
}

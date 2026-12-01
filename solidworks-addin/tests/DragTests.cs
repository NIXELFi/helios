using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using Com = System.Runtime.InteropServices.ComTypes;

namespace HeliosVault.Tests
{
    /// <summary>Dragging a file out of the pane. Never with a real pointer: nothing here starts a drag of Windows.</summary>
    internal static partial class Tests
    {
        private const string Q = "C:/Helios/CAR1/Chassis/Rib.SLDPRT";
        private static VaultItem It(PaneController c, string path) => c.Files.First(f => f.Path == path);

        /// <summary>The vault's list on show, with an assembly in front.</summary>
        private static (PaneController, FakeBridge, FakeSw) Vault(params F[] files)
        {
            var t = New(files.Concat(new[] { File(A) }).ToArray());
            t.Item2.LocksAge = 500;
            t.Item3.Bring(A);
            t.Item1.Wait = ms => Task.CompletedTask;
            t.Item1.Poll().Wait();
            t.Item1.OpenDir("CAR1/Chassis").Wait();
            t.Item1.Go(Tab.Vault).Wait();
            return t;
        }

        // -- what may be taken along, and what is said before it begins ------------------------

        public static void Drag_what_is_refused_and_why()
        {
            var newer = File("C:/Helios/CAR1/Chassis/Newer.SLDPRT");
            newer.Year = 2026;
            var odd = File("C:/Helios/CAR1/Chassis/Odd.SLDPRT", "odd");
            var left = File("C:/Helios/CAR1/Chassis/Left.SLDPRT");
            left.LeftOut = true;
            var (c, b, sw) = Vault(File(), File(Q, "notHere"), newer, odd, left, Mine(File("C:/Helios/CAR1/Chassis/Edit.SLDPRT", "edited")), File("C:/Helios/CAR1/Chassis/Old.SLDPRT", "behind", 5, 4), File("C:/Helios/CAR1/Chassis/Notes.txt"));
            string Why(params string[] paths) => c.AskDrag(paths.Select(p => It(c, p.Contains("/") ? p : "C:/Helios/CAR1/Chassis/" + p))).Why;
            Is(Why(P), null);
            Is(Why(Q), "Rib.SLDPRT is not on this computer.");
            Is(string.Join(",", c.AskDrag(new[] { It(c, Q) }).Get), Q, "offers to get it");
            Is(Why("Newer.SLDPRT"), "Newer.SLDPRT was saved in SolidWorks 2026. This one is 2025 and cannot open it.");
            Is(Why("Odd.SLDPRT"), "It is not known yet whether Odd.SLDPRT is on this computer.");
            // Left out of downloads and here: it is here.
            Is(Why("Left.SLDPRT"), null);
            Is(Why("Edit.SLDPRT"), null);
            Is(Why("Notes.txt"), null, "not for an assembly, and a file all the same");
            Is(Why(A), "Frame.SLDASM is the open assembly. It cannot be put in itself.");
            // Several: all or none, with what is in the way.
            Is(Why(P, Q), "Rib.SLDPRT is not on this computer.");
            var two = File("C:/Helios/CAR1/Chassis/Away.SLDPRT", "notHere");
            b.All.Add(two);
            c.OpenDir("CAR1/Chassis").Wait();
            Is(Why(P, Q, "Away.SLDPRT"), "2 of these 3 files are not on this computer.");
            Is(c.AskDrag(new[] { It(c, P), It(c, Q), It(c, two.Path) }).Get.Count, 2);
            // Older: allowed, and said.
            var a = c.AskDrag(new[] { It(c, "C:/Helios/CAR1/Chassis/Old.SLDPRT"), It(c, P) });
            Is(a.Why, null);
            Is(a.Warn, "Old.SLDPRT is older here: v4, and the vault has v5.");
            Is(a.Paths.Count, 2);
            // A part that is in the assembly can go in again.
            Is(c.AskDrag(new VaultItem[0]).Why != null, true, "nothing");
        }

        public static void Drag_more_that_is_refused_in_clear_words()
        {
            string Long(int n) { var head = "C:/Helios/CAR1/Chassis/"; return head + new string('x', n - head.Length - 7) + ".SLDPRT"; }
            var (c, b, sw) = Vault(File(), File(Long(259)), File(Long(260)));
            Is(c.AskDrag(new[] { It(c, Long(259)) }).Why, null);
            var name = VaultItem.FileName(Long(260));
            Is(c.AskDrag(new[] { It(c, Long(260)) }).Why, "The path of " + name + " has 260 characters. Windows drags no path longer than 259.");
            var tab = It(c, P);
            Is(c.AskDrag(Enumerable.Repeat(tab, 501)).Why, "These are 501 files. 500 can be dragged at a time.");
            Is(c.AskDrag(Enumerable.Repeat(tab, 500)).Why, null);
            Is(c.AskDrag(new[] { tab }, 1).Why, "A folder is picked as well. Only files are dragged out: pick them without it.");
            Is(c.AskDrag(new[] { tab }, 2).Why, "2 folders are picked as well. Only files are dragged out: pick them without those.");
            Is(c.AskDrag(new VaultItem[0], 1).Why, "Only files are dragged out, not folders.");
            foreach (var root in new[] { "C:/", "C:", "C:\\" })
            {
                c.VaultRoot = root;
                Is(c.AskDrag(new[] { tab }).Why, "The Helios folder is a whole drive, so nothing is dragged out of it. Choose a folder on it in Helios.", root);
            }
        }

        public static void Drag_rests_as_it_did_when_it_was_pressed()
        {
            // With the button down SolidWorks may say nothing more, however little it has to do.
            var (c, b, sw) = Vault(File());
            int ran = 0;
            bool Go(bool rested) => c.Drag(new[] { It(c, P) }, p => { ran++; return false; }, 0, rested);
            sw.Resting = new TaskCompletionSource<bool>();
            Go(false);
            Is(ran, 0, "not at rest, then nor now");
            sw.Resting = null;
            bool was = c.Rests;
            sw.Resting = new TaskCompletionSource<bool>();
            Go(was);
            Is(ran, 1, "at rest when it was pressed");
            sw.CalmNow = false;
            Go(was);
            Is(ran, 1, "a question of its own is open by now");
        }

        public static void Drag_of_what_an_assembly_only_names()
        {
            var (c, b, sw) = FromElsewhere();
            string Why(string n) => c.AskDrag(new[] { c.Parts.First(p => p.Name == n) }).Why;
            Is(Why("Gone.SLDPRT"), "Gone.SLDPRT was not found.");
            Is(Why("Bolt.SLDPRT"), "Bolt.SLDPRT was not found.");
            Is(Why("Here.SLDPRT"), null);
            Is(c.AskDrag(new[] { c.Parts.First(p => p.Name == "Here.SLDPRT") }).Paths[0], "C:/Helios/CAR1/Chassis/Here.SLDPRT", "the vault's own path");
            sw.Components = new List<PartInfo> { new PartInfo { Path = "C:/Users/x/Real.SLDPRT", Count = 1, Load = Load.Loaded }, new PartInfo { Path = "C:/T/Part1^Frame.SLDPRT", Count = 1, Virtual = true } };
            c.Go(Tab.Parts).Wait();
            Is(Why("Real.SLDPRT"), "Real.SLDPRT is outside the Helios folder. Teammates would open the assembly with it missing.");
            Is(Why("Part1"), "Part1 is saved inside the assembly. It is no file of its own.");
        }

        public static void Drag_refused_says_so_and_offers_to_get_it()
        {
            var (c, b, sw) = Vault(File(Q, "notHere"), File("C:/Helios/CAR1/Chassis/Old.SLDPRT", "behind", 5, 4));
            int ran = 0;
            Yes(!c.Drag(new[] { It(c, Q) }, p => { ran++; return true; }), "dragged");
            Is(ran, 0, "begun");
            Is(c.Note.Text, "Rib.SLDPRT is not on this computer.");
            Is(c.Note.ActText, "Get it");
            Is(Writes(b).Count, 0, "got by itself");
            c.Note.Act();
            Is(string.Join(";", Writes(b)), "get Rib.SLDPRT");
            // An older one goes, and says so before it does.
            string said = null;
            c.Drag(new[] { It(c, "C:/Helios/CAR1/Chassis/Old.SLDPRT") }, p => { said = c.Note?.Text; return true; });
            Is(said, "Old.SLDPRT is older here: v4, and the vault has v5.");
            Is(c.Note.ActText, "Get newest");
        }

        public static void Lists_from_solidworks_count_only_whole_paths()
        {
            // As it answered for recent files: a path, and then its bare name.
            var (c, b, sw) = New(File(), File(A));
            sw.Bring(A);
            sw.Components = new List<PartInfo> { new PartInfo { Path = P, Count = 2 }, new PartInfo { Path = "Tab.SLDPRT", Count = 2 }, new PartInfo { Path = "", Count = 1 } };
            sw.Dirty.Add("Tab.SLDPRT");
            c.Poll().Wait();
            c.Go(Tab.Parts).Wait();
            Is(string.Join(",", c.Parts.Select(p => p.Name + "=" + Words.RowFact(p, Now))), "Frame.SLDASM=,Tab.SLDPRT=");
            Is(c.PartsTally.Outside, 0);
        }

        public static void Drag_helios_is_told_which_solidworks_runs()
        {
            var (c, b, sw) = New(File());
            sw.SwYear = 2024;
            c.Poll().Wait();
            Is(b.Told, 2024);
            using (var p = new Port(_ => Port.Http(200, "{\"items\":[]}")))
            using (var l = new Line1().Say(p.Number))
            {
                In(l.B.SwDocs(new SwDocState[0], 2024));
                Yes(p.Heard[0].Contains("\"year\":2024"), p.Heard[0]);
                In(l.B.SwDocs(new SwDocState[0]));
                Yes(p.Heard[1].Contains("\"year\":null"), p.Heard[1]);
            }
        }

        // -- when ------------------------------------------------------------------------------

        public static void Drag_never_begins_while_solidworks_or_the_pane_is_at_something()
        {
            var (c, b, sw) = Vault(File());
            int ran = 0;
            bool Go() => c.Drag(new[] { It(c, P) }, p => { ran++; return false; });
            sw.CalmNow = false;
            Go();
            Is(ran, 0, "a question of SolidWorks's is open");
            Yes(c.Note.Text.StartsWith("SolidWorks is busy"), c.Note.Text);
            sw.CalmNow = true;
            sw.Resting = new TaskCompletionSource<bool>();
            Go();
            Is(ran, 0, "it loads");
            sw.Resting = null;
            var slow = new TaskCompletionSource<bool>();
            b.HoldOn["checkout"] = slow.Task;
            var going = c.CheckOut(new[] { P });
            Go();
            Is(ran, 0, "a verb runs");
            slow.SetResult(true);
            going.Wait();
            // Inside another one, and after the end.
            c.Drag(new[] { It(c, P) }, p => { ran++; Go(); return false; });
            Is(ran, 1, "one in another");
            c.Close();
            Go();
            Is(ran, 1, "closed");
        }

        public static void Drag_holds_everything_of_our_own()
        {
            var (c, b, sw) = Vault(File());
            int drawn = 0;
            c.Changed += () => drawn++;
            b.All[0].Holder = "Ann Lee";
            c.Drag(new[] { It(c, P) }, p =>
            {
                Yes(c.Dragging, "says so");
                int asked = sw.Asked, parts = sw.PartsCalls;
                drawn = 0;
                // The timers run on in the loop that Windows runs meanwhile, and so may SolidWorks's own events.
                c.Poll().Wait();
                c.Beat().Wait();
                c.DocChanged().Wait();
                c.Go(Tab.Parts).Wait();
                c.Go(Tab.Vault).Wait();
                c.Refresh().Wait();
                c.Open(P);
                Is(sw.Asked, asked, "SolidWorks was asked");
                Is(sw.PartsCalls, parts);
                Is(drawn, 0, "the row that is dragged was drawn anew");
                Yes(!c.CanAct, "can act");
                Is(c.Link, Link.On, "Helios is heard of all the same");
                return false;
            });
            Yes(!c.Dragging, "over");
            Yes(drawn > 0, "drawn after");
            Yes(!sw.Did.Any(d => d.StartsWith("open")), string.Join("; ", sw.Did));
            int before = sw.Asked;
            c.Poll().Wait();
            Yes(sw.Asked > before, "and goes on");
        }

        public static void Drag_a_verb_pressed_meanwhile_waits()
        {
            var (c, b, sw) = Vault(File());
            Task going = null;
            c.Wait = ms => Task.Delay(1);
            c.Drag(new[] { It(c, P) }, p =>
            {
                going = c.CheckOut(new[] { P });
                System.Threading.Thread.Sleep(30);
                Is(Writes(b).Count, 0, "checked out in the middle of a drag");
                return false;
            });
            if (!going.IsCompleted) going.Wait(3000);
            Did(sw);
            Yes(!b.All[0].Mine || Writes(b).Count == 1, "once at most");
        }

        public static void Drag_after_a_drop_the_parts_are_read_again_and_nothing_is_checked_out()
        {
            var (c, b, sw) = Vault(File());
            sw.Components = new List<PartInfo>();
            c.Go(Tab.Parts).Wait();
            Is(c.Parts.Count, 1);
            var item = new VaultItem { Path = P, Name = "Tab.SLDPRT", Tracked = true, Here = Here.Current };
            int calls = sw.PartsCalls;
            Yes(c.Drag(new[] { item }, p =>
            {
                sw.Components = new List<PartInfo> { new PartInfo { Path = P, Count = 1 } };
                return true;
            }), "dropped");
            for (int i = 0; i < 200 && c.Parts.Count < 2; i++) System.Threading.Thread.Sleep(10);
            Is(string.Join(",", c.Parts.Select(p => p.Name)), "Frame.SLDASM,Tab.SLDPRT");
            Yes(sw.PartsCalls > calls, "read again");
            Is(Writes(b).Count, 0, string.Join(",", Writes(b)));
            Did(sw);
            // Let go of over nothing: there is nothing to look for.
            calls = sw.PartsCalls;
            c.Drag(new[] { item }, p => false);
            System.Threading.Thread.Sleep(50);
            Is(sw.PartsCalls, calls);
        }

        public static void Drag_ends_when_the_pane_or_solidworks_does()
        {
            foreach (var how in new[] { "close", "pause" })
            {
                var (c, b, sw) = Vault(File());
                var source = new Ui.DropSource(() => c.DragOver);
                Is(source.QueryContinueDrag(0, 1), 0, "goes on");
                int asked = 0, calls = 0, drawn = 0;
                c.Changed += () => drawn++;
                c.Drag(new[] { It(c, P) }, p =>
                {
                    if (how == "close") c.Close(); else c.Pause();
                    Is(source.QueryContinueDrag(0, 1), 0x40101, how + ": is not called off");
                    asked = sw.Asked;
                    calls = b.Calls.Count;
                    drawn = 0;
                    return true; // it was let go of in the same moment
                });
                System.Threading.Thread.Sleep(60);
                Is(sw.Asked + " " + b.Calls.Count + " " + drawn, asked + " " + calls + " 0", how);
                Is(sw.PartsCalls, 0, "looked for the parts");
                if (how == "pause")
                {
                    c.Resume();
                    c.Poll().Wait();
                    Yes(sw.Asked > asked, "does not come back");
                }
            }
        }

        public static void Drag_a_window_taken_down_in_the_middle_of_one()
        {
            var (_, b, sw) = New(File(), File(A));
            sw.Bring(A);
            using (var f = new Frame(330, 700))
            {
                var c = new HeliosVaultControl(sw, b);
                SetParent(c.Handle, f.Handle);
                var view = (Ui.PaneView)c.Controls.OfType<System.Windows.Forms.Integration.ElementHost>().First().Child;
                for (int i = 0; i < 300 && view.C.File == null; i++) { System.Windows.Forms.Application.DoEvents(); System.Threading.Thread.Sleep(10); }
                var item = new VaultItem { Path = P, Name = "Tab.SLDPRT", Tracked = true, Here = Here.Current };
                view.C.Drag(new[] { item }, p =>
                {
                    Yes(view.C.Dragging, "holds nothing");
                    c.Dispose();
                    System.Windows.Forms.Application.DoEvents();
                    return true;
                });
                int asked = sw.Asked;
                for (int i = 0; i < 30; i++) { System.Windows.Forms.Application.DoEvents(); System.Threading.Thread.Sleep(5); }
                Is(sw.Asked, asked);
            }
        }

        public static void Drag_rest_is_what_solidworks_said_just_now()
        {
            var now = Now;
            var g = new IdleGate(() => now);
            Yes(g.Lately, "never said: there is nothing to go by");
            g.Idled();
            now = now.AddSeconds(1);
            Yes(g.Lately, "a second ago");
            now = now.AddSeconds(3);
            Yes(!g.Lately, "it loads");
        }

        // -- what is handed over ----------------------------------------------------------------

        [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern short RegisterClipboardFormat(string name);
        [DllImport("shell32.dll", CharSet = CharSet.Unicode)] private static extern int DragQueryFileW(IntPtr drop, int i, StringBuilder name, int size);
        [DllImport("ole32.dll")] private static extern void ReleaseStgMedium(ref Com.STGMEDIUM m);
        [DllImport("ole32.dll")] private static extern int OleInitialize(IntPtr r);

        private static Com.FORMATETC Format(short cf) => new Com.FORMATETC { cfFormat = cf, dwAspect = Com.DVASPECT.DVASPECT_CONTENT, lindex = -1, tymed = Com.TYMED.TYMED_HGLOBAL };

        [DllImport("kernel32.dll")] private static extern IntPtr GlobalLock(IntPtr m);
        [DllImport("kernel32.dll")] private static extern bool GlobalUnlock(IntPtr m);
        [DllImport("kernel32.dll")] private static extern UIntPtr GlobalSize(IntPtr m);

        private static byte[] Bytes(Com.IDataObject o, string format)
        {
            var f = Format(RegisterClipboardFormat(format));
            if (o.QueryGetData(ref f) != 0) return null;
            o.GetData(ref f, out var m);
            var b = new byte[(int)GlobalSize(m.unionmember)];
            Marshal.Copy(GlobalLock(m.unionmember), b, 0, b.Length);
            GlobalUnlock(m.unionmember);
            ReleaseStgMedium(ref m);
            return b;
        }

        public static void Drag_hands_over_the_files_as_explorer_does_and_only_copies()
        {
            OleInitialize(IntPtr.Zero);
            var dir = Path.Combine(Path.GetTempPath(), "helios-drag-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(dir);
            try
            {
                var paths = new[] { "Tab é.SLDPRT", "Frame.SLDASM" }.Select(n => Path.Combine(dir, n)).ToList();
                foreach (var p in paths) System.IO.File.WriteAllText(p, "x");
                // As the bridge writes them.
                var o = Ui.DragOut.Data(paths.Select(p => p.Replace('\\', '/')).ToList()) as Com.IDataObject;
                Yes(o != null, "no data object");
                var hdrop = Format(15);
                Is(o.QueryGetData(ref hdrop), 0, "files");
                o.GetData(ref hdrop, out var m);
                var got = new List<string>();
                int n = DragQueryFileW(m.unionmember, -1, null, 0);
                for (int i = 0; i < n; i++) { var sb = new StringBuilder(1024); DragQueryFileW(m.unionmember, i, sb, 1024); got.Add(sb.ToString()); }
                ReleaseStgMedium(ref m);
                Is(string.Join("|", got), string.Join("|", paths));
                var shell = Format(RegisterClipboardFormat("Shell IDList Array"));
                Is(o.QueryGetData(ref shell), 0, "as Explorer does");
                // What Helios knows its own by, so that it takes none of them in when they are dropped on it.
                var mark = Bytes(o, "Chromium Web Custom MIME Data Format");
                Yes(mark != null, "not marked as ours");
                string type = "application/x-helios-vault-files";
                int U(int at) => BitConverter.ToInt32(mark, at);
                int body = 12 + type.Length * 2 + (type.Length % 2) * 2 + 4 + 4;
                Is(U(0), body - 4, "its own size");
                Is(U(4), 1);
                Is(U(8), type.Length);
                Is(Encoding.Unicode.GetString(mark, 12, type.Length * 2), type);
                int next = 12 + type.Length * 2 + (type.Length % 2) * 2;
                Is(U(next), 2);
                Is(Encoding.Unicode.GetString(mark, next + 4, 4), "[]", "names no files: nothing is moved by it");
                Is(BitConverter.ToInt32(Bytes(o, "Preferred DropEffect") ?? new byte[4], 0), 1, "a copy");
                Marshal.ReleaseComObject(o);
                // One that is not there any more.
                Is(Ui.DragOut.Data(new[] { Path.Combine(dir, "gone.SLDPRT") }), null);
            }
            finally { Directory.Delete(dir, true); }
            // Copy and link. A move is not among what is allowed, so no target can ask for one.
            Is(Ui.DropSource.Effects, 5);
        }

        public static void Drag_ends_as_windows_says()
        {
            bool over = false;
            var s = new Ui.DropSource(() => over);
            Is(s.QueryContinueDrag(0, 1), 0, "held");
            Is(s.QueryContinueDrag(1, 1), 0x40101, "escape");
            Is(s.QueryContinueDrag(0, 3), 0x40101, "the other button as well");
            Is(s.QueryContinueDrag(0, 0), 0x40100, "let go of");
            over = true;
            Is(s.QueryContinueDrag(0, 0), 0x40101, "called off wins");
            Is(s.GiveFeedback(1), 0x40102, "the pointers of Windows");
        }

        // -- the press -----------------------------------------------------------------------------

        public static void Drag_begins_past_the_distance_windows_says_and_not_with_a_click()
        {
            double w = SystemParameters.MinimumHorizontalDragDistance, h = SystemParameters.MinimumVerticalDragDistance;
            var g = new Ui.DragGesture();
            g.Down(new Point(100, 100), 1, true);
            Yes(!g.Move(new Point(100 + w - 1, 100), true), "trembling");
            Yes(g.Move(new Point(100 + w + 1, 100), true), "across");
            Yes(!g.Move(new Point(300, 100), true), "once");
            g.Down(new Point(100, 100), 1, true);
            Yes(g.Move(new Point(100, 100 + h + 1), true), "down");
            g.Down(new Point(100, 100), 2, true);
            Yes(!g.Move(new Point(200, 200), true), "a double click");
            g.Down(new Point(100, 100), 1, false);
            Yes(!g.Move(new Point(200, 200), true), "the scroll bar");
            g.Down(new Point(100, 100), 1, true);
            g.Up();
            Yes(!g.Move(new Point(200, 200), true), "let go of before");
            g.Down(new Point(100, 100), 1, true);
            Yes(!g.Move(new Point(200, 200), false), "the button is not down any more");
            Yes(!g.Move(new Point(300, 300), true), "and is another press");
        }

        public static void Drag_of_several_takes_what_is_picked_and_keeps_it_picked()
        {
            var (c, b, sw) = Vault(File(), File(Q), File("C:/Helios/CAR1/Chassis/Third.SLDPRT"));
            var view = new Ui.PaneView(c, new Plain());
            void Lay() { view.Refresh(); view.Measure(new Size(325, 700)); view.Arrange(new Rect(0, 0, 325, 700)); view.UpdateLayout(); }
            Lay();
            var list = Below(view).OfType<ListBox>().First(x => x.Items.Count > 2);
            var rows = list.Items.OfType<Ui.Row>().ToList();
            var tab = rows.First(r => r.Item?.Path == P);
            var rib = rows.First(r => r.Item?.Path == Q);
            list.SelectedItems.Add(tab);
            list.SelectedItems.Add(rib);
            Lay();
            var pane = Below(view).OfType<Ui.ListPane>().First(p => p.List == list);
            Is(string.Join(",", pane.DragItems(tab).Select(i => i.Name).OrderBy(n => n)), "Rib.SLDPRT,Tab.SLDPRT", "all that is picked");
            var third = rows.First(r => r.Item?.Name == "Third.SLDPRT");
            Is(string.Join(",", pane.DragItems(third).Select(i => i.Name)), "Third.SLDPRT", "not picked: only itself");
            // Pressed on one of several picked ones: they stay picked until it is let go of without a drag.
            var at = (ListBoxItem)list.ItemContainerGenerator.ContainerFromItem(tab);
            Yes(pane.PressKeeps(at, ModifierKeys.None, 1), "the others were let go of");
            Yes(!pane.PressKeeps(at, ModifierKeys.Control, 1), "Ctrl picks");
            Yes(!pane.PressKeeps(at, ModifierKeys.Shift, 1), "Shift picks");
            Yes(!pane.PressKeeps(at, ModifierKeys.None, 2), "a double click opens");
            Is(list.SelectedItems.Count, 2);
            pane.PressKeeps(at, ModifierKeys.None, 1);
            pane.PressEnded(dragged: false);
            Is(string.Join(",", list.SelectedItems.OfType<Ui.Row>().Select(r => r.Item.Name)), "Tab.SLDPRT", "a click picks that one");
            list.SelectedItems.Add(rib);
            pane.PressKeeps(at, ModifierKeys.None, 1);
            pane.PressEnded(dragged: true);
            Is(list.SelectedItems.Count, 2, "after a drag they are still picked");
            // A folder is no file, and one among the picks is told.
            var dir = new Ui.Row { Folder = new FolderItem { Name = "Sub", Dir = "CAR1/Chassis/Sub" } };
            list.ItemsSource = new List<Ui.Row> { tab, rib, dir };
            foreach (var r in new[] { tab, rib, dir }) list.SelectedItems.Add(r);
            Is(pane.DragFolders(tab), 1);
            Is(pane.DragFolders(third), 0, "not one of them");
            Is(pane.DragItems(tab).Count, 2);
            Is(pane.DragItems(new Ui.Row { Folder = new FolderItem { Name = "x", Dir = "x" } }).Count, 0);
            view.Detach();
        }

        public static void Drag_from_every_place_of_the_pane()
        {
            var (c, b, sw) = Vault(Mine(File(here: "edited")), File(Q));
            var view = new Ui.PaneView(c, new Plain());
            int Can(Tab t)
            {
                c.Go(t).Wait();
                view.Refresh();
                view.Measure(new Size(325, 900));
                view.Arrange(new Rect(0, 0, 325, 900));
                view.UpdateLayout();
                return Below(view).OfType<FrameworkElement>().Count(e => Ui.DragOut.Of(e) != null);
            }
            sw.Components = new List<PartInfo> { new PartInfo { Path = P, Count = 1 } };
            Yes(Can(Tab.Vault) > 0, "vault");
            Yes(Can(Tab.Parts) > 0, "parts");
            Yes(Can(Tab.Yours) > 0, "yours");
            Yes(Can(Tab.File) > 0, "the picture");
            sw.Shut(A);
            sw.RecentDocs = new List<string> { P };
            c.Poll().Wait();
            c.Refresh().Wait();
            Yes(c.AtHome && Can(Tab.File) > 0, "home");
            view.Detach();
        }
    }
}

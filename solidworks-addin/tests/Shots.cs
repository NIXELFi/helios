using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using HeliosVault.Ui;

namespace HeliosVault.Tests
{
    /// <summary>Draws the pane in each state to a picture. Nothing is put on the screen.</summary>
    internal static class Shots
    {
        private static readonly DateTime Now = new DateTime(2026, 12, 1, 14, 0, 0);
        private static string _pics;
        private const string D = "C:/Helios/CAR1/Cooling/Radiator/";
        private const string Asm = D + "10_02_HX_ASSY_ASM_A.SLDASM", Rest = D + "10_02_HX_DUCT_PRT_A.SLDPRT", Run = D + "10_02_HX_FANS_PRT_A.SLDPRT";

        private sealed class Fixed : ThemeStore { public override ThemeChoice Choice { get; set; } }

        private sealed class Set
        {
            public FakeBridge B = new FakeBridge();
            public FakeSw Sw = new FakeSw();
            public PaneController C;
            public DateTime At = Now;
        }

        private static List<object> Vers(int n)
        {
            var who = new[] { "Ann Lee", "Sam Reed", "Daniel Ortiz", "Ann Lee", "Priya Shah" };
            var notes = new[] { "Moved the boss 2 mm so the hose clears the bracket", null, "Core 40 mm, as measured", "bulk check-in", "Wall 1.6 to 2.0 for the new print", null, "First fit check" };
            return Enumerable.Range(0, n).Select(i => (object)new
            {
                version_num = n - i, author = who[i % who.Length], comment = notes[i % notes.Length], created_at = Now.AddDays(-i * 2.3).AddHours(-3).ToUniversalTime().ToString("o"), size_bytes = 4400000 - i * 90000, sha256 = "s" + i,
            }).ToList();
        }

        private static F File(string path, string here = "current", int latest = 3, int local = 3, int versions = 0) => new F
        {
            Path = path, Folder = path.Substring("C:/Helios/".Length, path.LastIndexOf('/') - "C:/Helios/".Length), Here = here, Latest = latest, Local = local, Versions = Vers(versions == 0 ? latest : versions),
        };
        private static F Mine(F f, double hours = 5) { f.Out = f.Mine = true; f.Since = Now.AddHours(-hours); return f; }
        private static F Theirs(F f, string name, double hours) { f.Out = true; f.Holder = name; f.Since = Now.AddHours(-hours); return f; }

        private static Set Make(Action<Set> with)
        {
            var s = new Set();
            s.B.All.Add(File(Asm));
            s.B.All.Add(File(Rest, "behind", 7, 5));
            s.B.All.Add(Theirs(File(Run, "current", 4, 4), "Ann Lee", 2));
            s.B.All.Add(Mine(File(D + "COREV2.SLDPRT", "edited", 12, 0)));
            s.B.All.Add(File(D + "10_02_HX_BRKT_PRT_A.SLDPRT", "current", 2, 2));
            s.B.All.Add(File(D + "10_02_HX_CLIP_PRT_A.SLDPRT", "notHere", 2, 0));
            s.B.All.Add(File(D + "10_02_HX_DWG.SLDDRW", "current", 2, 2));
            s.B.All.Add(Mine(File("C:/Helios/CAR2/Hubs/Hub Machined.SLDPRT", "current", 3, 3), 30));
            s.B.All.Add(Mine(File("C:/Helios/CAR1/Chassis/Frame Tabs.SLDPRT", "edited", 3, 0), 100));
            for (int i = 0; i < 40; i++) s.B.All.Add(File("C:/Helios/CAR1/Chassis/Tabs/Tab " + i + ".SLDPRT"));
            for (int i = 0; i < 9; i++) { var f = File("C:/Helios/CAR1/Test runs/run" + i + ".csv"); f.LeftOut = true; f.Here = "notHere"; s.B.All.Add(f); }
            s.B.All.Add(File("C:/Helios/CAR1/Brakes/Rotor Front.SLDPRT"));
            s.B.All.Add(File("C:/Helios/CAR0/Chassis/Frame.SLDASM"));
            s.Sw.Components = new List<PartInfo>
            {
                new PartInfo { Path = Run, Count = 4 }, new PartInfo { Path = Rest, Count = 1 }, new PartInfo { Path = D + "COREV2.SLDPRT", Count = 1 }, new PartInfo { Path = D + "10_02_HX_BRKT_PRT_A.SLDPRT", Count = 4 },
                new PartInfo { Path = "C:/Users/x/AppData/Local/Temp/swx1/Part1^10_02_HX_ASSY_ASM_A.SLDPRT", Count = 1, Virtual = true }, new PartInfo { Path = "C:/Users/x/Desktop/M6x16 cap.SLDPRT", Count = 8 },
            };
            // Invented parts, from the app's own harness.
            s.B.Pictures = n =>
            {
                if (_pics == null) return null;
                n = n.ToLowerInvariant();
                foreach (var (has, file) in new[] { ("assy", "corner_hero"), ("duct", "runner"), ("fans", "rotor"), ("core", "bracket"), ("brkt", "mount"), ("clip", "tab"), ("hub", "hub"), ("frame tabs", "gusset"), ("tab", "tab"), ("rotor", "rotor"), ("cap", "cap"), ("car", "car"), ("cooling", "corner"), ("frame", "hoop") })
                    if (n.Contains(has)) { var f = Path.Combine(_pics, file + ".png"); return System.IO.File.Exists(f) ? System.IO.File.ReadAllBytes(f) : null; }
                return null;
            };
            void Team(string path, long num, string who, string note, double hours) { var f = s.B.Find(path); s.B.Team.Add(new { path = f.Path, name = f.Name, folder = f.Folder, tracked = true, versionNum = num, author = who, at = Now.AddHours(-hours).ToUniversalTime().ToString("o"), note }); }
            Team(Rest, 7, "Ann Lee", "Wider inlet, clears the hose", 3);
            Team(Run, 4, "Dan Ortiz", null, 5);
            Team("C:/Helios/CAR1/Brakes/Rotor Front.SLDPRT", 3, "Priya Shah", "Holes to 8.4", 22);
            Team("C:/Helios/CAR0/Chassis/Frame.SLDASM", 3, "Ann Lee", "Rebuilt mates", 49);
            s.Sw.RecentDocs = new List<string> { Asm, Rest, D + "COREV2.SLDPRT", "C:/Users/x/Desktop/M6x16 cap.SLDPRT" };
            s.Sw.Written.Add(new KeyValuePair<string, string>("Material", "6061-T6"));
            s.Sw.Written.Add(new KeyValuePair<string, string>("Configuration", "Default"));
            s.Sw.Written.Add(new KeyValuePair<string, string>("Part number", "10-02-HX-014"));
            s.Sw.Written.Add(new KeyValuePair<string, string>("Finish", "Bead blast"));
            s.Sw.OnDisk.Add(D + "10_02_HX_DUCT_PRT_A.SLDDRW");
            s.Sw.Kinds.Add(new ExportKind("STEP", ".step"));
            s.B.RefsOf[VaultItem.FileName(Rest)] = new { usedIn = new[] { s.B.ItemOf(Asm), s.B.ItemOf("C:/Helios/CAR0/Chassis/Frame.SLDASM") }, uses = new object[0], lost = new string[0], related = new object[0] };
            s.B.RefsOf[VaultItem.FileName(Asm)] = new { usedIn = new[] { s.B.ItemOf("C:/Helios/CAR0/Chassis/Frame.SLDASM") }, uses = new object[0], lost = new[] { "Hose old.SLDPRT" }, related = new object[0] };
            s.C = new PaneController(s.B, s.Sw, null, () => s.At);
            with(s);
            return s;
        }

        private static void Pump()
        {
            // Layout, and the list's rows.
            var f = new DispatcherFrame();
            Dispatcher.CurrentDispatcher.BeginInvoke(DispatcherPriority.ContextIdle, new Action(() => f.Continue = false));
            Dispatcher.PushFrame(f);
        }

        private static void Save(FrameworkElement e, int w, int h, double scale, string path)
        {
            e.Measure(new Size(w, h));
            e.Arrange(new Rect(0, 0, w, h));
            e.UpdateLayout();
            Pump();
            e.UpdateLayout();
            var r = new RenderTargetBitmap((int)(w * scale), (int)(h * scale), 96 * scale, 96 * scale, PixelFormats.Pbgra32);
            r.Render(e);
            var p = new PngBitmapEncoder();
            p.Frames.Add(BitmapFrame.Create(r));
            using (var f = System.IO.File.Create(path)) p.Save(f);
        }

        private static IEnumerable<(string, Action<Set>, Action<PaneView>)> States()
        {
            void Doc(Set s, string path, bool dirty = false) { s.Sw.Bring(path, dirty); s.C.Poll().Wait(); }
            yield return ("home", s => s.C.Poll().Wait(), null);
            yield return ("home-quiet", s => { foreach (var f in s.B.All) { f.Out = false; if (f.Here == "behind") f.Here = "current"; } s.B.Team.Clear(); s.Sw.RecentDocs.Clear(); s.C.Poll().Wait(); }, null);
            yield return ("home-syncing", s => { s.B.Sync = new { done = 40, total = 200 }; s.C.Poll().Wait(); }, null);
            yield return ("home-looking", s => { }, null);
            yield return ("synced", s => Doc(s, D + "10_02_HX_BRKT_PRT_A.SLDPRT"), null);
            yield return ("stale", s => { Doc(s, D + "10_02_HX_BRKT_PRT_A.SLDPRT"); s.At = Now.AddMinutes(2); }, null);
            yield return ("server-down", s => { s.B.ServerOk = false; Doc(s, D + "10_02_HX_BRKT_PRT_A.SLDPRT"); }, null);
            yield return ("editing-unclaimed", s => Doc(s, D + "10_02_HX_BRKT_PRT_A.SLDPRT", true), null);
            yield return ("asking", s => { Doc(s, Asm); s.B.Hold = new TaskCompletionSource<bool>().Task; s.Sw.Bring(Rest); _ = s.C.DocChanged(); }, null);
            yield return ("file-available", s => Doc(s, Asm), null);
            yield return ("file-older", s => Doc(s, Rest), null);
            yield return ("file-other", s => Doc(s, Run), null);
            yield return ("file-mine-edited", s => Doc(s, D + "COREV2.SLDPRT", true), null);
            yield return ("file-mine-clean", s => Doc(s, "C:/Helios/CAR2/Hubs/Hub Machined.SLDPRT"), null);
            yield return ("file-checkin", s => { Doc(s, D + "COREV2.SLDPRT"); s.C.AskCheckIn(new[] { D + "COREV2.SLDPRT" }); s.C.Line.Note = "Boss moved 2 mm so the hose clears the bracket"; }, null);
            yield return ("file-undo", s => { Doc(s, D + "COREV2.SLDPRT"); s.C.AskUndo(D + "COREV2.SLDPRT"); }, null);
            yield return ("file-loose", s => { s.B.Find(Rest).Here = "edited"; Doc(s, Rest); }, null);
            yield return ("file-untracked", s => Doc(s, D + "New bracket.SLDPRT"), null);
            yield return ("file-outside", s => Doc(s, "C:/Users/x/Desktop/M6x16 cap.SLDPRT"), null);
            yield return ("file-virtual", s => Doc(s, "C:/Users/x/AppData/Local/Temp/swx1/Part1^10_02_HX_ASSY_ASM_A.SLDPRT"), null);
            yield return ("file-unsaved-others", s => { s.B.Unsaved.Add(new { name = "10_02_HX_ASSY_ASM_A.SLDASM", path = Asm, checkedOut = false }); s.B.Unsaved.Add(new { name = "Car.SLDASM", path = "x", checkedOut = true }); Doc(s, D + "COREV2.SLDPRT", true); }, null);
            yield return ("file-refused", s => { Doc(s, Rest); s.B.Next["checkout"] = p => FakeBridge.Bad(409, "10_02_HX_DUCT_PRT_A.SLDPRT on this computer is older than the vault's newest version (v7), and SOLIDWORKS has unsaved changes to it. It was not checked out. Save those changes as a copy if you need them, close 10_02_HX_DUCT_PRT_A.SLDPRT, then check it out again."); s.C.CheckOut(new[] { Rest }).Wait(); }, null);
            yield return ("file-working", s => { Doc(s, Asm); var h = new TaskCompletionSource<bool>(); s.B.Hold = h.Task; _ = s.C.CheckOut(new[] { Asm }); }, null);
                        yield return ("off", s => { s.B.Running = false; s.C.Poll().Wait(); }, null);
            yield return ("signed-out", s => { s.B.SignedIn = false; s.C.Poll().Wait(); }, null);
            yield return ("parts", s => { Doc(s, Asm); s.C.Go(Tab.Parts).Wait(); }, null);
            yield return ("parts-elsewhere", s =>
            {
                foreach (var f in s.B.All.Take(7)) { s.B.Meant["D:/Old tool/CAR1/Cooling/Radiator/" + f.Name] = f.Path; f.Out = false; }
                s.B.Meant["D:/Old tool/Hub Machined.SLDPRT"] = "name:C:/Helios/CAR2/Hubs/Hub Machined.SLDPRT";
                s.B.Meant["D:/Old tool/Bolt.SLDPRT"] = "many";
                s.B.Find(D + "COREV2.SLDPRT").Here = "current";
                foreach (var n in new[] { D + "COREV2.SLDPRT", Run }) s.B.Find(n).Year = 2026;
                s.Sw.Components = s.B.All.Skip(1).Take(5).Select(f => "D:/Old tool/CAR1/Cooling/Radiator/" + f.Name).Concat(new[] { "D:/Old tool/Hub Machined.SLDPRT", "D:/Old tool/Bolt.SLDPRT", "D:/Old tool/Gone bracket.SLDPRT" })
                    .Select(p => new PartInfo { Path = p, Count = 1, Load = Load.NotLoaded }).ToList();
                Doc(s, Asm);
                s.C.Go(Tab.Parts).Wait();
            }, v => Pick(v, Tab.Parts, 3));
            yield return ("reconnecting", s => { Doc(s, Run); s.C.Go(Tab.File).Wait(); s.C.Poll().Wait(); s.B.Running = false; s.C.Beat().Wait(); }, null);
            yield return ("old", s => { Doc(s, Asm); s.C.Go(Tab.Parts).Wait(); s.B.LocksAge = 400000; s.C.Beat().Wait(); }, null);
            yield return ("starting", s => { s.B.ListThere = false; s.C.Beat().Wait(); }, null);
            yield return ("unsure", s => { Doc(s, D + "COREV2.SLDPRT"); s.B.Next["checkin"] = p => new BridgeResult { Dropped = true, Error = "cut" }; s.C.AskCheckIn(new[] { D + "COREV2.SLDPRT" }); s.C.CommitLine().Wait(); }, null);
            yield return ("drag-refused", s => { Doc(s, Asm); s.C.Go(Tab.Vault).Wait(); s.C.OpenDir("CAR1/Cooling/Radiator").Wait(); s.C.Drag(s.C.Files.Where(f => f.Here == Here.NotHere).Take(1), p => false); }, null);
            yield return ("drag-older", s => { Doc(s, Asm); s.C.Go(Tab.Vault).Wait(); s.C.OpenDir("CAR1/Cooling/Radiator").Wait(); s.C.Drag(s.C.Files.Where(f => f.Here == Here.Behind).Take(1), p => false); }, null);
            yield return ("parts-picked", s => { Doc(s, Asm); s.C.Go(Tab.Parts).Wait(); }, v => Pick(v, Tab.Parts, 3, 5));
            yield return ("parts-attention", s => { Doc(s, Asm); s.C.Go(Tab.Parts).Wait(); s.C.SetAttention(true); }, null);
            yield return ("parts-none", s => { Doc(s, Rest); s.C.Go(Tab.Parts).Wait(); }, null);
            yield return ("parts-result", s => { Doc(s, Asm); s.C.Go(Tab.Parts).Wait(); s.C.Get(new[] { Rest, Asm }).Wait(); }, null);
            yield return ("yours", s => { Doc(s, Asm); s.C.Go(Tab.Yours).Wait(); }, v => Pick(v, Tab.Yours, 0));
            yield return ("yours-checkin", s => { Doc(s, Asm); s.C.Go(Tab.Yours).Wait(); s.C.AskCheckIn(s.C.Yours.Select(y => y.Path)); }, null);
            yield return ("yours-empty", s => { foreach (var f in s.B.All) f.Out = false; Doc(s, Asm); s.C.Go(Tab.Yours).Wait(); }, null);
            yield return ("vault-top", s => { Doc(s, Asm); s.C.Go(Tab.Vault).Wait(); }, null);
            yield return ("vault-folder", s => { Doc(s, Asm); s.C.Go(Tab.Vault).Wait(); s.C.OpenDir("CAR1").Wait(); }, null);
            yield return ("vault-files", s => { Doc(s, Asm); s.C.Go(Tab.Vault).Wait(); s.C.OpenDir("CAR1/Cooling/Radiator").Wait(); }, v => Pick(v, Tab.Vault, 1));
            yield return ("vault-long", s => { Doc(s, Asm); s.C.Go(Tab.Vault).Wait(); s.C.OpenDir("CAR1/Chassis/Tabs").Wait(); }, null);
            yield return ("vault-search", s => { Doc(s, Asm); s.C.Go(Tab.Vault).Wait(); s.C.Search("hx sld").Wait(); }, null);
        }

        private static void Pick(PaneView v, Tab t, params int[] rows)
        {
            var list = Find<ListBox>(v).First(l => l.Visibility == Visibility.Visible && l.Items.Count > 0);
            foreach (var r in rows) if (r < list.Items.Count) list.SelectedItems.Add(list.Items[r]);
            // As when the list has the keyboard.
            var key = (DependencyPropertyKey)typeof(Selector).GetField("IsSelectionActivePropertyKey", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static).GetValue(null);
            list.SetValue(key, t != Tab.Yours);
            Pump();
        }

        private static IEnumerable<T> Find<T>(DependencyObject at) where T : DependencyObject
        {
            for (int i = 0; i < VisualTreeHelper.GetChildrenCount(at); i++)
            {
                var k = VisualTreeHelper.GetChild(at, i);
                if (k is T t) yield return t;
                foreach (var x in Find<T>(k)) yield return x;
            }
        }

        private static PaneView View(Action<Set> with, ThemeChoice theme, int w, int h, Action<PaneView> then) => View(with, new Fixed { Choice = theme }, w, h, then);

        private static PaneView View(Action<Set> with, ThemeStore theme, int w, int h, Action<PaneView> then)
        {
            var s = Make(with);
            var v = new PaneView(s.C, theme);
            // In a source of its own that is never on the screen, so Loaded comes and styles resolve.
            var src = new System.Windows.Interop.HwndSource(new System.Windows.Interop.HwndSourceParameters("shots", w, h) { WindowStyle = 0, ParentWindow = new IntPtr(-3) });
            src.RootVisual = v;
            v.Measure(new Size(w, h));
            v.Arrange(new Rect(0, 0, w, h));
            v.UpdateLayout();
            Pump();
            then?.Invoke(v);
            return v;
        }

        public static int All(string dir, string only)
        {
            Directory.CreateDirectory(dir);
            Motion.Off = true; // a picture is of the end of it
            _pics = Environment.GetEnvironmentVariable("HELIOS_SHOT_PICTURES");
            foreach (var theme in new[] { ThemeChoice.Light, ThemeChoice.Dark })
            {
                var to = Path.Combine(dir, theme.ToString().ToLowerInvariant() + "-325x700");
                Directory.CreateDirectory(to);
                foreach (var (name, with, then) in States())
                {
                    if (only != null && !name.StartsWith(only, StringComparison.Ordinal)) continue;
                    Save(View(with, theme, 325, 700, then), 325, 700, 1, Path.Combine(to, name + ".png"));
                }
            }
            if (only != null) return 0;
            var sizes = Path.Combine(dir, "sizes");
            Directory.CreateDirectory(sizes);
            foreach (var (name, with, then) in States().Where(x => new[] { "home", "file-older", "file-checkin", "parts-picked", "vault-files", "yours" }.Contains(x.Item1)))
                foreach (var (w, scale) in new[] { (200, 1.0), (240, 1.0), (320, 1.5), (520, 1.0) })
                    Save(View(with, ThemeChoice.Light, w, 640, then), w, 640, scale, Path.Combine(sizes, name + "-" + w + "-" + (int)(scale * 100) + ".png"));

            // All of the two long pages, as if there were room.
            foreach (var theme in new[] { ThemeChoice.Light, ThemeChoice.Dark })
                foreach (var (name, with, then) in States().Where(x => x.Item1 == "home" || x.Item1 == "file-older" || x.Item1 == "file-available"))
                    Save(View(with, theme, 325, 1240, then), 325, 1240, 1, Path.Combine(dir, "long-" + theme.ToString().ToLowerInvariant() + "-" + name + ".png"));

            // Switched while it is open, it is the same picture as one that began that way.
            var store = new Fixed { Choice = ThemeChoice.Light };
            var live = View(s => { s.Sw.Bring(Rest); s.C.Poll().Wait(); }, store, 325, 700, null);
            store.Choice = ThemeChoice.Dark;
            live.Refresh();
            var switched = Path.Combine(dir, "switched.png");
            Save(live, 325, 700, 1, switched);
            bool same = System.IO.File.ReadAllBytes(switched).SequenceEqual(System.IO.File.ReadAllBytes(Path.Combine(dir, "dark-325x700", "file-older.png")));
            Console.WriteLine("switched to dark while open: " + (same ? "same picture" : "DIFFERENT"));
            if (same) System.IO.File.Delete(switched);

            // What lives in windows of its own: the menu and a tooltip.
            foreach (var theme in new[] { ThemeChoice.Light, ThemeChoice.Dark })
            {
                var v = View(s => { s.Sw.Bring(Asm); s.C.Poll().Wait(); s.C.Go(Tab.Parts).Wait(); }, theme, 325, 700, null);
                var m = new ContextMenu { Resources = v.Dressing() };
                foreach (var o in v.RowMenu(new VaultItem { Path = Rest, Name = "Rest.SLDPRT", Tracked = true, Who = Who.Nobody, Here = Here.Behind }, true))
                    if (o is MenuCmd c) m.Items.Add(new MenuItem { Header = c.Text, IsEnabled = c.Why == null, IsChecked = c.Text == "Check out" });
                    else m.Items.Add(new Separator());
                var tip = new ToolTip { Resources = v.Dressing(), Content = new TextBlock { Text = "10_02_HX_DUCT_PRT_A.SLDPRT\nYou have v5. The vault has v7." } };
                var box = new StackPanel { Background = v.Dressing()["content"] as Brush, Children = { new Border { Padding = new Thickness(12), Child = new StackPanel() } } };
                var inner = (StackPanel)((Border)box.Children[0]).Child;
                // Not as popups: the pictures of what would be in them.
                inner.Children.Add(Unpop(m));
                inner.Children.Add(Unpop(tip));
                Save(box, 260, 320, 1, Path.Combine(dir, theme.ToString().ToLowerInvariant() + "-menu.png"));
            }
            return 0;
        }

        private static FrameworkElement Unpop(Control c)
        {
            c.ApplyTemplate();
            c.Measure(new Size(400, 400));
            c.Arrange(new Rect(c.DesiredSize));
            c.UpdateLayout();
            var r = new RenderTargetBitmap((int)Math.Ceiling(c.ActualWidth) + 1, (int)Math.Ceiling(c.ActualHeight) + 1, 96, 96, PixelFormats.Pbgra32);
            r.Render(c);
            return new Image { Source = r, Stretch = Stretch.None, HorizontalAlignment = HorizontalAlignment.Left, Margin = new Thickness(0, 0, 0, 12) };
        }
    }
}

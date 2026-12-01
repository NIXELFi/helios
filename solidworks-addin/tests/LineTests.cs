using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace HeliosVault.Tests
{
    /// <summary>A port of this computer that says whatever it is told to: Helios, half a Helios, or somebody else.</summary>
    internal sealed class Port : IDisposable
    {
        private readonly TcpListener _l = new TcpListener(IPAddress.Loopback, 0);
        private readonly Func<string, string> _say;
        public readonly List<string> Heard = new List<string>();
        public int Open, Most;
        private volatile bool _gone;

        /// <summary>`say`: from the request to the whole answer as it goes over the wire. Null: cut the line. "hang": say nothing.</summary>
        public Port(Func<string, string> say)
        {
            _say = say;
            _l.Start();
            Task.Run(Serve);
        }

        public int Number => ((IPEndPoint)_l.LocalEndpoint).Port;

        public static string Http(int status, string body, int? length = null) =>
            "HTTP/1.1 " + status + " X\r\nContent-Type: application/json\r\nContent-Length: " + (length ?? Encoding.UTF8.GetByteCount(body)) + "\r\nConnection: close\r\n\r\n" + body;

        private async Task Serve()
        {
            try
            {
                while (!_gone)
                {
                    var c = await _l.AcceptTcpClientAsync();
                    _ = Task.Run(() => One(c));
                }
            }
            catch { /* closed */ }
        }

        private void One(TcpClient c)
        {
            lock (Heard) Most = Math.Max(Most, ++Open);
            try
            {
                using (c)
                using (var s = c.GetStream())
                {
                    var text = "";
                    var buf = new byte[65536];
                    while (true)
                    {
                        int n = s.Read(buf, 0, buf.Length);
                        if (n == 0) return;
                        text += Encoding.UTF8.GetString(buf, 0, n);
                        int head = text.IndexOf("\r\n\r\n", StringComparison.Ordinal);
                        if (head < 0) continue;
                        var m = System.Text.RegularExpressions.Regex.Match(text.Substring(0, head), @"Content-Length: (\d+)", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                        if (!m.Success || text.Length - head - 4 >= int.Parse(m.Groups[1].Value)) break;
                    }
                    lock (Heard) Heard.Add(text);
                    var say = _say(text);
                    if (say == "hang") { while (!_gone) Thread.Sleep(20); return; }
                    if (say == null) { c.Client.LingerState = new LingerOption(true, 0); return; }
                    var b = Encoding.UTF8.GetBytes(say);
                    s.Write(b, 0, b.Length);
                }
            }
            catch { /* the other side went */ }
            finally { lock (Heard) Open--; }
        }

        public void Dispose()
        {
            _gone = true;
            try { _l.Stop(); } catch { }
        }
    }

    internal static partial class Tests
    {
        private const string Healthy = "{\"ok\":true,\"service\":\"helios-vault-bridge\",\"hasSession\":true,\"api\":3}";
        private static readonly int Me = System.Diagnostics.Process.GetCurrentProcess().Id;

        /// <summary>A client that reads a discovery file of its own.</summary>
        private sealed class Line1 : IDisposable
        {
            public readonly string Path = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "helios-line-" + Guid.NewGuid().ToString("N") + ".json");
            public readonly HeliosBridge B;
            public Line1(int healthMs = 1500, int lookMs = 5000, Func<int, long?> started = null) { B = new HeliosBridge(Path, started, TimeSpan.FromMilliseconds(healthMs), TimeSpan.FromMilliseconds(lookMs)); }
            public Line1 Say(int port, string token = "t", int? pid = null, long? began = null)
            {
                System.IO.File.WriteAllText(Path, Json.Write(pid == null ? (object)new { port, token, api = "helios-vault-bridge/1" } : new { port, token, pid, started = began?.ToString() }));
                return this;
            }
            public void Dispose() { B.Stop(); try { System.IO.File.Delete(Path); } catch { } }
        }

        private static T In<T>(Task<T> t, int ms = 20000)
        {
            if (!t.Wait(ms)) throw new Exception("never came");
            return t.Result;
        }

        private static int FreePort()
        {
            var l = new TcpListener(IPAddress.Loopback, 0);
            l.Start();
            var p = ((IPEndPoint)l.LocalEndpoint).Port;
            l.Stop();
            return p;
        }

        // -- the line itself ------------------------------------------------------

        public static void A_process_that_is_gone_is_known_at_once_and_nobody_gets_the_token()
        {
            using (var p = new Port(_ => Port.Http(200, Healthy)))
            using (var l = new Line1())
            {
                var w = System.Diagnostics.Stopwatch.StartNew();
                // Nobody's number; and ours, with another beginning: the port is somebody else's by now.
                foreach (var pid in new[] { (int.MaxValue - 5, 1L), (Me, 1L) })
                {
                    l.Say(p.Number, "secret", pid.Item1, pid.Item2);
                    var r = In(l.B.CheckIn(P, "x"));
                    Yes(r.Unreachable && r.Gone && !r.Unsure, "gone");
                }
                Yes(w.ElapsedMilliseconds < 1500, "at once: " + w.ElapsedMilliseconds);
                Is(p.Heard.Count, 0, "asked");
                l.Say(p.Number, "secret", Me, Processes.StartedAt(Me));
                Yes(In(l.B.Health()).Ok, "itself");
                // One of an older Helios says no process.
                l.Say(p.Number, "secret");
                Yes(In(l.B.Health()).Ok, "older");
                System.IO.File.WriteAllText(l.Path, "{\"port\": 12");
                Yes(In(l.B.Health()).Gone, "half a file");
            }
        }

        public static void Refused_was_not_sent_and_cut_off_is_not_known()
        {
            using (var l = new Line1().Say(FreePort()))
            {
                var r = In(l.B.CheckIn(P, "x"));
                Yes(r.Unreachable && !r.Gone && !r.Unsure, "refused: " + r.Error);
            }
            foreach (var half in new[] { null, Port.Http(200, "{\"ok\":tr", 400), Port.Http(200, "<html>"), Port.Http(200, "") })
                using (var p = new Port(_ => half))
                using (var l = new Line1().Say(p.Number))
                {
                    var r = In(l.B.CheckIn(P, "x"));
                    Yes(r.Unsure && !r.Ok && !r.Unreachable, "cut: " + half);
                    // Never sent a second time by itself.
                    Is(p.Heard.Count, 1);
                }
            Yes(HeliosBridge.Read(504, "{\"error\":\"quiet\",\"code\":\"unknown\"}").Unsure, "Helios does not know either");
            Yes(!HeliosBridge.Read(502, "{\"error\":\"no\"}").Unsure, "a refusal is known");
        }

        public static void A_long_check_in_and_a_slow_look_keep_nothing_waiting()
        {
            using (var p = new Port(q => q.Contains("/health") ? Port.Http(200, Healthy) : q.Contains("/status") ? Port.Http(200, "{\"tracked\":false}") : "hang"))
            using (var l = new Line1(lookMs: 50).Say(p.Number))
            {
                var held = new List<Task> { l.B.CheckIn(P, "x"), l.B.CheckOut(P), l.B.Local(new[] { P }), l.B.Local(new[] { A }), l.B.Versions(P), l.B.People() };
                var until = DateTime.UtcNow.AddSeconds(10);
                while (p.Open < held.Count && DateTime.UtcNow < until) Thread.Sleep(10);
                Is(p.Open, held.Count, "at once");
                var w = System.Diagnostics.Stopwatch.StartNew();
                for (int i = 0; i < 5; i++) { Yes(In(l.B.Health()).Ok, "health"); Yes(In(l.B.Status(P)).Ok, "status"); }
                Yes(w.ElapsedMilliseconds < 3000, w.ElapsedMilliseconds + " ms");
                // While anything is heard of Helios, what it is at is waited for, however long.
                for (int i = 0; i < 40; i++) { In(l.B.Health()); Thread.Sleep(50); }
                Yes(!held[0].IsCompleted, "given up on");
                Yes(p.Heard.All(h => !h.Contains("100-continue")), "asked for leave first");
            }
        }

        public static void A_helios_that_says_nothing_at_all_is_given_up_on_as_not_known()
        {
            using (var p = new Port(_ => "hang"))
            using (var l = new Line1(healthMs: 200, lookMs: 20).Say(p.Number))
            {
                Yes(In(l.B.Health()).TimedOut, "health");
                var r = In(l.B.CheckIn(P, "x"));
                Yes(r.TimedOut && r.Unsure, "write");
            }
        }

        public static void Nothing_is_waited_for_once_the_pane_is_closed()
        {
            using (var p = new Port(_ => "hang"))
            using (var l = new Line1(healthMs: 60000).Say(p.Number))
            {
                var all = new Task<BridgeResult>[] { l.B.Health(), l.B.CheckIn(P, "x"), l.B.Status(P) };
                Thread.Sleep(200);
                l.B.Stop();
                foreach (var t in all) Yes(!In(t).Ok, "ended");
            }
        }

        public static void Another_helios_is_not_a_helios_that_does_not_run()
        {
            const string no = "bad or missing bearer token";
            // Refused, and the file says the same: somebody else.
            using (var p = new Port(_ => Port.Http(401, no)))
            using (var l = new Line1().Say(p.Number))
            {
                var r = In(l.B.Status(P));
                Yes(r.Stranger && !r.Unreachable, r.Error);
                Is(p.Heard.Count, 1);
            }
            // It was started again: a new port and token, read once more.
            using (var now = new Port(q => q.Contains("Bearer new") ? Port.Http(200, "{\"tracked\":true}") : Port.Http(401, no)))
            using (var l = new Line1())
            using (var was = new Port(_ => { l.Say(now.Number, "new"); return Port.Http(401, no); }))
            {
                l.Say(was.Number, "old");
                Yes(In(l.B.Status(P)).Ok, "once more");
                Is(was.Heard.Count + "," + now.Heard.Count, "1,1");
                Yes(now.Heard[0].Contains("Bearer new"), "the new token only");
            }
            // Not Helios at all.
            using (var p = new Port(_ => Port.Http(200, "{\"ok\":true,\"hasSession\":true}")))
            using (var l = new Line1().Say(p.Number)) Yes(In(l.B.Health()).Stranger, "wrong service");
            // What Helios refuses itself is an answer.
            using (var p = new Port(_ => Port.Http(403, "{\"error\":\"row level security\"}")))
            using (var l = new Line1().Say(p.Number))
            {
                var r = In(l.B.Status(P));
                Yes(!r.Stranger && r.Error == "row level security", r.Error);
            }
        }

        // -- what the pane says -----------------------------------------------------

        private static PaneController At(Func<DateTime> now, FakeBridge b, FakeSw sw) => new PaneController(b, sw, null, now);

        public static void One_miss_keeps_everything_and_two_say_it_is_not_running()
        {
            var (c, b, sw) = New(Mine(File(here: "edited")), File(A));
            sw.Bring(P);
            c.Poll().Wait();
            c.AskCheckIn(new[] { P });
            c.Line.Note = "half a sentence";
            b.Running = false;
            c.Beat().Wait();
            Is(c.Link, Link.Reconnecting);
            Is(c.File.Name, "Tab.SLDPRT");
            Is(c.Verdict.Kind, VerdictKind.Unknown);
            Yes(!c.CanAct && c.NotNow != null, "nothing can be done");
            c.CommitLine().Wait();
            c.Beat().Wait();
            Is(c.Link, Link.Off);
            c.CommitLine().Wait();
            Is(Writes(b).Count, 0);
            Is(c.Line.Note, "half a sentence", "typed");
            b.Running = true;
            c.Poll().Wait();
            Is(c.Link, Link.On);
            Is(c.Line.Note, "half a sentence", "still there");
            Did(sw);
            // Certain: at once.
            b.Gone = true;
            c.Beat().Wait();
            Is(c.Link, Link.Off);
        }

        public static void It_looks_again_by_itself_when_helios_is_back_or_is_another_one()
        {
            var (c, b, sw) = New(File(), File(A));
            sw.Bring(P);
            c.Poll().Wait();
            c.Go(Tab.Vault).Wait();
            c.OpenDir("CAR1/Chassis").Wait();
            foreach (var how in new Action[] { () => { b.Running = false; c.Beat().Wait(); b.Running = true; }, () => b.Pid++ })
            {
                how();
                b.Calls.Clear();
                c.Poll().Wait();
                Yes(b.Calls.Contains("status Tab.SLDPRT") && b.Calls.Contains("versions Tab.SLDPRT") && b.Calls.Contains("browse"), string.Join(",", b.Calls));
                Is(c.Tab, Tab.Vault);
                Is(c.Dir, "CAR1/Chassis");
                Yes(!c.Due, "once");
            }
        }

        public static void Whether_it_is_there_is_never_behind_other_work()
        {
            var now = Now;
            var b = new FakeBridge();
            b.All.AddRange(new[] { File(A), File() });
            var sw = new FakeSw().Bring(A);
            sw.Components = new List<PartInfo> { new PartInfo { Path = P, Count = 1 } };
            var c = At(() => now, b, sw);
            c.Poll().Wait();
            var slow = new TaskCompletionSource<bool>();
            b.HoldOn["local"] = slow.Task;
            var going = c.Go(Tab.Parts);
            var poll = c.Poll();
            b.Gone = true;
            now = now.AddSeconds(5);
            c.Beat().Wait();
            Is(c.Link, Link.Off);
            b.Gone = false;
            c.Beat().Wait();
            Is(c.Link, Link.On);
            Yes(!going.IsCompleted, "still at it");
            slow.SetResult(true);
            Task.WaitAll(going, poll);
            // And one that hangs itself makes nothing look live for ever.
            var hang = new TaskCompletionSource<bool>();
            b.HoldOn["health"] = hang.Task;
            var beat = c.Beat();
            now = now.AddSeconds(20);
            c.Beat().Wait();
            Is(c.Link, Link.Stale);
            Yes(!c.CanAct, "acts on what is old");
            b.Silent = true;
            hang.SetResult(true);
            beat.Wait();
            Is(c.Link, Link.Stale);
        }

        public static void Each_way_of_not_being_live_says_which_and_shows_no_check()
        {
            var now = Now;
            var b = new FakeBridge();
            b.All.AddRange(new[] { File(A), File(), Mine(File("C:/Helios/CAR1/Chassis/Mine.SLDPRT")) });
            var sw = new FakeSw().Bring(A);
            sw.Components = new List<PartInfo> { new PartInfo { Path = P, Count = 1 } };
            var c = At(() => now, b, sw);
            c.Go(Tab.Parts).Wait();
            c.Poll().Wait();
            c.Go(Tab.Parts).Wait();
            var view = new Ui.PaneView(c, new Plain());
            string Seen()
            {
                foreach (var t in new[] { Tab.File, Tab.Parts, Tab.Yours, Tab.Vault })
                {
                    c.Go(t).Wait();
                    view.Refresh();
                    view.Measure(new System.Windows.Size(325, 900));
                    view.Arrange(new System.Windows.Rect(0, 0, 325, 900));
                    view.UpdateLayout();
                    foreach (var e in Below(view))
                        if (e is System.Windows.Controls.Button k && k.IsEnabled && k.IsVisible && new[] { "Check", "Get", "Undo", "Add" }.Any(x => (k.Content as string ?? "").StartsWith(x))) return t + " " + k.Content;
                        else if (e is System.Windows.Controls.TextBlock tb && (tb.Text.Contains("synced") && !tb.Text.Contains("synced into") && !tb.Text.Contains("Last known") && !tb.Text.Contains("Auto") || tb.Text == "Synced" || tb.Text == "Connected to Helios" || tb.Text == "Nothing waiting")) return t + " " + tb.Text;
                }
                return "";
            }
            Yes(Seen() != "", "live, it says so");
            var ways = new List<(Link, string, Action, Action)>
            {
                (Link.NoServer, "Helios cannot reach the server.", () => b.ServerOk = false, () => b.ServerOk = true),
                (Link.Old, "What Helios knows is from 1:55 PM.", () => b.LocksAge = 300000, () => b.LocksAge = 1000),
                (Link.NoWindow, "Helios's window is not answering.", () => b.UiAge = 70000, () => b.UiAge = 100),
                (Link.SignInRanOut, "Your sign in to Helios ran out.", () => b.RanOut = true, () => b.RanOut = false),
                (Link.Starting, "Helios is still starting.", () => b.ListThere = false, () => b.ListThere = true),
                (Link.Reconnecting, "Helios is not answering.", () => b.Running = false, () => b.Running = true),
                (Link.Stale, "Helios is not answering.", () => { b.Silent = true; now = now.AddSeconds(30); }, () => b.Silent = false),
                (Link.Stranger, "Another Helios, or another program, answers in Helios's place. Restart Helios.", () => b.Strange = true, () => b.Strange = false),
                (Link.NoFolder, "No Helios folder is chosen.", () => { b.NoFolder = true; b.ListThere = false; }, () => { b.NoFolder = false; b.ListThere = true; }),
                (Link.SignedOut, "Nobody is signed in to Helios.", () => b.SignedIn = false, () => b.SignedIn = true),
            };
            foreach (var (link, why, go, back) in ways)
            {
                go();
                c.Beat().Wait();
                Is(c.Link, link);
                Is(c.NotNow.Replace((char)0xa0, (char)32).Replace((char)0x202f, (char)32), why);
                Is(Seen(), "", link.ToString());
                int writes = Writes(b).Count;
                var before = b.Calls.Count;
                c.CheckOut(new[] { P }).Wait();
                c.Get(new[] { P }).Wait();
                c.AddMany(new[] { P }).Wait();
                Is(Writes(b).Count, writes, link.ToString());
                Yes(c.Note.Text.Contains("Nothing was done"), c.Note.Text);
                // A list that was empty before Helios had one is no "not in the vault".
                Yes(c.File == null || c.File.Tracked, link + ": not in the vault");
                back();
                c.Poll().Wait();
                c.Poll().Wait();
                Is(c.Link, Link.On, "after " + link);
            }
            Yes(Seen() != "", "and live again");
            // Between two answers it grows old by itself.
            b.LocksAge = 115000;
            c.Beat().Wait();
            Is(c.Link, Link.On);
            now = now.AddSeconds(10);
            Is(c.Link, Link.Old);
            Is(c.AsOf, now.AddSeconds(-125));
            Did(sw);
            view.Detach();
        }

        private static IEnumerable<System.Windows.DependencyObject> Below(System.Windows.DependencyObject at)
        {
            for (int i = 0; i < System.Windows.Media.VisualTreeHelper.GetChildrenCount(at); i++)
            {
                var k = System.Windows.Media.VisualTreeHelper.GetChild(at, i);
                if (k is System.Windows.UIElement u && u.Visibility != System.Windows.Visibility.Visible) continue;
                yield return k;
                foreach (var x in Below(k)) yield return x;
            }
        }

        public static void What_one_person_has_is_not_the_next_ones()
        {
            var (c, b, sw) = New(Mine(File()));
            sw.Bring(P);
            c.Poll().Wait();
            c.Go(Tab.Yours).Wait();
            Is(c.Yours.Count, 1);
            b.SignedIn = false;
            c.Beat().Wait();
            Yes(c.Yours == null && c.File == null, "kept");
            b.SignedIn = true;
            b.UserId = "u-ann";
            b.UserName = "Ann Lee";
            b.All[0].Mine = false;
            c.Poll().Wait();
            Is(c.File.Who, Who.Other);
            // From one to the next without a word between.
            b.UserId = "u-sam";
            b.Hold = new TaskCompletionSource<bool>().Task;
            b.Hold = Task.CompletedTask;
            c.Beat().Wait();
            Yes(c.File == null, "the one before");
            // Nothing was done to the open document for a lock that only changed whose it is.
            Did(sw);
        }

        public static void Before_it_has_its_list_nothing_is_said_of_any_file()
        {
            var (c, b, sw) = New(File());
            sw.Bring(P);
            b.ListThere = false;
            for (int i = 0; i < 3; i++) c.Poll().Wait();
            Is(c.Link, Link.Starting);
            Yes(c.File == null && !c.CanAdd, "said of it");
            Yes(!b.Calls.Contains("status Tab.SLDPRT"), "asked");
            Is(c.Verdict.Kind, VerdictKind.Unknown);
            b.ListThere = true;
            c.Poll().Wait();
            Is(c.Verdict.Kind, VerdictKind.Synced);
        }

        // -- what nobody knows the end of -------------------------------------------

        /// <summary>Until a list of check-outs read after it has come.</summary>
        private static void Settle(PaneController c, FakeBridge b)
        {
            b.LocksAge = 500;
            for (int i = 0; i < 4; i++) { Later += 4; c.Poll().Wait(); }
        }

        private static BridgeResult Cut => new BridgeResult { Dropped = true, Error = "The line to Helios was cut." };

        /// <summary>Cut off in the middle of it, with Helios gone; then Helios is back.</summary>
        private static (string Said, string Then, FakeSw Sw, FakeBridge B, PaneController C) CutOff(F f, Action<PaneController> act, string call, Action<F, FakeBridge> meanwhile, Action<FakeSw> sw0 = null)
        {
            var (c, b, sw) = New(f);
            sw.Bring(P);
            sw0?.Invoke(sw);
            c.Poll().Wait();
            sw.Did.Clear();
            b.Next[call] = p => { meanwhile(f, b); b.Running = false; return Cut; };
            act(c);
            var said = c.Note.Text;
            Yes(said.Contains("may or may not have gone through") && !said.Contains("try again"), said);
            Is(c.Busy, null);
            // Not again while it is not known.
            b.Next.Remove(call);
            b.Running = true;
            int writes = Writes(b).Count;
            var settled = new TaskCompletionSource<bool>();
            Settle(c, b);
            Is(Writes(b).Count, writes, "sent again");
            return (said, c.Note.Text, sw, b, c);
        }

        public static void A_check_out_that_was_cut_off_and_went_through_is_applied_to_the_open_document()
        {
            var r = CutOff(File(), c => c.CheckOut(new[] { P }).Wait(), "checkout", (f, b) => Mine(f));
            Is(r.Then, "Tab.SLDPRT is checked out to you: it went through.");
            Did(r.Sw, "writable Tab.SLDPRT");
            r = CutOff(File(), c => c.CheckOut(new[] { P }).Wait(), "checkout", (f, b) => { });
            Is(r.Then, "Tab.SLDPRT was not checked out.");
            Did(r.Sw);
            // It was older: SolidWorks had let go of it, has it again, and reads what came.
            r = CutOff(File(here: "behind", latest: 5), c => c.CheckOut(new[] { P }).Wait(), "checkout", (f, b) => { Mine(f); f.Here = "current"; });
            Did(r.Sw, "release Tab.SLDPRT", "reload ro Tab.SLDPRT", "reload rw Tab.SLDPRT");
        }

        public static void A_check_in_that_was_cut_off_says_which_and_keeps_what_was_typed()
        {
            Action<PaneController> act = c => { c.AskCheckIn(new[] { P }); c.Line.Note = "new holes"; c.CommitLine().Wait(); };
            var r = CutOff(Mine(File(here: "edited")), act, "checkin", (f, b) => { f.Out = f.Mine = false; f.Latest = 4; f.Here = "current"; });
            Yes(r.Said.StartsWith("Helios stopped while checking in Tab.SLDPRT."), r.Said);
            Is(r.Then, "Tab.SLDPRT was checked in as v4: it went through.");
            Did(r.Sw, "readonly Tab.SLDPRT");
            Is(r.C.Line, null);
            r = CutOff(Mine(File(here: "edited")), act, "checkin", (f, b) => { });
            Is(r.Then, "Tab.SLDPRT was not checked in. It is still checked out to you.");
            Did(r.Sw);
            Is(r.C.Line.Note, "new holes");
            // Somebody took it back meanwhile: neither is claimed.
            r = CutOff(Mine(File(here: "edited")), act, "checkin", (f, b) => { f.Out = f.Mine = false; });
            Yes(r.Then.Contains("no newer version"), r.Then);
            // Saved again: the newer edit stays writable.
            r = CutOff(Mine(File(here: "edited")), act, "checkin", (f, b) => { f.Out = f.Mine = false; f.Latest = 4; });
            Did(r.Sw);
        }

        public static void A_get_and_an_undo_and_an_add_that_were_cut_off()
        {
            var r = CutOff(File(here: "behind", latest: 5), c => c.Get(new[] { P }).Wait(), "get", (f, b) => f.Here = "current");
            Is(r.Then, "The newest version of Tab.SLDPRT is here: it went through.");
            Did(r.Sw, "release Tab.SLDPRT", "reload ro Tab.SLDPRT", "reload ro Tab.SLDPRT");
            r = CutOff(File(here: "behind", latest: 5), c => c.Get(new[] { P }).Wait(), "get", (f, b) => { });
            Is(r.Then, "Tab.SLDPRT is as it was: the newest version did not come.");
            Did(r.Sw, "release Tab.SLDPRT", "reload ro Tab.SLDPRT");

            Action<PaneController> undo = c => { c.AskUndo(P); c.CommitLine().Wait(); };
            BridgeResult hit = null;
            r = CutOff(Mine(File(here: "current")), undo, "cancel", (f, b) => f.Out = f.Mine = false);
            Is(r.Then, "The check-out of Tab.SLDPRT is undone: it went through.");
            Did(r.Sw, "readonly Tab.SLDPRT");
            r = CutOff(Mine(File(here: "current")), undo, "cancel", (f, b) => { });
            Is(r.Then, "The check-out of Tab.SLDPRT was not undone. It is still yours.");
            Did(r.Sw);
            Is(hit, null);

            var (c2, b2, sw2) = New();
            sw2.Bring(P);
            c2.Poll().Wait();
            b2.Next["add"] = p => { b2.All.Add(Mine(File())); return Cut; };
            c2.Add().Wait();
            Yes(c2.Note.Text.Contains("may or may not"), c2.Note.Text);
            Settle(c2, b2);
            Is(c2.Note.Text, "Tab.SLDPRT is in the vault, checked out to you: it went through.");
        }

        public static void An_undo_that_was_cut_off_loses_nothing_and_gives_solidworks_its_file()
        {
            // Changed on disk and not in SolidWorks: let go of, and read again whichever way it went.
            Action<PaneController> undo = c => { c.AskUndo(P); c.CommitLine().Wait(); };
            var (c, b, sw) = New(Mine(File(here: "edited")));
            sw.Bring(P);
            c.Poll().Wait();
            b.Next["cancel"] = p => b.Calls.Last().Contains("check") ? FakeBridge.Ok(new { ok = true }) : Cut;
            undo(c);
            Did(sw, "release Tab.SLDPRT", "reload rw Tab.SLDPRT");
            Yes(c.Note.Text.Contains("may or may not"), c.Note.Text);
            // With unsaved changes: saved, so that they are kept and SolidWorks has its file.
            (c, b, sw) = New(Mine(File(here: "edited")));
            sw.Bring(P, dirty: true);
            c.Poll().Wait();
            b.Next["cancel"] = p => b.Calls.Last().Contains("check") ? FakeBridge.Ok(new { ok = true }) : Cut;
            undo(c);
            Did(sw, "release Tab.SLDPRT", "save Tab.SLDPRT");
            // Nobody there when it asked first: nothing was let go of, and the question stays.
            (c, b, sw) = New(Mine(File(here: "edited")));
            sw.Bring(P);
            c.Poll().Wait();
            c.AskUndo(P);
            b.Next["cancel"] = p => Cut;
            c.CommitLine().Wait();
            Did(sw);
            Is(c.Line.Kind, HeliosVault.Line.Kinds.UndoLosing);
            Is(c.Note.Text, "Helios did not answer, so nothing was done.");
        }

        public static void A_run_that_is_cut_off_stops_and_says_what_was_done_what_is_not_known_and_what_was_not_begun()
        {
            var files = Enumerable.Range(1, 5).Select(i => Mine(File("C:/Helios/CAR1/Chassis/Part" + i + ".SLDPRT", "edited"))).ToArray();
            var (c, b, sw) = New(files);
            c.Poll().Wait();
            b.Next["checkin"] = p => p.Contains("Part3") ? Cut : null;
            c.AskCheckIn(files.Select(f => f.Path));
            c.Line.Note = "all of it";
            c.CommitLine().Wait();
            Is(Writes(b).Count, 3);
            Is(c.Note.Text, "Checked in 2 of 5. Helios stopped while checking in Part3.SLDPRT. It may or may not have gone through. This says which as soon as Helios answers. Not started: Part4.SLDPRT, Part5.SLDPRT.");
            // What was not begun is asked again with the same note, when the person wants.
            Is(string.Join(",", c.Line.Paths.Select(VaultItem.FileName)) + " " + c.Line.Note, "Part4.SLDPRT,Part5.SLDPRT all of it");
            Settle(c, b);
            Is(c.Note.Text, "Part3.SLDPRT was not checked in. It is still checked out to you.");
            c.CommitLine().Wait();
            Is(Writes(b).Count, 5);

            // Nobody there from the third on: known, and nothing is tried into the dark.
            (c, b, sw) = New(files.Select(f => Mine(File(f.Path, "edited"))).ToArray());
            c.Poll().Wait();
            b.Next["checkin"] = p => p.Contains("Part3") ? new BridgeResult { Unreachable = true } : null;
            c.AskCheckIn(files.Select(f => f.Path));
            c.Line.Note = "all of it";
            c.CommitLine().Wait();
            Is(Writes(b).Count, 3);
            Yes(c.Note.Text.Contains("so nothing was done") && c.Note.Text.EndsWith("Not started: Part4.SLDPRT, Part5.SLDPRT."), c.Note.Text);
            Is(c.Line.Paths.Count + " " + c.Line.Note, "3 all of it");
        }

        public static void What_helios_is_still_at_is_not_settled_before_it_is_done()
        {
            var f = Mine(File(here: "edited"));
            var (c, b, sw) = New(f);
            sw.Bring(P);
            c.Poll().Wait();
            b.Next["checkin"] = p => FakeBridge.Bad(504, "quiet", "unknown");
            c.AskCheckIn(new[] { P });
            c.CommitLine().Wait();
            b.Working.Add(new { path = P.Replace('/', '\\'), name = "Tab.SLDPRT", op = "checkin", forMs = 95000 });
            b.Next.Remove("checkin");
            for (int i = 0; i < 3; i++) c.Poll().Wait();
            Yes(c.Note.Text.Contains("may or may not"), c.Note.Text);
            // Pressed again: not sent a second time.
            int writes = Writes(b).Count;
            c.AskCheckIn(new[] { P });
            c.CommitLine().Wait();
            Is(Writes(b).Count, writes);
            Yes(c.Note.Text.StartsWith("It is not known yet whether checking in Tab.SLDPRT went through"), c.Note.Text);
            // Late, and it went through.
            b.Working.Clear();
            f.Out = f.Mine = false;
            f.Latest = 4;
            f.Here = "current";
            Settle(c, b);
            Is(c.Note.Text, "Tab.SLDPRT was checked in as v4: it went through.");
            Did(sw, "readonly Tab.SLDPRT");
        }

        public static void How_long_helios_is_at_it_is_shown()
        {
            var (c, b, sw) = New(Mine(File(here: "edited")));
            sw.Bring(P);
            c.Poll().Wait();
            var slow = new TaskCompletionSource<bool>();
            b.HoldOn["checkin"] = slow.Task;
            c.AskCheckIn(new[] { P });
            var going = c.CommitLine();
            b.Working.Add(new { path = P, forMs = 95000 });
            c.Beat().Wait();
            Is(c.BusyMore, "Helios is still at it, 1 min so far.");
            slow.SetResult(true);
            going.Wait();
            Is(c.BusyMore, null);
        }

        public static void Helios_not_ready_for_it_changes_nothing()
        {
            var (c, b, sw) = New(Mine(File(here: "edited")));
            sw.Bring(P);
            c.Poll().Wait();
            b.Next["checkin"] = p => FakeBridge.Bad(503, "Helios is not ready for this. Nothing was done.", "ui_not_ready");
            c.AskCheckIn(new[] { P });
            c.Line.Note = "kept";
            c.CommitLine().Wait();
            Is(c.Note.Text, "Helios is not ready for this. Nothing was done.");
            Is(c.Line.Note, "kept");
            Did(sw);
        }

        // -- the pane or the document goes -------------------------------------------

        public static void Nothing_touches_solidworks_after_the_pane_is_closed()
        {
            foreach (var call in new[] { "get", "checkin", "checkout", "cancel", "add", "status", "health" })
            {
                var f = call == "checkin" || call == "cancel" ? Mine(File(here: "edited")) : File(here: call == "get" ? "behind" : "current", latest: 5);
                var (c, b, sw) = New(call == "add" ? new F[0] : new[] { f });
                sw.Bring(P);
                c.Poll().Wait();
                var slow = new TaskCompletionSource<bool>();
                b.HoldOn[call] = slow.Task;
                Task going = Task.CompletedTask;
                if (call == "get") going = c.Get(new[] { P });
                else if (call == "checkin") { c.AskCheckIn(new[] { P }); going = c.CommitLine(); }
                else if (call == "checkout") going = c.CheckOut(new[] { P });
                else if (call == "cancel") { c.AskUndo(P); going = c.CommitLine(); }
                else if (call == "add") going = c.Add();
                else going = c.Poll();
                // What SolidWorks had let go of, it has again before the pane is gone.
                sw.Did.Clear();
                c.Close();
                if (call == "get") Did(sw, "reload rw Tab.SLDPRT");
                Yes(b.Stopped, "waits");
                sw.Did.Clear();
                var asked = sw.Asked;
                slow.SetResult(true);
                going.Wait(5000);
                c.Poll().Wait();
                c.Beat().Wait();
                c.DocChanged().Wait();
                Did(sw);
                Is(sw.Asked, asked, call + ": asked SolidWorks");
                Is(c.Note == null || !c.Note.Text.Contains("had a problem"), true, c.Note?.Text);
            }
        }

        public static void A_document_closed_meanwhile_is_not_read_again()
        {
            var (c, b, sw) = New(File(here: "behind", latest: 5));
            sw.Bring(P);
            c.Poll().Wait();
            var slow = new TaskCompletionSource<bool>();
            b.HoldOn["get"] = slow.Task;
            var going = c.Get(new[] { P });
            sw.OpenDocs.Clear();
            sw.Front = null;
            slow.SetResult(true);
            going.Wait();
            Did(sw, "release Tab.SLDPRT");
            Yes(c.Note == null || c.Note.Tone != Tone.Bad, c.Note?.Text);
        }

        public static void A_computer_that_slept_wakes_to_what_is_true()
        {
            var now = Now;
            var b = new FakeBridge { LocksAge = 1000 };
            b.All.Add(File());
            var sw = new FakeSw().Bring(P);
            var c = At(() => now, b, sw);
            c.Poll().Wait();
            Is(c.Verdict.Kind, VerdictKind.Synced);
            now = now.AddHours(9);
            Is(c.Link, Link.Stale);
            // Helios answers, with check-outs of last night.
            b.LocksAge = 9 * 3600 * 1000L;
            c.Beat().Wait();
            Is(c.Link, Link.Old);
            Yes(!c.CanAct && c.Verdict.Kind == VerdictKind.Unknown, "acts on last night");
            b.All[0].Here = "behind";
            b.All[0].Latest = 9;
            b.LocksAge = 500;
            c.Poll().Wait();
            Is(c.Link, Link.On);
            Is(c.Verdict.Kind, VerdictKind.Newer);
        }

        public static void The_picks_and_the_place_in_a_list_outlive_helios()
        {
            var files = Enumerable.Range(0, 60).Select(i => File("C:/Helios/CAR1/Chassis/Part " + (100 + i) + ".SLDPRT")).ToArray();
            var (c, b, sw) = New(files);
            c.Poll().Wait();
            c.Go(Tab.Vault).Wait();
            c.OpenDir("CAR1/Chassis").Wait();
            var view = new Ui.PaneView(c, new Plain());
            void Lay() { view.Refresh(); view.Measure(new System.Windows.Size(325, 700)); view.Arrange(new System.Windows.Rect(0, 0, 325, 700)); view.UpdateLayout(); }
            Lay();
            var list = Below(view).OfType<System.Windows.Controls.ListBox>().First(x => x.Items.Count > 10);
            list.SelectedIndex = 40;
            var key = ((Ui.Row)list.SelectedItem).Key;
            var scroll = Below(list).OfType<System.Windows.Controls.ScrollViewer>().First();
            scroll.ScrollToVerticalOffset(30);
            Lay();
            var top = scroll.VerticalOffset;
            Yes(top > 0, "scrolled");
            b.Gone = true;
            c.Beat().Wait();
            Lay();
            b.Gone = false;
            files[2].Out = true;
            c.Poll().Wait();
            Lay();
            Is(((Ui.Row)list.SelectedItem)?.Key, key, "picked");
            Is(scroll.VerticalOffset, top, "place");
            view.Detach();
        }

        // -- SolidWorks at something, and SolidWorks closing -------------------------

        public static void A_solidworks_that_is_busy_is_not_asked_and_what_was_known_stands()
        {
            var (c, b, sw) = New(File());
            sw.Bring(P);
            c.Wait = ms => Task.CompletedTask;
            c.Poll().Wait();
            var asked = sw.Asked;
            foreach (var busy in new Action[] { () => sw.CalmNow = false, () => { sw.CalmNow = true; sw.Resting = new TaskCompletionSource<bool>(); } })
            {
                busy();
                sw.Front = null; // what it would say, in the middle of a close
                for (int i = 0; i < 4; i++) { c.Poll().Wait(); c.DocChanged().Wait(); c.Refresh().Wait(); }
                Is(sw.Asked, asked, "asked");
                Is(c.Doc.Path, P);
                Is(c.Verdict.Kind, VerdictKind.Synced);
                // And Helios is asked all the same: whether it is there has nothing to do with it.
                Is(c.Link, Link.On);
            }
            sw.Resting.SetResult(true);
            c.Poll().Wait();
            Is(c.Doc, null);
        }

        public static void What_has_to_be_done_to_a_document_waits_until_solidworks_rests()
        {
            var (c, b, sw) = New(File(here: "behind", latest: 5));
            sw.Bring(P);
            c.Poll().Wait();
            var turns = new Queue<TaskCompletionSource<bool>>();
            c.Wait = ms => { var t = new TaskCompletionSource<bool>(); turns.Enqueue(t); return t.Task; };
            void Turn(int n) { for (int i = 0; i < n && turns.Count > 0; i++) turns.Dequeue().SetResult(true); }
            var slow = new TaskCompletionSource<bool>();
            b.HoldOn["get"] = slow.Task;
            var going = c.Get(new[] { P });
            Did(sw, "release Tab.SLDPRT");
            // A question of its own comes up while the file is on its way.
            sw.CalmNow = false;
            slow.SetResult(true);
            Turn(20);
            Yes(!going.IsCompleted, "did not wait");
            Did(sw, "release Tab.SLDPRT");
            sw.CalmNow = true;
            Turn(20);
            going.Wait(5000);
            Did(sw, "release Tab.SLDPRT", "reload ro Tab.SLDPRT");
            // The same, and the pane is closed while it waits: nothing more is done.
            b.HoldOn.Clear();
            b.All[0].Here = "behind";
            b.All[0].Latest = 6;
            c.Poll().Wait();
            sw.Did.Clear();
            sw.CalmNow = false;
            going = c.Get(new[] { P });
            Turn(5);
            c.Close();
            Turn(20);
            going.Wait(5000);
            Did(sw);
            Is(Writes(b).Count, 1);
        }

        public static void One_call_is_never_made_inside_another()
        {
            var (c, b, sw) = New(File());
            sw.Bring(P);
            c.Poll().Wait();
            int inside = 0, asked = 0;
            // SolidWorks handles messages in the middle of a save, so the timers run.
            sw.InCall = () => { asked = sw.Asked; c.Poll().Wait(); c.DocChanged().Wait(); inside = sw.Asked - asked; };
            b.All[0].Out = b.All[0].Mine = true;
            b.All[0].Here = "edited";
            sw.Dirty.Add(P);
            c.Poll().Wait();
            c.AskCheckIn(new[] { P });
            c.CommitLine().Wait();
            Is(inside, 0, "asked inside a call");
            Is(c.Note.Text, "Checked in v4.");
        }

        public static void Opening_an_assembly_is_looked_at_once_not_once_per_file()
        {
            var (_, b, sw) = New(File());
            sw.Bring(P);
            using (var f = new Frame(330, 700))
            {
                var c = new HeliosVaultControl(sw, b);
                SetParent(c.Handle, f.Handle);
                for (int i = 0; i < 300 && !b.Calls.Contains("versions Tab.SLDPRT"); i++) { System.Windows.Forms.Application.DoEvents(); Thread.Sleep(5); }
                int before = b.Calls.Count(x => x == "status Tab.SLDPRT");
                for (int i = 0; i < 500; i++) c.DocChanged();
                var end = DateTime.UtcNow.AddSeconds(10);
                while (DateTime.UtcNow < end && b.Calls.Count(x => x == "status Tab.SLDPRT") == before) { System.Windows.Forms.Application.DoEvents(); Thread.Sleep(5); }
                end = DateTime.UtcNow.AddMilliseconds(1000);
                while (DateTime.UtcNow < end) { System.Windows.Forms.Application.DoEvents(); Thread.Sleep(5); }
                int more = b.Calls.Count(x => x == "status Tab.SLDPRT") - before;
                Yes(more >= 1 && more <= 2, more + " looks");
                c.Dispose();
            }
        }

        public static void Your_check_outs_do_not_walk_the_documents()
        {
            var files = Enumerable.Range(0, 60).Select(i => Mine(File("C:/Helios/CAR1/Chassis/Part" + i + ".SLDPRT", "edited"))).ToArray();
            var (c, b, sw) = New(files);
            sw.Dirty.Add(files[3].Path);
            c.Poll().Wait();
            c.Go(Tab.Yours).Wait();
            var asked = sw.Asked;
            c.Go(Tab.Yours).Wait();
            Yes(sw.Asked - asked < 5, (sw.Asked - asked) + " questions");
            Is(c.Yours.Count(y => y.Dirty), 1);
        }

        public static void It_closes_in_every_state_and_stays_closed()
        {
            foreach (var state in new[] { "idle", "asking", "busy", "typing", "menu", "parent gone", "quiet first", "never shown", "twice" })
            {
                var (_, b, sw) = New(Mine(File(here: "edited")));
                sw.Bring(P);
                var slow = new TaskCompletionSource<bool>();
                if (state == "asking") b.HoldOn["status"] = slow.Task;
                var f = new Frame(330, 700);
                var c = new HeliosVaultControl(sw, b);
                if (state != "never shown") SetParent(c.Handle, f.Handle);
                if (state == "busy") sw.CalmNow = false;
                for (int i = 0; i < 40; i++) { System.Windows.Forms.Application.DoEvents(); Thread.Sleep(10); }
                var view = (Ui.PaneView)c.Controls.OfType<System.Windows.Forms.Integration.ElementHost>().First().Child;
                if (state == "typing") { view.C.AskCheckIn(new[] { P }); System.Windows.Forms.Application.DoEvents(); }
                if (state == "menu") Ui.K.CloseAll();
                if (state == "parent gone") { f.Dispose(); System.Windows.Forms.Application.DoEvents(); }
                if (state == "quiet first") c.Quiet();
                if (state != "parent gone") c.Dispose();
                else c.Quiet();
                Yes(b.Stopped, state + ": still waits for Helios");
                int asked = sw.Asked, calls = b.Calls.Count;
                slow.TrySetResult(true);
                c.DocChanged();
                c.ThemeChanged();
                for (int i = 0; i < 40; i++) { System.Windows.Forms.Application.DoEvents(); Thread.Sleep(10); }
                if (state == "twice") { c.Dispose(); c.Quiet(); }
                Is(sw.Asked, asked, state + ": SolidWorks was asked");
                Is(b.Calls.Count, calls, state + ": Helios was asked");
                Did(sw);
                if (state == "parent gone") c.Dispose(); else f.Dispose();
                // SolidWorks uses the Dispatcher itself.
                Yes(!System.Windows.Threading.Dispatcher.CurrentDispatcher.HasShutdownStarted, "shut down");
            }
        }

        public static void A_closed_pane_is_not_kept_by_anything()
        {
            WeakReference Make()
            {
                var (_, b, sw) = New(File());
                sw.Bring(P);
                var f = new Frame(330, 700);
                var c = new HeliosVaultControl(sw, b);
                SetParent(c.Handle, f.Handle);
                for (int i = 0; i < 30; i++) { System.Windows.Forms.Application.DoEvents(); Thread.Sleep(10); }
                c.Dispose();
                f.Dispose();
                return new WeakReference(c);
            }
            var w = Make();
            for (int i = 0; i < 30 && w.IsAlive; i++)
            {
                System.Windows.Forms.Application.DoEvents();
                System.Windows.Threading.Dispatcher.CurrentDispatcher.Invoke(() => { }, System.Windows.Threading.DispatcherPriority.ApplicationIdle);
                GC.Collect();
                GC.WaitForPendingFinalizers();
                GC.Collect();
            }
            Yes(!w.IsAlive, "something holds it");
        }
    }
}

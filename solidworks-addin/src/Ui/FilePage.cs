using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;

namespace HeliosVault.Ui
{
    /// <summary>The file in front: its picture, whether it is synced, what to do about it, its past.</summary>
    internal sealed partial class PaneView
    {
        private bool _allVersions, _allFacts, _allRefs;
        private string _pageOf;

        private static double StageHeight(double pane) => pane < 420 ? 0 : pane < 560 ? 84 : 116;

        private string FileSign()
        {
            var f = _c.File;
            var v = _c.Versions;
            var verdict = _c.Verdict;
            var r = _c.Refs;
            return string.Join("|", _c.Conn, _c.Link, _c.Doc?.Path, _c.Doc?.Title, _c.Doc?.Virtual, _c.Asking, _c.Busy != null, _c.VaultRoot, _c.CanAdd, _c.InRoot, _c.EditingUnclaimed,
                f?.Path, f?.Tracked, f?.Who, f?.Holder, f?.Since, f?.Here, f?.LocalVersion, f?.LatestNum, f?.Dirty, f?.Virtual, f != null && _c.IsWatched(f.Path),
                verdict?.Kind, verdict?.Title, verdict?.Sub, verdict == null ? "" : string.Join(",", verdict.Checks.Select(c => c.Mark + c.Text)),
                v == null ? -1 : v.Count, v == null || v.Count == 0 ? 0 : v[0].Num, v == null || v.Count == 0 ? "" : v[0].Author, _c.VersionsError, _allVersions, _allFacts, _allRefs, _c.Api,
                r == null ? "" : r.UsedIn.Count + "," + r.Uses.Count + "," + r.Related.Count + "," + r.Lost.Count, _c.Counterpart(),
                _c.Facts == null ? "" : string.Join(",", _c.Facts.Select(x => x.Key + x.Value)), _c.Mass, _c.MassAsked,
                string.Join(",", _c.Unsaved.Select(u => u.Name + u.Who)), _c.CanStartHelios);
        }

        private void DrawFile()
        {
            if (_c.Doc == null) { DrawHome(); return; }
            if (_pageOf != _c.Doc.Path) { _pageOf = _c.Doc.Path; _allVersions = _allFacts = _allRefs = false; _file.ScrollToTop(); }
            var sign = FileSign();
            if (sign == _fileSign) return;
            _fileSign = sign;

            // The open question keeps what was typed in it and the keyboard.
            if (_fileLineSlot.Parent is Panel was) was.Children.Remove(_fileLineSlot);
            var body = new StackPanel();
            var doc = _c.Doc;
            var f = _c.File;
            if (doc.Path == null)
            {
                Fill(Empty(doc.Title ?? "New document", "It has never been saved. Save it in your Helios folder, then it can be added to the vault.", null));
                return;
            }
            var shown = f ?? new VaultItem { Path = doc.Path, Name = VaultItem.FileName(doc.Path) };
            double stage = StageHeight(ActualHeight > 0 ? ActualHeight : 700);
            if (stage > 0 && !doc.Virtual)
            {
                var pic = new PicView(_c, shown, stage: true) { Height = stage };
                body.Children.Add(pic);
            }
            if (_c.EditingUnclaimed) body.Children.Add(Banner(f));
            body.Children.Add(Head(doc, f));
            if (_c.Unsaved.Count > 0) body.Children.Add(UnsavedList());
            if (f != null && f.Tracked && !f.Virtual)
            {
                AddCounterpart(body);
                body.Children.Add(VersionList(f));
                AddRefs(body, doc);
            }
            // Where they are about to be: nothing jumps when the answer comes.
            else if (f == null && _c.Asking) body.Children.Add(VersionList(shown));
            AddFacts(body, f);
            body.Children.Add(new Border { Height = 20 });
            _file.Content = body;
        }

        /// <summary>In the middle of the page, whatever its size.</summary>
        private void Fill(FrameworkElement e)
        {
            var g = new Grid { Children = { e } };
            g.SetBinding(MinHeightProperty, new System.Windows.Data.Binding("ViewportHeight") { Source = _file });
            _file.Content = g;
        }

        private UIElement Banner(VaultItem f)
        {
            var d = new DockPanel { Margin = new Thickness(16, 9, 12, 9) };
            var go = K.Button("Check out", "filled", () => _ = _c.CheckOut(new[] { f.Path }), "Your changes stay", _c.CanAct);
            go.Margin = new Thickness(10, 0, 0, 0);
            DockPanel.SetDock(go, Dock.Right);
            d.Children.Add(go);
            d.Children.Add(K.Text("You are changing this without having it checked out.", "ink", Nx.Body, wrap: true));
            var b = new Border { Child = d };
            b.Res(Border.BackgroundProperty, "goldSoft");
            AutomationProperties.SetLiveSetting(b, AutomationLiveSetting.Polite);
            return b;
        }

        private UIElement Head(DocInfo doc, VaultItem f)
        {
            bool inside = f != null && f.Virtual;
            var name = inside ? K.Text(f.Name, "ink", 17, bold: true, wrap: true) : K.Name(VaultItem.FileName(doc.Path), 17, bold: true, wrap: true);
            name.LineHeight = 22;
            var s = new StackPanel { Margin = new Thickness(16, 13, 16, 0) };
            var top = new DockPanel();
            if (f != null && !f.Virtual)
            {
                Button more = null;
                more = K.Tool("dots", "More for this file", () => K.Menu(more, RowMenu(f, inList: false), under: true));
                more.VerticalAlignment = VerticalAlignment.Top;
                more.Margin = new Thickness(6, -3, -8, 0);
                DockPanel.SetDock(more, Dock.Right);
                top.Children.Add(more);
            }
            top.Children.Add(name);
            s.Children.Add(top);
            var place = inside ? "Part" : string.Join(", ", new[] { KindWord(doc.Path), _c.InRoot ? FolderOf(doc.Path) : null }.Where(x => !string.IsNullOrEmpty(x)));
            var where = K.Text(place.Replace("/", "/​"), "ink2", Nx.Small, wrap: true);
            where.LineHeight = 16;
            where.Margin = new Thickness(0, 2, 0, 0);
            s.Children.Add(where);

            var v = Bits.Verdict(_c.Verdict);
            v.Margin = new Thickness(0, 12, 0, 0);
            s.Children.Add(v);

            if (f != null && !f.Virtual)
            {
                var keys = FileKeys(f);
                if (keys != null)
                {
                    keys.Margin = new Thickness(0, 12, -6, -6);
                    s.Children.Add(keys);
                }
                var why = FileWhy(f);
                if (why != null)
                {
                    var w = K.Text(why, "ink2", Nx.Small, wrap: true);
                    w.Margin = new Thickness(0, 12, 0, 0);
                    s.Children.Add(w);
                }
                s.Children.Add(_fileLineSlot);
            }
            return s;
        }

        private static string KindWord(string path)
        {
            switch (Draw.KindOf(path))
            {
                case "part": return "Part";
                case "assembly": return "Assembly";
                case "drawing": return "Drawing";
                default: return null;
            }
        }

        private FrameworkElement FileKeys(VaultItem f)
        {
            bool on = _c.CanAct;
            string off = _c.NotNow;
            var keys = new List<UIElement>();
            if (!f.Tracked)
            {
                if (_c.CanAdd) keys.Add(K.Button("Add to the vault", "filled", () => _ = _c.Add(), off, on));
            }
            else if (f.Who == Who.Me)
            {
                bool edits = f.Dirty || f.Here == Here.Edited || f.Here == Here.Unknown;
                keys.Add(K.Button("Check in...", edits ? "filled" : "btn", () => _c.AskCheckIn(new[] { f.Path }), off, on));
                keys.Add(K.Button("Undo...", "btn", () => _c.AskUndo(f.Path), off ?? "Give it back without a new version", on));
            }
            else
            {
                bool older = f.Here == Here.Behind || f.Here == Here.NotHere;
                if (older || (f.Here == Here.Unknown && _c.Api < 2))
                    keys.Add(K.Button(f.LatestNum != null && older ? "Get v" + f.LatestNum : "Get newest", older ? "filled" : "btn", () => _ = _c.Get(new[] { f.Path }),
                        off ?? "Put the vault's newest version on this computer", on));
                if (f.Who == Who.Nobody && !_c.EditingUnclaimed)
                    keys.Insert(f.Here == Here.Unknown ? 0 : keys.Count, K.Button(f.Loose ? "Check out and keep edits" : "Check out", f.Here == Here.Current || f.Here == Here.Unknown ? "filled" : "btn", () => _ = _c.CheckOut(new[] { f.Path }),
                        off ?? (older ? "Gets the newest version first" : null), on));
                if (f.Who == Who.Other)
                {
                    bool w = _c.IsWatched(f.Path);
                    keys.Add(K.Button(w ? "Waiting for it" : "Tell me when it is free", "btn", () => _c.Watch(f.Path, !w), w ? "Press to stop waiting" : "Says so here when " + Words.FirstName(f.Holder ?? "they") + " checks it in"));
                    if (_c.Api >= 2) keys.Add(K.Button("Ask in Helios", "btn", () => _ = _c.Show(f.Path), "Shows it in Helios, where you can write to " + Words.FirstName(f.Holder ?? "them"), on));
                }
            }
            if (!f.Tracked && keys.Count == 0) keys.Add(K.Button("Show in File Explorer", "btn", () => _c.Explorer(f.Path)));
            return keys.Count == 0 ? null : K.Keys(keys.ToArray());
        }

        private string FileWhy(VaultItem f)
        {
            if (!f.Tracked && !_c.InRoot) return "An assembly that uses it opens with it missing for everybody else. Save it into the Helios folder to share it.";
            if (!f.Tracked || _c.Busy != null) return null;
            if (f.Loose) return "Check it out to keep the edits, if the newest version is what they were made from. To throw them away, use Helios.";
            if (f.Here == Here.Behind && f.Dirty) return "It has unsaved changes in SolidWorks. Nothing is put over them: close it without saving first.";
            if (f.Who == Who.Other && f.Dirty) return "You have unsaved changes that cannot be checked in while somebody else has it. Save a copy under another name to keep them.";
            return null;
        }

        private UIElement UnsavedList()
        {
            var s = new StackPanel();
            foreach (var u in _c.Unsaved.Take(5))
            {
                var d = new DockPanel { MinHeight = 24 };
                var right = u.Who == Who.Other ? K.Text("With somebody else", "red", Nx.Small) : K.Text("Not checked out", "ink2", Nx.Small);
                right.Margin = new Thickness(8, 0, 0, 0);
                DockPanel.SetDock(right, Dock.Right);
                d.Children.Add(right);
                d.Children.Add(K.Name(u.Name));
                s.Children.Add(d);
            }
            if (_c.Unsaved.Count > 5) s.Children.Add(K.Text("And " + (_c.Unsaved.Count - 5) + " more", "ink2", Nx.Small));
            var t = K.Text("SolidWorks changed these because they use a part you edited. Check them out to keep that, or close them without saving.", "ink2", Nx.Small, wrap: true);
            t.Margin = new Thickness(0, 4, 0, 0);
            s.Children.Add(t);
            return Bits.Section("Unsaved, not yours", _c.Unsaved.Count, null, s);
        }

        // -- its past --------------------------------------------------------------

        private UIElement VersionList(VaultItem f)
        {
            if (_c.Versions == null)
            {
                if (_c.VersionsError != null) return Bits.Section("Versions", null, null, K.Text(_c.VersionsError, "ink2", Nx.Small, wrap: true));
                var bones = new StackPanel();
                for (int i = 0; i < 3; i++)
                    bones.Children.Add(new StackPanel
                    {
                        Orientation = Orientation.Horizontal, Height = 40,
                        Children = { Motion.Bone(20, 20, 10), new StackPanel { Margin = new Thickness(10, 10, 0, 0), Children = { Motion.Bone(150, 9), new Border { Height = 5 }, Motion.Bone(90, 8) } } },
                    });
                return Bits.Section("Versions", null, null, bones);
            }
            if (_c.Versions.Count == 0) return Bits.Section("Versions", null, null, K.Text("None yet. The first check-in makes v1.", "ink2", Nx.Small, wrap: true));
            const int few = 4;
            var list = _allVersions ? _c.Versions : _c.Versions.Take(few).ToList();
            var s = new StackPanel();
            for (int i = 0; i < list.Count; i++) s.Children.Add(VersionRow(f, list[i], i == list.Count - 1));
            UIElement act = null;
            if (_c.Versions.Count > few)
                act = K.Button(_allVersions ? "Fewer" : "All", "cmd", () => { _allVersions = !_allVersions; Refresh(); });
            return Bits.Section("Versions", _c.Versions.Count, act, s);
        }

        private UIElement VersionRow(VaultItem f, VersionInfo v, bool last)
        {
            bool here = f.LocalVersion == v.Num && (f.Here == Here.Behind || f.Here == Here.Current);
            var g = new Grid();
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(31) });
            g.ColumnDefinitions.Add(new ColumnDefinition());
            if (!last)
            {
                // The line that joins them.
                var rail = new Border { Width = 2, HorizontalAlignment = HorizontalAlignment.Left, Margin = new Thickness(10, 27, 0, -5) };
                rail.Res(Border.BackgroundProperty, "line");
                g.Children.Add(rail);
            }
            var face = v.Author != null ? Face.Of(_c, v.Author, 22) : Bits.Disc("dash", "glyph", 22);
            face.VerticalAlignment = VerticalAlignment.Top;
            face.HorizontalAlignment = HorizontalAlignment.Left;
            face.Margin = new Thickness(0, 4, 0, 0);
            g.Children.Add(face);

            var head = new DockPanel();
            var when = K.Text(Words.Date(v.At, _c.Now), "ink2", Nx.Small);
            when.Margin = new Thickness(8, 0, 0, 0);
            DockPanel.SetDock(when, Dock.Right);
            head.Children.Add(when);
            var num = K.Text("v" + v.Num, "ink", Nx.Body, bold: true);
            DockPanel.SetDock(num, Dock.Left);
            head.Children.Add(num);
            if (here)
            {
                var pill = new Border { CornerRadius = new CornerRadius(3), Padding = new Thickness(5, 0, 5, 1), Margin = new Thickness(7, 1, 0, 1), VerticalAlignment = VerticalAlignment.Center, Child = K.Text("Here", "ink", 11) };
                pill.Res(Border.BackgroundProperty, f.Here == Here.Current ? "okSoft" : "goldSoft");
                DockPanel.SetDock(pill, Dock.Left);
                head.Children.Add(pill);
            }
            var who = K.Text(v.Author ?? "", "ink2", Nx.Small);
            who.Margin = new Thickness(7, 0, 0, 0);
            head.Children.Add(who);
            var body = new StackPanel { Margin = new Thickness(0, 5, 0, 6), Children = { head } };
            var note = K.Text(v.Note ?? "No note", v.Note != null ? "ink" : "glyph", v.Note != null ? Nx.Body : Nx.Small, wrap: true);
            note.Margin = new Thickness(0, 1, 0, 0);
            body.Children.Add(note);
            if (v.Revision != null) body.Children.Add(K.Text("Revision " + v.Revision, "ink2", Nx.Small));
            Grid.SetColumn(body, 1);
            g.Children.Add(body);

            var b = new Button { Content = g, Margin = new Thickness(-8, 0, -8, 0) };
            b.Res(StyleProperty, "pressrow");
            AutomationProperties.SetName(b, "Version " + v.Num);
            b.Click += (o, e) => Safe(() => K.Menu(b, new object[]
            {
                _c.Api >= 3 ? new MenuCmd("Open a copy of v" + v.Num, () => _ = _c.OpenVersion(v.Num), _c.Busy != null ? "working" : null) : null,
                f.Here == Here.Behind && v.Num == f.LatestNum ? new MenuCmd("Get v" + v.Num, () => _ = _c.Get(new[] { f.Path })) : null,
                v.Note != null ? new MenuCmd("Copy the note", () => _c.Copy(v.Note)) : null,
                _c.Api >= 2 ? new MenuCmd("Show in Helios", () => _ = _c.Show(f.Path)) : null,
            }, under: false));
            return b;
        }

        // -- what uses what ----------------------------------------------------------

        private void AddCounterpart(Panel body)
        {
            var p = _c.Counterpart();
            if (p == null) return;
            var i = _c.Refs?.Related.FirstOrDefault(r => string.Equals(r.Path.Replace('\\', '/'), p.Replace('\\', '/'), StringComparison.OrdinalIgnoreCase)) ?? new VaultItem { Path = p, Name = VaultItem.FileName(p) };
            bool dwg = PaneController.IsDrawing(_c.Doc.Path);
            body.Children.Add(Bits.Section(dwg ? "Model" : "Drawing", null, K.Button("Open", "cmd", () => _c.OpenCounterpart()),
                Bits.PressRow(_c, i, FolderOf(p), i.Tracked ? Bits.End(_c, i) : null, () => _c.OpenCounterpart(), "Open in SolidWorks")));
        }

        private void AddRefs(Panel body, DocInfo doc)
        {
            var r = _c.Refs;
            if (r == null) return;
            if (r.UsedIn.Count > 0) body.Children.Add(Pictures("Used in", r.UsedIn));
            // An open assembly has its parts in a place of their own.
            if (r.Uses.Count > 0 && !doc.IsAssembly) body.Children.Add(Pictures("Uses", r.Uses));
            if (r.Lost.Count > 0)
            {
                var t = K.Text(string.Join(", ", r.Lost.Take(5)) + (r.Lost.Count > 5 ? " and " + (r.Lost.Count - 5) + " more" : "") + ". No one vault file is known to be " + (r.Lost.Count == 1 ? "it." : "them."), "ink2", Nx.Body, wrap: true);
                body.Children.Add(Bits.Section("Not found in the vault", r.Lost.Count, null, t));
            }
        }

        private UIElement Pictures(string title, List<VaultItem> items)
        {
            const int few = 3;
            var w = new UniformGrid { Columns = ActualWidth > 380 ? 4 : 3, Margin = new Thickness(-4, 0, -4, 0) };
            foreach (var i in _allRefs ? items : items.Take(w.Columns).ToList())
            {
                var box = new StackPanel();
                box.Children.Add(new PicView(_c, i) { Height = 62 });
                var name = VaultItem.FileName(i.Name);
                int dot = name.LastIndexOf('.');
                var cap = K.Text(dot > 0 ? name.Substring(0, dot) : name, "ink2", 11);
                cap.HorizontalAlignment = HorizontalAlignment.Center;
                cap.Margin = new Thickness(0, 4, 0, 0);
                box.Children.Add(cap);
                var b = new Button { Content = box };
                b.Res(StyleProperty, "pressrow");
                b.Padding = new Thickness(4);
                var item = i;
                b.Click += (o, e) => Safe(() => _c.Open(item.Path));
                K.Tip(b, i.Name + (i.Folder.Length > 0 ? "\n" + i.Folder : "") + "\nOpen");
                w.Children.Add(b);
            }
            UIElement act = items.Count > few ? K.Button(_allRefs ? "Fewer" : "All", "cmd", () => { _allRefs = !_allRefs; Refresh(); }) : null;
            return Bits.Section(title, items.Count, act, w);
        }

        // -- what is written in it ------------------------------------------------------

        private void AddFacts(Panel body, VaultItem f)
        {
            var rows = new List<(string, UIElement)>();
            void Row(string k, string v) { if (!string.IsNullOrWhiteSpace(v)) rows.Add((k, K.Text(v, "ink", Nx.Body, wrap: true))); }
            if (f != null && f.Tracked)
            {
                Row("Size", Words.Size(_c.Latest?.Size));
                Row("Revision", _c.Latest?.Revision?.ToString());
            }
            if (Draw.KindOf(_c.Doc.Path) != "drawing" && !_c.Doc.Virtual)
                rows.Add(("Mass", _c.Mass != null ? (UIElement)K.Text(_c.Mass, "ink", Nx.Body, wrap: true) : K.Button("Work it out", "cmd", () => _c.AskMass(), "SolidWorks computes it. On a large assembly that takes a while.")));
            var facts = _c.Facts ?? new List<KeyValuePair<string, string>>();
            foreach (var p in _allFacts ? facts : facts.Take(5).ToList()) Row(p.Key, p.Value);
            if (rows.Count == 0) return;
            var g = new Grid();
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(96) });
            g.ColumnDefinitions.Add(new ColumnDefinition());
            foreach (var (k, v) in rows)
            {
                g.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
                var a = K.Text(k, "ink2", Nx.Body);
                a.VerticalAlignment = VerticalAlignment.Top;
                a.Margin = new Thickness(0, 0, 8, 6);
                if (v is FrameworkElement fe)
                {
                    fe.VerticalAlignment = VerticalAlignment.Top;
                    if (v is Button) { fe.HorizontalAlignment = HorizontalAlignment.Left; fe.Margin = new Thickness(-6, -2, 0, 3); }
                    else fe.Margin = new Thickness(0, 0, 0, 6);
                }
                Grid.SetRow(a, g.RowDefinitions.Count - 1);
                Grid.SetRow(v, g.RowDefinitions.Count - 1);
                Grid.SetColumn(v, 1);
                g.Children.Add(a);
                g.Children.Add(v);
            }
            UIElement act = facts.Count > 5 ? K.Button(_allFacts ? "Fewer" : "All", "cmd", () => { _allFacts = !_allFacts; Refresh(); }) : null;
            body.Children.Add(Bits.Section("Details", null, act, g));
        }

        private string FolderOf(string path)
        {
            var p = (path ?? "").Replace('\\', '/');
            var root = (_c.VaultRoot ?? "").Replace('\\', '/').TrimEnd('/');
            if (root.Length > 0 && p.StartsWith(root + "/", StringComparison.OrdinalIgnoreCase)) p = p.Substring(root.Length + 1);
            int i = p.LastIndexOf('/');
            return i < 0 ? "" : p.Substring(0, i);
        }

        // -- nothing open -----------------------------------------------------------------

        private void DrawHome()
        {
            var sign = string.Join("|", "home", _c.Conn, _c.Link, _c.User, _c.VaultRoot, _c.CanStartHelios, _c.Busy != null, _c.Sync?.Done, _c.Sync?.Total,
                Sig(_c.Yours), Sig(_c.Updates), _c.UpdatesFor, Sig(_c.Recents), _c.Roots == null ? "-" : string.Join(",", _c.Roots.Select(r => r.Name + r.Files + r.Mine)),
                _c.TeamCheckIns == null ? "-" : string.Join(",", _c.TeamCheckIns.Take(4).Select(t => t.Item.Path + t.Num + t.Author + Words.Date(t.At, _c.Now))));
            if (sign == _fileSign) return;
            _fileSign = sign;
            if (_fileLineSlot.Parent is Panel was) was.Children.Remove(_fileLineSlot);
            var away = Away();
            if (away is FrameworkElement a) { Fill(a); return; }

            var s = new StackPanel();
            s.Children.Add(HomeTop());
            bool on = _c.CanAct;

            var yours = _c.Yours;
            if (yours == null) s.Children.Add(Bits.Section("Checked out by you", null, null, Bones()));
            else if (yours.Count > 0)
            {
                var changed = yours.Where(y => y.Dirty || y.Here == Here.Edited).Select(y => y.Path).ToList();
                var list = new StackPanel();
                foreach (var y in yours.OrderByDescending(y => y.Dirty || y.Here == Here.Edited).Take(3))
                {
                    var i = y;
                    list.Children.Add(Bits.PressRow(_c, i, i.Folder, Bits.End(_c, i), () => _c.Open(i.Path), "Open in SolidWorks"));
                }
                UIElement act = changed.Count > 0 ? K.Button("Check in " + changed.Count + "...", "cmd", () => _c.AskCheckIn(changed), null, on)
                    : yours.Count > 3 ? K.Button("All", "cmd", () => _ = _c.Go(Tab.Yours)) : null;
                s.Children.Add(Bits.Section("Checked out by you", yours.Count, act, list));
            }

            if (_c.Updates != null && _c.Updates.Count > 0)
            {
                var list = new StackPanel();
                foreach (var u in _c.Updates.Take(3))
                {
                    var i = u;
                    list.Children.Add(Bits.PressRow(_c, i, i.Folder, Bits.End(_c, i), () => _c.Open(i.Path), "Open in SolidWorks"));
                }
                s.Children.Add(Bits.Section("Newer in " + (_c.UpdatesFor ?? "the vault"), _c.Updates.Count,
                    K.Button("Get " + (_c.Updates.Count == 1 ? "it" : "all"), "cmd", () => _ = _c.Get(_c.Updates.Select(u => u.Path).ToList()), null, on), list));
            }

            if (_c.Recents != null && _c.Recents.Count > 0)
            {
                var list = new StackPanel();
                foreach (var r in _c.Recents.Take(4))
                {
                    var i = r;
                    list.Children.Add(Bits.PressRow(_c, i, i.Tracked ? FolderOf(i.Path) : _c.IsInRoot(i) ? "Not in the vault" : "Outside the Helios folder", i.Tracked ? Bits.End(_c, i) : null, () => _c.Open(i.Path), "Open in SolidWorks"));
                }
                s.Children.Add(Bits.Section("Recent", null, null, list));
            }

            if (_c.TeamCheckIns != null && _c.TeamCheckIns.Count > 0)
                s.Children.Add(Bits.Section("Checked in by the team", null, null, Team(_c.TeamCheckIns.Take(4))));

            if (_c.Roots != null && _c.Roots.Count > 0)
            {
                var list = new StackPanel();
                foreach (var r in _c.Roots.Take(6))
                {
                    var dir = r.Dir;
                    var d = new DockPanel { MinHeight = 34 };
                    var icon = Draw.Icon("vault", 18, "glyph");
                    icon.Margin = new Thickness(10, 0, 18, 0);
                    DockPanel.SetDock(icon, Dock.Left);
                    d.Children.Add(icon);
                    var end = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(8, 0, 0, 0) };
                    end.Children.Add(K.Text(Words.Plural(r.Files, "file"), "ink2", Nx.Small));
                    if (r.Mine > 0)
                    {
                        var m = Draw.Mark("gold");
                        m.Margin = new Thickness(6, 0, 0, 0);
                        end.Children.Add(m);
                    }
                    DockPanel.SetDock(end, Dock.Right);
                    d.Children.Add(end);
                    d.Children.Add(K.Text(r.Name));
                    var b = Bits.Press(d, () => { _search.Text = ""; _searchWait.Stop(); _ = _c.OpenDir(dir); _ = _c.Go(Tab.Vault); });
                    AutomationProperties.SetName(b, r.Name);
                    list.Children.Add(b);
                }
                s.Children.Add(Bits.Section("Vaults", null, null, list));
            }

            s.Children.Add(new Border { Height = 20 });
            _file.Content = s;
        }

        private string Sig(List<VaultItem> l) => l == null ? "-" : string.Join(",", l.Select(i => i.Path + Draw.MarkOf(i) + Words.RowFact(i, _c.Now)));

        private UIElement Bones()
        {
            var s = new StackPanel();
            for (int i = 0; i < 2; i++)
                s.Children.Add(new StackPanel
                {
                    Orientation = Orientation.Horizontal, Height = 42,
                    Children = { Motion.Bone(38, 30, 8), new StackPanel { Margin = new Thickness(10, 9, 0, 0), Children = { Motion.Bone(150, 9), new Border { Height = 6 }, Motion.Bone(100, 8) } } },
                });
            return s;
        }

        private UIElement HomeTop()
        {
            var (mark, ink, text, _) = LinkWords();
            var v = new Verdict { Title = text, Kind = _c.Link == Link.On ? VerdictKind.Synced : VerdictKind.Unknown };
            var head = new DockPanel();
            var logo = new Image { Width = 38, Height = 38, Source = Logo(), Margin = new Thickness(0, 0, 12, 0) };
            RenderOptions.SetBitmapScalingMode(logo, BitmapScalingMode.HighQuality);
            DockPanel.SetDock(logo, Dock.Left);
            head.Children.Add(logo);
            var words = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            words.Children.Add(K.Text(_c.Link == Link.On ? "Connected to Helios" : text, "ink", 17, bold: true, wrap: true));
            words.Children.Add(K.Text("No document is open.", "ink2", Nx.Body));
            head.Children.Add(words);

            var checks = new StackPanel { Margin = new Thickness(2, 12, 0, 0) };
            bool live = _c.Link == Link.On;
            bool heard = _c.Link != Link.Stale && _c.Link != Link.Reconnecting && _c.Link != Link.NoWindow;
            checks.Children.Add(Bits.CheckLine(new Check(heard ? Mark.Yes : Mark.Warn,
                !heard ? "Helios last answered " + Words.Date(_c.Answered, _c.Now) : "Helios answers" + (_c.User != null ? ", signed in as " + _c.User : ""))));
            checks.Children.Add(Bits.CheckLine(_c.ServerOk == null ? new Check(Mark.Dash, "The server: not asked yet") : _c.ServerOk == true && live ? new Check(Mark.Yes, "The server answers")
                : new Check(_c.ServerOk == true && !heard ? Mark.Dash : Mark.Warn, _c.ServerOk == true && !heard ? "The server: not known now" : "The server does not answer")));
            // Counted from what is live, or not said.
            if (_c.Yours != null && live)
            {
                int waiting = _c.Yours.Count(y => y.Dirty || y.Here == Here.Edited), unknown = _c.Yours.Count(y => y.Here == Here.Unknown);
                checks.Children.Add(Bits.CheckLine(waiting > 0 ? new Check(Mark.Warn, Words.Plural(waiting, "file") + " of yours not checked in")
                    : unknown > 0 ? new Check(Mark.Dash, "Your check-outs: looking") : new Check(Mark.Yes, "Nothing of yours waiting")));
            }
            if (_c.Updates != null && live)
                checks.Children.Add(Bits.CheckLine(_c.Updates.Count > 0 ? new Check(Mark.Warn, Words.Plural(_c.Updates.Count, "newer file") + " in " + (_c.UpdatesFor ?? "the vault")) : new Check(Mark.Yes, (_c.UpdatesFor ?? "The vault") + " is up to date here")));
            if (_c.Sync != null && _c.Sync.Total > 0)
            {
                var bar = Bits.Bar((_c.Sync.Done, "ok"), (Math.Max(0, _c.Sync.Total - _c.Sync.Done), "well2"));
                bar.Margin = new Thickness(23, 6, 0, 2);
                checks.Children.Add(Bits.CheckLine(new Check(Mark.Dash, "Syncing " + _c.Sync.Done + " of " + _c.Sync.Total)));
                checks.Children.Add(bar);
            }

            var find = new TextBox { Tag = "soft", Padding = new Thickness(26, 0, 6, 0) };
            AutomationProperties.SetName(find, "Find a file in the vaults");
            var hint = K.Text("Find a file in the vaults", "ink2");
            hint.IsHitTestVisible = false;
            hint.Margin = new Thickness(30, 0, 8, 0);
            var icon = Draw.Icon("search", 14, "ink2");
            icon.HorizontalAlignment = HorizontalAlignment.Left;
            icon.Margin = new Thickness(9, 0, 0, 0);
            icon.IsHitTestVisible = false;
            find.TextChanged += (o, e) => Safe(() => hint.Visibility = find.Text.Length > 0 ? Visibility.Collapsed : Visibility.Visible);
            find.KeyDown += (o, e) => Safe(() =>
            {
                if (e.Key != Key.Enter || find.Text.Trim().Length == 0) return;
                e.Handled = true;
                FindInVault(find.Text.Trim());
            });
            var field = new Grid { Margin = new Thickness(0, 14, 0, 0), Children = { find, hint, icon } };

            var keys = K.Keys(
                K.Button("Open from the vault", "filled", () => _ = _c.Go(Tab.Vault)),
                _c.CanStartHelios ? K.Button("Open Helios", "btn", () => _c.StartHelios()) : null);
            keys.Margin = new Thickness(0, 10, -6, -6);

            var s = new StackPanel { Margin = new Thickness(16, 16, 16, 18) };
            s.Children.Add(head);
            s.Children.Add(checks);
            s.Children.Add(field);
            s.Children.Add(keys);
            var g = new Grid { Children = { s } };
            g.Res(Panel.BackgroundProperty, "insp");
            g.Children.Add(K.Hair(top: false));
            return g;
        }

        private void FindInVault(string text)
        {
            _search.Text = text;
            _searchWait.Stop();
            _ = _c.Search(text);
            _ = _c.Go(Tab.Vault);
        }

        /// <summary>Check-ins, as the app lists them: the picture, the note, who and which.</summary>
        internal UIElement Team(IEnumerable<CheckInItem> items)
        {
            var list = new StackPanel();
            foreach (var t in items)
            {
                var i = t;
                var g = new Grid { MinHeight = 44 };
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(46) });
                g.ColumnDefinitions.Add(new ColumnDefinition());
                g.Children.Add(new PicView(_c, i.Item, small: true) { Width = 38, Height = 30, HorizontalAlignment = HorizontalAlignment.Left });
                var head = i.Note != null ? K.Text(i.Note, "ink") : K.Name(i.Item.Name);
                var who = new DockPanel { Margin = new Thickness(0, 2, 0, 0) };
                var face = Face.Of(_c, i.Author ?? "?", 16);
                face.Margin = new Thickness(0, 0, 6, 0);
                DockPanel.SetDock(face, Dock.Left);
                if (i.Author != null) who.Children.Add(face);
                var when = K.Text(Words.Date(i.At, _c.Now), "ink2", 11);
                when.Margin = new Thickness(8, 0, 0, 0);
                DockPanel.SetDock(when, Dock.Right);
                who.Children.Add(when);
                who.Children.Add(K.Text((i.Note != null ? i.Item.Name + "  " : Words.FirstName(i.Author) + "  ") + "v" + i.Num, "ink2", Nx.Small));
                var s = new StackPanel { VerticalAlignment = VerticalAlignment.Center, Children = { head, who } };
                Grid.SetColumn(s, 1);
                g.Children.Add(s);
                var b = new Button { Content = g, Margin = new Thickness(-8, 0, -8, 0) };
                b.Res(StyleProperty, "pressrow");
                b.Click += (o, e) => Safe(() => _c.Open(i.Item.Path));
                K.Tip(b, i.Item.Name + (i.Author != null ? "\n" + i.Author + ", " + Words.Date(i.At, _c.Now) : "") + (i.Note != null ? "\n" + i.Note : ""));
                AutomationProperties.SetName(b, i.Item.Name + " v" + i.Num);
                list.Children.Add(b);
            }
            return list;
        }
    }
}

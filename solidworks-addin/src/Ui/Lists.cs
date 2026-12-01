using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;

namespace HeliosVault.Ui
{
    /// <summary>A list with a head above it and, while something is picked, what can be done with it below.</summary>
    internal sealed class ListPane : Grid
    {
        private readonly PaneView _v;
        private readonly ListBox _list = new ListBox { SelectionMode = SelectionMode.Extended };
        private readonly ContentControl _empty = new ContentControl { Focusable = false };
        private readonly ContentControl _bar = new ContentControl { Focusable = false };
        public readonly StackPanel Head = new StackPanel();
        private string _sign, _emptySign, _barSign;
        private bool _filling;

        public ListPane(PaneView v, Tab tab)
        {
            _v = v;
            RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            RowDefinitions.Add(new RowDefinition());
            RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            _list.ItemTemplate = new DataTemplate { VisualTree = new FrameworkElementFactory(typeof(RowView)) };
            _list.Padding = new Thickness(0, 4, 0, 4);
            SetRow(_list, 1);
            SetRow(_empty, 1);
            SetRow(_bar, 2);
            Children.Add(Head);
            Children.Add(_list);
            Children.Add(_empty);
            Children.Add(_bar);
            _list.SelectionChanged += (s, e) => PaneView.Safe(() => { if (!_filling) DrawBar(); });
            _list.MouseDoubleClick += (s, e) => PaneView.Safe(() =>
            {
                if (e.ChangedButton == MouseButton.Left && At(e.OriginalSource) != null) Go(At(e.OriginalSource));
            });
            _list.KeyDown += (s, e) => PaneView.Safe(() =>
            {
                if (e.Key == Key.Enter && _list.SelectedItem is Row r) { Go(r); e.Handled = true; }
                if (e.Key == Key.Apps && _list.SelectedItem is Row m) { Menu(m); e.Handled = true; }
            });
            _list.PreviewMouseRightButtonUp += (s, e) => PaneView.Safe(() =>
            {
                var r = At(e.OriginalSource);
                if (r == null) return;
                if (!_list.SelectedItems.Contains(r)) _list.SelectedItem = r;
                Menu(r);
                e.Handled = true;
            });
            DragOut.Attach(_list, v.C, o => DragItems(At(o)), PressEnded, o => DragFolders(At(o)));
            _list.PreviewMouseLeftButtonDown += (s, e) => PaneView.Safe(() =>
            {
                if (e.StylusDevice == null && PressKeeps(ItemAt(e.OriginalSource), Keyboard.Modifiers, e.ClickCount)) e.Handled = true;
            });
            AutomationProperties.SetName(_list, tab.ToString());
        }

        internal ListBox List => _list;

        /// <summary>What a drag from this row takes along: all that is picked when it is, else itself.</summary>
        internal List<VaultItem> DragItems(Row r)
        {
            if (r?.Item == null) return new List<VaultItem>();
            return _list.SelectedItems.Contains(r) ? Picked() : new List<VaultItem> { r.Item };
        }

        /// <summary>The folders that are picked along with it: they are not dragged, and that is said.</summary>
        internal int DragFolders(Row r) => r?.Item != null && _list.SelectedItems.Contains(r) ? _list.SelectedItems.OfType<Row>().Count(x => x.Folder != null) : 0;

        private Row _held;

        /// <summary>A press on one of several picked rows: it may be the beginning of a drag of them all, so they stay picked until it is not.</summary>
        internal bool PressKeeps(ListBoxItem at, ModifierKeys keys, int clicks)
        {
            _held = null;
            if (at == null || clicks != 1 || keys != ModifierKeys.None || !at.IsSelected || _list.SelectedItems.Count < 2) return false;
            _held = at.Content as Row;
            at.Focus();
            return true;
        }

        internal void PressEnded(bool dragged)
        {
            var r = _held;
            _held = null;
            if (r == null || dragged) return;
            _list.SelectedItem = r;
            foreach (var other in _list.SelectedItems.OfType<Row>().Where(x => x != r).ToList()) _list.SelectedItems.Remove(other);
        }

        private static ListBoxItem ItemAt(object source)
        {
            for (var at = source as DependencyObject; at != null; at = at is Visual ? VisualTreeHelper.GetParent(at) : LogicalTreeHelper.GetParent(at))
                if (at is ListBoxItem i) return i;
            return null;
        }

        private static Row At(object source)
        {
            for (var at = source as DependencyObject; at != null; at = at is Visual ? VisualTreeHelper.GetParent(at) : LogicalTreeHelper.GetParent(at))
                if (at is ListBoxItem i) return i.Content as Row;
            return null;
        }

        private void Go(Row r)
        {
            if (r.Folder != null) _ = _v.C.OpenDir(r.Folder.Dir);
            else if (!r.Item.Virtual && !r.Item.Lost) _v.C.Open(r.Item.Path);
        }

        private void Menu(Row r)
        {
            if (r.Folder != null) K.Menu(_list, new object[] { new MenuCmd("Open", () => Go(r)) }, under: false);
            else if (Picked().Count <= 1) K.Menu(_list, _v.RowMenu(r.Item, inList: true), under: false);
            else K.Menu(_list, ManyMenu(), under: false);
        }

        private IEnumerable<object> ManyMenu()
        {
            string busy = _v.C.Busy != null ? "working" : _v.C.NotNow?.TrimEnd('.');
            foreach (var (text, paths, run) in Acts()) yield return new MenuCmd(text, () => run(paths), busy);
        }

        private List<VaultItem> Picked() => _list.SelectedItems.OfType<Row>().Where(r => r.Item != null).Select(r => r.Item).ToList();

        private IEnumerable<(string, List<string>, Action<List<string>>)> Acts()
        {
            var all = Picked().Where(i => !i.Virtual && i.Tracked && !i.Lost).ToList();
            bool one = Picked().Count == 1;
            string N(string verb, int n, string more = "") => one ? verb + more : verb + " " + n + more;
            var take = all.Where(i => i.Sure && i.Who == Who.Nobody && !i.Loose).Select(i => i.Path).ToList();
            var get = all.Where(i => i.Who != Who.Me && (i.Here == Here.Behind || i.Here == Here.NotHere)).Select(i => i.Path).ToList();
            var give = all.Where(i => i.Sure && i.Who == Who.Me && i.Here != Here.NotHere).Select(i => i.Path).ToList();
            if (give.Count > 0) yield return (N("Check in", give.Count, "..."), give, p => _v.C.AskCheckIn(p));
            if (get.Count > 0) yield return (N("Get", get.Count), get, p => _ = _v.C.Get(p));
            if (take.Count > 0) yield return (N("Check out", take.Count), take, p => _ = _v.C.CheckOut(p));
        }

        /// <summary>`empty` is shown when there are no rows; `rows` null: not known yet.</summary>
        public void Fill(List<Row> rows, string emptySign, Func<UIElement> empty)
        {
            var sign = rows == null ? "null" : string.Join("\n", rows.Select(r => r.Sign));
            // Not known now is not "none": the picks and the place in the list stay for when it is.
            if (rows != null && sign != _sign)
            {
                var view = Scroller(_list);
                var top = view?.VerticalOffset ?? 0;
                _sign = sign;
                var keep = new HashSet<string>(_list.SelectedItems.OfType<Row>().Select(r => r.Key));
                bool focus = _list.IsKeyboardFocusWithin;
                _filling = true;
                try
                {
                    _list.ItemsSource = rows;
                    foreach (var r in rows ?? new List<Row>()) if (keep.Contains(r.Key)) _list.SelectedItems.Add(r);
                    if (top > 0)
                    {
                        _list.UpdateLayout();
                        view.ScrollToVerticalOffset(top);
                    }
                    // The row the keyboard was on is a new one now.
                    if (focus && _list.SelectedItem != null)
                    {
                        _list.UpdateLayout();
                        (_list.ItemContainerGenerator.ContainerFromItem(_list.SelectedItem) as ListBoxItem)?.Focus();
                    }
                }
                finally { _filling = false; }
            }
            bool none = rows == null || rows.Count == 0;
            _list.Visibility = none ? Visibility.Collapsed : Visibility.Visible;
            // Shown, and not live: seen at a glance.
            _list.Opacity = _v.C.ListLive || _v.C.Busy != null ? 1 : 0.55;
            if (!none) { _empty.Content = null; _emptySign = null; }
            else if (_emptySign != emptySign)
            {
                _emptySign = emptySign;
                var e = empty();
                _empty.Content = e;
                _empty.VerticalContentAlignment = VerticalAlignment.Stretch;
                Motion.FadeIn(e);
            }
            DrawBar();
        }

        private static ScrollViewer Scroller(DependencyObject at)
        {
            if (at is ScrollViewer v) return v;
            for (int i = 0; i < VisualTreeHelper.GetChildrenCount(at); i++)
            {
                var found = Scroller(VisualTreeHelper.GetChild(at, i));
                if (found != null) return found;
            }
            return null;
        }

        private void DrawBar()
        {
            var picked = _list.Visibility == Visibility.Visible ? Picked() : new List<VaultItem>();
            var acts = picked.Count == 0 ? new List<(string, List<string>, Action<List<string>>)>() : Acts().ToList();
            var sign = picked.Count + "|" + string.Join(",", acts.Select(a => a.Item1)) + "|" + _v.C.CanAct + _v.C.NotNow + "|" + (picked.Count == 1 ? picked[0].Path + picked[0].Here + _v.C.InsertWhy(picked[0]) : "");
            if (sign == _barSign) return;
            _barSign = sign;
            if (picked.Count == 0) { _bar.Content = null; return; }
            // What the row says already is not said again.
            string said = picked.Count > 1 ? Words.Plural(picked.Count, "file") + " picked" : _v.C.Tab == Tab.Parts ? Words.PartFact(picked[0], _v.C.SwYear(), _v.C.Now) : Words.Fact(picked[0], null, _v.C.Now);
            bool same = picked.Count > 1 ? acts.Count == 0 : said.Length == 0 || string.Equals(said.TrimEnd('.'), Words.RowFact(picked[0], _v.C.Now), StringComparison.OrdinalIgnoreCase);
            bool on = _v.C.CanAct;
            var keys = new List<UIElement>();
            foreach (var (text, paths, run) in acts) keys.Add(K.Button(text, keys.Count == 0 && text.StartsWith("Get", StringComparison.Ordinal) ? "filled" : "btn", () => run(paths), _v.C.NotNow, on));
            if (picked.Count == 1 && !picked[0].Virtual && !picked[0].Lost && !picked[0].TooNew && picked[0].Here != Here.NotHere) keys.Add(K.Button("Open", "btn", () => _v.C.Open(picked[0].Path)));
            if (picked.Count == 1 && picked[0].Tracked && _v.C.InsertWhy(picked[0]) == null && _v.C.Tab == Tab.Vault) keys.Add(K.Button("Insert", "btn", () => _v.C.Insert(picked[0].Path), "Into the open assembly, at its origin"));
            var s = new StackPanel { Margin = new Thickness(16, 8, 16, 10) };
            if (same && keys.Count == 0) { _bar.Content = null; return; }
            if (!same) s.Children.Add(K.Text(said, picked.Count == 1 && picked[0].Loose ? "red" : "ink2", Nx.Small, wrap: true));
            if (keys.Count > 0)
            {
                var k = K.Keys(keys.ToArray());
                k.Margin = new Thickness(0, same ? 0 : 8, -6, -6);
                s.Children.Add(k);
            }
            var g = new Grid();
            g.Res(Panel.BackgroundProperty, "insp");
            g.Children.Add(s);
            g.Children.Add(K.Hair(top: true));
            _bar.Content = g;
        }
    }

    internal sealed partial class PaneView
    {
        private List<Row> Rows(IEnumerable<VaultItem> items, Func<VaultItem, string> second = null) =>
            items?.Select(i => new Row { Item = i, Now = _c.Now, Second = second?.Invoke(i), Pictures = _c }).ToList();

        // -- the open assembly ---------------------------------------------------

        private void DrawParts()
        {
            var away = Away();
            bool asm = _c.Doc != null && _c.Doc.IsAssembly && _c.Doc.Path != null;
            var all = away == null && asm ? _c.Parts : null;
            var shown = away == null && asm ? _c.ShownParts : null;
            PartsHead(all);
            _parts.Fill(Rows(shown), _c.Conn + "|" + asm + "|" + _c.Link + (all == null) + "|" + _c.PartsAttention + _c.PartsLooking, () =>
                Away()
                ?? (!asm ? Empty("No assembly is open.", "Open one to see its parts, who has them and which are older.", null)
                : all == null ? Empty(null, "Reading the assembly.", null)
                : _c.PartsLooking > 0 ? Empty(null, "Looking at " + Words.Plural(_c.PartsLooking, "more file") + ".", null)
                : !_c.Live ? Empty("Not known now.", _c.NotNow, null)
                : Empty("Nothing needs attention.", "Every part is in the vault and up to date here.", null)));
        }

        private void PartsHead(List<VaultItem> all)
        {
            var t = _c.PartsTally;
            var give = _c.PartsToCheckIn();
            var get = _c.PartsToGet();
            var add = _c.PartsToAdd();
            var outside = _c.PartsOutside();
            var missing = _c.PartsMissing();
            bool elsewhere = _c.LooksElsewhere();
            var workers = _c.Workers();
            int need = all?.Count(p => p.NeedsAttention) ?? 0;
            bool on = _c.CanAct;
            var sign = all == null ? "" : string.Join("|", _c.ListLive, ActualWidth > 0 && ActualWidth < 290, t.Total, t.Synced, t.Rest(), give.Count, get.Count, add.Count, outside.Count, need, string.Join(",", workers.Select(w => w.Name + w.Count)), _c.PartsAttention, _c.PartsLooking, on, _c.CheckInsHere().Count, missing.Count, elsewhere, _c.PartsCut, t.TooNew, _c.PartsMode);
            if (sign == _partsHeadSign) return;
            _partsHeadSign = sign;
            if (all == null) { _partsHead.Content = null; return; }

            var st = new StackPanel { Margin = new Thickness(16, 12, 16, 10) };
            var line = new DockPanel();
            bool narrow = ActualWidth > 0 && ActualWidth < 290;
            if (workers.Count > 0 && !narrow)
            {
                var faces = new StackPanel { Orientation = Orientation.Horizontal };
                foreach (var w in workers.Take(4))
                {
                    var f = Face.Of(_c, w.Name, 22);
                    f.Margin = new Thickness(2, 0, 0, 0);
                    K.Tip(f, w.Name + " has " + Words.Plural(w.Count, "part") + " of it");
                    faces.Children.Add(f);
                }
                DockPanel.SetDock(faces, Dock.Right);
                line.Children.Add(faces);
            }
            bool done = t.Total > 0 && t.Synced == t.Total && _c.ListLive, stale = !_c.ListLive;
            var disc = stale ? Bits.Disc("unknown", "glyph", 24) : Bits.Disc(done ? "check" : t.Unknown > 0 && t.Synced + t.Unknown == t.Total ? "unknown" : "warn", done ? "ok" : t.Unknown > 0 && t.Synced + t.Unknown == t.Total ? "glyph" : "gold", 24);
            disc.Margin = new Thickness(0, 0, 9, 0);
            disc.VerticalAlignment = VerticalAlignment.Center;
            DockPanel.SetDock(disc, Dock.Left);
            line.Children.Add(disc);
            line.Children.Add(K.Text(stale ? "Not known now" : done ? "All " + t.Total + " synced" : t.Synced + " of " + t.Total + " synced", "ink", 15, bold: true));
            st.Children.Add(line);
            var bar = Bits.Bar((t.Synced, "ok"), (t.Older, "gold"), (t.Edited, "accent"), (t.NotInVault + t.Outside, "red"), (t.NotHere, "glyph"), (t.Unknown, "well2"));
            bar.Margin = new Thickness(0, 9, 0, 0);
            if (stale) bar.Opacity = 0.35;
            st.Children.Add(bar);
            if (!done)
            {
                var rest = K.Text(stale ? "Last known: " + t.Synced + " of " + t.Total + " synced." : _c.PartsLooking > 0 ? "Looking at " + _c.PartsLooking + " more." : t.Rest(), "ink2", Nx.Small, wrap: true);
                rest.Margin = new Thickness(0, 6, 0, 0);
                st.Children.Add(rest);
            }
            var keys = new List<UIElement>();
            if (give.Count > 0) keys.Add(K.Button("Check in " + give.Count + " of yours...", keys.Count == 0 ? "filled" : "btn", () => _c.AskCheckIn(give), "All of yours that changed, with one note", on));
            if (get.Count > 0) keys.Add(K.Button("Get " + get.Count + " newer", keys.Count == 0 ? "filled" : "btn", () => _ = _c.Get(get), null, on));
            if (missing.Count > 0) keys.Add(K.Button("Get " + missing.Count + " missing", keys.Count == 0 ? "filled" : "btn", () => _ = _c.Get(missing), "They are in the vault, and not on this computer", on));
            if (add.Count > 0) keys.Add(K.Button("Add " + add.Count, "btn", () => _ = _c.AddMany(add), "To the vault: " + string.Join(", ", add.Take(4).Select(VaultItem.FileName)) + (add.Count > 4 ? "..." : ""), on));
            var team = _c.CheckInsHere();
            if (team.Count > 0)
            {
                Button b = null;
                b = K.Button("Check-ins", "cmd", () => K.Pop(b, Team(team.Take(6)), 280), "The team's last check-ins of these parts");
                b.VerticalAlignment = VerticalAlignment.Center;
                b.Margin = new Thickness(8, 0, -4, 0);
                DockPanel.SetDock(b, Dock.Right);
                line.Children.Insert(0, b);
            }
            if (keys.Count > 0)
            {
                var k = K.Keys(keys.ToArray());
                k.Margin = new Thickness(0, 10, -6, -6);
                st.Children.Add(k);
            }
            void Say(string mark, string text)
            {
                var o = new DockPanel { Margin = new Thickness(0, 10, 0, 0) };
                var m = Draw.Mark(mark);
                m.VerticalAlignment = VerticalAlignment.Top;
                m.Margin = new Thickness(0, 2, 8, 0);
                DockPanel.SetDock(m, Dock.Left);
                o.Children.Add(m);
                o.Children.Add(K.Text(text, "ink", Nx.Small, wrap: true));
                st.Children.Add(o);
            }
            if (t.TooNew > 0) Say("loose", t.TooNew + " saved in a newer SolidWorks. This one is " + _c.SwYear() + " and cannot open " + (t.TooNew == 1 ? "it." : "them."));
            if (elsewhere) Say("warn", "This assembly looks for its parts in another folder. " + (missing.Count > 0 ? "Get the missing ones, then open " : "Open ") + "it from the Helios folder and save it there.");
            if (_c.PartsCut) Say("warn", "This assembly is so large that only the first " + t.Total + " parts were read.");
            if (_c.PartsMode != null) Say("warn", "Opened as " + _c.PartsMode + ", so SolidWorks has not loaded its parts.");
            if (outside.Count > 0) Say("loose", (outside.Count == 1 ? outside[0].Name + " is" : outside.Count + " parts are") + " outside the Helios folder. Teammates open this assembly with " + (outside.Count == 1 ? "it" : "them") + " missing.");

            var seg = new UniformGrid { Rows = 1 };
            foreach (var (att, text) in new[] { (false, "All " + t.Total), (true, "Attention " + need) })
            {
                var b = new RadioButton { Content = text, GroupName = "helios-attention", IsChecked = _c.PartsAttention == att };
                b.Res(StyleProperty, "seg");
                var o = att;
                b.Checked += (s, e) => Safe(() => { if (_c.PartsAttention != o) _c.SetAttention(o); });
                seg.Children.Add(b);
            }
            var well = new Border { CornerRadius = new CornerRadius(4), Padding = new Thickness(2), Child = seg, Margin = new Thickness(0, 12, 0, 0) };
            well.Res(Border.BackgroundProperty, "well");
            st.Children.Add(well);
            var g = new Grid();
            g.Children.Add(st);
            g.Children.Add(K.Hair(top: false));
            _partsHead.Content = g;
        }

        // -- checked out by you --------------------------------------------------

        private ContentControl _yoursHead;
        private string _yoursHeadSign;

        /// <summary>What of it waits, before the list says which.</summary>
        private void YoursHead(List<VaultItem> all)
        {
            if (_yoursHead == null) _yours.Head.Children.Add(_yoursHead = new ContentControl { Focusable = false });
            var changed = all?.Where(y => y.Dirty || y.Here == Here.Edited).OrderBy(y => y.Name).Select(y => y.Path).ToList();
            int unknown = all?.Count(y => y.Here == Here.Unknown && !y.Dirty) ?? 0;
            bool on = _c.CanAct;
            var sign = all == null || all.Count == 0 ? "" : all.Count + "|" + changed.Count + "|" + unknown + "|" + on + _c.ListLive;
            if (sign == _yoursHeadSign) return;
            _yoursHeadSign = sign;
            if (sign == "") { _yoursHead.Content = null; return; }
            var d = new DockPanel { Margin = new Thickness(16, 12, 16, 12) };
            bool none = changed.Count == 0 && unknown == 0;
            var disc = !_c.ListLive ? Bits.Disc("unknown", "glyph", 24) : Bits.Disc(none ? "check" : changed.Count > 0 ? "warn" : "unknown", none ? "ok" : changed.Count > 0 ? "gold" : "glyph", 24);
            disc.VerticalAlignment = VerticalAlignment.Center;
            disc.Margin = new Thickness(0, 0, 9, 0);
            DockPanel.SetDock(disc, Dock.Left);
            d.Children.Add(disc);
            if (changed.Count > 0)
            {
                var go = K.Button("Check in " + changed.Count + "...", "filled", () => _c.AskCheckIn(changed), "All that changed, with one note", on);
                go.Margin = new Thickness(10, 0, 0, 0);
                DockPanel.SetDock(go, Dock.Right);
                d.Children.Add(go);
            }
            var words = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            words.Children.Add(K.Text(!_c.ListLive ? "Not known now" : changed.Count > 0 ? changed.Count + " waiting" : unknown > 0 ? "Not known yet" : "Nothing waiting", "ink", 15, bold: true));
            words.Children.Add(K.Text(Words.Plural(all.Count, "file") + " checked out", "ink2", Nx.Small));
            d.Children.Add(words);
            var g = new Grid { Children = { d } };
            g.Children.Add(K.Hair(top: false));
            _yoursHead.Content = g;
        }

        private void DrawYours()
        {
            var away = Away();
            YoursHead(away == null ? _c.Yours : null);
            _yours.Fill(away == null ? Rows(_c.Yours, i => i.Folder) : null, _c.Link + "|" + (_c.Yours == null) + "|" + _c.YoursError, () =>
                Away()
                ?? (_c.YoursError != null ? Empty("This could not be read.", _c.YoursError, K.Button("Look again", "btn", () => _ = _c.Refresh()))
                : _c.Yours == null ? Empty(null, "Reading the vault.", null)
                : !_c.Live ? Empty("Not known now.", _c.NotNow, null)
                : Empty("You have nothing checked out.", "What you check out is listed here, in every vault.", null)));
        }

        // -- the vaults ----------------------------------------------------------

        private void BuildVaultHead()
        {
            _search = new TextBox { Tag = "soft", Padding = new Thickness(26, 0, 6, 0) };
            AutomationProperties.SetName(_search, "Search the vaults");
            _searchHint = K.Text("Search the vaults", "ink2");
            _searchHint.IsHitTestVisible = false;
            _searchHint.Margin = new Thickness(30, 0, 8, 0);
            var icon = Draw.Icon("search", 14, "ink2");
            icon.HorizontalAlignment = HorizontalAlignment.Left;
            icon.Margin = new Thickness(9, 0, 0, 0);
            icon.IsHitTestVisible = false;
            var field = new Grid { Margin = new Thickness(12, 8, 12, 4), Children = { _search, _searchHint, icon } };
            _search.TextChanged += (s, e) => Safe(() =>
            {
                _searchHint.Visibility = _search.Text.Length > 0 ? Visibility.Collapsed : Visibility.Visible;
                _searchWait.Stop();
                _searchWait.Start();
            });
            _search.KeyDown += (s, e) => Safe(() =>
            {
                if (e.Key == Key.Escape && _search.Text.Length > 0) { _search.Text = ""; e.Handled = true; }
                if (e.Key == Key.Enter) { _searchWait.Stop(); _ = _c.Search(_search.Text); e.Handled = true; }
                if (e.Key == Key.Down) { _vault.List.Focus(); e.Handled = true; }
            });
            _crumbs = new ContentControl { Focusable = false };
            var g = new Grid { Children = { new StackPanel { Children = { field, _crumbs } } } };
            g.Children.Add(K.Hair(top: false));
            _vault.Head.Children.Add(g);
        }

        private void DrawVault()
        {
            var away = Away();
            _vault.Head.Visibility = away == null ? Visibility.Visible : Visibility.Collapsed;
            // Opened a folder: what was searched for is over.
            if (_c.Query.Length == 0 && _search.Text.Length > 0 && !_searchWait.IsEnabled && !_search.IsKeyboardFocused) _search.Text = "";
            Crumbs();
            List<Row> rows = null;
            if (away == null)
            {
                if (_c.Query.Length > 0) rows = Rows(_c.Hits, i => i.Folder);
                else if (_c.Files != null) rows = (_c.Folders ?? new List<FolderItem>()).Select(f => new Row { Folder = f, Now = _c.Now }).Concat(Rows(_c.Files)).ToList();
            }
            _vault.Fill(rows, _c.Link + "|" + _c.Query + "|" + (rows == null) + "|" + _c.VaultError + _c.Dir, () =>
                Away()
                ?? (_c.VaultError != null ? Empty("This could not be read.", _c.VaultError, K.Button("Look again", "btn", () => _ = _c.Refresh()))
                : rows == null ? Empty(null, "Reading the vault.", null)
                : _c.Query.Length > 0 ? Empty("Nothing found.", "No file or folder has those words in its name.", null)
                : Empty(null, "This folder is empty.", null)));
        }

        private void Crumbs()
        {
            bool search = _c.Query.Length > 0;
            var sign = search ? "s" + _c.HitTotal + "|" + _c.Hits?.Count : "d" + _c.Dir;
            if (sign == _crumbSign) return;
            _crumbSign = sign;
            if (search)
            {
                var n = _c.Hits?.Count ?? 0;
                var t = K.Text(_c.Hits == null ? "Searching" : _c.HitTotal > n ? "The first " + n + " of " + Words.Plural(_c.HitTotal, "file") : Words.Plural(_c.HitTotal, "file"), "ink2", Nx.Small);
                t.Margin = new Thickness(16, 2, 16, 8);
                _crumbs.Content = t;
                return;
            }
            if (_c.Dir.Length == 0)
            {
                _crumbs.Content = new Border { Height = 4 };
                return;
            }
            var bits = _c.Dir.Split('/');
            var up = K.Tool("back", "Up", () => _ = _c.OpenDir(string.Join("/", bits.Take(bits.Length - 1))));
            var d = new DockPanel { Margin = new Thickness(10, 0, 12, 4) };
            d.Children.Add(up);
            // The end of the path is where you are; a long one loses its beginning.
            var path = new WrapPanel { VerticalAlignment = VerticalAlignment.Center };
            for (int i = 0; i < bits.Length; i++)
            {
                var dir = string.Join("/", bits.Take(i + 1));
                if (i > 0)
                {
                    var slash = K.Text("/", "ink2");
                    slash.Margin = new Thickness(1, 0, 1, 0);
                    path.Children.Add(slash);
                }
                if (i == bits.Length - 1) {
                    var last = K.Text(bits[i], "ink", Nx.Body, bold: true);
                    last.Margin = new Thickness(i == 0 ? 2 : 3, 0, 0, 0);
                    last.Height = 22;
                    last.Padding = new Thickness(0, 2, 0, 0);
                    path.Children.Add(last);
                }
                else
                {
                    var b = K.Button(bits[i], "cmd", () => _ = _c.OpenDir(dir));
                    b.FontWeight = FontWeights.Normal;
                    b.Margin = new Thickness(0);
                    b.Padding = new Thickness(3, 0, 3, 0);
                    b.Res(ForegroundProperty, "ink2");
                    path.Children.Add(b);
                }
            }
            d.Children.Add(path);
            _crumbs.Content = d;
        }
    }

    /// <summary>The open question: a note for a check-in, or what an undo loses.</summary>
    internal sealed class LinePanel : Border
    {
        public readonly Line For;
        private readonly TextBox _note;
        private readonly Button _first;

        public LinePanel(PaneController c, Line l)
        {
            For = l;
            Padding = new Thickness(12);
            CornerRadius = new CornerRadius(6);
            BorderThickness = new Thickness(1);
            Margin = new Thickness(0, 12, 0, 2);
            this.Res(BackgroundProperty, "insp");
            this.Res(BorderBrushProperty, "line2");

            var s = new StackPanel();
            string one = l.Paths.Count == 1 ? VaultItem.FileName(l.Paths[0]) : null;
            Button go;
            if (l.Kind == Line.Kinds.CheckIn)
            {
                s.Children.Add(K.Text(one != null ? "Check in" : "Check in " + Words.Plural(l.Paths.Count, "file"), "ink", Nx.Body, bold: true, wrap: true));
                var label = K.Text("What changed", "ink2", Nx.Small);
                label.Margin = new Thickness(0, 8, 0, 4);
                s.Children.Add(label);
                _note = new TextBox
                {
                    AcceptsReturn = true, TextWrapping = TextWrapping.Wrap, MinHeight = 56, MaxHeight = 140, Text = l.Note, MaxLength = 2000,
                    VerticalContentAlignment = VerticalAlignment.Top, Padding = new Thickness(5, 5, 5, 5), VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
                };
                AutomationProperties.SetName(_note, "What changed");
                _note.TextChanged += (a, e) => PaneView.Safe(() => l.Note = _note.Text);
                _note.PreviewKeyDown += (a, e) => PaneView.Safe(() =>
                {
                    if (e.Key == Key.Enter && (Keyboard.Modifiers & ModifierKeys.Control) != 0) { _ = c.CommitLine(); e.Handled = true; }
                });
                s.Children.Add(_note);
                var hint = K.Text(one != null ? "SolidWorks saves it first. Everybody gets this version." : "SolidWorks saves them first. All get the same note.", "ink2", Nx.Small, wrap: true);
                hint.Margin = new Thickness(0, 6, 0, 0);
                s.Children.Add(hint);
                go = K.Button("Check in", "filled", () => _ = c.CommitLine(), "Ctrl+Enter");
            }
            else
            {
                bool losing = l.Kind == Line.Kinds.UndoLosing;
                s.Children.Add(K.Text(losing ? "Delete your changes?" : "Undo the check-out?", "ink", Nx.Body, bold: true, wrap: true));
                var why = K.Text(l.Why, "ink", Nx.Body, wrap: true);
                why.Margin = new Thickness(0, 4, 0, 0);
                s.Children.Add(why);
                go = K.Button(losing ? "Delete my changes" : "Undo check-out", losing ? "danger" : "btn", () => _ = c.CommitLine());
            }
            var no = K.Button(l.Kind == Line.Kinds.UndoLosing ? "Keep them" : "Cancel", "btn", c.CancelLine);
            _first = l.Kind == Line.Kinds.UndoLosing ? no : go;
            var keys = K.Keys(go, no);
            keys.Margin = new Thickness(0, 12, -6, -6);
            s.Children.Add(keys);
            Child = s;
        }

        /// <summary>The keyboard goes to the note, or to the key that loses nothing.</summary>
        public void Begin() => Dispatcher.BeginInvoke(new Action(() => PaneView.Safe(() =>
        {
            if (_note == null) { _first.Focus(); return; }
            _note.Focus();
            _note.CaretIndex = _note.Text.Length;
        })), System.Windows.Threading.DispatcherPriority.Input);
    }
}

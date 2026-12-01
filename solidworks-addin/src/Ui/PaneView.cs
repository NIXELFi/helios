using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace HeliosVault.Ui
{
    /// <summary>
    /// The task pane. Draws what the controller knows and passes on what is pressed; it
    /// decides nothing. Four places: the file in front, the open assembly, what you have,
    /// and the vaults.
    /// </summary>
    internal sealed partial class PaneView : UserControl
    {
        private readonly PaneController _c;
        private readonly ThemeStore _theme;
        private bool? _dark;

        private readonly Dictionary<Tab, RadioButton> _tabs = new Dictionary<Tab, RadioButton>();
        private readonly ScrollViewer _file = new ScrollViewer { VerticalScrollBarVisibility = ScrollBarVisibility.Auto, Focusable = false };
        private readonly ListPane _parts, _yours, _vault;
        private readonly StackPanel _bottom = new StackPanel();
        private readonly ContentControl _lineSlot = new ContentControl { Focusable = false };
        private readonly ContentControl _fileLineSlot = new ContentControl { Focusable = false };
        private readonly ContentControl _foot = new ContentControl { Focusable = false };
        private readonly ContentControl _noteSlot = new ContentControl { Focusable = false };
        private LinePanel _line;
        private string _fileSign, _noteSign, _footSign;
        private bool _allVersions;
        private string _versionsOf;
        private TextBox _search;
        private TextBlock _searchHint;
        private readonly DispatcherTimer _searchWait = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(250) };
        private ContentControl _partsHead, _crumbs;
        private string _partsHeadSign, _crumbSign;

        public PaneView(PaneController c, ThemeStore theme)
        {
            _c = c;
            _theme = theme;
            FontFamily = Nx.Font;
            FontSize = Nx.Body;
            UseLayoutRounding = true;
            SnapsToDevicePixels = true;
            TextOptions.SetTextFormattingMode(this, TextFormattingMode.Display);
            // As in the app: tabular figures, so numbers in a column line up.
            System.Windows.Documents.Typography.SetNumeralAlignment(this, FontNumeralAlignment.Tabular);
            ApplyTheme();

            _parts = new ListPane(this, Tab.Parts);
            _yours = new ListPane(this, Tab.Yours);
            _vault = new ListPane(this, Tab.Vault);
            BuildVaultHead();
            _partsHead = new ContentControl { Focusable = false };
            _parts.Head.Children.Add(_partsHead);

            var root = new Grid();
            root.Res(Panel.BackgroundProperty, "content");
            root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            root.RowDefinitions.Add(new RowDefinition());
            root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            root.Children.Add(BuildTop());
            foreach (var e in new UIElement[] { _file, _parts, _yours, _vault })
            {
                Grid.SetRow(e, 1);
                root.Children.Add(e);
            }
            _bottom.Children.Add(_lineSlot);
            _bottom.Children.Add(_noteSlot);
            _bottom.Children.Add(_foot);
            Grid.SetRow(_bottom, 2);
            root.Children.Add(_bottom);
            Content = root;

            _searchWait.Tick += (s, e) => Safe(() =>
            {
                _searchWait.Stop();
                _ = _c.Search(_search.Text);
            });
            PreviewKeyDown += (s, e) => Safe(() =>
            {
                if (e.Key == Key.Escape && _c.Line != null) { _c.CancelLine(); e.Handled = true; }
                else if (e.Key == Key.F5) { _ = _c.Refresh(); e.Handled = true; }
            });
            _c.Changed += Refresh;
            Refresh();
        }

        public void Detach()
        {
            _c.Changed -= Refresh;
            _searchWait.Stop();
        }

        internal PaneController C => _c;

        internal static void Safe(Action a)
        {
            try { a(); } catch { /* an exception here would end SolidWorks */ }
        }

        // -- theme ---------------------------------------------------------------

        public void ApplyTheme()
        {
            bool dark = _c.Dark(_theme.Choice);
            if (_dark == dark) return;
            _dark = dark;
            Resources = Nx.Build(dark);
            this.Res(ForegroundProperty, "ink");
        }

        /// <summary>For a menu or a tooltip, which is a window of its own.</summary>
        internal ResourceDictionary Dressing() => Nx.Build(_dark == true);
        internal ResourceDictionary PickedDressing() => Nx.Picked(_dark == true);

        // -- the frame -----------------------------------------------------------

        private UIElement BuildTop()
        {
            var seg = new UniformGrid { Rows = 1 };
            foreach (var (tab, text, tip) in new[]
            {
                (Tab.File, "File", "The file in front"), (Tab.Parts, "Parts", "The parts of the open assembly"),
                (Tab.Yours, "Yours", "What you have checked out"), (Tab.Vault, "Vault", "Every file in the vaults"),
            })
            {
                var b = new RadioButton { Content = text, GroupName = "helios-pane", IsChecked = tab == Tab.File };
                b.Res(StyleProperty, "seg");
                K.Tip(b, tip);
                var t = tab;
                b.Checked += (s, e) => Safe(() => { if (_c.Tab != t) _ = _c.Go(t); });
                _tabs[tab] = b;
                seg.Children.Add(b);
            }
            var well = new Border { CornerRadius = new CornerRadius(4), Padding = new Thickness(2), Child = seg };
            well.Res(Border.BackgroundProperty, "well");

            Button more = null;
            more = K.Tool("dots", "More", () => K.Menu(more, new object[]
            {
                new MenuCmd("Match SolidWorks", () => SetTheme(ThemeChoice.Match), null, _theme.Choice == ThemeChoice.Match),
                new MenuCmd("Light", () => SetTheme(ThemeChoice.Light), null, _theme.Choice == ThemeChoice.Light),
                new MenuCmd("Dark", () => SetTheme(ThemeChoice.Dark), null, _theme.Choice == ThemeChoice.Dark),
                "-",
                _c.CanStartHelios ? new MenuCmd("Open Helios", () => _c.StartHelios()) : null,
                new MenuCmd("Look again", () => _ = _c.Refresh()),
            }, under: true));
            more.Margin = new Thickness(4, 0, 0, 0);

            var d = new DockPanel { Margin = new Thickness(8, 6, 4, 6) };
            DockPanel.SetDock(more, Dock.Right);
            d.Children.Add(more);
            d.Children.Add(well);
            var g = new Grid();
            g.Res(Panel.BackgroundProperty, "insp");
            g.Children.Add(d);
            g.Children.Add(K.Hair(top: false));
            return g;
        }

        private void SetTheme(ThemeChoice choice)
        {
            _theme.Choice = choice;
            ApplyTheme();
            Refresh();
        }

        // -- drawing -------------------------------------------------------------

        public void Refresh() => Safe(() =>
        {
            ApplyTheme();
            foreach (var kv in _tabs)
                if (kv.Value.IsChecked != (kv.Key == _c.Tab)) kv.Value.IsChecked = kv.Key == _c.Tab;
            Show(_file, Tab.File);
            Show(_parts, Tab.Parts);
            Show(_yours, Tab.Yours);
            Show(_vault, Tab.Vault);
            DrawLine();
            if (_c.Tab == Tab.File) DrawFile();
            else if (_c.Tab == Tab.Parts) DrawParts();
            else if (_c.Tab == Tab.Yours) DrawYours();
            else DrawVault();
            DrawNote();
            DrawFoot();
        });

        private void Show(UIElement e, Tab t) => e.Visibility = _c.Tab == t ? Visibility.Visible : Visibility.Collapsed;

        private void DrawLine()
        {
            var l = _c.Line;
            if (l == null)
            {
                _line = null;
                _lineSlot.Content = null;
                _fileLineSlot.Content = null;
                return;
            }
            if (_line == null || _line.For != l) _line = new LinePanel(_c, l);
            // Under the file it is about, when that is the one on show.
            bool inFile = _c.Tab == Tab.File && l.Paths.Count == 1 && _c.File != null && string.Equals(l.Paths[0], _c.File.Path, StringComparison.OrdinalIgnoreCase);
            var to = inFile ? _fileLineSlot : _lineSlot;
            if (to.Content == _line) return;
            _lineSlot.Content = null;
            _fileLineSlot.Content = null;
            _line.Margin = inFile ? new Thickness(0, 12, 0, 2) : new Thickness(12, 10, 12, 12);
            to.Content = _line;
            _line.Begin();
        }

        private void DrawNote()
        {
            var sign = _c.Busy + "|" + _c.CanStop + "|" + _c.Note?.Text + "|" + _c.Note?.Tone;
            if (sign == _noteSign) return;
            _noteSign = sign;
            _noteSlot.Content = null;
            string mark, text;
            UIElement act = null;
            if (_c.Busy != null)
            {
                mark = "ask";
                text = _c.Busy;
                if (_c.CanStop) act = K.Button("Stop", "cmd", _c.Stop);
            }
            else if (_c.Note != null)
            {
                mark = _c.Note.Tone == Tone.Bad ? "loose" : _c.Note.Tone == Tone.Good ? "check" : "";
                text = _c.Note.Text;
                act = K.Tool("x", "Close", _c.Dismiss);
            }
            else return;
            var d = new DockPanel { Margin = new Thickness(16, 6, 6, 6), LastChildFill = true };
            var m = Draw.Mark(mark);
            m.VerticalAlignment = VerticalAlignment.Top;
            m.Margin = new Thickness(0, 7, 8, 0);
            DockPanel.SetDock(m, Dock.Left);
            if (mark.Length > 0) d.Children.Add(m);
            if (act is FrameworkElement f)
            {
                f.VerticalAlignment = VerticalAlignment.Top;
                f.Margin = act is Button b && b.Content is string ? new Thickness(4, 3, 6, 0) : new Thickness(4, 0, 0, 0);
                DockPanel.SetDock(f, Dock.Right);
                d.Children.Add(f);
            }
            var t = K.Text(text, "ink", Nx.Body, wrap: true);
            t.Margin = new Thickness(0, 5, 0, 5);
            t.VerticalAlignment = VerticalAlignment.Top;
            AutomationProperties.SetLiveSetting(t, AutomationLiveSetting.Polite);
            // A long refusal scrolls: it never pushes the place above it away.
            d.Children.Add(new ScrollViewer { Content = t, MaxHeight = 200, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, Focusable = false });
            var g = new Grid();
            g.Res(Panel.BackgroundProperty, "insp");
            g.Children.Add(d);
            g.Children.Add(K.Hair(top: true));
            _noteSlot.Content = g;
        }

        private static BitmapSource _logo;
        private static BitmapSource Logo()
        {
            if (_logo != null) return _logo;
            using (var s = typeof(PaneView).Assembly.GetManifestResourceStream("HeliosVault.icon_32.png"))
            {
                if (s == null) return null;
                var b = new BitmapImage();
                b.BeginInit();
                b.CacheOption = BitmapCacheOption.OnLoad;
                b.StreamSource = s;
                b.EndInit();
                b.Freeze();
                return _logo = b;
            }
        }

        private void DrawFoot()
        {
            var sign = _c.Conn + "|" + _c.User;
            if (sign == _footSign) return;
            _footSign = sign;
            var d = new DockPanel { Margin = new Thickness(12, 0, 4, 0), Height = 30 };
            var img = new Image { Width = 16, Height = 16, Margin = new Thickness(0, 0, 8, 0), Source = Logo(), Opacity = _c.Conn == Conn.On ? 1 : .45 };
            RenderOptions.SetBitmapScalingMode(img, BitmapScalingMode.HighQuality);
            d.Children.Add(img);
            var again = K.Tool("refresh", "Look again (F5)", () => _ = _c.Refresh());
            DockPanel.SetDock(again, Dock.Right);
            d.Children.Add(again);
            d.Children.Add(K.Text(_c.Conn == Conn.On ? _c.User ?? "Signed in" : _c.Conn == Conn.SignedOut ? "Not signed in" : _c.Conn == Conn.Asking ? "Looking for Helios" : "Helios is not running", "ink2", Nx.Small));
            var g = new Grid();
            g.Res(Panel.BackgroundProperty, "insp");
            g.Children.Add(d);
            g.Children.Add(K.Hair(top: true));
            _foot.Content = g;
        }

        /// <summary>Why there is nothing to show at all, or null.</summary>
        internal UIElement Away()
        {
            if (_c.Conn == Conn.Off)
                return Empty("Helios is not running.", "Open it to see who has a file, and to check files out and in.", _c.CanStartHelios ? K.Button("Open Helios", "filled", () => _c.StartHelios()) : null);
            if (_c.Conn == Conn.SignedOut)
                return Empty("Nobody is signed in to Helios.", "Sign in there and this fills in by itself.", _c.CanStartHelios ? K.Button("Open Helios", "btn", () => _c.StartHelios()) : null);
            if (_c.Conn == Conn.Asking) return Empty(null, "Looking for Helios.", null);
            if (_c.VaultRoot == null) return Empty("No Helios folder is chosen.", "Choose one in Helios, in Vault settings.", _c.CanStartHelios ? K.Button("Open Helios", "btn", () => _c.StartHelios()) : null);
            return null;
        }

        internal static FrameworkElement Empty(string head, string text, UIElement act)
        {
            var s = new StackPanel { Margin = new Thickness(24, 32, 24, 24) };
            if (head != null)
            {
                var h = K.Text(head, "ink", Nx.Body, bold: true, wrap: true);
                h.TextAlignment = TextAlignment.Center;
                h.Margin = new Thickness(0, 0, 0, 4);
                s.Children.Add(h);
            }
            var t = K.Text(text, "ink2", Nx.Body, wrap: true);
            t.TextAlignment = TextAlignment.Center;
            s.Children.Add(t);
            if (act is FrameworkElement f)
            {
                f.HorizontalAlignment = HorizontalAlignment.Center;
                f.Margin = new Thickness(0, 12, 0, 0);
                s.Children.Add(f);
            }
            return s;
        }

        // -- the file in front ---------------------------------------------------

        private string FileSign()
        {
            var f = _c.File;
            var v = _c.Versions;
            return string.Join("|", _c.Conn, _c.Doc?.Path, _c.Doc?.Title, _c.Doc?.Virtual, _c.Asking, _c.Busy != null, _c.VaultRoot, _c.CanAdd, _c.InRoot,
                f?.Path, f?.Tracked, f?.Who, f?.Holder, f?.Since, f?.Here, f?.LocalVersion, f?.LatestNum, f?.Dirty, f?.Virtual, f == null ? "" : Words.Fact(f, _c.Latest, _c.Now),
                v == null ? -1 : v.Count, v == null || v.Count == 0 ? 0 : v[0].Num, v == null || v.Count == 0 ? "" : v[0].Author, _c.VersionsError, _allVersions, _c.Api,
                string.Join(",", _c.Unsaved.Select(u => u.Name + u.Who)), _c.CanStartHelios);
        }

        private void DrawFile()
        {
            if (_versionsOf != _c.Doc?.Path) { _versionsOf = _c.Doc?.Path; _allVersions = false; }
            var sign = FileSign();
            if (sign == _fileSign) return;
            _fileSign = sign;

            // The open question keeps what was typed in it and the keyboard.
            if (_fileLineSlot.Parent is Panel was) was.Children.Remove(_fileLineSlot);
            var body = new StackPanel();
            var away = Away();
            var doc = _c.Doc;
            var f = _c.File;
            if (away != null) body.Children.Add(away);
            else if (doc == null) body.Children.Add(Empty("No document is open.", "Open a part, an assembly or a drawing.", null));
            else if (doc.Path == null)
                body.Children.Add(Empty(doc.Title ?? "New document", "Save it in your Helios folder, then it can be added to the vault.", null));
            else
            {
                body.Children.Add(Head(doc, f));
                if (f != null && f.Tracked && !f.Virtual)
                {
                    var versions = VersionList(f);
                    if (versions != null) body.Children.Add(versions);
                    body.Children.Add(Details(f));
                }
            }
            if (away == null && _c.Unsaved.Count > 0) body.Children.Insert(Math.Min(1, body.Children.Count), UnsavedList());
            _file.Content = body;
        }

        private static Border Pad(UIElement child, double top = 14, double bottom = 10) => new Border { Child = child, Padding = new Thickness(16, top, 16, bottom) };

        private UIElement Head(DocInfo doc, VaultItem f)
        {
            var name = K.Name(VaultItem.FileName(doc.Path), Nx.Obj, bold: true, wrap: true);
            if (f != null && f.Virtual) name = K.Text(f.Name, "ink", Nx.Obj, bold: true, wrap: true);
            name.LineHeight = 21;
            UIElement fact;
            if (f == null) fact = Fact("ask", "Asking Helios", false);
            else
            {
                var mark = f.Virtual ? "" : Draw.MarkOf(f);
                var words = !f.Tracked && !f.Virtual && !_c.InRoot ? "Not in your Helios folder, so not in the vault." : Words.Fact(f, _c.Latest, _c.Now);
                fact = Fact(f.Tracked && f.Who == Who.Me && mark != "loose" && mark != "newer" ? "gold" : mark, words, f.Loose);
            }
            var s = K.Stack(4, name, fact);
            if (f != null && !f.Virtual)
            {
                var keys = FileKeys(f);
                if (keys != null) { ((FrameworkElement)keys).Margin = new Thickness(0, 12, -6, -6); s.Children.Add(keys); }
                var why = FileWhy(f);
                if (why != null)
                {
                    var w = K.Text(why, "ink2", Nx.Small, wrap: true);
                    w.Margin = new Thickness(0, 10, 0, 0);
                    s.Children.Add(w);
                }
                _fileLineSlot.Margin = new Thickness(0);
                s.Children.Add(_fileLineSlot);
            }
            return Pad(s);
        }

        private static UIElement Fact(string mark, string text, bool bad)
        {
            var d = new DockPanel();
            if (mark.Length > 0)
            {
                var m = Draw.Mark(mark);
                m.VerticalAlignment = VerticalAlignment.Top;
                m.Margin = new Thickness(0, 2, 7, 0);
                DockPanel.SetDock(m, Dock.Left);
                d.Children.Add(m);
            }
            d.Children.Add(K.Text(text, bad ? "red" : "ink2", Nx.Body, wrap: true));
            return d;
        }

        private UIElement FileKeys(VaultItem f)
        {
            bool on = _c.Busy == null;
            var keys = new List<UIElement>();
            Button more = null;
            if (!f.Tracked)
            {
                if (_c.CanAdd) keys.Add(K.Button("Add to the vault", "filled", () => _ = _c.Add(), null, on));
            }
            else if (f.Who == Who.Me)
            {
                bool edits = f.Dirty || f.Here == Here.Edited || f.Here == Here.Unknown;
                keys.Add(K.Button("Check in...", edits ? "filled" : "btn", () => _c.AskCheckIn(new[] { f.Path }), null, on));
                keys.Add(K.Button("Undo...", "btn", () => _c.AskUndo(f.Path), "Give it back without a new version", on));
            }
            else
            {
                bool older = f.Here == Here.Behind || f.Here == Here.NotHere;
                if (older || (f.Here == Here.Unknown && _c.Api < 2))
                    keys.Add(K.Button(f.LatestNum != null && older ? "Get v" + f.LatestNum : "Get newest", older ? "filled" : "btn", () => _ = _c.Get(new[] { f.Path }),
                        "Put the vault's newest version on this computer", on));
                if (f.Who == Who.Nobody)
                    keys.Insert(f.Here == Here.Unknown ? 0 : keys.Count, K.Button(f.Loose ? "Check out and keep edits" : "Check out", f.Here == Here.Current || f.Here == Here.Unknown ? "filled" : "btn", () => _ = _c.CheckOut(new[] { f.Path }),
                        older ? "Gets the newest version first" : null, on));
                if (f.Who == Who.Other && _c.Api >= 2)
                    keys.Add(K.Button("Ask in Helios", "btn", () => _ = _c.Show(f.Path), "Shows it in Helios, where you can write to " + Words.FirstName(f.Holder ?? "them")));
            }
            if (!f.Tracked && keys.Count == 0) return K.Keys(K.Button("Show in File Explorer", "btn", () => _c.Explorer(f.Path)));
            more = K.Tool("dots", "More for this file", () => K.Menu(more, RowMenu(f, inList: false), under: true));
            keys.Add(more);
            return K.Keys(keys.ToArray());
        }

        private string FileWhy(VaultItem f)
        {
            if (!f.Tracked || _c.Busy != null) return null;
            if (f.Loose) return "Check it out to keep the edits, if the newest version is what they were made from. To throw them away, use Helios.";
            if (f.Here == Here.Behind && f.Dirty) return "It has unsaved changes in SolidWorks. Nothing is put over them: close it without saving first.";
            if (f.Who == Who.Other && f.Dirty) return "You have unsaved changes that cannot be checked in while somebody else has it. Save a copy under another name to keep them.";
            if (f.Who == Who.Nobody && f.Dirty) return "It has unsaved changes. Check it out to be able to save them.";
            return null;
        }

        private UIElement Section(string title, UIElement body, UIElement act = null)
        {
            var head = new DockPanel { Margin = new Thickness(0, 0, 0, 6) };
            if (act is FrameworkElement f) { DockPanel.SetDock(f, Dock.Right); head.Children.Add(f); }
            head.Children.Add(K.Text(title, "ink", Nx.Body, bold: true));
            var s = new StackPanel();
            s.Children.Add(head);
            s.Children.Add(body);
            var g = new Grid { Children = { Pad(s, 10, 10) } };
            g.Children.Add(K.Hair(top: true));
            return g;
        }

        private UIElement UnsavedList()
        {
            var s = new StackPanel();
            foreach (var u in _c.Unsaved.Take(5))
                s.Children.Add(Pair(K.Name(u.Name), u.Who == Who.Other ? K.Text("With somebody else", "red", Nx.Small) : K.Text("Not checked out", "ink2", Nx.Small)));
            if (_c.Unsaved.Count > 5) s.Children.Add(K.Text("And " + (_c.Unsaved.Count - 5) + " more", "ink2", Nx.Small));
            var t = K.Text("SolidWorks changed these because they use a part you edited. Check them out to keep that, or close them without saving.", "ink2", Nx.Small, wrap: true);
            t.Margin = new Thickness(0, 6, 0, 0);
            s.Children.Add(t);
            return Section("Unsaved, not yours", s);
        }

        private static UIElement Pair(UIElement left, FrameworkElement right)
        {
            var d = new DockPanel { MinHeight = 24 };
            right.Margin = new Thickness(8, 0, 0, 0);
            DockPanel.SetDock(right, Dock.Right);
            d.Children.Add(right);
            d.Children.Add(left);
            return d;
        }

        private UIElement VersionList(VaultItem f)
        {
            if (_c.Versions == null)
                return _c.VersionsError == null ? null : Section("Versions", K.Text(_c.VersionsError, "ink2", Nx.Small, wrap: true));
            if (_c.Versions.Count == 0) return Section("Versions", K.Text("None yet. The first check-in makes v1.", "ink2", Nx.Small, wrap: true));
            const int few = 5;
            var s = new StackPanel();
            foreach (var v in _allVersions ? _c.Versions : _c.Versions.Take(few).ToList())
            {
                bool here = f.LocalVersion == v.Num && (f.Here == Here.Behind || f.Here == Here.Current);
                var g = new Grid { Margin = new Thickness(0, 3, 0, 3) };
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(38) });
                g.ColumnDefinitions.Add(new ColumnDefinition());
                var num = K.Text("v" + v.Num, "ink", Nx.Body, bold: here);
                num.VerticalAlignment = VerticalAlignment.Top;
                g.Children.Add(num);
                var who = string.Join(", ", new[] { v.Author, Words.Date(v.At, _c.Now) }.Where(x => !string.IsNullOrEmpty(x)));
                var body = new StackPanel();
                if (v.Note != null)
                {
                    var n = K.Text(v.Note, "ink", Nx.Body, wrap: true);
                    n.VerticalAlignment = VerticalAlignment.Top;
                    body.Children.Add(n);
                }
                // Without a note the line is the version's own, as large as its number.
                body.Children.Add(K.Text(who + (here && f.Here == Here.Behind ? ". On this computer" : "") + (v.Revision != null ? ". Revision " + v.Revision : ""), "ink2", v.Note != null ? Nx.Small : Nx.Body, wrap: true));
                Grid.SetColumn(body, 1);
                g.Children.Add(body);
                s.Children.Add(g);
            }
            UIElement act = null;
            if (_c.Versions.Count > few)
                act = K.Button(_allVersions ? "Fewer" : "All " + _c.Versions.Count, "cmd", () => { _allVersions = !_allVersions; Refresh(); });
            return Section("Versions", s, act);
        }

        private UIElement Details(VaultItem f)
        {
            var g = new Grid();
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(72) });
            g.ColumnDefinitions.Add(new ColumnDefinition());
            void Line(string k, string v)
            {
                if (string.IsNullOrEmpty(v)) return;
                g.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
                var a = K.Text(k, "ink2");
                var b = K.Text(v, "ink", Nx.Body, wrap: true);
                a.VerticalAlignment = b.VerticalAlignment = VerticalAlignment.Top;
                a.Margin = b.Margin = new Thickness(0, 0, 0, 5);
                Grid.SetRow(a, g.RowDefinitions.Count - 1);
                Grid.SetRow(b, g.RowDefinitions.Count - 1);
                Grid.SetColumn(b, 1);
                g.Children.Add(a);
                g.Children.Add(b);
            }
            Line("Folder", FolderOf(f.Path).Replace("/", "​/​").Replace("​/​", "/​"));
            Line("Size", Words.Size(_c.Latest?.Size));
            Line("Revision", _c.Latest?.Revision?.ToString());
            return g.Children.Count == 0 ? (UIElement)new Border() : Section("Details", g);
        }

        private string FolderOf(string path)
        {
            var p = (path ?? "").Replace('\\', '/');
            var root = (_c.VaultRoot ?? "").Replace('\\', '/').TrimEnd('/');
            if (root.Length > 0 && p.StartsWith(root + "/", StringComparison.OrdinalIgnoreCase)) p = p.Substring(root.Length + 1);
            int i = p.LastIndexOf('/');
            return i < 0 ? "" : p.Substring(0, i);
        }

        // -- menus ---------------------------------------------------------------

        internal IEnumerable<object> RowMenu(VaultItem i, bool inList)
        {
            string busy = _c.Busy != null ? "working" : null;
            if (inList && i.Virtual) { yield return new MenuCmd("Open", () => { }, "saved inside the assembly"); yield break; }
            if (inList) yield return new MenuCmd("Open in SolidWorks", () => _c.Open(i.Path), i.Here == Here.NotHere ? "not on this computer" : null);
            if (inList && _c.InsertWhy(i) == null) yield return new MenuCmd("Insert into the assembly", () => _c.Insert(i.Path));
            yield return "-";
            if (i.Tracked && inList)
            {
                if (i.Who == Who.Nobody) yield return new MenuCmd("Check out", () => _ = _c.CheckOut(new[] { i.Path }), busy);
                if (i.Who == Who.Me) yield return new MenuCmd("Check in...", () => _c.AskCheckIn(new[] { i.Path }), busy);
                if (i.Who == Who.Me) yield return new MenuCmd("Undo check-out...", () => _c.AskUndo(i.Path), busy);
            }
            if (i.Tracked && i.Who != Who.Me && (inList ? i.Here != Here.Current : i.Here == Here.Unknown))
                yield return new MenuCmd("Get newest", () => _ = _c.Get(new[] { i.Path }), busy);
            yield return "-";
            if (i.Tracked && _c.Api >= 2) yield return new MenuCmd("Show in Helios", () => _ = _c.Show(i.Path));
            yield return new MenuCmd("Show in File Explorer", () => _c.Explorer(i.Path), i.Here == Here.NotHere ? "not on this computer" : null);
            yield return new MenuCmd("Copy path", () => _c.Copy((i.Path ?? "").Replace('/', '\\')));
        }
    }

    /// <summary>Which look was chosen, per computer.</summary>
    internal abstract class ThemeStore
    {
        public abstract ThemeChoice Choice { get; set; }
    }
}

using System;
using System.Collections.Generic;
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
    /// decides nothing. Four places: the file in front (or, with none, a page to begin
    /// from), the open assembly, what you have, and the vaults. Always at the foot: whether
    /// Helios is there.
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
            // The picture gives way when there is little room.
            SizeChanged += (s, e) => Safe(() =>
            {
                TabWords();
                if (StageHeight(e.PreviousSize.Height) != StageHeight(e.NewSize.Height)) { _fileSign = null; Refresh(); }
            });
            _c.Changed += Refresh;
            Refresh();
        }

        public void Detach()
        {
            _c.Changed -= Refresh;
            _searchWait.Stop();
            // Nothing of it stays open, holds the mouse or the keyboard.
            Safe(K.CloseAll);
            Safe(() =>
            {
                if (IsKeyboardFocusWithin) Keyboard.ClearFocus();
                if (Mouse.Captured != null) Mouse.Capture(null);
            });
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
                var b = new RadioButton { Content = text, Tag = text, GroupName = "helios-pane", IsChecked = tab == Tab.File };
                AutomationProperties.SetName(b, text);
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

        /// <summary>Words while they fit, icons below that: never half a word.</summary>
        private void TabWords()
        {
            // With nothing open it is where one begins.
            var first = _c.Doc == null ? "Home" : "File";
            var f = _tabs[Tab.File];
            if (!Equals(f.Tag, first))
            {
                if (f.Content is string) f.Content = first;
                f.Tag = first;
                AutomationProperties.SetName(f, first);
                K.Tip(f, first == "Home" ? "Where to begin" : "The file in front");
            }
            bool words = ActualWidth >= 238 || ActualWidth <= 0;
            foreach (var kv in _tabs)
                if (words) { if (!(kv.Value.Content is string)) kv.Value.Content = kv.Value.Tag; }
                else if (kv.Value.Content is string)
                    kv.Value.Content = Draw.Icon(kv.Key == Tab.File ? "file" : kv.Key == Tab.Parts ? "assembly" : kv.Key == Tab.Yours ? "lock" : "vault");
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
            if (_c.Dragging) return;
            ApplyTheme();
            TabWords();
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
            _line.Margin = inFile ? new Thickness(12, 0, 12, 12) : new Thickness(12, 10, 12, 12);
            to.Content = _line;
            Motion.FadeIn(_line);
            _line.Begin();
        }

        private void DrawNote()
        {
            var sign = _c.Busy + "|" + _c.BusyMore + "|" + _c.CanStop + "|" + _c.Note?.Text + _c.Note?.ActText + "|" + _c.Note?.Tone;
            if (sign == _noteSign) return;
            _noteSign = sign;
            _noteSlot.Content = null;
            string mark, text;
            UIElement act = null;
            if (_c.Busy != null)
            {
                mark = "ask";
                text = _c.Busy + (_c.BusyMore != null ? ". " + _c.BusyMore : "");
                if (_c.CanStop) act = K.Button("Stop", "cmd", _c.Stop);
            }
            else if (_c.Note != null)
            {
                mark = _c.Note.Tone == Tone.Bad ? "loose" : _c.Note.Tone == Tone.Good ? "check" : "";
                text = _c.Note.Text;
                act = K.Tool("x", "Close", _c.Dismiss);
                if (_c.Note.Act != null)
                {
                    var n = _c.Note;
                    var go = K.Button(n.ActText, "cmd", () => n.Act());
                    var both = new StackPanel { Orientation = Orientation.Horizontal };
                    go.Margin = new Thickness(0, 3, 2, 0);
                    both.Children.Add(go);
                    both.Children.Add(act);
                    act = both;
                }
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
            Motion.FadeIn(g);
        }

        private static BitmapSource _logo;
        internal static BitmapSource Logo()
        {
            if (_logo != null) return _logo;
            using (var s = typeof(PaneView).Assembly.GetManifestResourceStream("HeliosVault.icon_96.png"))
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

        /// <summary>Whether Helios is there: a mark and words, never the colour alone.</summary>
        internal (string Mark, string Ink, string Text, string Sub) LinkWords()
        {
            var at = _c.Answered != null ? Words.Date(_c.Answered, _c.Now) : null;
            var auto = _c.File?.AutoSync == true ? "Auto sync on" : _c.File?.AutoSync == false ? "Auto sync off" : null;
            switch (_c.Link)
            {
                case Link.On:
                    var sync = _c.Sync != null && _c.Sync.Total > 0 ? "Syncing " + _c.Sync.Done + " of " + _c.Sync.Total : auto;
                    return ("check", "ok", "Connected to Helios", string.Join(". ", new[] { _c.User, sync }.Where(x => !string.IsNullOrEmpty(x))));
                case Link.NoServer: return ("warn", "gold", "No answer from the server", "Helios is running. Nothing here is live.");
                case Link.Old: return ("warn", "gold", "As of " + Words.Date(_c.AsOf, _c.Now), "Helios has not heard from the server since");
                case Link.Reconnecting: return ("warn", "gold", "Looking for Helios again", at != null ? "Last answer " + at : "");
                case Link.Starting: return ("ask", "glyph", "Helios is still starting", "This fills in by itself");
                case Link.NoFolder: return ("warn", "gold", "No Helios folder is chosen", "Choose one in Helios");
                case Link.NoWindow: return ("warn", "gold", "Helios's window is not answering", "Nothing here is live");
                case Link.SignInRanOut: return ("warn", "gold", "Your sign in ran out", "Sign in to Helios again");
                case Link.Stranger: return ("loose", "red", "Another Helios is answering", "Restart Helios");
                case Link.Stale: return ("warn", "gold", "Helios is not answering", at != null ? "Last answer " + at : "No answer yet");
                case Link.SignedOut: return ("warn", "gold", "Not signed in to Helios", "Sign in there to use the vault");
                case Link.Off: return ("loose", "red", "Helios is not running", at != null ? "Last answer " + at : "Nothing here is live");
                default: return ("ask", "glyph", "Looking for Helios", "");
            }
        }

        private void DrawFoot()
        {
            var (mark, ink, text, sub) = LinkWords();
            var sign = mark + text + sub;
            if (sign == _footSign) return;
            _footSign = sign;
            var d = new DockPanel { Margin = new Thickness(12, 6, 4, 6), MinHeight = 32 };
            var disc = mark == "ask" ? Draw.Mark("ask") : Bits.Disc(mark, ink, 20);
            disc.VerticalAlignment = VerticalAlignment.Center;
            disc.Margin = new Thickness(0, 0, 9, 0);
            DockPanel.SetDock(disc, Dock.Left);
            d.Children.Add(disc);
            var again = K.Tool("refresh", "Look again (F5)", () => _ = _c.Refresh());
            DockPanel.SetDock(again, Dock.Right);
            d.Children.Add(again);
            if (_c.Link == Link.Off && _c.CanStartHelios)
            {
                var start = K.Button("Open", "btn", () => _c.StartHelios(), "Open Helios");
                start.Margin = new Thickness(6, 0, 4, 0);
                DockPanel.SetDock(start, Dock.Right);
                d.Children.Add(start);
            }
            var s = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            s.Children.Add(K.Text(text, "ink", Nx.Small, bold: true));
            if (sub.Length > 0) s.Children.Add(K.Text(sub, "ink2", 11));
            d.Children.Add(s);
            AutomationProperties.SetName(d, text + ". " + sub);
            AutomationProperties.SetLiveSetting(d, AutomationLiveSetting.Polite);
            var g = new Grid();
            g.Res(Panel.BackgroundProperty, "insp");
            g.Children.Add(d);
            g.Children.Add(K.Hair(top: true));
            _foot.Content = g;
        }

        /// <summary>Why there is nothing to show at all, or null.</summary>
        internal UIElement Away()
        {
            Button Helios(string style) => _c.CanStartHelios ? K.Button("Open Helios", style, () => _c.StartHelios()) : null;
            if (_c.Link == Link.Stranger) return Whole("loose", "red", "Another Helios is answering", "It, or another program, has taken Helios's place, and does not know this pane. Quit every Helios from the tray and open it again.", null);
            if (_c.Conn == Conn.Off)
                return Whole("loose", "red", "Helios is not running", "Open it to see whether files are synced, who has them, and to check them out and in. SolidWorks works without it.", Helios("filled"));
            if (_c.Conn == Conn.SignedOut) return Whole("warn", "gold", "Nobody is signed in to Helios", "Sign in there, and this fills in by itself.", Helios("filled"));
            if (_c.Conn == Conn.Asking) return Whole("ask", "glyph", "Looking for Helios", "This takes a moment after SolidWorks starts.", null);
            if (_c.Link == Link.Starting) return Whole("ask", "glyph", "Helios is still starting", "It reads the vaults first. This fills in by itself.", null);
            if (_c.NoFolder) return Whole("warn", "gold", "No Helios folder is chosen", "Choose one in Helios, in Vault settings. Files are synced into it.", Helios("filled"));
            return null;
        }

        /// <summary>One thing to say, in the middle of all the room there is.</summary>
        internal FrameworkElement Whole(string mark, string ink, string head, string text, UIElement act)
        {
            var s = new StackPanel { Margin = new Thickness(28, 24, 28, 40), VerticalAlignment = VerticalAlignment.Center };
            var disc = Bits.Disc(mark, ink, 56);
            disc.HorizontalAlignment = HorizontalAlignment.Center;
            disc.Margin = new Thickness(0, 0, 0, 16);
            s.Children.Add(disc);
            var h = K.Text(head, "ink", 17, bold: true, wrap: true);
            h.TextAlignment = TextAlignment.Center;
            h.LineHeight = 22;
            s.Children.Add(h);
            var t = K.Text(text, "ink2", Nx.Body, wrap: true);
            t.TextAlignment = TextAlignment.Center;
            t.Margin = new Thickness(0, 6, 0, 0);
            s.Children.Add(t);
            if (act is FrameworkElement f)
            {
                f.HorizontalAlignment = HorizontalAlignment.Center;
                f.Margin = new Thickness(0, 18, 0, 0);
                s.Children.Add(f);
            }
            return s;
        }

        internal static FrameworkElement Empty(string head, string text, UIElement act)
        {
            var s = new StackPanel { Margin = new Thickness(28, 24, 28, 40), VerticalAlignment = VerticalAlignment.Center };
            if (head != null)
            {
                var h = K.Text(head, "ink", 15, bold: true, wrap: true);
                h.TextAlignment = TextAlignment.Center;
                h.Margin = new Thickness(0, 0, 0, 5);
                s.Children.Add(h);
            }
            var t = K.Text(text, "ink2", Nx.Body, wrap: true);
            t.TextAlignment = TextAlignment.Center;
            s.Children.Add(t);
            if (act is FrameworkElement f)
            {
                f.HorizontalAlignment = HorizontalAlignment.Center;
                f.Margin = new Thickness(0, 14, 0, 0);
                s.Children.Add(f);
            }
            return s;
        }

        // -- menus ---------------------------------------------------------------

        internal IEnumerable<object> RowMenu(VaultItem i, bool inList)
        {
            string busy = _c.Busy != null ? "working" : _c.NotNow?.TrimEnd('.');
            if (inList && i.Virtual) { yield return new MenuCmd("Open", () => { }, "saved inside the assembly"); yield break; }
            if (inList && i.Lost)
            {
                yield return new MenuCmd("Open in SolidWorks", () => { }, i.Match == Match.Many ? "more than one has this name" : "not found");
                yield return new MenuCmd("Copy where it is looked for", () => _c.Copy(i.Stored ?? i.Path));
                yield break;
            }
            if (inList) yield return new MenuCmd("Open in SolidWorks", () => _c.Open(i.Path), i.Here == Here.NotHere ? "not on this computer" : i.TooNew ? "saved in " + i.SavedIn : null);
            if (inList && _c.InsertWhy(i) == null) yield return new MenuCmd("Insert into the assembly", () => _c.Insert(i.Path));
            yield return "-";
            if (i.Tracked && inList && i.Sure)
            {
                if (i.Who == Who.Nobody) yield return new MenuCmd("Check out", () => _ = _c.CheckOut(new[] { i.Path }), busy);
                if (i.Who == Who.Me) yield return new MenuCmd("Check in...", () => _c.AskCheckIn(new[] { i.Path }), busy);
                if (i.Who == Who.Me) yield return new MenuCmd("Undo check-out...", () => _c.AskUndo(i.Path), busy);
            }
            if (i.Tracked && i.Who != Who.Me && (inList ? i.Here != Here.Current : i.Here == Here.Unknown))
                yield return new MenuCmd("Get newest", () => _ = _c.Get(new[] { i.Path }), busy);
            if (inList && !i.Tracked && !i.Unread && i.Match == Match.Exact && i.Load == Load.Loaded && _c.IsInRoot(i)) yield return new MenuCmd("Add to the vault", () => _ = _c.AddMany(new[] { i.Path }), busy);
            if (i.Tracked && i.Who == Who.Other)
                yield return _c.IsWatched(i.Path) ? new MenuCmd("Stop waiting for it", () => _c.Watch(i.Path, false), null, true) : new MenuCmd("Tell me when it is free", () => _c.Watch(i.Path, true));
            yield return "-";
            if (!inList && !i.Virtual)
                foreach (var e in _c.Exports())
                {
                    var kind = e;
                    yield return new MenuCmd("Export " + e.Name + "...", () => _c.Export(kind), _c.Busy != null ? "working" : null);
                }
            yield return "-";
            if (i.Tracked && _c.Api >= 2) yield return new MenuCmd("Show in Helios", () => _ = _c.Show(i.Path), _c.Conn == Conn.On ? null : _c.NotNow?.TrimEnd('.'));
            yield return new MenuCmd("Show in File Explorer", () => _c.Explorer(i.Path), i.Here == Here.NotHere ? "not on this computer" : null);
            if (i.Tracked) yield return new MenuCmd("Copy where it is", () => _c.CopyPlace(i.Path));
            yield return new MenuCmd("Copy full path", () => _c.Copy((i.Path ?? "").Replace('/', '\\')));
        }
    }

    /// <summary>Which look was chosen, per computer.</summary>
    internal abstract class ThemeStore
    {
        public abstract ThemeChoice Choice { get; set; }
    }
}

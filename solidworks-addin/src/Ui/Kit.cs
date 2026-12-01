using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Shapes;

namespace HeliosVault.Ui
{
    /// <summary>The marks of next/kit/Marks.tsx, 14 px, and Tabler's icons, 24 px boxes drawn at 16.</summary>
    internal static class Draw
    {
        private static readonly Dictionary<string, Geometry> Cache = new Dictionary<string, Geometry>();

        private static Geometry G(string data)
        {
            if (!Cache.TryGetValue(data, out var g))
            {
                g = Geometry.Parse(data);
                g.Freeze();
                Cache[data] = g;
            }
            return g;
        }

        private static Path Stroke(string data, string ink, double width, bool dash = false)
        {
            var p = new Path
            {
                Data = G(data), StrokeThickness = width, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round, StrokeLineJoin = PenLineJoin.Round,
            };
            if (dash) { p.StrokeDashArray = new DoubleCollection { 1.5, 1.4 }; p.StrokeStartLineCap = p.StrokeEndLineCap = p.StrokeDashCap = PenLineCap.Flat; }
            return p.Res(Shape.StrokeProperty, ink);
        }

        private static Path Fill(string data, string ink) => new Path { Data = G(data) }.Res(Shape.FillProperty, ink);

        private const string Circle56 = "M7,1.4 A5.6,5.6 0 1 1 6.99,1.4 Z";

        /// <summary>Each state has a shape of its own: the colour alone is never the message.</summary>
        public static FrameworkElement Mark(string name, string over = null)
        {
            // `over`: on a disc of its own colour, everything is drawn in one ink.
            string In(string ink) => over ?? ink;
            var c = new Canvas { Width = 14, Height = 14, VerticalAlignment = VerticalAlignment.Center };
            void Add(UIElement e) => c.Children.Add(e);
            switch (name)
            {
                case "cloud":
                    Add(Stroke("M4.2,11.2 H10.1 A2.4,2.4 0 0 0 10.4,6.4 A3.6,3.6 0 0 0 3.5,5.8 A2.8,2.8 0 0 0 4.2,11.2 Z", In("glyph"), 1.3));
                    break;
                case "cloudOff":
                    Add(Stroke("M4.6,3.6 A3.6,3.6 0 0 1 10.4,6.4 A2.4,2.4 0 0 1 11.4,10.7 M9.4,11.2 H4.2 A2.8,2.8 0 0 1 3.4,5.7", In("glyph"), 1.3));
                    Add(Stroke("M1.8,1.8 L12.2,12.2", In("glyph"), 1.4));
                    break;
                case "warn" when over != null:
                    Add(Stroke("M7,1.6 V8.2", over, 2));
                    Add(Fill("M7,10.4 A1.2,1.2 0 1 1 6.99,10.4 Z", over));
                    break;
                case "newer" when over != null:
                    Add(Stroke("M7,2 V11.4 M3,7.6 L7,11.6 L11,7.6", over, 2));
                    break;
                case "warn":
                    Add(Stroke("M7,1.4 A5.6,5.6 0 1 1 6.99,1.4 Z", In("warn"), 1.5));
                    Add(Stroke("M7,4.2 V7.4", In("warn"), 1.6));
                    Add(Fill("M7,9 A0.9,0.9 0 1 1 6.99,9 Z", In("warn")));
                    break;
                case "dash":
                    Add(Stroke("M4,7 H10", In("glyph"), 1.8));
                    break;
                case "unknown":
                    Add(Stroke("M4.7,5 A2.3,2.3 0 1 1 7.9,7.1 C7.2,7.5 7,7.9 7,8.7", In("ink"), 1.6));
                    Add(Fill("M7,10.4 A0.95,0.95 0 1 1 6.99,10.4 Z", In("ink")));
                    break;
                case "inside":
                    Add(Stroke("M2.2,4.4 L7,1.8 L11.8,4.4 V9.6 L7,12.2 L2.2,9.6 Z M4.8,7 H9.2 M7,4.8 V9.2", In("ink"), 1.3));
                    break;
                case "newer":
                    Add(Stroke(Circle56, In("ink"), 1.5));
                    Add(Stroke("M7,3.9 V9.6 M4.7,7.4 L7,9.8 L9.3,7.4", In("ink"), 1.5));
                    break;
                case "loose" when over != null:
                    Add(Stroke("M7,1.6 V8.2", over, 2));
                    Add(Fill("M7,10.4 A1.2,1.2 0 1 1 6.99,10.4 Z", over));
                    break;
                case "loose":
                    Add(Fill("M7,0.9 L13.3,12.3 A0.7,0.7 0 0 1 12.7,13.3 H1.3 A0.7,0.7 0 0 1 0.7,12.3 Z", In("red")));
                    Add(Stroke("M7,5 V8.6", over != null ? "content" : "mkcut", 1.6));
                    Add(Fill("M7,9.95 A0.95,0.95 0 1 1 6.99,9.95 Z", "mkcut"));
                    break;
                case "gold":
                    var disc = new Ellipse { Width = 14, Height = 14, StrokeThickness = 1 };
                    disc.Res(Shape.FillProperty, "gold").Res(Shape.StrokeProperty, "goldEdge");
                    Add(disc);
                    Add(Fill("M5.2,6.3 H8.8 A0.9,0.9 0 0 1 9.7,7.2 V9.4 A0.9,0.9 0 0 1 8.8,10.3 H5.2 A0.9,0.9 0 0 1 4.3,9.4 V7.2 A0.9,0.9 0 0 1 5.2,6.3 Z", "goldInk"));
                    Add(Stroke("M5.3,6.4 V5.2 A1.7,1.7 0 0 1 8.7,5.2 V6.4", "goldInk", 1.2));
                    break;
                case "pencil":
                    Add(Stroke("M2.2,11.8 L2.8,9.1 L9.3,2.6 A1.2,1.2 0 0 1 11,2.6 L11.4,3 A1.2,1.2 0 0 1 11.4,4.7 L4.9,11.2 Z", In("ink"), 1.35));
                    Add(Stroke("M8,3.9 L10.1,6", In("ink"), 1.2));
                    break;
                case "unsaved":
                    Add(Stroke("M3,9.6 L3.5,7.4 L8.7,2.2 A1.1,1.1 0 0 1 10.2,2.2 L10.5,2.5 A1.1,1.1 0 0 1 10.5,4 L5.3,9.2 Z", In("ink"), 1.3));
                    Add(Stroke("M1.2,12.7 H12.8", In("ink"), 1.4, dash: true));
                    break;
                case "draft":
                    Add(Stroke(Circle56, In("glyph"), 1.5, dash: true));
                    break;
                case "blocked":
                    Add(Stroke("M4.6,7 V3.4 A0.8,0.8 0 0 1 6.2,3.4 V6.6 M6.2,6.6 V2.4 A0.8,0.8 0 0 1 7.8,2.4 V6.6 M7.8,6.6 V3.2 A0.8,0.8 0 0 1 9.4,3.2 V8.4 C9.4,11.2 8,12.8 5.7,12.8 C3.8,12.8 2.9,11.8 2.1,10.2 L1.5,7.9 A0.8,0.8 0 0 1 2.8,7 L4.6,8.9", In("ink"), 1.25));
                    break;
                case "check":
                    Add(Stroke("M2.5,7.4 L5.5,10.4 L11.5,3.8", In("ok"), 1.8));
                    break;
                case "ask":
                    Add(Stroke("M7,1.6 A5.4,5.4 0 1 1 6.99,1.6 Z", "line2", 1.8));
                    var arc = new Canvas { Width = 14, Height = 14, RenderTransformOrigin = new Point(.5, .5) };
                    arc.Children.Add(Stroke("M7,1.6 A5.4,5.4 0 0 1 12.4,7", In("ink"), 1.8));
                    var turn = new RotateTransform();
                    arc.RenderTransform = turn;
                    arc.Loaded += (s, e) =>
                    {
                        if (SystemParameters.ClientAreaAnimation)
                            turn.BeginAnimation(RotateTransform.AngleProperty, new DoubleAnimation(0, 360, TimeSpan.FromSeconds(.9)) { RepeatBehavior = RepeatBehavior.Forever });
                    };
                    arc.Unloaded += (s, e) => turn.BeginAnimation(RotateTransform.AngleProperty, null);
                    Add(arc);
                    break;
                default:
                    break; // nothing special: no mark
            }
            return c;
        }

        private static readonly Dictionary<string, string> Icons = new Dictionary<string, string>
        {
            { "dots", "M4,12 A1,1 0 1 0 6,12 A1,1 0 1 0 4,12 M11,12 A1,1 0 1 0 13,12 A1,1 0 1 0 11,12 M18,12 A1,1 0 1 0 20,12 A1,1 0 1 0 18,12" },
            { "refresh", "M20,11 A8.1,8.1 0 0 0 4.5,9 M4,5 V9 H8 M4,13 A8.1,8.1 0 0 0 19.5,15 M20,19 V15 H16" },
            { "search", "M3,10 A7,7 0 1 0 17,10 A7,7 0 1 0 3,10 M21,21 L15,15" },
            { "folder", "M5,4 H9 L12,7 H19 A2,2 0 0 1 21,9 V17 A2,2 0 0 1 19,19 H5 A2,2 0 0 1 3,17 V6 A2,2 0 0 1 5,4" },
            { "back", "M15,6 L9,12 L15,18" },
            { "lock", "M5,13 A2,2 0 0 1 7,11 H17 A2,2 0 0 1 19,13 V19 A2,2 0 0 1 17,21 H7 A2,2 0 0 1 5,19 Z M8,11 V7 A4,4 0 0 1 16,7 V11" },
            { "vault", "M4,6 A8,3 0 1 0 20,6 A8,3 0 1 0 4,6 M4,6 V12 A8,3 0 0 0 20,12 V6 M4,12 V18 A8,3 0 0 0 20,18 V12" },
            { "x", "M18,6 L6,18 M6,6 L18,18" },
            { "part", "M21,16.008 V7.99 A1.98,1.98 0 0 0 20,6.273 L13,2.265 A2.016,2.016 0 0 0 11,2.265 L4,6.273 C3.381,6.628 3,7.283 3,7.991 V16.009 C3,16.718 3.381,17.372 4,17.726 L11,21.734 A2.016,2.016 0 0 0 13,21.734 L20,17.726 C20.619,17.371 21,16.716 21,16.008 M12,22 V12 M12,12 L20.73,6.96 M3.27,6.96 L12,12" },
            { "assembly", "M19.875,6.27 A2.225,2.225 0 0 1 21,8.218 V15.502 C21,16.311 20.557,17.056 19.845,17.448 L13.095,21.67 A2.27,2.27 0 0 1 10.907,21.67 L4.157,17.448 A2.225,2.225 0 0 1 3,15.502 V8.217 C3,7.408 3.443,6.664 4.155,6.272 L10.905,2.273 A2.33,2.33 0 0 1 13.125,2.273 L19.875,6.273 Z M15.5,9.422 C15.812,9.6 16.003,9.934 16,10.294 V13.578 C16,13.943 15.79,14.28 15.452,14.457 L12.452,16.257 A1,1 0 0 1 11.457,16.257 L8.452,14.457 C8.115,14.28 7.905,13.943 7.905,13.578 V10.294 C7.905,9.929 8.115,9.592 8.452,9.415 L11.452,7.715 A1,1 0 0 1 12.452,7.715 Z" },
            { "drawing", "M14,3 V7 A1,1 0 0 0 15,8 H19 M17,21 H7 A2,2 0 0 1 5,19 V5 A2,2 0 0 1 7,3 H14 L19,8 V19 A2,2 0 0 1 17,21 M8.5,16.5 L11,12 L13.5,15 L15.5,12.5" },
            { "file", "M14,3 V7 A1,1 0 0 0 15,8 H19 M17,21 H7 A2,2 0 0 1 5,19 V5 A2,2 0 0 1 7,3 H14 L19,8 V19 A2,2 0 0 1 17,21" },
        };

        public static FrameworkElement Icon(string name, double size = 16, string ink = null)
        {
            var p = new Path
            {
                Data = G(Icons.TryGetValue(name, out var d) ? d : Icons["file"]), StrokeThickness = 1.75, StrokeLineJoin = PenLineJoin.Round,
                StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round,
            };
            if (ink != null) p.SetResourceReference(Shape.StrokeProperty, ink);
            else p.SetBinding(Shape.StrokeProperty, new System.Windows.Data.Binding("(TextElement.Foreground)") { RelativeSource = new System.Windows.Data.RelativeSource(System.Windows.Data.RelativeSourceMode.Self) });
            var c = new Canvas { Width = 24, Height = 24 };
            c.Children.Add(p);
            return new Viewbox { Width = size, Height = size, Child = c, VerticalAlignment = VerticalAlignment.Center };
        }

        public static string KindOf(string name)
        {
            var n = (name ?? "").ToLowerInvariant();
            return n.EndsWith(".sldprt") ? "part" : n.EndsWith(".sldasm") ? "assembly" : n.EndsWith(".slddrw") ? "drawing" : "file";
        }

        /// <summary>The mark of a file, by the order of danger. Empty when there is nothing to say.</summary>
        public static string MarkOf(VaultItem i)
        {
            if (i.Virtual) return "";
            if (i.Unread) return "unknown";
            if (i.ShowsOlder) return "warn";
            if (i.Match == Match.None) return "cloudOff";
            if (i.TooNew) return "warn";
            if (i.Match == Match.Many || i.Match == Match.Name) return "unknown";
            if (!i.Tracked && i.Load != Load.Loaded) return "dash";
            if (!i.Tracked) return i.Outside ? "cloudOff" : "draft";
            if (i.Loose) return "loose";
            if (i.Here == Here.Behind) return "newer";
            if (i.Who == Who.Me) return i.Dirty ? "unsaved" : i.Here == Here.Edited ? "pencil" : "gold";
            if (i.Dirty) return "unsaved";
            if (i.Who == Who.Other) return "blocked";
            if (i.LeftOut && i.Here != Here.Current) return "cloudOff";
            // A check stands only for what is proven.
            if (i.Here == Here.NotHere) return "cloud";
            if (i.Match == Match.Place || i.Load == Load.Suppressed) return "dash";
            return i.Synced ? "check" : "";
        }
    }

    internal static class K
    {
        public static TextBlock Text(string text, string ink = "ink", double size = Nx.Body, bool bold = false, bool wrap = false)
        {
            var t = new TextBlock
            {
                Text = text, FontSize = size, FontWeight = bold ? FontWeights.SemiBold : FontWeights.Normal,
                TextWrapping = wrap ? TextWrapping.Wrap : TextWrapping.NoWrap,
                TextTrimming = wrap ? TextTrimming.None : TextTrimming.CharacterEllipsis,
                VerticalAlignment = VerticalAlignment.Center,
            };
            if (wrap) t.LineHeight = Math.Round(size * 1.4);
            return t.Res(TextBlock.ForegroundProperty, ink);
        }

        /// <summary>A name with its ending quieter, as the new look writes them.</summary>
        public static TextBlock Name(string name, double size = Nx.Body, bool bold = false, bool wrap = false, string extInk = "ink2")
        {
            var t = Text(null, "ink", size, bold, wrap);
            int dot = name.LastIndexOf('.');
            bool ext = dot > 0 && name.Length - dot <= 8;
            // May break after a joint, as people write part numbers: never inside the ending.
            var stem = ext ? name.Substring(0, dot) : name;
            if (wrap) stem = stem.Replace("_", "_​").Replace("-", "-​");
            t.Inlines.Add(new System.Windows.Documents.Run(stem));
            if (ext)
            {
                var run = new System.Windows.Documents.Run(name.Substring(dot).ToLowerInvariant()) { FontWeight = FontWeights.Normal };
                run.SetResourceReference(System.Windows.Documents.TextElement.ForegroundProperty, extInk);
                t.Inlines.Add(run);
            }
            return t;
        }

        public static Button Button(string text, string style, Action click, string tip = null, bool on = true)
        {
            var b = new Button { Content = text, IsEnabled = on };
            b.Res(FrameworkElement.StyleProperty, style);
            b.Click += (s, e) => { try { click(); } catch { /* never out into SolidWorks */ } };
            if (tip != null) Tip(b, tip);
            return b;
        }

        public static Button Tool(string icon, string label, Action click)
        {
            var b = Button(null, "tool", click, label);
            b.Content = Draw.Icon(icon);
            AutomationProperties.SetName(b, label);
            return b;
        }

        public static void Tip(FrameworkElement e, string text)
        {
            var t = new ToolTip { Content = new TextBlock { Text = text, TextWrapping = TextWrapping.Wrap } };
            e.ToolTip = t;
            ToolTipService.SetShowOnDisabled(e, true);
            // A tooltip lives outside the pane, so it has to be told what it looks like.
            e.ToolTipOpening += (s, a) => PaneView.Safe(() => Dress(t, e));
        }

        /// <summary>Give something in a window of its own the pane's colours and styles.</summary>
        public static void Dress(FrameworkElement popup, FrameworkElement from)
        {
            var root = from;
            DependencyObject at = from;
            while (at != null)
            {
                if (at is PaneView v) { root = v; break; }
                at = VisualTreeHelper.GetParent(at) ?? LogicalTreeHelper.GetParent(at);
            }
            if (root is PaneView pane) popup.Resources = pane.Dressing();
        }

        public static void Menu(FrameworkElement at, IEnumerable<object> items, bool under)
        {
            var m = new ContextMenu { PlacementTarget = at, Placement = under ? PlacementMode.Bottom : PlacementMode.MousePoint };
            Dress(m, at);
            foreach (var i in items)
            {
                if (i == null) continue;
                if (i is string) { if (m.Items.Count > 0 && !(m.Items[m.Items.Count - 1] is Separator)) m.Items.Add(new Separator()); continue; }
                var c = (MenuCmd)i;
                var mi = new MenuItem { Header = c.Why == null ? (object)c.Text : c.Text + "  (" + c.Why + ")", IsEnabled = c.Why == null, IsChecked = c.On };
                mi.Click += (s, e) => { try { c.Do(); } catch { /* never out into SolidWorks */ } };
                m.Items.Add(mi);
            }
            if (m.Items.Count > 0 && m.Items[m.Items.Count - 1] is Separator) m.Items.RemoveAt(m.Items.Count - 1);
            CloseAll();
            _menu = m;
            m.IsOpen = true;
        }

        private static ContextMenu _menu;
        private static Popup _pop;
        /// <summary>What is open over the pane, in windows of their own.</summary>
        public static void CloseAll()
        {
            if (_menu != null) { _menu.IsOpen = false; _menu = null; }
            if (_pop != null) { _pop.IsOpen = false; _pop = null; }
        }

        /// <summary>Something of its own over the pane, gone with the next press elsewhere.</summary>
        public static void Pop(FrameworkElement at, UIElement body, double width)
        {
            var b = new Border { Child = new ScrollViewer { Content = body, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, MaxHeight = 360, Focusable = false }, Padding = new Thickness(14, 8, 14, 8), CornerRadius = new CornerRadius(8), BorderThickness = new Thickness(1), Width = width };
            b.Res(Border.BackgroundProperty, "float").Res(Border.BorderBrushProperty, "line2");
            var p = new Popup { PlacementTarget = at, Placement = PlacementMode.Bottom, StaysOpen = false, AllowsTransparency = true, VerticalOffset = 4, Child = b };
            TextOptions.SetTextFormattingMode(b, TextFormattingMode.Display);
            Dress(b, at);
            System.Windows.Documents.TextElement.SetFontFamily(b, Nx.Font);
            System.Windows.Documents.TextElement.SetFontSize(b, Nx.Body);
            CloseAll();
            _pop = p;
            p.IsOpen = true;
        }

        public static Border Hair(bool top) => new Border { Height = 1, SnapsToDevicePixels = true, VerticalAlignment = top ? VerticalAlignment.Top : VerticalAlignment.Bottom }.Res(Border.BackgroundProperty, "line");

        public static StackPanel Stack(double gap, params UIElement[] kids)
        {
            var s = new StackPanel();
            foreach (var k in kids)
            {
                if (k == null) continue;
                if (s.Children.Count > 0 && k is FrameworkElement f) f.Margin = new Thickness(f.Margin.Left, f.Margin.Top + gap, f.Margin.Right, f.Margin.Bottom);
                s.Children.Add(k);
            }
            return s;
        }

        /// <summary>Keys side by side; the ones that do not fit go to the next line.</summary>
        public static WrapPanel Keys(params UIElement[] kids)
        {
            var w = new WrapPanel { Margin = new Thickness(0, 0, -6, -6) };
            foreach (var k in kids)
            {
                if (k == null) continue;
                if (k is FrameworkElement f) f.Margin = new Thickness(0, 0, 6, 6);
                w.Children.Add(k);
            }
            return w;
        }
    }

    internal sealed class MenuCmd
    {
        public string Text;
        public Action Do;
        /// <summary>Why it cannot be done now.</summary>
        public string Why;
        public bool On;
        public MenuCmd(string text, Action run, string why = null, bool on = false) { Text = text; Do = run; Why = why; On = on; }
    }

    /// <summary>One line of a list: what it is, its name, what is special about it.</summary>
    internal sealed class Row
    {
        public VaultItem Item;
        public FolderItem Folder;
        public string Second;
        public DateTime Now;
        /// <summary>Where its picture comes from.</summary>
        public PaneController Pictures;

        /// <summary>The same thing as another row, whatever changed about it: the selection goes by it.</summary>
        public string Key => Item != null ? "f:" + (Item.Path ?? Item.Name).Replace('\\', '/').ToLowerInvariant() : "d:" + Folder.Dir.ToLowerInvariant();

        /// <summary>Everything it draws, so a list that says the same is not drawn again.</summary>
        public string Sign => Key + "|" + Second + "|" + (Pictures == null || Pictures.ListLive) + "|" + (Item != null
            ? Draw.MarkOf(Item) + "|" + Words.RowFact(Item, Now) + "|" + Item.Count + "|" + Item.Name + "|" + Item.Holder + "|" + Item.LocalVersion + "|" + Item.Load + Item.Match + Item.SavedIn
            : Folder.Files + "|" + Folder.Mine + "|" + Folder.Others + "|" + Folder.LeftOut);
    }

    /// <summary>Draws a <see cref="Row"/>. Made by the list, only for the rows on show.</summary>
    internal sealed class RowView : Grid
    {
        private ListBoxItem _item;

        public RowView()
        {
            DataContextChanged += (s, e) => PaneView.Safe(Build);
            Loaded += (s, e) => PaneView.Safe(() => Watch(true));
            Unloaded += (s, e) => PaneView.Safe(() => Watch(false));
        }

        private static readonly DependencyPropertyDescriptor Sel = DependencyPropertyDescriptor.FromProperty(ListBoxItem.IsSelectedProperty, typeof(ListBoxItem));
        private static readonly DependencyPropertyDescriptor Act = DependencyPropertyDescriptor.FromProperty(Selector.IsSelectionActiveProperty, typeof(ListBoxItem));

        private void Watch(bool on)
        {
            if (_item != null)
            {
                Sel.RemoveValueChanged(_item, Picked);
                Act.RemoveValueChanged(_item, Picked);
                _item = null;
            }
            if (!on) return;
            DependencyObject at = this;
            while (at != null && !(at is ListBoxItem)) at = VisualTreeHelper.GetParent(at);
            _item = at as ListBoxItem;
            if (_item == null) return;
            Sel.AddValueChanged(_item, Picked);
            Act.AddValueChanged(_item, Picked);
            Picked(null, null);
        }

        private void Picked(object s, EventArgs e) => PaneView.Safe(() =>
        {
            bool hot = _item != null && _item.IsSelected && Selector.GetIsSelectionActive(_item);
            DependencyObject at = this;
            while (at != null && !(at is PaneView)) at = VisualTreeHelper.GetParent(at);
            Resources = hot && at is PaneView v ? v.PickedDressing() : new ResourceDictionary();
        });

        private void Build()
        {
            Children.Clear();
            ColumnDefinitions.Clear();
            if (!(DataContext is Row r)) return;
            Background = Brushes.Transparent;
            MinHeight = r.Second != null ? 44 : 34;
            Margin = new Thickness(12, 0, 12, 0);
            ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(38) });
            ColumnDefinitions.Add(new ColumnDefinition());
            ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            var i = r.Item;
            FrameworkElement kind;
            if (i != null && r.Pictures != null) kind = new PicView(r.Pictures, i, mini: true) { Width = 32, Height = 26 };
            else kind = Draw.Icon(i != null ? Draw.KindOf(i.Path ?? i.Name) : "folder", 16, "glyph");
            kind.HorizontalAlignment = HorizontalAlignment.Left;
            if (i == null) kind.Margin = new Thickness(7, 0, 0, 0);
            Children.Add(kind);

            FrameworkElement name = i != null ? K.Name(i.Name) : (FrameworkElement)K.Text(r.Folder.Name);
            if (i != null && i.Virtual) ((TextBlock)name).Res(TextBlock.ForegroundProperty, "ink2");
            if (i != null && i.Count > 1)
            {
                var d = new DockPanel { LastChildFill = true };
                var n = K.Text("×" + i.Count, "ink2", Nx.Small);
                n.Margin = new Thickness(6, 0, 0, 0);
                DockPanel.SetDock(n, Dock.Right);
                d.Children.Add(n);
                d.Children.Add(name);
                d.HorizontalAlignment = HorizontalAlignment.Left;
                name = d;
            }
            if (r.Second != null)
            {
                var s = K.Text(r.Second, "ink2", Nx.Small);
                name = new StackPanel { Children = { name, s } };
            }
            name.VerticalAlignment = VerticalAlignment.Center;
            SetColumn(name, 1);
            Children.Add(name);

            FrameworkElement right;
            if (i != null && r.Pictures != null) right = Bits.End(r.Pictures, i);
            else
            {
                var p = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
                var f = r.Folder;
                if (f != null && f.Mine > 0 && !f.LeftOut)
                {
                    var g = Draw.Mark("gold");
                    g.Margin = new Thickness(0, 0, 6, 0);
                    K.Tip(g, "You have " + f.Mine + " of them");
                    p.Children.Add(g);
                }
                if (f != null) p.Children.Add(K.Text(f.LeftOut ? "Not synced" : f.Files.ToString("N0", System.Globalization.CultureInfo.InvariantCulture), "ink2", Nx.Small));
                if (f != null && f.LeftOut)
                {
                    var m = Draw.Mark("cloudOff");
                    m.Margin = new Thickness(6, 0, 0, 0);
                    p.Children.Add(m);
                    K.Tip(this, "Left out of downloads. It is in the vault: get a file of it when you need it.");
                }
                right = p;
            }
            right.Margin = new Thickness(8, 0, 0, 0);
            SetColumn(right, 2);
            Children.Add(right);

            if (i != null)
            {
                var about = i.Name + (i.Folder.Length > 0 ? "\n" + i.Folder : "");
                var f = r.Pictures != null && r.Pictures.Tab == Tab.Parts ? Words.PartFact(i, r.Pictures.SwYear(), r.Now) : Words.Fact(i, null, r.Now);
                if (f.Length > 0) about += "\n" + f;
                K.Tip(this, about);
                AutomationProperties.SetName(this, i.Name + ". " + f);
            }
        }
    }
}

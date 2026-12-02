using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;

namespace HeliosVault.Ui
{
    /// <summary>Short motion, and none for people who asked Windows for none.</summary>
    internal static class Motion
    {
        public static bool Off { get; set; }
        public static bool On => !Off && SystemParameters.ClientAreaAnimation;

        public static void FadeIn(UIElement e, double ms = 140)
        {
            if (!On) return;
            e.Opacity = 0;
            e.BeginAnimation(UIElement.OpacityProperty, new DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(ms)) { EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut } });
        }

        /// <summary>Where something is about to be, so nothing jumps when it comes.</summary>
        public static FrameworkElement Bone(double width, double height, double radius = 4)
        {
            var b = new Border { Width = width, Height = height, CornerRadius = new CornerRadius(radius), HorizontalAlignment = HorizontalAlignment.Left };
            b.Res(Border.BackgroundProperty, "well");
            if (On) b.BeginAnimation(UIElement.OpacityProperty, new DoubleAnimation(1, .45, TimeSpan.FromSeconds(.8)) { AutoReverse = true, RepeatBehavior = RepeatBehavior.Forever, EasingFunction = new SineEase() });
            return b;
        }
    }

    /// <summary>Somebody: their initials on their own colour, as in Helios.</summary>
    internal static class Face
    {
        public static FrameworkElement Of(PaneController c, string name, double size = 20)
        {
            var words = (name ?? "").Trim().Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
            var text = words.Length == 0 ? "?" : (words[0].Substring(0, 1) + (words.Length > 1 ? words[words.Length - 1].Substring(0, 1) : "")).ToUpperInvariant();
            var fill = new SolidColorBrush((Color)ColorConverter.ConvertFromString(c.FaceOf(name ?? "")));
            fill.Freeze();
            var g = new Grid { Width = size, Height = size, VerticalAlignment = VerticalAlignment.Center };
            g.Children.Add(new Ellipse { Fill = fill, Stroke = new SolidColorBrush(Color.FromArgb(30, 0, 0, 0)), StrokeThickness = 1 });
            g.Children.Add(new TextBlock
            {
                Text = text, Foreground = Brushes.White, FontSize = size >= 30 ? 13 : size >= 24 ? 10 : 9, FontWeight = FontWeights.SemiBold,
                HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center,
            });
            AutomationProperties.SetName(g, name ?? "");
            if (!string.IsNullOrEmpty(name)) K.Tip(g, name);
            return g;
        }
    }

    /// <summary>
    /// A part's picture on its tile; its kind until there is one. Asks for it, and draws it
    /// when it comes.
    /// </summary>
    internal sealed class PicView : Border
    {
        private readonly PaneController _c;
        private readonly VaultItem _i;
        private readonly bool _stage, _mini, _small;
        private readonly string _sha;
        private Pic _shown;
        private bool _drawn;

        private static readonly ConditionalWeakTable<Pic, BitmapSource> Decoded = new ConditionalWeakTable<Pic, BitmapSource>();

        public PicView(PaneController c, VaultItem item, bool stage = false, bool mini = false, string sha = null, bool small = false)
        {
            _c = c;
            _i = item;
            _stage = stage;
            _mini = mini;
            _small = small;
            _sha = sha;
            ClipToBounds = true;
            CornerRadius = new CornerRadius(stage ? 0 : mini ? 4 : 8);
            if (stage) this.Res(BackgroundProperty, "stage");
            else if (!mini)
            {
                this.Res(BackgroundProperty, "thumb").Res(BorderBrushProperty, "thumbEdge");
                BorderThickness = new Thickness(1);
            }
            Look();
            Loaded += (s, e) => { _c.PictureCame -= Came; _c.PictureCame += Came; PaneView.Safe(Look); };
            Unloaded += (s, e) => _c.PictureCame -= Came;
        }

        private void Came() => PaneView.Safe(Look);

        private void Look()
        {
            if (_shown != null) return;
            var pic = _c.Picture(_i, large: _stage, sha: _sha);
            if (pic == null)
            {
                if (!_drawn) Child = Kind();
                _drawn = true;
                return;
            }
            bool late = _drawn;
            _drawn = true;
            _shown = pic;
            BitmapSource src = null;
            try { src = Decoded.GetValue(pic, Decode); } catch { /* not a picture after all: its kind stays */ }
            if (src == null) return;
            var img = new Image { Source = src, Stretch = Stretch.Uniform, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
            RenderOptions.SetBitmapScalingMode(img, BitmapScalingMode.HighQuality);
            if (pic.Kind == "plain") { img.Stretch = _stage ? Stretch.Uniform : Stretch.UniformToFill; img.Margin = new Thickness(0); }
            else if (pic.Kind == "sheet") img.Margin = new Thickness(_mini ? 1 : _stage ? 14 : _small ? 2 : 6);
            else img.Margin = new Thickness(_mini ? 0 : _stage ? 14 : _small ? 2 : 6);
            // A dark part in the dark: a light behind it, as the app has it.
            if (pic.Luma < 70 && pic.Kind == "cutout" && !_mini) this.Res(BackgroundProperty, _stage ? "stagePatch" : "patch");
            Child = img;
            if (late) Motion.FadeIn(img);
        }

        private static BitmapSource Decode(Pic p)
        {
            using (var s = new MemoryStream(p.Bytes))
            {
                var b = new BitmapImage();
                b.BeginInit();
                b.CacheOption = BitmapCacheOption.OnLoad;
                b.StreamSource = s;
                b.EndInit();
                b.Freeze();
                return b;
            }
        }

        private UIElement Kind()
        {
            var kind = Draw.KindOf(_i.Path ?? _i.Name);
            if (_mini) return Draw.Icon(kind, 16, "glyph");
            var s = new StackPanel { VerticalAlignment = VerticalAlignment.Center, HorizontalAlignment = HorizontalAlignment.Center };
            var icon = Draw.Icon(kind, _stage ? 36 : _small ? 16 : 22, "glyph");
            icon.HorizontalAlignment = HorizontalAlignment.Center;
            s.Children.Add(icon);
            var name = _i.Name ?? "";
            int dot = name.LastIndexOf('.');
            if (_stage && dot > 0)
            {
                var t = K.Text(name.Substring(dot + 1).ToUpperInvariant(), "ink2", 11);
                t.HorizontalAlignment = HorizontalAlignment.Center;
                t.Margin = new Thickness(0, 6, 0, 0);
                s.Children.Add(t);
            }
            return s;
        }
    }

    internal static class Bits
    {
        /// <summary>The soft ground a verdict stands on, and the colour of its mark.</summary>
        public static (string Ground, string Ink) Tone(VerdictKind k)
        {
            switch (k)
            {
                case VerdictKind.Synced: return ("okSoft", "ok");
                case VerdictKind.Loose: case VerdictKind.Outside: return ("redSoft", "red");
                case VerdictKind.Newer: case VerdictKind.Edited: case VerdictKind.Unsaved: case VerdictKind.NotInVault: return ("goldSoft", "gold");
                default: return ("well", "glyph");
            }
        }

        /// <summary>A mark in a disc, large enough to be read from a chair.</summary>
        public static FrameworkElement Disc(string mark, string ink, double size = 30)
        {
            var g = new Grid { Width = size, Height = size, VerticalAlignment = VerticalAlignment.Top };
            bool solid = ink == "ok" || ink == "gold" || ink == "red";
            var d = new Ellipse();
            d.Res(Shape.FillProperty, solid ? ink : "well3");
            g.Children.Add(d);
            var m = Draw.Mark(mark, solid ? (ink == "gold" ? "goldInk" : "discInk") : "ink");
            m.HorizontalAlignment = HorizontalAlignment.Center;
            var v = new Viewbox { Width = size * .56, Height = size * .56, Child = m };
            g.Children.Add(v);
            return g;
        }

        public static FrameworkElement CheckLine(Check c)
        {
            var d = new DockPanel { MinHeight = 21 };
            var m = Draw.Mark(c.Mark == Mark.Yes ? "check" : c.Mark == Mark.Warn ? "warn" : c.Mark == Mark.Gold ? "gold" : c.Mark == Mark.Edit ? "pencil" : c.Mark == Mark.Hand ? "blocked" : "dash");
            m.Margin = new Thickness(0, 3, 9, 0);
            m.VerticalAlignment = VerticalAlignment.Top;
            DockPanel.SetDock(m, Dock.Left);
            d.Children.Add(m);
            var t = K.Text(c.Text, c.Mark == Mark.Dash ? "ink2" : "ink", Nx.Body, wrap: true);
            d.Children.Add(t);
            AutomationProperties.SetName(d, (c.Mark == Mark.Yes ? "Yes: " : c.Mark == Mark.Warn || c.Mark == Mark.Edit ? "No: " : c.Mark == Mark.Dash ? "Not known: " : "") + c.Text);
            return d;
        }

        /// <summary>The verdict: one thing to read, what to do about it, then what it rests on.
        /// What to do is always at the same height, however much there is to read below.</summary>
        public static FrameworkElement Verdict(Verdict v, params UIElement[] act)
        {
            var (ground, ink) = Tone(v.Kind);
            var head = new DockPanel();
            var disc = Disc(v.Sign, ink);
            disc.Margin = new Thickness(0, 0, 11, 0);
            disc.VerticalAlignment = VerticalAlignment.Center;
            DockPanel.SetDock(disc, Dock.Left);
            head.Children.Add(disc);
            var words = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            var title = K.Text(v.Title, "ink", 15, bold: true, wrap: true);
            title.LineHeight = 19;
            AutomationProperties.SetLiveSetting(title, AutomationLiveSetting.Polite);
            words.Children.Add(title);
            if (!string.IsNullOrEmpty(v.Sub))
            {
                var sub = K.Text(v.Sub, "ink2", Nx.Small, wrap: true);
                sub.LineHeight = 16;
                sub.Margin = new Thickness(0, 1, 0, 0);
                words.Children.Add(sub);
            }
            head.Children.Add(words);
            var top = new Border { Child = head, Padding = new Thickness(12, 10, 12, 10), MinHeight = 72, CornerRadius = v.Checks.Count > 0 ? new CornerRadius(7, 7, 0, 0) : new CornerRadius(7) };
            top.Res(Border.BackgroundProperty, ground);
            var s = new StackPanel { Children = { top } };
            foreach (var a in act) if (a != null) s.Children.Add(a);
            if (act.Any(a => a != null) && v.Checks.Count > 0)
            {
                var line = new Border { Height = 1, Margin = new Thickness(12, 0, 12, 0) };
                line.Res(Border.BackgroundProperty, "line");
                s.Children.Add(line);
            }
            if (v.Checks.Count > 0)
            {
                var list = new StackPanel { Margin = new Thickness(20, 8, 12, 9) };
                foreach (var c in v.Checks) list.Children.Add(CheckLine(c));
                s.Children.Add(list);
            }
            var card = new Border { Child = s, CornerRadius = new CornerRadius(8), BorderThickness = new Thickness(1) };
            card.Res(Border.BorderBrushProperty, "line").Res(Border.BackgroundProperty, "content");
            return card;
        }

        /// <summary>How many of them, as a bar.</summary>
        public static FrameworkElement Bar(params (int N, string Ink)[] parts)
        {
            var g = new Grid { Height = 6, ClipToBounds = true };
            int total = Math.Max(1, parts.Sum(p => p.N)), col = 0;
            foreach (var (n, ink) in parts.Where(p => p.N > 0))
            {
                g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(n, GridUnitType.Star), MinWidth = 4 });
                var b = new Border { Margin = new Thickness(col == 0 ? 0 : 1.5, 0, 0, 0), CornerRadius = new CornerRadius(3) };
                b.Res(Border.BackgroundProperty, ink);
                Grid.SetColumn(b, col++);
                g.Children.Add(b);
            }
            if (col == 0)
            {
                var b = new Border { CornerRadius = new CornerRadius(3) };
                b.Res(Border.BackgroundProperty, "well2");
                g.Children.Add(b);
            }
            return g;
        }

        /// <summary>A title, how many, and what can be done with all of it.</summary>
        public static FrameworkElement Section(string title, int? count, UIElement act, UIElement body, double top = 16)
        {
            var head = new DockPanel { Margin = new Thickness(0, 0, 0, 6), MinHeight = 22 };
            if (act is FrameworkElement f) { DockPanel.SetDock(f, Dock.Right); head.Children.Add(f); }
            if (act is FrameworkElement af) af.Margin = new Thickness(10, 0, af is Button ? -6 : 0, 0);
            var t = K.Text(title, "ink", 14, bold: true);
            if (count != null)
            {
                var n = new Run("  " + count.Value.ToString("N0", System.Globalization.CultureInfo.InvariantCulture)) { FontWeight = FontWeights.Normal };
                n.SetResourceReference(TextElement.ForegroundProperty, "ink2");
                t.Text = null;
                t.Inlines.Add(new Run(title));
                t.Inlines.Add(n);
            }
            head.Children.Add(t);
            var s = new StackPanel { Margin = new Thickness(16, top, 16, 0) };
            s.Children.Add(head);
            s.Children.Add(body);
            return s;
        }

        /// <summary>A whole row to press: its picture, its name, what is under it, what stands at its end.</summary>
        public static Button PressRow(PaneController c, VaultItem i, string second, UIElement end, Action press, string tip)
        {
            var g = new Grid { MinHeight = 40 };
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(46) });
            g.ColumnDefinitions.Add(new ColumnDefinition());
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            g.Children.Add(new PicView(c, i, small: true) { Width = 38, Height = 30, HorizontalAlignment = HorizontalAlignment.Left });
            var s = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            s.Children.Add(K.Name(i.Name ?? ""));
            if (!string.IsNullOrEmpty(second)) s.Children.Add(K.Text(second, "ink2", Nx.Small));
            Grid.SetColumn(s, 1);
            g.Children.Add(s);
            if (end is FrameworkElement f)
            {
                f.Margin = new Thickness(8, 0, 0, 0);
                f.VerticalAlignment = VerticalAlignment.Center;
                Grid.SetColumn(f, 2);
                g.Children.Add(f);
            }
            var b = Press(g, press);
            if (tip != null) K.Tip(b, tip);
            AutomationProperties.SetName(b, i.Name ?? "");
            DragOut.Attach(b, c, i);
            return b;
        }

        public static Button Press(UIElement content, Action press)
        {
            var b = new Button { Content = content, Margin = new Thickness(-8, 0, -8, 0) };
            b.Res(FrameworkElement.StyleProperty, "pressrow");
            b.Click += (o, e) => PaneView.Safe(press);
            return b;
        }

        /// <summary>What stands at the end of a row: a face for a person, else a word and a mark.</summary>
        public static FrameworkElement End(PaneController c, VaultItem i)
        {
            var right = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
            var mark = Draw.MarkOf(i);
            // A check stands for what is proven now.
            if (mark == "check" && !c.ListLive) mark = "dash";
            var fact = Words.RowFact(i, c.Now);
            bool person = mark == "blocked" && i.Holder != null;
            if (person) fact = Words.Held(i.Since, c.Now);
            if (fact.Length > 0)
                right.Children.Add(K.Text(fact, i.Loose ? "red" : mark == "newer" || mark == "gold" || mark == "pencil" || mark == "unsaved" ? "ink" : "ink2", Nx.Small, i.Loose));
            var m = person ? Face.Of(c, i.Holder, 18) : mark.Length > 0 ? Draw.Mark(mark) : null;
            if (m != null)
            {
                m.Margin = new Thickness(fact.Length > 0 ? 6 : 0, 0, 0, 0);
                if (mark == "check") K.Tip(m, "Synced");
                right.Children.Add(m);
            }
            return right;
        }
    }
}

using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using System.Windows.Forms.Integration;
using System.Windows.Interop;
using System.Windows.Threading;
using HeliosVault.Ui;

namespace HeliosVault
{
    /// <summary>
    /// The window SolidWorks docks in its task pane: a WinForms shell around the WPF pane
    /// (<see cref="PaneView"/>), the poll timer, the keyboard, and its own size.
    /// </summary>
    public class HeliosVaultControl : UserControl
    {
        private readonly PaneController _c;
        private readonly ElementHost _host;
        private readonly PaneView _view;
        private readonly Timer _poll, _beat, _fit, _doc;
        private readonly FileThemeStore _theme;

        internal HeliosVaultControl(ISwHost sw, IBridge bridge = null)
        {
            // A UserControl begins as 150 by 150, and that is what stood in the corner of a
            // black pane whenever no document was open.
            Size = new Size(330, 760);
            try
            {
                var ctx = new DispatcherSynchronizationContext(Dispatcher.CurrentDispatcher);
                _c = new PaneController(bridge ?? new HeliosBridge(), sw, ctx);
                _theme = new FileThemeStore();
                Ground();
                _c.SetWatched(FileThemeStore.ReadLines("solidworks-watch.txt"));
                _c.WatchChanged += () => FileThemeStore.WriteLines("solidworks-watch.txt", _c.Watched);
                _view = new PaneView(_c, _theme);
                _view.Loaded += (s, e) => PaneView.Safe(HookKeyboard);
                _host = new Host { Dock = DockStyle.Fill, Child = _view, BackColor = BackColor };
                Controls.Add(_host);
                _c.Changed += () => PaneView.Safe(Ground);

                // Also a safety net for a document change SolidWorks did not announce, and how
                // what was done in the Helios window is noticed.
                // Nothing is asked of SolidWorks from in here: it is still loading its add-ins.
                _poll = Every(150, () => { _poll.Interval = 4000; _ = _c.Poll(); });
                // Whether Helios is there, whatever else is being waited for.
                _beat = Every(3000, () => { _ = _c.Beat(); });
                // Only sizes are compared. No window of SolidWorks's is hooked for it.
                _fit = Every(250, () => { Fit(); _c.Visible = Visible && IsHandleCreated && IsWindowVisible(Handle); });
                // Opening an assembly announces a document many times over; looked at once.
                _doc = Every(400, () => { _doc.Stop(); _ = _c.DocChanged(); });
                _doc.Stop();
            }
            catch (Exception ex)
            {
                // WPF did not start. SolidWorks goes on, and the pane says so.
                Controls.Clear();
                Controls.Add(new Label { Dock = DockStyle.Fill, Padding = new Padding(16), Text = "The Helios pane could not be drawn. Check files out and in from Helios.\n\n" + ex.Message });
            }
        }

        private static Timer Every(int ms, Action tick)
        {
            var t = new Timer { Interval = ms };
            t.Tick += (s, e) => PaneView.Safe(tick);
            t.Start();
            return t;
        }

        /// <summary>The colour behind everything, so nothing else shows before the first paint.</summary>
        private void Ground()
        {
            var want = _c.Dark(_theme.Choice) ? Color.FromArgb(0x1F, 0x1D, 0x1C) : Color.White;
            if (BackColor == want) return;
            BackColor = want;
            if (_host != null) _host.BackColor = want;
        }

        /// <summary>
        /// Says that it holds a control. Windows walks from the window with the keyboard (WPF's,
        /// inside this one) to the next control of SolidWorks's pane, and one on the way that
        /// does not say so can make it walk for ever.
        /// </summary>
        private sealed class Host : ElementHost
        {
            protected override CreateParams CreateParams
            {
                get
                {
                    var p = base.CreateParams;
                    p.ExStyle |= 0x10000; // WS_EX_CONTROLPARENT
                    return p;
                }
            }
        }

        // -- its own size -----------------------------------------------------------
        // SolidWorks sizes the window in its pane only while a document is open. So this fills
        // its parent by itself, and leaves a size that SolidWorks gave it alone.

        [StructLayout(LayoutKind.Sequential)] private struct RECT { public int L, T, R, B; }
        [StructLayout(LayoutKind.Sequential)] private struct POINT { public int X, Y; }
        [StructLayout(LayoutKind.Sequential)] private struct WINDOWPOS { public IntPtr Hwnd, After; public int X, Y, W, H, Flags; }
        [DllImport("user32.dll")] private static extern IntPtr GetAncestor(IntPtr h, int flags);
        [DllImport("user32.dll")] private static extern bool GetClientRect(IntPtr h, out RECT r);
        [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr h, out RECT r);
        [DllImport("user32.dll")] private static extern bool ScreenToClient(IntPtr h, ref POINT p);
        [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int ht, int flags);
        [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr h);
        private const int GA_PARENT = 1, SWP_NOSIZE = 1, SWP_NOZORDER = 4, SWP_NOACTIVATE = 0x10;
        private const int WM_SHOWWINDOW = 0x18, WM_WINDOWPOSCHANGED = 0x47;

        private IntPtr _parent;
        private bool _fitting;
        // What SolidWorks leaves free around us, when it sizes us itself.
        private Padding _edge;
        private Size _parentSize;
        private int _fights;

        /// <summary>Fill the parent. Cheap when it already does; never throws.</summary>
        internal void Fit()
        {
            if (_quiet || _fitting || !IsHandleCreated || IsDisposed) return;
            _fitting = true;
            try
            {
                var p = GetAncestor(Handle, GA_PARENT);
                NewParent(p);
                if (p == IntPtr.Zero || !GetClientRect(p, out var area)) return;
                var size = new Size(area.R - area.L, area.B - area.T);
                // Collapsed, or not laid out yet.
                if (size.Width < 2 || size.Height < 2) return;
                if (size != _parentSize) { _parentSize = size; _fights = 0; }
                int x = _edge.Left, y = _edge.Top, w = size.Width - _edge.Horizontal, h = size.Height - _edge.Vertical;
                if (w < size.Width / 2 || h < size.Height / 2) { _edge = Padding.Empty; x = y = 0; w = size.Width; h = size.Height; }
                var now = Here(p);
                if (now.X == x && now.Y == y && now.Width == w && now.Height == h) return;
                // Somebody else keeps putting it elsewhere at this size: theirs stands.
                if (_fights > 6) return;
                SetWindowPos(Handle, IntPtr.Zero, x, y, w, h, SWP_NOZORDER | SWP_NOACTIVATE);
            }
            catch { /* the pane is closing */ }
            finally { _fitting = false; }
        }

        private Rectangle Here(IntPtr parent)
        {
            GetWindowRect(Handle, out var r);
            var p = new POINT { X = r.L, Y = r.T };
            ScreenToClient(parent, ref p);
            return new Rectangle(p.X, p.Y, r.R - r.L, r.B - r.T);
        }

        private void NewParent(IntPtr p)
        {
            if (_parent == p) return;
            _parent = p;
            _edge = Padding.Empty;
            _parentSize = Size.Empty;
        }

        /// <summary>Sized by somebody else. A rim of a few points is a layout; a corner is not.</summary>
        private void Placed()
        {
            if (_quiet) return;
            var p = GetAncestor(Handle, GA_PARENT);
            if (p == IntPtr.Zero || !GetClientRect(p, out var area)) return;
            var now = Here(p);
            var edge = new Padding(now.X, now.Y, area.R - now.Right, area.B - now.Bottom);
            bool rim = new[] { edge.Left, edge.Top, edge.Right, edge.Bottom }.All(e => e >= 0 && e <= 48)
                && now.Width * 10 >= (area.R - area.L) * 7 && now.Height * 10 >= (area.B - area.T) * 7;
            if (rim) { _edge = edge; return; }
            _fights++;
            // Later: it is in the middle of its own layout.
            BeginInvoke((Action)(() => PaneView.Safe(Fit)));
        }

        protected override void WndProc(ref System.Windows.Forms.Message m)
        {
            base.WndProc(ref m);
            try
            {
                if (_quiet || _fitting || IsDisposed || !IsHandleCreated) return;
                if (m.Msg == WM_WINDOWPOSCHANGED)
                {
                    var wp = (WINDOWPOS)Marshal.PtrToStructure(m.LParam, typeof(WINDOWPOS));
                    if ((wp.Flags & SWP_NOSIZE) == 0) Placed();
                    else Fit(); // moved, shown, or given another parent
                }
                else if (m.Msg == WM_SHOWWINDOW) Fit();
            }
            catch { /* never out into SolidWorks */ }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            Fit();
        }

        protected override void OnVisibleChanged(EventArgs e)
        {
            base.OnVisibleChanged(e);
            Fit();
        }

        // -- the keyboard ------------------------------------------------------------

        /// <summary>
        /// SolidWorks takes the keys of a task pane for itself unless the window in it says
        /// that it wants them; a WPF text box never says so on its own.
        /// </summary>
        private void HookKeyboard()
        {
            if (!(System.Windows.PresentationSource.FromVisual(_view) is HwndSource src)) return;
            src.RemoveHook(Keys);
            src.AddHook(Keys);
        }

        private static IntPtr Keys(IntPtr hwnd, int msg, IntPtr w, IntPtr l, ref bool handled)
        {
            const int WM_GETDLGCODE = 0x0087;
            const int WANTARROWS = 0x1, WANTTAB = 0x2, WANTALLKEYS = 0x4, HASSETSEL = 0x8, WANTCHARS = 0x80;
            if (msg != WM_GETDLGCODE) return IntPtr.Zero;
            handled = true;
            return new IntPtr(WANTARROWS | WANTTAB | WANTALLKEYS | HASSETSEL | WANTCHARS);
        }

        // -- told by SolidWorks --------------------------------------------------------

        /// <summary>Another document is in front. Any thread; looked at later, when SolidWorks rests.</summary>
        internal void DocChanged() => OnUi(() => { Fit(); _doc?.Stop(); _doc?.Start(); });

        /// <summary>SolidWorks changed its own colours.</summary>
        internal void ThemeChanged() => OnUi(() => { _c?.LookChanged(); _view?.Refresh(); Ground(); });

        private void OnUi(Action a)
        {
            try
            {
                if (IsDisposed || _quiet) return;
                // Always later: SolidWorks says so in the middle of its own work, and a
                // document that is being closed must not be asked anything.
                if (IsHandleCreated) BeginInvoke((Action)(() => { if (!IsDisposed && !_quiet) PaneView.Safe(a); }));
            }
            catch { /* it is being closed */ }
        }

        private bool _quiet, _final;

        /// <summary>SolidWorks begins to close: no timer runs and nothing is asked of it. It can be taken back.</summary>
        internal void Pause()
        {
            if (_quiet) return;
            _quiet = true;
            foreach (var t in new[] { _poll, _beat, _fit, _doc }) try { t?.Stop(); } catch { /* it has been */ }
            try { _c?.Pause(); } catch { /* it has been */ }
        }

        /// <summary>It did not close.</summary>
        internal void Resume()
        {
            if (!_quiet || _final || IsDisposed) return;
            _quiet = false;
            try { _c?.Resume(); } catch { /* the next look says */ }
            if (_poll != null) _poll.Interval = 150;
            foreach (var t in new[] { _poll, _beat, _fit }) try { t?.Start(); } catch { /* it stays as it is */ }
        }

        /// <summary>First of all when it closes, whoever says so: no timer runs, nothing is waited for,
        /// nothing here asks SolidWorks anything again. Twice does nothing.</summary>
        internal void Quiet()
        {
            if (_final) return;
            _quiet = _final = true;
            foreach (var t in new[] { _poll, _beat, _fit, _doc })
                try { t?.Stop(); t?.Dispose(); } catch { /* it has been */ }
            try { _c?.Close(); } catch { /* it has been */ }
        }

        /// <summary>SolidWorks took the window it is in away.</summary>
        protected override void OnHandleDestroyed(EventArgs e)
        {
            if (!RecreatingHandle) Quiet();
            base.OnHandleDestroyed(e);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                Quiet();
                try
                {
                    if (_view != null && System.Windows.PresentationSource.FromVisual(_view) is HwndSource src) src.RemoveHook(Keys);
                }
                catch { /* its window is gone */ }
                try { _view?.Detach(); } catch { /* it is gone */ }
                try
                {
                    if (_host != null)
                    {
                        // Let go of before the window around it goes.
                        _host.Child = null;
                        Controls.Remove(_host);
                        _host.Dispose();
                    }
                }
                catch { /* SolidWorks is closing */ }
            }
            try { base.Dispose(disposing); } catch { /* SolidWorks is closing */ }
        }

        /// <summary>What was chosen, beside Helios's other files of this computer.</summary>
        private sealed class FileThemeStore : ThemeStore
        {
            private static string In(string file) => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Helios", file);
            private ThemeChoice? _choice;

            public override ThemeChoice Choice
            {
                get
                {
                    if (_choice == null)
                    {
                        _choice = ThemeChoice.Match;
                        if (Enum.TryParse(ReadLines("solidworks-pane.txt").FirstOrDefault() ?? "", out ThemeChoice c)) _choice = c;
                    }
                    return _choice.Value;
                }
                set
                {
                    _choice = value;
                    WriteLines("solidworks-pane.txt", new[] { value.ToString() });
                }
            }

            public static IEnumerable<string> ReadLines(string file)
            {
                try { return File.Exists(In(file)) ? File.ReadAllLines(In(file)).Select(l => l.Trim()).Where(l => l.Length > 0).Take(200).ToList() : new List<string>(); }
                catch { return new List<string>(); } // as if never chosen
            }

            public static void WriteLines(string file, IEnumerable<string> lines)
            {
                try { File.WriteAllLines(In(file), lines); } catch { /* kept until SolidWorks closes */ }
            }
        }
    }
}

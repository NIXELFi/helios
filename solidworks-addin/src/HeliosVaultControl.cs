using System;
using System.Drawing;
using System.IO;
using System.Windows.Forms;
using System.Windows.Forms.Integration;
using System.Windows.Interop;
using System.Windows.Threading;
using HeliosVault.Ui;

namespace HeliosVault
{
    /// <summary>
    /// The window SolidWorks docks in its task pane: a WinForms shell around the WPF pane
    /// (<see cref="PaneView"/>), the poll timer, and the keyboard.
    /// </summary>
    public class HeliosVaultControl : UserControl
    {
        private readonly PaneController _c;
        private readonly ElementHost _host;
        private readonly PaneView _view;
        private readonly Timer _poll;

        internal HeliosVaultControl(ISwHost sw, IBridge bridge = null)
        {
            try
            {
                var ctx = new DispatcherSynchronizationContext(Dispatcher.CurrentDispatcher);
                _c = new PaneController(bridge ?? new HeliosBridge(), sw, ctx);
                var theme = new FileThemeStore();
                BackColor = _c.Dark(theme.Choice) ? Color.FromArgb(0x1F, 0x1D, 0x1C) : Color.White; // no flash before the first paint
                _view = new PaneView(_c, theme);
                _view.Loaded += (s, e) => PaneView.Safe(HookKeyboard);
                _host = new ElementHost { Dock = DockStyle.Fill, Child = _view };
                Controls.Add(_host);

                // Also a safety net for a document change SolidWorks did not announce, and how
                // what was done in the Helios window is noticed.
                _poll = new Timer { Interval = 4000 };
                _poll.Tick += (s, e) => PaneView.Safe(() => _ = _c.Poll());
                _poll.Start();
                _ = _c.Poll();
            }
            catch (Exception ex)
            {
                // WPF did not start. SolidWorks goes on, and the pane says so.
                Controls.Clear();
                Controls.Add(new Label { Dock = DockStyle.Fill, Padding = new Padding(16), Text = "The Helios pane could not be drawn. Check files out and in from Helios.\n\n" + ex.Message });
            }
        }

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

        /// <summary>Another document is in front, or one was opened. Any thread.</summary>
        internal void DocChanged() => OnUi(() => _ = _c?.DocChanged());

        /// <summary>SolidWorks changed its own colours.</summary>
        internal void ThemeChanged() => OnUi(() => _view?.Refresh());

        private void OnUi(Action a)
        {
            try
            {
                if (IsDisposed) return;
                // Always later: SolidWorks says so in the middle of its own work, and a
                // document that is being closed must not be asked anything.
                if (IsHandleCreated) BeginInvoke((Action)(() => { if (!IsDisposed) PaneView.Safe(a); }));
            }
            catch { /* it is being closed */ }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                try
                {
                    _poll?.Stop();
                    _poll?.Dispose();
                    _view?.Detach();
                    if (_host != null)
                    {
                        _host.Child = null;
                        _host.Dispose();
                    }
                }
                catch { /* SolidWorks is closing */ }
            }
            base.Dispose(disposing);
        }

        /// <summary>The chosen look, beside Helios's other files of this computer.</summary>
        private sealed class FileThemeStore : ThemeStore
        {
            private static string At => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Helios", "solidworks-pane.txt");
            private ThemeChoice? _choice;

            public override ThemeChoice Choice
            {
                get
                {
                    if (_choice == null)
                    {
                        _choice = ThemeChoice.Match;
                        try { if (File.Exists(At) && Enum.TryParse(File.ReadAllText(At).Trim(), out ThemeChoice c)) _choice = c; } catch { /* as if never chosen */ }
                    }
                    return _choice.Value;
                }
                set
                {
                    _choice = value;
                    try { File.WriteAllText(At, value.ToString()); } catch { /* kept until SolidWorks closes */ }
                }
            }
        }
    }
}

using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swpublished;

namespace HeliosVault
{
    /// <summary>
    /// The Helios add-in: loads in SOLIDWORKS, docks the task pane, and tells it when the
    /// document in front changes. What the pane does is in Core/, how it looks in Ui/, and
    /// what it asks of SOLIDWORKS in SwHost.cs.
    ///
    /// COM registration is self-contained via the [ComRegisterFunction] hooks below; Helios
    /// itself registers it per user (apps/desktop/src-tauri/src/addin_injector).
    /// </summary>
    [Guid("B7A4E2C9-3F1D-4A8B-9C2E-5D6F7A8B9C0D")]
    [ComVisible(true)]
    [ProgId("HeliosVault.SwAddin")]
    public class SwAddin : ISwAddin
    {
        private ISldWorks _sw;
        // Same object as _sw, typed as the coclass so we can subscribe to its
        // document-change notifications (the event interface lives on SldWorks,
        // not ISldWorks).
        private SldWorks _swEvents;
        private ITaskpaneView _taskpane;
        private HeliosVaultControl _control;
        private SwHost _host;
        private bool _closing;
        private bool _paused;
        private DateTime _pausedAt;

        // -------------------------------------------------------------------
        // COM (un)registration — writes the keys SOLIDWORKS scans on startup to
        // discover add-ins. HKLM advertises the add-in; HKCU enables it for the
        // current user. `regasm /codebase` invokes these.
        // -------------------------------------------------------------------
        private static string AddinHklm(Type t) => $@"SOFTWARE\SolidWorks\Addins\{{{t.GUID}}}";
        private static string AddinHkcu(Type t) => $@"Software\SolidWorks\AddInsStartup\{{{t.GUID}}}";

        [ComRegisterFunction]
        public static void RegisterFunction(Type t)
        {
            using (RegistryKey hklm = Registry.LocalMachine.CreateSubKey(AddinHklm(t)))
            {
                // 0 = present but not auto-loaded for all users; the per-user
                // HKCU key below turns it on. Title/Description show in
                // Tools > Add-Ins.
                hklm.SetValue(null, 0, RegistryValueKind.DWord);
                hklm.SetValue("Title", "Helios Vault");
                hklm.SetValue("Description", "Sun Devil Motorsports: check files out and in, versions, newest copies.");
            }
            using (RegistryKey hkcu = Registry.CurrentUser.CreateSubKey(AddinHkcu(t)))
            {
                hkcu.SetValue(null, 1, RegistryValueKind.DWord); // load for this user
            }
        }

        [ComUnregisterFunction]
        public static void UnregisterFunction(Type t)
        {
            Registry.LocalMachine.DeleteSubKey(AddinHklm(t), throwOnMissingSubKey: false);
            Registry.CurrentUser.DeleteSubKey(AddinHkcu(t), throwOnMissingSubKey: false);
        }

        // -------------------------------------------------------------------
        // ISwAddin. Nothing may be thrown out of here: SOLIDWORKS would unload
        // the add-in, or worse.
        // -------------------------------------------------------------------
        public bool ConnectToSW(object ThisSW, int Cookie)
        {
            try
            {
                _sw = (ISldWorks)ThisSW;
                _sw.SetAddinCallbackInfo2(0, this, Cookie);

                _taskpane = CreatePane();
                if (_taskpane == null) return true; // loaded, with no pane: SOLIDWORKS gave none
                _host = new SwHost(_sw);
                _control = new HeliosVaultControl(_host);
                _taskpane.DisplayWindowFromHandlex64(_control.Handle.ToInt64());
                // It has a parent now, and nobody sizes it while no document is open.
                _control.Fit();

                // `as` (not a hard cast) so a wrapper that does not expose the event
                // interface just degrades to the control's polling.
                _swEvents = ThisSW as SldWorks;
                if (_swEvents != null)
                {
                    _swEvents.ActiveModelDocChangeNotify += OnActiveModelDocChange;
                    _swEvents.InterfaceBrightnessThemeChangeNotify += OnTheme;
                    _swEvents.OnIdleNotify += OnIdle;
                    _swEvents.DestroyNotify += OnDestroy;
                }
                return true;
            }
            catch { return _taskpane != null; }
        }

        private ITaskpaneView CreatePane()
        {
            try
            {
                var icons = Icons();
                if (icons != null)
                {
                    var v = _sw.CreateTaskpaneView3(icons, "Helios Vault");
                    if (v != null) return v;
                }
            }
            catch { /* the older call below */ }
            try { return _sw.CreateTaskpaneView2("", "Helios Vault"); } catch { return null; }
        }

        /// <summary>
        /// SOLIDWORKS reads the tab's picture from files, one per size. They go beside the
        /// DLL, which has a folder per version, so an older picture is never picked up.
        /// </summary>
        private static string[] Icons()
        {
            var sizes = new[] { 20, 32, 40, 64, 96, 128 };
            foreach (var dir in new[] { Path.GetDirectoryName(typeof(SwAddin).Assembly.Location), Path.Combine(Path.GetTempPath(), "HeliosVault") })
            {
                try
                {
                    if (string.IsNullOrEmpty(dir)) continue;
                    var to = Path.Combine(dir, "icons");
                    Directory.CreateDirectory(to);
                    var paths = new List<string>();
                    foreach (var n in sizes)
                    {
                        var path = Path.Combine(to, "helios_" + n + ".png");
                        using (var s = typeof(SwAddin).Assembly.GetManifestResourceStream("HeliosVault.icon_" + n + ".png"))
                        {
                            if (s == null) return null;
                            if (!File.Exists(path) || new FileInfo(path).Length != s.Length)
                                using (var f = File.Create(path)) s.CopyTo(f);
                        }
                        paths.Add(path);
                    }
                    return paths.ToArray();
                }
                catch { /* not writable: the next place */ }
            }
            return null;
        }

        // 0 = handled OK; never abort SOLIDWORKS's own handling. None of these touches a
        // document or asks SOLIDWORKS anything: they say so, and it is looked at later. A file
        // that is closed or opened is not announced: the document in front is, and the poll
        // sees the rest. In the middle of a close there is nothing to ask about it.
        private int OnActiveModelDocChange() { try { if (!_closing) _control?.DocChanged(); } catch { } return 0; }
        private int OnTheme(int theme, ref object colors) { try { if (!_closing) _control?.ThemeChanged(); } catch { } return 0; }
        private int OnIdle()
        {
            try
            {
                if (_closing) return 0;
                // The person pressed Cancel at the save question, say: SOLIDWORKS goes on, with its
                // window there and nothing to do. Some seconds, as it may be between two of its own steps.
                if (_paused)
                {
                    if ((DateTime.UtcNow - _pausedAt).TotalSeconds < 5 || _host == null || !_host.WindowThere) return 0;
                    _paused = false;
                    _host.Take();
                    _control?.Resume();
                }
                _host?.Idled();
            }
            catch { /* never out into SOLIDWORKS */ }
            return 0;
        }

        /// <summary>SOLIDWORKS begins to close: from here on nothing is asked of it. It may be told
        /// so before its own save question, so it can be taken back (OnIdle).</summary>
        private int OnDestroy()
        {
            try
            {
                if (_closing || _paused) return 0;
                _paused = true;
                _pausedAt = DateTime.UtcNow;
                // The host first: what the pane still does while it stops finds nothing.
                Let(() => _host?.Drop());
                Let(() => _control?.Pause());
            }
            catch { /* never out into SOLIDWORKS */ }
            return 0;
        }

        private void Quiet()
        {
            if (_closing) return;
            _closing = true;
            // Switched off while SOLIDWORKS runs on, what it had let go of is given back first.
            Let(() => _control?.Quiet());
            Let(() => _host?.Drop());
        }

        private static void Let(Action a)
        {
            try { a(); } catch { /* SOLIDWORKS has torn it down */ }
        }

        /// <summary>
        /// In this order: nothing runs any more, SOLIDWORKS tells us nothing any more, the
        /// pane goes, its window goes, the references go. Each on its own, so one that fails
        /// does not keep the rest. Nothing waits: not for the finalizers either, which have
        /// references to give back on this very thread. The Dispatcher is left alone, as
        /// SOLIDWORKS uses WPF itself.
        /// </summary>
        public bool DisconnectFromSW()
        {
            Let(Quiet);
            var ev = _swEvents;
            _swEvents = null;
            if (ev != null)
            {
                Let(() => ev.ActiveModelDocChangeNotify -= OnActiveModelDocChange);
                Let(() => ev.InterfaceBrightnessThemeChangeNotify -= OnTheme);
                Let(() => ev.OnIdleNotify -= OnIdle);
                Let(() => ev.DestroyNotify -= OnDestroy);
            }
            var control = _control;
            _control = null;
            Let(() => control?.Dispose());
            var pane = _taskpane;
            _taskpane = null;
            if (pane != null)
            {
                Let(() => pane.DeleteView());
                // Ours alone.
                Let(() => Marshal.FinalReleaseComObject(pane));
            }
            _host = null;
            var sw = _sw;
            _sw = null;
            // Shared with every other add-in here: only what we were given is given back.
            if (sw != null) Let(() => Marshal.ReleaseComObject(sw));
            return true;
        }
    }
}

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
                _control = new HeliosVaultControl(new SwHost(_sw));
                _taskpane.DisplayWindowFromHandlex64(_control.Handle.ToInt64());
                // It has a parent now, and nobody sizes it while no document is open.
                _control.Fit();

                // `as` (not a hard cast) so a wrapper that does not expose the event
                // interface just degrades to the control's polling.
                _swEvents = ThisSW as SldWorks;
                if (_swEvents != null)
                {
                    _swEvents.ActiveModelDocChangeNotify += OnActiveModelDocChange;
                    _swEvents.FileOpenPostNotify += OnFileOpenPost;
                    _swEvents.FileCloseNotify += OnFileClose;
                    _swEvents.InterfaceBrightnessThemeChangeNotify += OnTheme;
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

        // 0 = handled OK; never abort SOLIDWORKS's own handling.
        private int OnActiveModelDocChange() { _control?.DocChanged(); return 0; }
        private int OnFileOpenPost(string fileName) { _control?.DocChanged(); return 0; }
        private int OnFileClose(string fileName, int reason) { _control?.DocChanged(); return 0; }
        private int OnTheme(int theme, ref object colors) { _control?.ThemeChanged(); return 0; }

        public bool DisconnectFromSW()
        {
            try
            {
                if (_swEvents != null)
                {
                    try
                    {
                        _swEvents.ActiveModelDocChangeNotify -= OnActiveModelDocChange;
                        _swEvents.FileOpenPostNotify -= OnFileOpenPost;
                        _swEvents.FileCloseNotify -= OnFileClose;
                        _swEvents.InterfaceBrightnessThemeChangeNotify -= OnTheme;
                    }
                    catch { /* SW already torn down */ }
                    _swEvents = null;
                }
                // Before the pane goes: stops the poll and lets go of the WPF surface.
                _control?.Dispose();
                _control = null;
                if (_taskpane != null)
                {
                    _taskpane.DeleteView();
                    Marshal.ReleaseComObject(_taskpane);
                    _taskpane = null;
                }
                if (_sw != null)
                {
                    Marshal.ReleaseComObject(_sw);
                    _sw = null;
                }
                GC.Collect();
                GC.WaitForPendingFinalizers();
            }
            catch { /* SOLIDWORKS is closing */ }
            return true;
        }
    }
}

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using SolidWorks.Interop.sldworks;
using SolidWorks.Interop.swconst;

namespace HeliosVault
{
    /// <summary>
    /// SolidWorks, for the pane. Every call is made on SolidWorks's own thread and catches
    /// what it throws: SolidWorks refuses calls while it rebuilds or shows a dialog, and an
    /// exception that got out of an add-in would end it.
    /// </summary>
    internal sealed class SwHost : ISwHost
    {
        private readonly ISldWorks _sw;

        public SwHost(ISldWorks sw) { _sw = sw; }

        private static T Try<T>(Func<T> f, T or)
        {
            try { return f(); } catch { return or; }
        }

        private static string Win(string path) => (path ?? "").Replace('/', '\\');
        private static bool Same(string a, string b) => string.Equals(Win(a), Win(b), StringComparison.OrdinalIgnoreCase);

        /// <summary>`Part1^Assembly.SLDPRT` is a part saved inside an assembly; on disk it is in a temporary folder.</summary>
        private static bool VirtualName(string path) => !string.IsNullOrEmpty(path) && VaultItem.FileName(path).IndexOf('^') >= 0;

        /// <summary>The open document of this path. Asked by path, never taken by name: another folder may hold one of the same name.</summary>
        private IModelDoc2 Find(string path)
        {
            if (string.IsNullOrEmpty(path)) return null;
            var p = Win(path);
            var d = Try(() => _sw.GetOpenDocumentByName(p) as IModelDoc2, null);
            if (d != null && Same(Try(() => d.GetPathName(), null), p)) return d;
            if (Try(() => _sw.GetDocuments(), null) is object[] docs)
                foreach (var o in docs)
                    if (o is IModelDoc2 m && Same(Try(() => m.GetPathName(), null), p)) return m;
            return null;
        }

        private DocInfo _lastActive;

        /// <summary>Busy is not "nothing open": the last answer stands, or a note being typed would go.</summary>
        public DocInfo Active() => Try(() => _lastActive = LookActive(), _lastActive);

        private DocInfo LookActive()
        {
            var d = _sw.IActiveDoc2;
            if (d == null) return null;
            var path = d.GetPathName();
            return new DocInfo
            {
                Path = string.IsNullOrEmpty(path) ? null : path,
                Title = Try(() => d.GetTitle(), null),
                Dirty = Try(() => d.GetSaveFlag(), false),
                IsAssembly = Try(() => d.GetType(), 0) == (int)swDocumentTypes_e.swDocASSEMBLY,
                Virtual = VirtualName(path),
            };
        }

        public List<PartInfo> Parts()
        {
            try
            {
                var d = _sw.IActiveDoc2;
                if (d == null || d.GetType() != (int)swDocumentTypes_e.swDocASSEMBLY || !(d is IAssemblyDoc asm)) return null;
                var by = new Dictionary<string, PartInfo>(StringComparer.OrdinalIgnoreCase);
                if (!(asm.GetComponents(false) is object[] all)) return new List<PartInfo>(); // an empty assembly has none
                foreach (var o in all)
                {
                    if (!(o is IComponent2 c)) continue;
                    var p = Try(() => c.GetPathName(), null);
                    if (string.IsNullOrEmpty(p)) continue;
                    // A suppressed one is no copy of it: the file is listed for it once, and not counted.
                    bool off = Try(() => c.IsSuppressed(), false);
                    if (!by.TryGetValue(p, out var i))
                        by[p] = i = new PartInfo { Path = p, Virtual = VirtualName(p) || Try(() => c.IsVirtual, false), Load = off ? Load.Suppressed : LoadOf(c) };
                    else if (!off && i.Load != Load.Loaded)
                    {
                        // Once in full is enough for it to be there.
                        var l = LoadOf(c);
                        if (l < i.Load) i.Load = l;
                    }
                    if (!off) i.Count++;
                }
                return new List<PartInfo>(by.Values);
            }
            catch { return null; }
        }

        /// <summary>Nothing is loaded to find out.</summary>
        private static Load LoadOf(IComponent2 c)
        {
            switch ((swComponentSuppressionState_e)Try(() => c.GetSuppression2(), (int)swComponentSuppressionState_e.swComponentFullyResolved))
            {
                case swComponentSuppressionState_e.swComponentSuppressed: return Load.Suppressed;
                case swComponentSuppressionState_e.swComponentLightweight:
                case swComponentSuppressionState_e.swComponentFullyLightweight: return Load.Lightweight;
            }
            return Try(() => (object)c.GetModelDoc2() != null, false) ? Load.Loaded : Load.NotLoaded;
        }

        public int Year() => Try(() => int.TryParse((_sw.RevisionNumber() ?? "").Split('.')[0], out var n) && n > 20 ? n + 1992 : 0, 0);

        public string Mode() => Try(() =>
            _sw.IActiveDoc2 is IAssemblyDoc a && a.GetLargeDesignReviewState() != (int)swLargeDesignReviewState_e.swLargeDesignReviewState_None ? "Large Design Review"
            : _sw.IActiveDoc2 != null && _sw.IActiveDoc2.IsOpenedViewOnly() ? "view only" : null, null);

        /// <summary>The last report, for documents that do not answer this time.</summary>
        private List<SwDocState> _lastUnsaved = new List<SwDocState>();

        /// <summary>
        /// Every document in memory with unsaved changes, visible or loaded behind another
        /// one: editing a part makes SOLIDWORKS change the assemblies that reference it, also
        /// ones nobody opened. Null: SOLIDWORKS would not say.
        /// </summary>
        public List<SwDocState> Unsaved()
        {
            var list = new List<SwDocState>();
            var open = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var answered = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            bool allNamed = true;
            try
            {
                if (!(_sw.GetDocuments() is object[] docs)) { _lastUnsaved = list; return list; } // none open
                foreach (var o in docs)
                {
                    if (!(o is IModelDoc2 doc)) continue;
                    string path = null;
                    try
                    {
                        path = doc.GetPathName();
                        if (string.IsNullOrEmpty(path)) continue; // never saved
                        open.Add(path);
                        if (!VirtualName(path) && doc.GetSaveFlag())
                            list.Add(new SwDocState { Path = path, Dirty = true, ReadOnly = doc.IsOpenedReadOnly(), Visible = doc.Visible });
                        answered.Add(path);
                    }
                    // Busy or closing. One that does not answer must not silence the rest,
                    // nor be taken for saved: what it last said stands (below).
                    catch { if (path == null) allNamed = false; }
                }
            }
            catch { return null; } // SOLIDWORKS is busy: next time
            foreach (var was in _lastUnsaved)
            {
                if (answered.Contains(was.Path)) continue;
                // Not among the open ones, and all of those gave their names: it was closed.
                if (allNamed && !open.Contains(was.Path)) continue;
                if (!list.Exists(x => string.Equals(x.Path, was.Path, StringComparison.OrdinalIgnoreCase))) list.Add(was);
            }
            _lastUnsaved = list;
            return list;
        }

        public bool IsOpen(string path) => Find(path) != null;

        public bool? IsDirty(string path)
        {
            var d = Find(path);
            if (d == null) return false;
            return Try(() => (bool?)d.GetSaveFlag(), null);
        }

        public bool Save(string path)
        {
            var d = Find(path);
            if (d == null) return true;
            return Try(() =>
            {
                if (!d.GetSaveFlag()) return true;
                int err = 0, warn = 0;
                return d.Save3((int)swSaveAsOptions_e.swSaveAsOptions_Silent, ref err, ref warn) && err == 0;
            }, false);
        }

        /// <summary>
        /// SOLIDWORKS keeps a document read-only for as long as it is open, also once the
        /// file on disk is not. SetReadOnlyState flips it in place, with no reload.
        /// </summary>
        public void SetWritable(string path, bool writable)
        {
            var d = Find(path);
            if (d == null) return;
            if (Try(() => d.IsOpenedReadOnly(), writable) != writable) return; // it is already
            if (Try(() => d.SetReadOnlyState(!writable), false) || !writable) return;
            // It would not: reading it again from the file, which is writable now, does it.
            // That drops what is in memory, so only when that is nothing.
            if (Try(() => d.GetSaveFlag(), true)) return;
            // An assembly may bring what it uses along: not while any of that is unsaved.
            if (TypeOf(path) != (int)swDocumentTypes_e.swDocPART && (Unsaved()?.Count ?? 1) > 0) return;
            Try(() => d.ReloadOrReplace(false, d.GetPathName(), true), 0);
        }

        public bool ReleaseFile(string path)
        {
            var d = Find(path);
            if (d == null) return false;
            return Try(() => { d.ForceReleaseLocks(); return true; }, false);
        }

        public bool Reload(string path, bool readOnly, bool discard)
        {
            var d = Find(path);
            if (d == null) return true; // closed meanwhile: there is nothing older on show
            if (!discard && Try(() => d.GetSaveFlag(), true)) return false;
            var r = (swComponentReloadError_e)Try(() => d.ReloadOrReplace(readOnly, Win(path), true), (int)swComponentReloadError_e.swUnexpectedError);
            return r == swComponentReloadError_e.swReloadOkay || r == swComponentReloadError_e.swDocumentNotChanged || r == swComponentReloadError_e.swReadOnlyChanged;
        }

        private static int TypeOf(string path)
        {
            var n = (path ?? "").ToLowerInvariant();
            return n.EndsWith(".sldprt") ? (int)swDocumentTypes_e.swDocPART
                : n.EndsWith(".sldasm") ? (int)swDocumentTypes_e.swDocASSEMBLY
                : n.EndsWith(".slddrw") ? (int)swDocumentTypes_e.swDocDRAWING : (int)swDocumentTypes_e.swDocNONE;
        }

        private string OpenDoc(string path)
        {
            if (Find(path) != null) return null;
            var name = VaultItem.FileName(path);
            int err = 0, warn = 0;
            var d = _sw.OpenDoc6(Win(path), TypeOf(path), (int)swOpenDocOptions_e.swOpenDocOptions_Silent, "", ref err, ref warn);
            if (d != null) return null;
            if ((err & (int)swFileLoadError_e.swFutureVersion) != 0) return name + " was saved in a newer SolidWorks than this one.";
            if ((err & (int)swFileLoadError_e.swFileWithSameTitleAlreadyOpen) != 0) return "Another file called " + name + " is open. Close it first.";
            if ((err & (int)swFileLoadError_e.swFileNotFoundError) != 0) return name + " is not on this computer. Get it first.";
            if ((err & (int)swFileLoadError_e.swApplicationBusy) != 0) return "SolidWorks is busy. Try again in a moment.";
            return "SolidWorks could not open " + name + ".";
        }

        public string Open(string path)
        {
            try
            {
                if (!File.Exists(Win(path))) return VaultItem.FileName(path) + " is not on this computer. Get it first.";
                if (TypeOf(path) == (int)swDocumentTypes_e.swDocNONE)
                {
                    Process.Start(new ProcessStartInfo(Win(path)) { UseShellExecute = true });
                    return null;
                }
                var why = OpenDoc(path);
                if (why != null) return why;
                int err = 0;
                _sw.ActivateDoc3(Win(path), false, (int)swRebuildOnActivation_e.swDontRebuildActiveDoc, ref err);
                return null;
            }
            catch { return "SolidWorks could not open " + VaultItem.FileName(path) + "."; }
        }

        public List<string> Recent() => Try(() =>
        {
            var list = new List<string>();
            if (_sw.GetRecentFiles() is object[] all)
                foreach (var o in all) if (o is string s && s.Length > 0) list.Add(s);
            return list;
        }, null);

        /// <summary>SolidWorks's own picture of a file. It writes it to a file, so that is where it goes first.</summary>
        public byte[] Preview(string path) => Try(() =>
        {
            var to = Path.Combine(Path.GetTempPath(), "helios-preview-" + Guid.NewGuid().ToString("N") + ".bmp");
            try
            {
                if (!_sw.GetPreviewBitmapFile(Win(path), "", to) || !File.Exists(to)) return null;
                return new FileInfo(to).Length < 8 * 1024 * 1024 ? File.ReadAllBytes(to) : null;
            }
            finally { Try(() => { File.Delete(to); return true; }, false); }
        }, null);

        public List<KeyValuePair<string, string>> Facts()
        {
            var list = new List<KeyValuePair<string, string>>();
            void Add(string k, string v) { if (!string.IsNullOrWhiteSpace(v) && list.Count < 24) list.Add(new KeyValuePair<string, string>(k, v.Trim())); }
            try
            {
                var d = _sw.IActiveDoc2;
                if (d == null) return list;
                var config = Try(() => d.ConfigurationManager?.ActiveConfiguration?.Name, null);
                if (d is IPartDoc part) Add("Material", Try(() => part.GetMaterialPropertyName2(config ?? "", out _), null));
                Add("Configuration", config);
                // What the part's own configuration says comes before what the file says.
                var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var c in config == null ? new[] { "" } : new[] { config, "" })
                {
                    var props = Try(() => d.Extension.get_CustomPropertyManager(c) as ICustomPropertyManager, null);
                    if (props == null || !(Try(() => props.GetNames(), null) is object[] names)) continue;
                    foreach (var o in names)
                    {
                        if (!(o is string name) || !seen.Add(name)) continue;
                        // As it is now: never worked out anew, which could mean a rebuild.
                        string val = null, resolved = null;
                        Try(() => props.Get5(name, true, out val, out resolved, out _), 0);
                        Add(name, string.IsNullOrEmpty(resolved) ? val : resolved);
                    }
                }
            }
            catch { /* what was read is shown */ }
            return list;
        }

        public string Mass() => Try(() =>
        {
            var m = _sw.IActiveDoc2?.Extension?.CreateMassProperty();
            if (m == null) return null;
            double kg = m.Mass;
            return kg <= 0 ? null : kg >= 1 ? kg.ToString("0.000") + " kg" : (kg * 1000).ToString("0.0") + " g";
        }, null);

        public List<ExportKind> Exports() => Try(() =>
        {
            var d = _sw.IActiveDoc2;
            var list = new List<ExportKind>();
            switch (d == null ? 0 : d.GetType())
            {
                case (int)swDocumentTypes_e.swDocPART:
                    list.Add(new ExportKind("STEP", ".step"));
                    list.Add(new ExportKind("Flat pattern DXF", ".dxf"));
                    break;
                case (int)swDocumentTypes_e.swDocASSEMBLY:
                    list.Add(new ExportKind("STEP", ".step"));
                    break;
                case (int)swDocumentTypes_e.swDocDRAWING:
                    list.Add(new ExportKind("PDF", ".pdf"));
                    list.Add(new ExportKind("DXF", ".dxf"));
                    break;
            }
            return list;
        }, new List<ExportKind>());

        public string Export(ExportKind kind, string to)
        {
            try
            {
                var d = _sw.IActiveDoc2;
                if (d == null) return "No document is open.";
                if (File.Exists(to)) return "There is already a file called " + Path.GetFileName(to) + ".";
                bool ok;
                if (d is IPartDoc part && kind.Ext == ".dxf")
                {
                    // Sheet metal only: 1 is the flat pattern's outline.
                    ok = part.ExportToDWG2(to, d.GetPathName(), (int)swExportToDWG_e.swExportToDWG_ExportSheetMetal, true, null, false, false, 1, null);
                    return ok && File.Exists(to) ? null : "SolidWorks made no flat pattern. Is it a sheet metal part?";
                }
                int err = 0, warn = 0;
                // Copy: the open document stays the file it is.
                ok = d.Extension.SaveAs(to, (int)swSaveAsVersion_e.swSaveAsCurrentVersion,
                    (int)(swSaveAsOptions_e.swSaveAsOptions_Silent | swSaveAsOptions_e.swSaveAsOptions_Copy), null, ref err, ref warn);
                return ok && err == 0 && File.Exists(to) ? null : "SolidWorks could not export it.";
            }
            catch { return "SolidWorks could not export it."; }
        }

        public string PickFolder(string title, string from)
        {
            try
            {
                using (var f = new System.Windows.Forms.FolderBrowserDialog { Description = title, ShowNewFolderButton = true })
                {
                    if (!string.IsNullOrEmpty(from)) f.SelectedPath = from;
                    return f.ShowDialog() == System.Windows.Forms.DialogResult.OK ? f.SelectedPath : null;
                }
            }
            catch { return null; }
        }

        public bool FileExists(string path) => Try(() => File.Exists(Win(path)), false);

        public string Insert(string path)
        {
            var name = VaultItem.FileName(path);
            try
            {
                var front = _sw.IActiveDoc2;
                if (front == null || front.GetType() != (int)swDocumentTypes_e.swDocASSEMBLY || !(front is IAssemblyDoc asm)) return "Open an assembly first.";
                if (!File.Exists(Win(path))) return name + " is not on this computer. Get it first.";
                int type = TypeOf(path);
                if (type != (int)swDocumentTypes_e.swDocPART && type != (int)swDocumentTypes_e.swDocASSEMBLY) return "Only parts and assemblies can be inserted.";
                // It has to be in memory first; not in a window of its own.
                _sw.DocumentVisible(false, type);
                string why;
                try { why = OpenDoc(path); }
                finally { Try(() => { _sw.DocumentVisible(true, type); return true; }, false); }
                if (why != null) return why;
                return asm.AddComponent5(Win(path), (int)swAddComponentConfigOptions_e.swAddComponentConfigOptions_CurrentSelectedConfig, "", false, "", 0, 0, 0) != null
                    ? null : "SolidWorks did not put " + name + " in the assembly.";
            }
            catch { return "SolidWorks did not put " + name + " in the assembly."; }
        }

        public bool? IsDark()
        {
            try
            {
                object colors;
                int theme = _sw.GetInterfaceBrightnessThemeColors(out colors);
                // The colour itself, as Medium is neither: the ground SolidWorks's own panes are on.
                if (colors is Array a && a.Length > (int)swInterfaceBrightnessColor_e.swIBColor_FeatureMgrBkgnd)
                {
                    int c = Convert.ToInt32(a.GetValue((int)swInterfaceBrightnessColor_e.swIBColor_FeatureMgrBkgnd));
                    double lum = .299 * (c & 255) + .587 * ((c >> 8) & 255) + .114 * ((c >> 16) & 255);
                    return lum < 110;
                }
                return theme == (int)swInterfaceBrightnessTheme_e.swInterfaceBrightnessTheme_Dark;
            }
            catch { return null; }
        }

        public void ShowInExplorer(string path)
        {
            try
            {
                var p = Win(path);
                if (File.Exists(p)) Process.Start("explorer.exe", "/select,\"" + p + "\"");
                else if (Directory.Exists(Path.GetDirectoryName(p))) Process.Start("explorer.exe", "\"" + Path.GetDirectoryName(p) + "\"");
            }
            catch { /* Explorer says its own */ }
        }

        public void Copy(string text)
        {
            try { System.Windows.Forms.Clipboard.SetText(text ?? ""); } catch { /* somebody else holds the clipboard */ }
        }

        private static string HeliosExe => Path.Combine(System.Environment.GetFolderPath(System.Environment.SpecialFolder.LocalApplicationData), "Helios", "helios-desktop.exe");
        public bool CanStartHelios => Try(() => File.Exists(HeliosExe), false);

        public void StartHelios()
        {
            // One Helios runs at a time: a second start brings the first one's window up.
            try { Process.Start(new ProcessStartInfo(HeliosExe) { UseShellExecute = true }); } catch { /* the pane still says that it is not running */ }
        }
    }
}

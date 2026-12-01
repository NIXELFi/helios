using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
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
        private ISldWorks _sw;

        public SwHost(ISldWorks sw)
        {
            _sw = sw;
            // Asked once, while it is sure to be there.
            try { var f = sw.IFrameObject(); _frame = new IntPtr(f.GetHWndx64()); Done(f); } catch { _frame = IntPtr.Zero; }
        }

        /// <summary>SolidWorks closes: everything below answers as if there were nothing.</summary>
        public void Drop()
        {
            if (_sw != null) _kept = _sw;
            _sw = null;
            _lastActive = null;
        }
        private ISldWorks _kept;

        /// <summary>It did not close after all.</summary>
        public void Take() { if (_sw == null) _sw = _kept; }

        /// <summary>SolidWorks's window is there to be seen.</summary>
        public bool WindowThere => _frame != IntPtr.Zero && IsWindow(_frame) && IsWindowVisible(_frame);
        [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr h);

        /// <summary>
        /// What was got from SolidWorks and is done with. Left to the garbage collector it can
        /// hold a document that was closed long ago; with an assembly, thousands of them.
        /// Given back as often as it was got, so another add-in's own stays.
        /// </summary>
        private static void Done(object o)
        {
            try { if (o != null && Marshal.IsComObject(o)) Marshal.ReleaseComObject(o); } catch { /* it is gone */ }
        }

        // -- when it can be asked ------------------------------------------------------

        [DllImport("user32.dll")] private static extern bool IsWindowEnabled(IntPtr h);
        [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr h);
        private readonly IntPtr _frame;
        private bool _started;

        /// <summary>A question of its own open (its window is disabled then), starting, or closing: no.</summary>
        public bool Calm
        {
            get
            {
                if (_sw == null) return false;
                if (_frame != IntPtr.Zero && (!IsWindow(_frame) || !IsWindowEnabled(_frame))) return false;
                return _started || (_started = Try(() => _sw.StartupProcessCompleted, false));
            }
        }

        private readonly IdleGate _gate = new IdleGate();
        public void Idled() => _gate.Idled();
        public bool RestedNow => Calm && _gate.Lately;
        public System.Threading.Tasks.Task Idle() => _sw == null ? System.Threading.Tasks.Task.CompletedTask : _gate.Next();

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
            Done(d);
            // Not by its path: looked for among all of them, for a moment. Only what is meant
            // comes here (`Must`), never a poll, and not once per file of a list.
            if (!(Try(() => _sw.GetDocuments(), null) is object[] docs)) return null;
            IModelDoc2 found = null;
            var watch = Stopwatch.StartNew();
            foreach (var o in docs)
            {
                if (found == null && watch.ElapsedMilliseconds < 400 && o is IModelDoc2 m && Same(Try(() => m.GetPathName(), null), p)) found = m;
                else Done(o);
            }
            if (found != null) return found;
            return null;
        }

        /// <summary>Do something with the open document of this path, and give it back. `or` when it is not open.</summary>
        private T With<T>(string path, T or, Func<IModelDoc2, T> use)
        {
            IModelDoc2 d = null;
            try
            {
                d = Find(path); // given back
                return d == null ? or : use(d);
            }
            finally { Done(d); }
        }

        /// <summary>Do something with the document in front, and give it back. It may be null.</summary>
        private T Front<T>(Func<IModelDoc2, T> use)
        {
            IModelDoc2 d = null;
            try
            {
                d = _sw.IActiveDoc2; // given back
                return use(d);
            }
            finally { Done(d); }
        }

        private DocInfo _lastActive;

        /// <summary>Busy is not "nothing open": the last answer stands, or a note being typed would go.</summary>
        public DocInfo Active() => Try(() => _lastActive = LookActive(), _lastActive);

        private DocInfo LookActive() => Front(d =>
        {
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
        });

        public bool PartsCut { get; private set; }

        public List<PartInfo> Parts()
        {
            PartsCut = false;
            try { return Front(PartsOf); }
            catch { return null; }
        }

        private List<PartInfo> PartsOf(IModelDoc2 d)
        {
            {
                if (d == null || d.GetType() != (int)swDocumentTypes_e.swDocASSEMBLY || !(d is IAssemblyDoc asm)) return null;
                var by = new Dictionary<string, PartInfo>(StringComparer.OrdinalIgnoreCase);
                if (!(asm.GetComponents(false) is object[] all)) return new List<PartInfo>(); // an empty assembly has none
                var watch = Stopwatch.StartNew();
                foreach (var o in all)
                {
                    try
                    {
                        // SolidWorks waits for this: no longer than this, however large it is.
                        if (PartsCut || (PartsCut = watch.ElapsedMilliseconds > 2500)) continue;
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
                    finally { Done(o); }
                }
                return new List<PartInfo>(by.Values);
            }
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
            var m = Try(() => (object)c.GetModelDoc2(), null);
            var l = m != null ? Load.Loaded : Load.NotLoaded;
            Done(m);
            return l;
        }

        public int Year() => Try(() => int.TryParse((_sw.RevisionNumber() ?? "").Split('.')[0], out var n) && n > 20 ? n + 1992 : 0, 0);

        public string Mode() => Try(() => Front(d =>
            d is IAssemblyDoc a && a.GetLargeDesignReviewState() != (int)swLargeDesignReviewState_e.swLargeDesignReviewState_None ? "Large Design Review"
            : d != null && d.IsOpenedViewOnly() ? "view only" : null), null);

        /// <summary>The last report, for documents that do not answer this time.</summary>
        private List<SwDocState> _lastUnsaved = new List<SwDocState>();
        private int _nextDoc;

        /// <summary>
        /// Every document in memory with unsaved changes, visible or loaded behind another
        /// one: editing a part makes SOLIDWORKS change the assemblies that reference it, also
        /// ones nobody opened. Null: SOLIDWORKS would not say.
        /// </summary>
        public List<SwDocState> Unsaved(bool all = false)
        {
            var list = new List<SwDocState>();
            var open = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var answered = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            bool allNamed = true;
            try
            {
                if (!(_sw.GetDocuments() is object[] docs)) { _lastUnsaved = list; return list; } // none open
                var watch = Stopwatch.StartNew();
                // Where it was cut short last time, it goes on from.
                int from = docs.Length == 0 ? 0 : _nextDoc % docs.Length;
                for (int n = 0; n < docs.Length; n++)
                {
                    int at = (from + n) % docs.Length;
                    var o = docs[at];
                    bool late = !all && watch.ElapsedMilliseconds > 120;
                    if (late) { allNamed = false; if (_nextDoc < 0) _nextDoc = at; }
                    else if (n == 0) _nextDoc = -1;
                    if (late || !(o is IModelDoc2 doc)) { Done(o); continue; }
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
                    finally { Done(o); }
                }
                if (_nextDoc < 0) _nextDoc = 0;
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

        public bool IsOpen(string path) => With(path, false, d => true);

        public bool? IsDirty(string path) => With(path, (bool?)false, d => Try(() => (bool?)d.GetSaveFlag(), null));

        public bool Save(string path) => With(path, true, d => Try(() =>
        {
            if (!d.GetSaveFlag()) return true;
            int err = 0, warn = 0;
            return d.Save3((int)swSaveAsOptions_e.swSaveAsOptions_Silent, ref err, ref warn) && err == 0;
        }, false));

        /// <summary>
        /// SOLIDWORKS keeps a document read-only for as long as it is open, also once the
        /// file on disk is not. SetReadOnlyState flips it in place, with no reload.
        /// </summary>
        public void SetWritable(string path, bool writable) => With(path, 0, d =>
        {
            if (Try(() => d.IsOpenedReadOnly(), writable) != writable) return 0; // it is already
            if (Try(() => d.SetReadOnlyState(!writable), false) || !writable) return 0;
            // It would not: reading it again from the file, which is writable now, does it.
            // That drops what is in memory, so only when that is nothing.
            if (Try(() => d.GetSaveFlag(), true)) return 0;
            // An assembly may bring what it uses along: not while any of that is unsaved. Asked
            // last, right before.
            if (TypeOf(path) != (int)swDocumentTypes_e.swDocPART && (Unsaved(all: true)?.Count ?? 1) > 0) return 0;
            return Try(() => d.ReloadOrReplace(false, d.GetPathName(), true), 0);
        });

        public bool ReleaseFile(string path) => With(path, false, d => Try(() => { d.ForceReleaseLocks(); return true; }, false));

        // Not open: closed meanwhile, so there is nothing older on show.
        public bool Reload(string path, bool readOnly, bool discard) => With(path, true, d =>
        {
            if (!discard && Try(() => d.GetSaveFlag(), true)) return false;
            var r = (swComponentReloadError_e)Try(() => d.ReloadOrReplace(readOnly, Win(path), true), (int)swComponentReloadError_e.swUnexpectedError);
            return r == swComponentReloadError_e.swReloadOkay || r == swComponentReloadError_e.swDocumentNotChanged || r == swComponentReloadError_e.swReadOnlyChanged;
        });

        private static int TypeOf(string path)
        {
            var n = (path ?? "").ToLowerInvariant();
            return n.EndsWith(".sldprt") ? (int)swDocumentTypes_e.swDocPART
                : n.EndsWith(".sldasm") ? (int)swDocumentTypes_e.swDocASSEMBLY
                : n.EndsWith(".slddrw") ? (int)swDocumentTypes_e.swDocDRAWING : (int)swDocumentTypes_e.swDocNONE;
        }

        private string OpenDoc(string path)
        {
            if (IsOpen(path)) return null;
            var name = VaultItem.FileName(path);
            int err = 0, warn = 0;
            var d = _sw.OpenDoc6(Win(path), TypeOf(path), (int)swOpenDocOptions_e.swOpenDocOptions_Silent, "", ref err, ref warn); // given back
            bool opened = d != null;
            Done(d);
            if (opened) return null;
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
                // Nothing in a vault is ever run: whoever put it there chose what it does.
                if (TypeOf(path) == (int)swDocumentTypes_e.swDocNONE)
                {
                    ShowInExplorer(path);
                    return null;
                }
                var why = OpenDoc(path);
                if (why != null) return why;
                int err = 0;
                Done((object)_sw.ActivateDoc3(Win(path), false, (int)swRebuildOnActivation_e.swDontRebuildActiveDoc, ref err));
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
                return Front(d =>
                {
                    if (d == null) return list;
                    string config = null;
                    IConfigurationManager cm = null;
                    IConfiguration active = null;
                    try { cm = d.ConfigurationManager; active = cm?.ActiveConfiguration; config = active?.Name; }
                    catch { /* it has none to say */ }
                    finally { Done(active); Done(cm); }
                    if (d is IPartDoc part) Add("Material", Try(() => part.GetMaterialPropertyName2(config ?? "", out _), null));
                    Add("Configuration", config);
                    // What the part's own configuration says comes before what the file says.
                    var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    var ext = Try(() => d.Extension, null);
                    try
                    {
                        foreach (var c in config == null ? new[] { "" } : new[] { config, "" })
                        {
                            var props = Try(() => ext?.get_CustomPropertyManager(c) as ICustomPropertyManager, null); // given back
                            try
                            {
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
                            finally { Done(props); }
                        }
                    }
                    finally { Done(ext); }
                    return list;
                });
            }
            catch { return list; } // what was read is shown
        }

        public string Mass() => Try(() => Front(d =>
        {
            if (d == null) return null;
            IModelDocExtension ext = null;
            IMassProperty m = null;
            try
            {
                ext = d.Extension;
                m = ext?.CreateMassProperty() as IMassProperty; // given back
                if (m == null) return null;
                double kg = m.Mass;
                return kg <= 0 ? null : kg >= 1 ? kg.ToString("0.000") + " kg" : (kg * 1000).ToString("0.0") + " g";
            }
            finally { Done(m); Done(ext); }
        }), null);

        public List<ExportKind> Exports() => Try(() => Front(d =>
        {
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
        }), new List<ExportKind>());

        public string Export(ExportKind kind, string to)
        {
            try { return Front(d => ExportOf(d, kind, to)); }
            catch { return "SolidWorks could not export it."; }
        }

        private static string ExportOf(IModelDoc2 d, ExportKind kind, string to)
        {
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
            IModelDocExtension ext = null;
            try
            {
                // Copy: the open document stays the file it is.
                ext = d.Extension;
                ok = ext.SaveAs(to, (int)swSaveAsVersion_e.swSaveAsCurrentVersion,
                    (int)(swSaveAsOptions_e.swSaveAsOptions_Silent | swSaveAsOptions_e.swSaveAsOptions_Copy), null, ref err, ref warn);
            }
            finally { Done(ext); }
            return ok && err == 0 && File.Exists(to) ? null : "SolidWorks could not export it.";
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
            try { return Front(front => InsertIn(front, path, name)); }
            catch { return "SolidWorks did not put " + name + " in the assembly."; }
        }

        private string InsertIn(IModelDoc2 front, string path, string name)
        {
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
            var c = asm.AddComponent5(Win(path), (int)swAddComponentConfigOptions_e.swAddComponentConfigOptions_CurrentSelectedConfig, "", false, "", 0, 0, 0); // given back
            bool put = c != null;
            Done(c);
            return put ? null : "SolidWorks did not put " + name + " in the assembly.";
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

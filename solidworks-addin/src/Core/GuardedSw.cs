using System;
using System.Collections.Generic;
using System.Threading.Tasks;

namespace HeliosVault
{
    /// <summary>
    /// SolidWorks, while it can be asked and until the pane is closed. What was still waited
    /// for then comes back to a pane that is gone: it finds nothing to touch here. Nothing
    /// that SolidWorks throws gets out.
    ///
    /// What is only looked at is skipped while SolidWorks is busy, and what was known stands.
    /// A call that is under way may let timers through (SolidWorks handles messages in the
    /// middle of a load or a rebuild), so one is never made inside another.
    /// </summary>
    internal sealed class GuardedSw : ISwHost
    {
        private readonly ISwHost _sw;
        private volatile bool _closed;
        private int _depth;
        /// <summary>It said nothing for a while: it is at something. Not asked until it rests.</summary>
        public bool Hold;

        public GuardedSw(ISwHost sw) { _sw = sw; }

        public bool Closed { get => _closed; set => _closed = value; }

        private bool Can => !_closed && _depth == 0 && SafeCalm();
        private bool SafeCalm() { try { return _sw.Calm; } catch { return false; } }
        public bool Calm => Can;
        public Task Idle()
        {
            if (_closed) return Task.CompletedTask;
            try { return _sw.Idle(); } catch { return Task.CompletedTask; }
        }
        public bool RestedNow
        {
            get { try { return Can && _sw.RestedNow; } catch { return false; } }
        }

        /// <summary>Windows's own loop for a drag: as one long call.</summary>
        public void Enter() => _depth++;
        public void Leave() => _depth--;

        public bool PartsCut { get { try { return !_closed && _sw.PartsCut; } catch { return false; } } }

        private T Do<T>(Func<T> ask, T otherwise)
        {
            _depth++;
            try { return ask(); }
            catch { return otherwise; }
            finally { _depth--; }
        }

        /// <summary>Only looked at.</summary>
        private T Ask<T>(Func<T> ask, T otherwise) => Hold || !Can ? otherwise : Do(ask, otherwise);
        /// <summary>Meant: whoever calls has waited for it to rest.</summary>
        private T Must<T>(Func<T> ask, T otherwise) => _closed ? otherwise : Do(ask, otherwise);
        private void Tell(Action tell) => Must(() => { tell(); return 0; }, 0);

        private DocInfo _active;
        private bool? _dark;
        private int _year;
        private bool? _canStart;
        /// <summary>Busy is not "nothing open": the last answer stands.</summary>
        public DocInfo Active() => _active = Ask(() => _sw.Active(), _active);
        public List<PartInfo> Parts() => Ask(() => _sw.Parts(), null);
        public int Year() => _year != 0 ? _year : _year = Ask(() => _sw.Year(), 0);
        public string Mode() => Ask(() => _sw.Mode(), null);
        public List<SwDocState> Unsaved(bool all = false) => all ? Must(() => _sw.Unsaved(true), null) : Ask(() => _sw.Unsaved(), null);
        public bool IsOpen(string path) => Must(() => _sw.IsOpen(path), false);
        public bool? IsDirty(string path) => Must(() => _sw.IsDirty(path), null);
        public bool Save(string path) => Must(() => _sw.Save(path), false);
        public void SetWritable(string path, bool writable) => Tell(() => _sw.SetWritable(path, writable));
        public bool ReleaseFile(string path) => Must(() => _sw.ReleaseFile(path), false);
        public bool Reload(string path, bool readOnly, bool discard) => Must(() => _sw.Reload(path, readOnly, discard), false);
        public string Open(string path) => Must(() => _sw.Open(path), "SolidWorks could not open it.");
        public string Insert(string path) => Must(() => _sw.Insert(path), "SolidWorks could not insert it.");
        /// <summary>Asked once, and again when SolidWorks says that it changed: every draw wants to know.</summary>
        public bool? IsDark() => _dark ?? (_dark = Must(() => _sw.IsDark(), null));
        public void ForgetLook() => _dark = null;
        public void ShowInExplorer(string path) => Tell(() => _sw.ShowInExplorer(path));
        public void Copy(string text) => Tell(() => _sw.Copy(text));
        public List<string> Recent() => Ask(() => _sw.Recent(), null);
        public byte[] Preview(string path) => Ask(() => _sw.Preview(path), null);
        public List<KeyValuePair<string, string>> Facts() => Ask(() => _sw.Facts(), null);
        public string Mass() => Ask(() => _sw.Mass(), null);
        public List<ExportKind> Exports() => Ask(() => _sw.Exports(), new List<ExportKind>());
        public string Export(ExportKind kind, string to) => Must(() => _sw.Export(kind, to), "SolidWorks could not export it.");
        public string PickFolder(string title, string from) => Must(() => _sw.PickFolder(title, from), null);
        /// <summary>A disk, not SolidWorks: from any thread, and never on SolidWorks's.</summary>
        public bool FileExists(string path) { try { return !_closed && _sw.FileExists(path); } catch { return false; } }
        public bool CanStartHelios => _canStart ?? (_canStart = !_closed && Do(() => _sw.CanStartHelios, false)).Value;
        public void StartHelios() => Tell(() => _sw.StartHelios());
    }
}

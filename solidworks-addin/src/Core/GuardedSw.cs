using System;
using System.Collections.Generic;

namespace HeliosVault
{
    /// <summary>
    /// SolidWorks, until the pane is closed. What was still waited for then comes back to a
    /// pane that is gone: it finds nothing to touch here. Nothing that SolidWorks throws gets
    /// out either.
    /// </summary>
    internal sealed class GuardedSw : ISwHost
    {
        private readonly ISwHost _sw;
        public bool Closed;

        public GuardedSw(ISwHost sw) { _sw = sw; }

        private T Ask<T>(Func<T> ask, T otherwise)
        {
            if (Closed) return otherwise;
            try { return ask(); } catch { return otherwise; }
        }

        private void Tell(Action tell)
        {
            if (Closed) return;
            try { tell(); } catch { /* the document is closing */ }
        }

        public DocInfo Active() => Ask(() => _sw.Active(), null);
        public List<PartInfo> Parts() => Ask(() => _sw.Parts(), null);
        public int Year() => Ask(() => _sw.Year(), 0);
        public string Mode() => Ask(() => _sw.Mode(), null);
        public List<SwDocState> Unsaved() => Ask(() => _sw.Unsaved(), null);
        public bool IsOpen(string path) => Ask(() => _sw.IsOpen(path), false);
        public bool? IsDirty(string path) => Ask(() => _sw.IsDirty(path), null);
        public bool Save(string path) => Ask(() => _sw.Save(path), false);
        public void SetWritable(string path, bool writable) => Tell(() => _sw.SetWritable(path, writable));
        public bool ReleaseFile(string path) => Ask(() => _sw.ReleaseFile(path), false);
        public bool Reload(string path, bool readOnly, bool discard) => Ask(() => _sw.Reload(path, readOnly, discard), false);
        public string Open(string path) => Ask(() => _sw.Open(path), "SolidWorks could not open it.");
        public string Insert(string path) => Ask(() => _sw.Insert(path), "SolidWorks could not insert it.");
        public bool? IsDark() => Ask(() => _sw.IsDark(), null);
        public void ShowInExplorer(string path) => Tell(() => _sw.ShowInExplorer(path));
        public void Copy(string text) => Tell(() => _sw.Copy(text));
        public List<string> Recent() => Ask(() => _sw.Recent(), null);
        public byte[] Preview(string path) => Ask(() => _sw.Preview(path), null);
        public List<KeyValuePair<string, string>> Facts() => Ask(() => _sw.Facts(), null);
        public string Mass() => Ask(() => _sw.Mass(), null);
        public List<ExportKind> Exports() => Ask(() => _sw.Exports(), new List<ExportKind>());
        public string Export(ExportKind kind, string to) => Ask(() => _sw.Export(kind, to), "SolidWorks could not export it.");
        public string PickFolder(string title, string from) => Ask(() => _sw.PickFolder(title, from), null);
        public bool FileExists(string path) => Ask(() => _sw.FileExists(path), false);
        public bool CanStartHelios => Ask(() => _sw.CanStartHelios, false);
        public void StartHelios() => Tell(() => _sw.StartHelios());
    }
}

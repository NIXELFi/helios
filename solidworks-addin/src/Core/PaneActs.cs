using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;

namespace HeliosVault
{
    /// <summary>What can be exported, and how SolidWorks is asked for it.</summary>
    internal sealed class ExportKind
    {
        public string Name;
        public string Ext;
        public ExportKind(string name, string ext) { Name = name; Ext = ext; }
    }

    /// <summary>The things done to a whole assembly, older versions, and exports.</summary>
    internal sealed partial class PaneController
    {
        // -- the whole assembly -------------------------------------------------------

        /// <summary>Mine and changed: what a check-in of the assembly is about. Parts before what uses them.</summary>
        public List<string> PartsToCheckIn() => (Parts ?? new List<VaultItem>())
            .Where(p => p.Tracked && !p.Virtual && p.Sure && p.Who == Who.Me && (p.Dirty || p.Here == Here.Edited))
            .OrderBy(p => Order(p.Name)).Select(p => p.Path).ToList();

        public List<string> PartsToGet() => (Parts ?? new List<VaultItem>())
            .Where(p => p.Tracked && !p.Virtual && p.Sure && p.Who != Who.Me && p.Here == Here.Behind).OrderBy(p => Order(p.Name)).Select(p => p.Path).ToList();

        public List<string> PartsToAdd() => (Parts ?? new List<VaultItem>())
            .Where(p => !p.Tracked && !p.Virtual && p.Match == Match.Exact && !p.Unread && UnderRoot(p.Path) && (p.Load == Load.Loaded || p.OnDisk)).OrderBy(p => Order(p.Name)).Select(p => p.Path).ToList();

        public List<VaultItem> PartsOutside() => (Parts ?? new List<VaultItem>()).Where(p => p.Outside).ToList();

        /// <summary>In the vault, meant by the assembly, and not on this computer. A guess by name is only got, which changes nothing.</summary>
        public List<string> PartsMissing() => (Parts ?? new List<VaultItem>())
            .Where(p => p.Tracked && !p.Virtual && !p.Lost && p.Here == Here.NotHere).OrderBy(p => Order(p.Name)).Select(p => p.Path).ToList();

        /// <summary>Most of its parts are looked for where somebody else had them.</summary>
        public bool LooksElsewhere()
        {
            var all = (Parts ?? new List<VaultItem>()).Where(p => !p.Virtual).ToList();
            return all.Count > 2 && all.Count(p => p.Match != Match.Exact) * 2 > all.Count;
        }

        public int SwYear() => _sw.Year();

        private static int Order(string name)
        {
            var n = (name ?? "").ToLowerInvariant();
            return n.EndsWith(".sldprt") ? 0 : n.EndsWith(".sldasm") ? 1 : 2;
        }

        public Task AddMany(IEnumerable<string> paths) => Over(paths, "Adding", "Added", async f =>
        {
            await Settled();
            if (Guess(f) != null) return Guess(f);
            if (!UnderRoot(f.Path)) return f.Name + " is not in the Helios folder.";
            if (_sw.IsOpen(f.Path) && !_sw.Save(f.Path)) return "SolidWorks could not save it, so it was not added.";
            Now_(Unsure.Kinds.Add, f);
            var r = await _b.Add(f.Path);
            if (!r.Ok) return NotKnown(r, Unsure.Kinds.Add, f) ?? Why(r);
            _done = "It is in the vault, checked out to you. Check it in so others see it.";
            return null;
        });

        // -- older versions -------------------------------------------------------------

        public Task OpenVersion(long num) => Run(async () =>
        {
            var f = File;
            if (f == null || Blocked()) return;
            Note = null;
            Busy = "Getting v" + num + " of " + f.Name;
            Draw();
            BridgeResult r;
            try { r = await _b.VersionCopy(f.Path, num); }
            finally { Busy = null; }
            var path = Json.Str(r.Json, "path");
            if (r.Unknown) Say("This needs a newer Helios.", Tone.Bad);
            else if (!r.Ok || path == null) Say(r.Unsure ? "Helios stopped while getting it. Your file is as it was." : Why(r), Tone.Bad);
            else
            {
                await Settled();
                var why = _sw.Open(path);
                Say(why ?? "v" + num + " is open as a copy to look at. Your file is as it was."
                    + (f.Name.EndsWith(".sldprt", StringComparison.OrdinalIgnoreCase) ? "" : " Its parts are the ones on this computer now."), why == null ? Tone.Good : Tone.Bad);
            }
            Draw();
        });

        // -- the drawing, and the part ----------------------------------------------------

        public void OpenCounterpart()
        {
            var p = Counterpart();
            if (p == null) Say(Doc != null && IsDrawing(Doc.Path) ? "Its part was not found on this computer." : "No drawing of it was found on this computer.", Tone.Bad);
            else Open(p);
            Draw();
        }

        // -- a place to send somebody to ----------------------------------------------------

        public void CopyPlace(string path)
        {
            var p = (path ?? "").Replace('\\', '/');
            var root = (VaultRoot ?? "").Replace('\\', '/').TrimEnd('/');
            if (root.Length > 0 && p.StartsWith(root + "/", StringComparison.OrdinalIgnoreCase)) p = p.Substring(root.Length + 1);
            _sw.Copy(p);
            Say("Copied " + p + ". In Helios, search for it.", Tone.Plain);
            Draw();
        }

        // -- exports -------------------------------------------------------------------------

        private string _exportTo;

        public List<ExportKind> Exports() => Doc?.Path == null || Doc.Virtual ? new List<ExportKind>() : _sw.Exports();

        public void Export(ExportKind kind)
        {
            if (Doc?.Path == null || Busy != null) return;
            _ = AtRest(() => ExportNow(kind));
        }

        private void ExportNow(ExportKind kind)
        {
            if (Doc?.Path == null || Busy != null) return;
            var dir = _sw.PickFolder("Export " + kind.Name + " to", _exportTo);
            if (dir == null) return; // not chosen: nothing was asked for
            _exportTo = dir;
            var name = VaultItem.FileName(Doc.Path);
            int dot = name.LastIndexOf('.');
            var stem = dot > 0 ? name.Substring(0, dot) : name;
            var to = dir.TrimEnd('\\', '/') + "\\" + stem + kind.Ext;
            // Never over a file that is there.
            for (int i = 2; _sw.FileExists(to) && i < 1000; i++) to = dir.TrimEnd('\\', '/') + "\\" + stem + " (" + i + ")" + kind.Ext;
            Busy = "Exporting " + kind.Name;
            Draw();
            string why;
            try { why = _sw.Export(kind, to); }
            finally { Busy = null; }
            Say(why ?? "Exported to " + to + ".", why == null ? Tone.Good : Tone.Bad);
            if (why == null) LastExport = to;
        }

        public string LastExport { get; private set; }
    }
}

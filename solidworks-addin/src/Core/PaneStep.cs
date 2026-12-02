using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;

namespace HeliosVault
{
    /// <summary>
    /// Whether what SolidWorks shows is what is on disk. A newer version put under an open
    /// document that SolidWorks did not read again must never become writable: the older
    /// model would be saved over the newest bytes, and the check-in of that would be taken,
    /// since the copy on disk is known to be the newest.
    /// </summary>
    internal sealed partial class PaneController
    {
        /// <summary>Documents that may show an older version than the disk has.</summary>
        private readonly HashSet<string> _owed = new HashSet<string>();

        private void Owe(string path) => _owed.Add(Key(path));

        private static string StillOlder(VaultItem f) =>
            "SolidWorks still shows the older one of " + f.Name + ", and a newer one is on disk. Close it without saving and open it again.";
        private static string TakenOlder(VaultItem f) =>
            f.Name + " is checked out to you and the newest version is on disk, but SolidWorks still shows the older one. Close it without saving and open it again.";

        /// <summary>
        /// Have SolidWorks read it again. What else has unsaved changes is asked right before,
        /// not when the work began: an assembly or a drawing may bring that along and lose it.
        /// True: what it shows is what is on disk, or it is not open.
        /// </summary>
        private bool Reread(VaultItem f, bool readOnly, bool discard)
        {
            if (!_sw.IsOpen(f.Path)) return true;
            if (!discard && _sw.IsDirty(f.Path) != false) return false;
            if (MayLoseOthers(f)) return false;
            if (!_sw.Reload(f.Path, readOnly, discard)) return false;
            _owed.Remove(Key(f.Path));
            return true;
        }

        /// <summary>Why nothing may be done to it yet, or null: it is read again if that loses nothing.</summary>
        private async Task<string> Owes(VaultItem f)
        {
            if (!_owed.Contains(Key(f.Path))) return null;
            var r = await _b.Status(f.Path);
            await Settled();
            if (_closed || !r.Ok || r.Json == null) return StillOlder(f);
            // Saved by hand meanwhile, from the older model.
            if (VaultItem.HereOf(Json.Str(r.Json, "here")) == Here.Edited)
                return f.Name + " was saved from an older version over the newest one. Checked in, it would undo what the team did since. Look at it in Helios first.";
            if (!_sw.IsOpen(f.Path)) { _owed.Remove(Key(f.Path)); return null; }
            var mine = VaultItem.From(r.Json).Who == Who.Me;
            return Reread(f, !mine, discard: false) ? null : StillOlder(f);
        }
    }
}

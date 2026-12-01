using System;
using System.Collections.Generic;
using System.Linq;

namespace HeliosSwReadonly
{
    /// <summary>What may be done to a document, decided from what SOLIDWORKS says of the open ones.</summary>
    internal static class Rules
    {
        /// <summary>`others`: what the other open documents say of unsaved changes. Null: it did not say.
        /// Reading an assembly or a drawing again may read what it uses again as well, and lose what was not saved there.</summary>
        public static bool MayReload(string path, IEnumerable<bool?> others) =>
            (path ?? "").EndsWith(".sldprt", StringComparison.OrdinalIgnoreCase) || others.All(d => d == false);
    }
}

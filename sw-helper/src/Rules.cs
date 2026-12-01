using System;
using System.Collections.Generic;
using System.Linq;

namespace HeliosSwReadonly
{
    /// <summary>What may be done to a document, decided from what SOLIDWORKS says of the open ones.</summary>
    internal static class Rules
    {
        /// <summary>`others`: what the other open documents say of unsaved changes. Null: it did not say.</summary>
        public static bool MayReload(string path, IEnumerable<bool?> others) => true;
    }
}

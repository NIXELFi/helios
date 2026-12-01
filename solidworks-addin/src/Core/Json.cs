using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Web.Script.Serialization;

namespace HeliosVault
{
    /// <summary>
    /// The shapes JavaScriptSerializer makes. `Deserialize&lt;Dictionary&lt;string, object&gt;&gt;`
    /// gives a nested array as an ArrayList, `DeserializeObject` as an object[]: code
    /// that asked for object[] only read no list at all, and the vault tree was
    /// always empty. Every list goes through <see cref="List"/>.
    /// </summary>
    internal static class Json
    {
        public static Dictionary<string, object> Parse(string text)
        {
            if (string.IsNullOrEmpty(text)) return null;
            try
            {
                // The default limit is 2 MB; the list of every vault file is more.
                return new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 100 }
                    .Deserialize<Dictionary<string, object>>(text);
            }
            catch { return null; } // plain text (the guard's 401 and 403)
        }

        public static string Write(object o) => new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.Serialize(o);

        public static Dictionary<string, object> Obj(Dictionary<string, object> d, string k) =>
            d != null && d.TryGetValue(k, out var v) ? v as Dictionary<string, object> : null;

        /// <summary>The objects of a list. Empty when it is not there.</summary>
        public static List<Dictionary<string, object>> List(Dictionary<string, object> d, string k)
        {
            var list = new List<Dictionary<string, object>>();
            if (d == null || !d.TryGetValue(k, out var v) || v is string || !(v is IEnumerable all)) return list;
            foreach (var o in all)
                if (o is Dictionary<string, object> x) list.Add(x);
            return list;
        }

        public static bool Has(Dictionary<string, object> d, string k) => d != null && d.TryGetValue(k, out var v) && v != null;

        public static bool Bool(Dictionary<string, object> d, string k) =>
            d != null && d.TryGetValue(k, out var v) && v is bool b && b;

        public static string Str(Dictionary<string, object> d, string k)
        {
            if (d == null || !d.TryGetValue(k, out var v) || v == null) return null;
            var s = Convert.ToString(v, CultureInfo.InvariantCulture);
            return string.IsNullOrEmpty(s) ? null : s;
        }

        public static long? Long(Dictionary<string, object> d, string k)
        {
            if (d == null || !d.TryGetValue(k, out var v) || v == null) return null;
            try { return Convert.ToInt64(v, CultureInfo.InvariantCulture); } catch { return null; }
        }

        /// <summary>Local time, or null.</summary>
        public static DateTime? Date(Dictionary<string, object> d, string k)
        {
            var s = Str(d, k);
            if (s == null) return null;
            return DateTimeOffset.TryParse(s, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var t)
                ? t.LocalDateTime : (DateTime?)null;
        }
    }
}

using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.RegularExpressions;

namespace HeliosVault
{
    /// <summary>
    /// The sentences of the pane. They follow the new look's (next/vault/words.ts):
    /// names, then facts. No exclamation marks, no long dashes.
    /// </summary>
    internal static class Words
    {
        private static readonly string[] Days = { "Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday" };
        private static readonly string[] Months = { "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec" };

        public static string Plural(int n, string one, string many = null) =>
            n.ToString("N0", CultureInfo.InvariantCulture) + " " + (n == 1 ? one : many ?? one + "s");

        public static string Time(DateTime t)
        {
            int h = t.Hour % 12;
            return (h == 0 ? 12 : h) + ":" + t.Minute.ToString("00") + (t.Hour < 12 ? " AM" : " PM");
        }

        /// <summary>`4:48 PM`, `Friday 4:48 PM`, `Nov 3 4:48 PM`.</summary>
        public static string Date(DateTime? at, DateTime now, bool time = true)
        {
            if (at == null) return "";
            var t = at.Value;
            int n = (int)(t.Date - now.Date).TotalDays;
            if (n == 0) return Time(t);
            if (n < 0 && n > -7) return Days[(int)t.DayOfWeek] + (time ? " " + Time(t) : "");
            return Months[t.Month - 1] + " " + t.Day + (t.Year != now.Year ? ", " + t.Year : "") + (time ? " " + Time(t) : "");
        }

        /// <summary>How long somebody has had it.</summary>
        public static string Held(DateTime? since, DateTime now)
        {
            if (since == null) return "";
            var s = now - since.Value;
            if (s.TotalSeconds < 60) return "now";
            if (s.TotalMinutes < 60) return Plural((int)s.TotalMinutes, "minute");
            int d = (int)(now.Date - since.Value.Date).TotalDays;
            return d < 1 ? Plural((int)s.TotalHours, "hour") : Plural(d, "day");
        }

        public static string FirstName(string name) =>
            string.IsNullOrWhiteSpace(name) ? "" : name.Trim().Split(' ')[0];

        public static string Size(long? b)
        {
            if (b == null) return "";
            if (b < 1024) return b + " B";
            double kb = b.Value / 1024.0;
            if (kb < 1000) return Math.Round(kb) + " KB";
            double mb = kb / 1024;
            return mb < 1000 ? (mb >= 100 ? Math.Round(mb).ToString(CultureInfo.InvariantCulture) : mb.ToString("0.#", CultureInfo.InvariantCulture)) + " MB"
                : (mb / 1024).ToString("0.0", CultureInfo.InvariantCulture) + " GB";
        }

        /// <summary>Text from the server may hold a long dash; the interface has none.</summary>
        public static string Plain(string t) => t == null ? null : Regex.Replace(t, "\\s*[\u2013\u2014]\\s*", ", ").Trim();

        private static readonly Regex Machine = new Regex("^(bulk check-in|checked in from checkouts|folder check-in\\b.*|added from local folder)$", RegexOptions.IgnoreCase);

        /// <summary>A note somebody wrote, or null.</summary>
        public static string Note(string comment)
        {
            var t = Plain(comment);
            if (string.IsNullOrEmpty(t) || Machine.IsMatch(t)) return null;
            var m = Regex.Match(t, "^restored from v(\\d+)\\b(?:[,:]\\s*(.*))?$", RegexOptions.IgnoreCase);
            return m.Success ? "v" + m.Groups[1].Value + " put back" + (m.Groups[2].Length > 0 ? ", " + m.Groups[2].Value : "") : t;
        }

        public static string V(long? n) => n == null ? null : "v" + n;

        /// <summary>Who has it, by name when Helios says one.</summary>
        public static string HolderName(VaultItem i) => i.Holder ?? "Another member";

        /// <summary>The line under the name. `latest` null: not known.</summary>
        public static string Fact(VaultItem i, VersionInfo latest, DateTime now)
        {
            var v = V(latest?.Num ?? i.LatestNum);
            var since = Date(i.Since, now);
            var mine = since.Length > 0 ? "yours since " + since : "checked out by you";
            if (i.Virtual) return "Saved inside the assembly. It is checked in with it.";
            if (!i.Tracked) return i.Outside ? "Outside the Helios folder: an assembly that uses it opens with it missing for everybody else." : "Not in the vault.";
            if (i.Loose) return "Edited on this computer, not checked out." + (i.Who == Who.Other ? " " + HolderName(i) + " has it." : "");
            if (i.Who == Who.Me)
            {
                if (i.Here == Here.NotHere) return Join(v, mine) + ". Not on this computer.";
                var what = i.Dirty ? "unsaved in SolidWorks" : i.Here == Here.Edited ? "edited" : null;
                return Cap(Join(v, what, what == null ? mine : null)) + "." + (what != null ? " " + Cap(mine) + "." : "");
            }
            if (i.Here == Here.Behind)
                return (i.LocalVersion != null && v != null ? "You have v" + i.LocalVersion + ". The vault has " + v + "." : "An older version is here." + (v != null ? " The vault has " + v + "." : ""))
                    + (i.Who == Who.Other ? " " + HeldBy(i, now) : "");
            if (i.Who == Who.Other) return HeldBy(i, now) + (v != null ? " " + v + "." : "");
            if (i.Here == Here.NotHere) return i.LeftOut ? "Not synced: it is left out of downloads." : Cap(Join(v, "not on this computer")) + ".";
            if (i.Here == Here.Current) return Cap(Join("synced", v)) + "." + (latest?.Size != null ? " " + Size(latest.Size) + "." : "");
            return v != null ? v + "." : "In the vault.";
        }

        private static string HeldBy(VaultItem i, DateTime now)
        {
            var h = Held(i.Since, now);
            return i.Holder == null && h.Length == 0 ? "Checked out by another member." : HolderName(i) + (h.Length > 0 ? ", " + h : "") + ".";
        }

        /// <summary>The right end of a row: what is special about the file, or nothing.</summary>
        public static string RowFact(VaultItem i, DateTime now)
        {
            if (i.Virtual) return "In assembly";
            if (i.Unread) return "Not known";
            if (i.ShowsOlder) return "Shows an older one";
            if (i.Match == Match.None) return "Not found";
            if (i.Match == Match.Many) return "Found in " + i.Places + " places";
            if (i.TooNew) return "SolidWorks " + i.SavedIn;
            if (i.Match == Match.Name) return "Found by name";
            if (!i.Tracked && i.Load != Load.Loaded) return LoadWord(i.Load);
            if (!i.Tracked) return i.Outside ? "Outside" : "Not in vault";
            if (i.Loose) return "Edited";
            if (i.Dirty && i.Who != Who.Me) return "Unsaved";
            if (i.Here == Here.Behind) return i.LatestNum != null ? "Update to v" + i.LatestNum : "Update";
            if (i.Who == Who.Me) return i.Dirty ? "Unsaved" : i.Here == Here.Edited ? "Edited" : "You";
            if (i.Who == Who.Other) { var h = Held(i.Since, now); return (i.Holder == null ? "Taken" : FirstName(i.Holder)) + (h.Length > 0 ? " " + h : ""); }
            if (i.Here == Here.NotHere) return i.LeftOut ? "Not synced" : "Not here";
            if (i.Here == Here.Unknown && i.LeftOut) return "Not synced";
            return i.Match == Match.Place ? "Elsewhere" : i.Load == Load.NotLoaded || i.Load == Load.Suppressed ? LoadWord(i.Load) : "";
        }

        private static string LoadWord(Load l) => l == Load.Lightweight ? "Lightweight" : l == Load.Suppressed ? "Suppressed" : l == Load.NotLoaded ? "Not loaded" : "";

        /// <summary>The line of a part of an assembly: what SolidWorks and its path have to do with it, too.</summary>
        public static string PartFact(VaultItem i, int year, DateTime now)
        {
            string load = i.Load == Load.Lightweight ? " Lightweight in SolidWorks." : i.Load == Load.Suppressed ? " Suppressed in the assembly." : i.Load == Load.NotLoaded ? " SolidWorks has not loaded it." : "";
            if (i.Match == Match.None) return "Not found. No vault file has this name. The assembly looks for it at " + i.Stored + "." + load;
            if (i.Match == Match.Many) return i.Places + " vault files have this name. Which one is meant is not known. The assembly looks for it at " + i.Stored + "." + load;
            if (!i.Tracked && !i.Virtual && i.Load != Load.Loaded) return "SolidWorks says where the assembly looks for it, not where it is." + load;
            return (i.TooNew ? "Saved in SolidWorks " + i.SavedIn + ". This one is " + year + " and cannot open it. " : "")
                + (i.Match == Match.Name ? "Found by its name only, so it may be another part. " : "")
                + Fact(i, null, now)
                + (i.Match == Match.Place ? " The assembly looks for it in another folder." : "") + load;
        }

        private static string Join(params string[] xs) => string.Join(", ", xs.Where(x => !string.IsNullOrEmpty(x)));
        public static string Cap(string t) => string.IsNullOrEmpty(t) || Regex.IsMatch(t, "^v\\d") ? t : char.ToUpperInvariant(t[0]) + t.Substring(1);

        /// <summary>What a refusal means to a person.</summary>
        public static string Refusal(string error)
        {
            var t = Plain(error) ?? "";
            if (t.Length == 0) return "Helios did not say why.";
            if (Regex.IsMatch(t, "no active lock held by caller|not checked out by you", RegexOptions.IgnoreCase)) return "You no longer have it checked out.";
            if (Regex.IsMatch(t, "duplicate key|unique constraint", RegexOptions.IgnoreCase)) return "Somebody else has just checked it out.";
            if (Regex.IsMatch(t, "jwt expired|invalid jwt", RegexOptions.IgnoreCase)) return "Helios is signing in again. Try once more in a moment.";
            if (t.StartsWith("{", StringComparison.Ordinal) || t.Length > 400) return "It did not work. Helios has the details.";
            t = Cap(t);
            return Regex.IsMatch(t, "[.!?]$") ? t : t + ".";
        }

        /// <summary>How a run over several files went.</summary>
        public static string RunResult(string done, int ok, int total, List<string> problems, bool stopped, List<string> notStarted = null)
        {
            var head = stopped ? "Stopped. " + done + " " + ok + " of " + total + "."
                : ok == total ? done + " " + Plural(ok, "file") + "." : done + " " + ok + " of " + total + ".";
            var rest = notStarted == null || notStarted.Count == 0 ? "" : " Not started: " + string.Join(", ", notStarted.Take(3)) + (notStarted.Count > 3 ? " and " + (notStarted.Count - 3) + " more." : ".");
            if (problems.Count == 0) return head + rest;
            var shown = problems.Take(3).ToList();
            return head + " " + string.Join(" ", shown) + (problems.Count > 3 ? " And " + (problems.Count - 3) + " more." : "") + rest;
        }
    }
}

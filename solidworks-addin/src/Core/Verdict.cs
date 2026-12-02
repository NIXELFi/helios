using System;
using System.Collections.Generic;
using System.Linq;

namespace HeliosVault
{
    /// <summary>What the pane can say about Helios itself.</summary>
    internal enum Link { Asking, On, Stale, NoServer, Off, SignedOut, Reconnecting, Starting, NoFolder, NoWindow, Old, SignInRanOut, Stranger }

    internal enum VerdictKind { Working, Unknown, Synced, Newer, Edited, Unsaved, Loose, NotHere, NotInVault, Outside, Virtual }

    internal enum Mark { Yes, Warn, Dash, Gold, Hand, Edit }

    internal sealed class Check
    {
        public Mark Mark;
        public string Text;
        public Check(Mark mark, string text) { Mark = mark; Text = text; }
    }

    /// <summary>
    /// Is this file synced? One answer, and the facts it rests on. A check stands only for
    /// what is proven: what was not asked, not answered or not known is a dash.
    /// </summary>
    internal sealed class Verdict
    {
        public VerdictKind Kind;
        public string Title;
        public string Sub;
        public List<Check> Checks = new List<Check>();

        /// <summary>The mark of next/kit/Marks, by the same names.</summary>
        public string Sign
        {
            get
            {
                switch (Kind)
                {
                    case VerdictKind.Synced: return "check";
                    case VerdictKind.Newer: return "newer";
                    case VerdictKind.Edited: return "pencil";
                    case VerdictKind.Unsaved: return "unsaved";
                    case VerdictKind.Loose: return "loose";
                    case VerdictKind.NotHere: return "cloud";
                    case VerdictKind.NotInVault: return "draft";
                    case VerdictKind.Outside: return "cloudOff";
                    case VerdictKind.Virtual: return "inside";
                    case VerdictKind.Working: return "ask";
                    default: return "unknown";
                }
            }
        }

        public static Verdict Of(VaultItem f, VersionInfo latest, bool inRoot, Link link, DateTime? answered, string busy, bool asking, DateTime now)
        {
            if (f != null && f.Virtual)
                return new Verdict
                {
                    Kind = VerdictKind.Virtual, Title = "Inside the assembly",
                    Sub = "It is no file of its own. It is checked in with the assembly.",
                    Checks = { new Check(f.Dirty ? Mark.Warn : Mark.Yes, f.Dirty ? "Unsaved in SolidWorks" : "Saved in SolidWorks") },
                };
            // What was known before the line went quiet is not known now.
            if (link != Link.On) return Quiet(f, latest, inRoot, link, answered, now);
            if (busy != null) return new Verdict { Kind = VerdictKind.Working, Title = "Being worked on", Sub = busy + ".", Checks = f == null ? new List<Check>() : ChecksOf(f, latest, inRoot, now) };
            if (f == null)
                return new Verdict { Kind = VerdictKind.Unknown, Title = "Not known yet", Sub = asking ? "Asking Helios." : "Helios has not said.", Checks = { new Check(Mark.Dash, "In the vault"), new Check(Mark.Dash, "Newest version here"), new Check(Mark.Dash, "Checked in") } };
            return Known(f, latest, inRoot, now);
        }

        private static Verdict Quiet(VaultItem f, VersionInfo latest, bool inRoot, Link link, DateTime? answered, DateTime now)
        {
            var since = answered != null ? " since " + Words.Date(answered, now) : "";
            var why = link == Link.Off ? "Helios is not running."
                : link == Link.SignedOut ? "Nobody is signed in to Helios."
                : link == Link.NoServer ? "Helios cannot reach the server."
                : link == Link.Stale || link == Link.Reconnecting ? "Helios has not answered" + since + "."
                : link == Link.Starting ? "Helios is still starting."
                : link == Link.NoFolder ? "No Helios folder is chosen."
                : link == Link.NoWindow ? "Helios's window is not answering."
                : link == Link.Old ? "Helios has not heard from the server for a while."
                : link == Link.SignInRanOut ? "Your sign in to Helios ran out."
                : link == Link.Stranger ? "Another program answers in Helios's place."
                : "Looking for Helios.";
            var was = f != null && link != Link.Asking ? Known(f, latest, inRoot, now) : null;
            return new Verdict
            {
                Kind = VerdictKind.Unknown, Title = link == Link.Asking ? "Not known yet" : "Not known now",
                Sub = why + (was != null && was.Kind != VerdictKind.Unknown ? " Last known" + (answered != null ? ", " + Words.Date(answered, now) : "") + ": " + Lower(was.Title) + "." : ""),
                Checks =
                {
                    new Check(Mark.Dash, "In the vault"), new Check(Mark.Dash, "Newest version here"),
                    f == null ? new Check(Mark.Dash, "Saved in SolidWorks") : Saved(f), new Check(Mark.Dash, "Checked in"),
                },
            };
        }

        private static string Lower(string t) => t.Length == 0 ? t : char.ToLowerInvariant(t[0]) + t.Substring(1);

        private static Verdict Known(VaultItem f, VersionInfo latest, bool inRoot, DateTime now)
        {
            var v = new Verdict { Checks = ChecksOf(f, latest, inRoot, now) };
            var num = Words.V(latest?.Num ?? f.LatestNum);
            void Say(VerdictKind k, string title, string sub) { v.Kind = k; v.Title = title; v.Sub = sub; }
            if (!f.Tracked)
            {
                if (inRoot) Say(VerdictKind.NotInVault, "Not in the vault", "Only this computer has it. Add it so the team gets it.");
                else Say(VerdictKind.Outside, "Outside the Helios folder", "Helios does not see it, and nobody else has it.");
            }
            else if (f.Loose) Say(VerdictKind.Loose, "Edited, not checked out", "These edits are in nobody's version" + (f.Who == Who.Other ? ", and " + Words.HolderName(f) + " has the file." : "."));
            else if (f.Here == Here.Behind)
                Say(VerdictKind.Newer, "Newer version in the vault", (f.LocalVersion != null && num != null ? "You have v" + f.LocalVersion + ", the vault has " + num + "." : "An older version is here.")
                    + (latest?.Author != null ? " By " + latest.Author + (latest.At != null ? ", " + Words.Date(latest.At, now) : "") + "." : ""));
            else if (f.Dirty) Say(VerdictKind.Unsaved, f.Who == Who.Nobody ? "Unsaved, not checked out" : "Unsaved in SolidWorks", f.Who == Who.Me ? "Save it, then check it in so the team gets it."
                : f.Who == Who.Nobody ? "You are changing this without having it checked out." : "Nobody gets these changes: it is not checked out to you.");
            else if (f.Here == Here.Edited) Say(VerdictKind.Edited, "Edited, not checked in", "The team still has " + (num ?? "the version before") + ".");
            else if (f.Here == Here.NotHere) Say(VerdictKind.NotHere, f.LeftOut ? "Not synced" : "Not on this computer", f.LeftOut ? "It is left out of downloads. You can still get it." : "The vault has " + (num ?? "it") + ".");
            else if (f.Here == Here.Current) Say(VerdictKind.Synced, "Synced", (num != null ? num + " is the newest, and it is here." : "The newest version is here.")
                + (f.Who == Who.Me ? " You have it checked out." : f.Who == Who.Other ? " " + Words.HolderName(f) + " has it." : ""));
            else Say(VerdictKind.Unknown, "Not known yet", "Helios has not said which version is here.");
            return v;
        }

        private static Check Saved(VaultItem f) => f.Dirty ? new Check(Mark.Warn, "Unsaved changes in SolidWorks") : new Check(Mark.Yes, "Saved in SolidWorks");

        private static List<Check> ChecksOf(VaultItem f, VersionInfo latest, bool inRoot, DateTime now)
        {
            var list = new List<Check>();
            var num = Words.V(latest?.Num ?? f.LatestNum);
            if (!f.Tracked)
            {
                list.Add(new Check(inRoot ? Mark.Yes : Mark.Warn, inRoot ? "In the Helios folder" : "Not in the Helios folder"));
                list.Add(new Check(Mark.Warn, "Not in the vault"));
                list.Add(Saved(f));
                return list;
            }
            list.Add(new Check(Mark.Yes, "In the vault"));
            switch (f.Here)
            {
                case Here.Current: list.Add(new Check(Mark.Yes, "Newest version here" + (num != null ? ", " + num : ""))); break;
                case Here.Behind: list.Add(new Check(Mark.Warn, f.LocalVersion != null && num != null ? "v" + f.LocalVersion + " here, the vault has " + num : "An older version is here")); break;
                case Here.NotHere: list.Add(new Check(Mark.Warn, "Not on this computer")); break;
                // Which version the edits stand on is not asked, so it is not claimed.
                case Here.Edited: list.Add(new Check(Mark.Edit, "Edited copy here" + (num != null ? ", the vault has " + num : ""))); break;
                default: list.Add(new Check(Mark.Dash, "Newest version here: not known yet")); break;
            }
            list.Add(Saved(f));
            if (f.Loose) list.Add(new Check(Mark.Warn, "Edits here, not checked in"));
            else if (f.Who == Who.Me && (f.Dirty || f.Here == Here.Edited)) list.Add(new Check(Mark.Warn, "Your edits are not checked in"));
            else if (f.Dirty) list.Add(new Check(Mark.Warn, "Unsaved edits, not checked in"));
            else if (f.Here == Here.Current || f.Here == Here.Behind) list.Add(new Check(Mark.Yes, "Nothing of yours waiting"));
            else if (f.Here == Here.NotHere) list.Add(new Check(Mark.Dash, "Nothing here to check in"));
            else list.Add(new Check(Mark.Dash, "Checked in: not known yet"));
            switch (f.Who)
            {
                case Who.Nobody: list.Add(new Check(Mark.Yes, "Nobody has it checked out")); break;
                case Who.Me: list.Add(new Check(Mark.Gold, "You have it" + (f.Since != null ? " since " + Words.Date(f.Since, now) : " checked out"))); break;
                case Who.Other:
                    var held = Words.Held(f.Since, now);
                    list.Add(new Check(Mark.Hand, Words.HolderName(f) + " has it" + (held.Length > 0 ? ", " + held : "")));
                    break;
                default: list.Add(new Check(Mark.Dash, "Who has it: not known yet")); break;
            }
            return list;
        }
    }

    /// <summary>How the parts of an assembly stand, in numbers.</summary>
    internal sealed class Tally
    {
        public int Total, Synced, Older, Edited, NotInVault, Outside, NotHere, Unknown, Elsewhere, ByName, NotFound, NotLoaded, Suppressed;
        /// <summary>Saved in a SolidWorks newer than this one. Counted besides, not instead.</summary>
        public int TooNew;

        public static Tally Of(IEnumerable<VaultItem> items, Func<VaultItem, bool> inRoot)
        {
            var t = new Tally();
            foreach (var i in items.Where(i => !i.Virtual))
            {
                if (i.TooNew) t.TooNew++;
                if (i.Load == Load.Suppressed && i.Match == Match.Exact) { t.Suppressed++; continue; }
                t.Total++;
                if (i.Unread) t.Unknown++;
                else if (i.ShowsOlder) t.Older++;
                else if (i.Lost) t.NotFound++;
                else if (i.Match == Match.Name) t.ByName++;
                else if (!i.Tracked && i.Load != Load.Loaded) t.NotLoaded++;
                else if (!i.Tracked) { if (inRoot(i)) t.NotInVault++; else t.Outside++; }
                else if (i.Here == Here.Behind) t.Older++;
                else if (i.Dirty || i.Here == Here.Edited) t.Edited++;
                else if (i.Here == Here.Current && i.Match == Match.Place) t.Elsewhere++;
                else if (i.Here == Here.Current) t.Synced++;
                else if (i.Here == Here.NotHere) t.NotHere++;
                else t.Unknown++;
            }
            return t;
        }

        /// <summary>What the ones that are not synced are.</summary>
        public string Rest()
        {
            var bits = new List<string>();
            void Add(int n, string what) { if (n > 0) bits.Add(n + " " + what); }
            Add(Older, "older");
            Add(Edited, "edited");
            Add(NotInVault, "not in the vault");
            Add(Outside, "outside the Helios folder");
            Add(NotHere, "not here");
            Add(Elsewhere, "looked for in another folder");
            Add(ByName, "found by name only");
            Add(NotFound, "not found");
            Add(NotLoaded, "not loaded");
            Add(Unknown, "not looked at yet");
            Add(Suppressed, "suppressed");
            return bits.Count == 0 ? "" : Words.Cap(string.Join(", ", bits)) + ".";
        }
    }
}

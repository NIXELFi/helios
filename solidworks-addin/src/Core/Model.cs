using System;
using System.Collections.Generic;

namespace HeliosVault
{
    internal enum Who { Unknown, Nobody, Me, Other }

    /// <summary>What the copy on this computer is. Unknown: an older Helios does not say.</summary>
    internal enum Here { Unknown, NotHere, Current, Behind, Edited }

    /// <summary>What SolidWorks has of a component. The less, the further down.</summary>
    internal enum Load { Loaded, Lightweight, NotLoaded, Suppressed }

    /// <summary>
    /// How a component's path was tied to a vault file. An assembly keeps the paths it was
    /// saved with, on whoever's computer that was; for one that SolidWorks did not load, that
    /// is all it says.
    /// </summary>
    internal enum Match
    {
        /// <summary>The path itself.</summary>
        Exact,
        /// <summary>The same place under the Helios folder.</summary>
        Place,
        /// <summary>The only vault file of that name: a guess, to look at and to get.</summary>
        Name,
        Many,
        None,
    }

    /// <summary>A file as the pane shows it.</summary>
    internal sealed class VaultItem
    {
        public string Path;
        public string Name;
        /// <summary>Under the Helios folder, forward slashes: `CAR1/Chassis`.</summary>
        public string Folder = "";
        public bool Tracked;
        public Who Who;
        public string Holder;
        public DateTime? Since;
        public Here Here;
        public long? LocalVersion;
        public long? LatestNum;
        public bool LeftOut;
        /// <summary>Saved inside the assembly: it is no file, so the vault has nothing to do with it.</summary>
        public bool Virtual;
        /// <summary>How often it is in the assembly.</summary>
        public int Count;
        /// <summary>Unsaved in SolidWorks.</summary>
        public bool Dirty;

        public Load Load;
        /// <summary>Not loaded, and its path is a file on this computer.</summary>
        public bool OnDisk;
        public Match Match;
        /// <summary>Where the assembly looks for it, when that is not where it is.</summary>
        public string Stored;
        /// <summary>How many vault files have the name.</summary>
        public int Places;
        /// <summary>The SolidWorks year it was saved in.</summary>
        public int? SavedIn;
        /// <summary>Newer than the SolidWorks that is running, which cannot open it.</summary>
        public bool TooNew;

        /// <summary>It is known which file this is. Nothing is done to a guess.</summary>
        public bool Sure => Match == Match.Exact || Match == Match.Place;
        /// <summary>Not on this computer under the path it has, and not known to be anywhere.</summary>
        public bool Lost => Match == Match.Many || Match == Match.None;

        /// <summary>Not under the Helios folder: nobody else can get it.</summary>
        public bool Outside;
        /// <summary>Its vault could not be read: nothing is known of it.</summary>
        public bool Unread;
        /// <summary>SolidWorks shows an older one than is on disk.</summary>
        public bool ShowsOlder;
        /// <summary>Helios keeps its vault up to date by itself. Null: not said.</summary>
        public bool? AutoSync;

        /// <summary>Proven: the newest version is here, and nothing else is in memory.</summary>
        public bool Synced => Tracked && !Virtual && Match == Match.Exact && Here == Here.Current && !Dirty && !ShowsOlder;

        public bool Loose => Tracked && Here == Here.Edited && Who != Who.Me;

        /// <summary>Somebody has to look at it.</summary>
        public bool NeedsAttention => !Virtual && !Unread && Load != Load.Suppressed && (!Tracked || TooNew || !Sure || Match == Match.Place || Here == Here.Behind || Loose || (Dirty && Who != Who.Me));

        public static VaultItem From(Dictionary<string, object> d)
        {
            var i = new VaultItem { Path = Json.Str(d, "path"), Folder = Json.Str(d, "folder") ?? "", LeftOut = Json.Bool(d, "leftOut") };
            i.Name = Json.Str(d, "name") ?? FileName(i.Path);
            i.ReadState(d);
            return i;
        }

        /// <summary>`tracked` is left out of /files, whose rows all are.</summary>
        public void ReadState(Dictionary<string, object> d)
        {
            Unread = Json.Bool(d, "unread");
            Tracked = !Unread && (!d.ContainsKey("tracked") || Json.Bool(d, "tracked"));
            Who = !Tracked ? Who.Unknown : !Json.Bool(d, "checkedOut") ? Who.Nobody : Json.Bool(d, "checkedOutByMe") ? Who.Me : Who.Other;
            var l = Json.Obj(d, "lock");
            Holder = Json.Str(l, "name");
            Since = Json.Date(l, "since");
        }

        public static Here HereOf(string word)
        {
            switch (word)
            {
                case "notHere": return Here.NotHere;
                case "current": return Here.Current;
                case "behind": return Here.Behind;
                case "edited": return Here.Edited;
                default: return Here.Unknown;
            }
        }

        public static string FileName(string path)
        {
            if (string.IsNullOrEmpty(path)) return "";
            int i = path.LastIndexOfAny(new[] { '/', '\\' });
            return i < 0 ? path : path.Substring(i + 1);
        }
    }

    internal sealed class VersionInfo
    {
        public long Num;
        public string Author;
        public DateTime? At;
        public string Note;
        public long? Size;
        public string Sha;
        public long? Revision;

        public static VersionInfo From(Dictionary<string, object> d) => new VersionInfo
        {
            Num = Json.Long(d, "version_num") ?? Json.Long(d, "versionNum") ?? 0,
            Author = Json.Str(d, "author"),
            At = Json.Date(d, "created_at") ?? Json.Date(d, "at"),
            Note = Words.Note(Json.Str(d, "comment") ?? Json.Str(d, "note")),
            Size = Json.Long(d, "size_bytes") ?? Json.Long(d, "size"),
            Sha = Json.Str(d, "sha256"),
            Revision = Json.Long(d, "revision"),
        };
    }

    /// <summary>A folder of the vaults.</summary>
    internal sealed class FolderItem
    {
        public string Name;
        public string Dir;
        public int Files, Mine, Others;
        public bool LeftOut;
    }

    /// <summary>The document in front in SolidWorks.</summary>
    internal sealed class DocInfo
    {
        /// <summary>Null: never saved.</summary>
        public string Path;
        public string Title;
        public bool Dirty;
        public bool IsAssembly;
        public bool Virtual;
    }

    /// <summary>A component of the open assembly.</summary>
    internal sealed class PartInfo
    {
        public string Path;
        public int Count;
        public bool Virtual;
        public Load Load;
    }

    /// <summary>One document in SOLIDWORKS memory.</summary>
    public sealed class SwDocState
    {
        public string Path;
        public bool Dirty;
        public bool ReadOnly;
        public bool Visible;
    }

    /// <summary>
    /// What the pane asks of SolidWorks. Every call is made on SolidWorks's own thread
    /// and none of them throws; false or a sentence says that it did not work.
    /// </summary>
    internal interface ISwHost
    {
        /// <summary>It can be asked something: started, not closing, no question of its own open. Costs nothing to ask.</summary>
        bool Calm { get; }
        /// <summary>The next moment it has nothing to do. Done already when it never says so.</summary>
        System.Threading.Tasks.Task Idle();
        /// <summary>It rests this moment: what has to begin at once, with the button down, may.</summary>
        bool RestedNow { get; }
        /// <summary>Not all parts of the last <see cref="Parts"/>: there was no time for more.</summary>
        bool PartsCut { get; }
        DocInfo Active();
        /// <summary>Null: not an assembly, or SolidWorks would not say.</summary>
        List<PartInfo> Parts();
        /// <summary>The year of the SolidWorks that is running. 0: it would not say.</summary>
        int Year();
        /// <summary>How the assembly in front was opened, when that is not as usual.</summary>
        string Mode();
        /// <summary>Every document with unsaved changes. Null: SolidWorks would not say.</summary>
        /// <summary>`all`: every one of them, however long it takes. Otherwise it goes on from where it ran out of time.</summary>
        List<SwDocState> Unsaved(bool all = false);
        bool IsOpen(string path);
        /// <summary>Open with unsaved changes. Null: it is open and did not say.</summary>
        bool? IsDirty(string path);
        /// <summary>Save it where it is. True also when there is nothing to save.</summary>
        bool Save(string path);
        void SetWritable(string path, bool writable);
        /// <summary>Let go of the file on disk, so a newer version can be put there. Must be followed by Reload.</summary>
        bool ReleaseFile(string path);
        /// <summary>Read it from disk again. `discard` false: only when it has no unsaved changes.</summary>
        bool Reload(string path, bool readOnly, bool discard);
        /// <summary>Null when it is open now, or why not.</summary>
        string Open(string path);
        /// <summary>SolidWorks's own list, newest first. Null: it would not say.</summary>
        List<string> Recent();
        /// <summary>The picture SolidWorks has of it, as an image file's bytes. Null: none.</summary>
        byte[] Preview(string path);
        /// <summary>What is written in the document in front: cheap to read, never computed.</summary>
        List<KeyValuePair<string, string>> Facts();
        /// <summary>Computed. Null: it would not say.</summary>
        string Mass();
        List<ExportKind> Exports();
        /// <summary>Null when it is written now, or why not.</summary>
        string Export(ExportKind kind, string to);
        /// <summary>Null: not chosen.</summary>
        string PickFolder(string title, string from);
        bool FileExists(string path);
        /// <summary>Null when it is in the open assembly now, or why not.</summary>
        string Insert(string path);
        /// <summary>True dark, false light, null: it would not say.</summary>
        bool? IsDark();
        void ShowInExplorer(string path);
        void Copy(string text);
        bool CanStartHelios { get; }
        void StartHelios();
    }
}

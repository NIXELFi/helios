import type { HelpTopic } from "../model";

/**
 * The pages of Help. Each says what the app does today, nothing planned, in
 * short plain sentences. `show` only goes somewhere; it never acts.
 */
export const TOPICS: readonly HelpTopic[] = [
  /* ---------- everywhere ---------- */
  {
    id: "start", title: "The first day", module: "general", kind: "start",
    summary: "Where things are, and three things worth doing first.",
    show: { label: "Open Today", module: "today" },
    body: [
      { p: "Today opens on the thing you left open. Under it are the next days, and at the right is what waits on you, worst first." },
      { h: "Three things worth doing" },
      { steps: [
        "Find a part with [[search]]. Type part of its name, a person, a task or a run.",
        "Open the folder your subteam works in, right-click it and pin it. It stays in the sidebar of Vault.",
        "Press the bell. It lists what came while you were away.",
      ] },
      { p: "A button that reaches a person ends in three dots and says who before anything happens, except Check out, which locks the file for you and can be given back. A filled button only ever touches your own things." },
      { p: "Right-click almost anything for what you can do with it. The last item, What's this?, explains each one." },
    ],
    related: ["help", "search", "roles"],
  },
  {
    id: "help", title: "Help and What's this?", module: "general", kind: "start",
    summary: "F1 opens Help where you are. Right-click and choose What's this? to learn what a menu does.",
    also: "f1 shift question explain tooltip",
    try: { label: "Try What's this", kind: "whatsthis" },
    body: [
      { p: "[[F1]] opens Help on the page about the place you are in. Type in the field at the top left to search every page, word and menu item." },
      { p: "Every right-click menu ends in What's this?. It says what the thing is, what its marks mean, what each item does, and why an item is dimmed." },
      { p: "[[Shift+F1]] turns the pointer into a question. Press anything to learn what it is. [[Escape]] stops." },
      { note: "Help only explains and goes places. It never checks out, sends or deletes anything." },
    ],
    related: ["start", "keys"],
  },
  {
    id: "search", title: "Find anything", module: "general", kind: "task",
    summary: "One field finds files, tasks, parts, runs, people and what you can do here.",
    also: "command palette find look up go to",
    try: { label: "Open Search", kind: "search", query: "" },
    body: [
      { p: "Press [[search]] anywhere. Type part of a name: a file, a task, a part, a log, a person, or a verb such as check in." },
      { p: "Arrows move, Enter opens. Right-click a result for what else you can do with it." },
      { p: "Settings are found by name too: type appearance, shortcuts or updates to open that page, check for updates, or dark theme to switch." },
      { p: "In a list, [[filter]] filters what is on screen instead. In the Vault it also matches SolidWorks properties such as part number, material and description; material=6061 asks one property." },
    ],
  },
  {
    id: "roles", title: "Who can do what", module: "general", kind: "idea",
    summary: "What you may do comes from your roles. A dimmed item says who can.",
    also: "permissions access rights admin lead exec cannot greyed disabled why",
    show: { label: "Open Admin", module: "org" },
    body: [
      { p: "What you may do comes from your roles, in a subteam or everywhere. Roles are given in Admin, and Admin also says what each role can do. Your team sets both, so Help speaks of what a role allows, not of its name." },
      { p: "When you may not do something, the item is still there, dimmed. Hover it, or open What's this?, and it says why and who can." },
      { h: "In Vault" },
      { list: [
        "Your role in a vault lets you look, or look and change. Changing is check out, check in, add and delete your own.",
        "A role that manages the vault can also move files, delete files others have, delete folders that hold files, and release someone's lock.",
      ] },
      { h: "In Projects" },
      { list: [
        "Roles that may change tasks change them. A role that may only look reads.",
        "Deleting a task, setting milestones and naming seasons each need a role that allows it. A dimmed item says so.",
      ] },
      { h: "In Agora" },
      { list: [
        "Anyone with a role in a subteam asks for parts for it.",
        "Roles that may approve vote, roles that may order record orders, and roles that see the books see the ledger. Each place says who it is for.",
      ] },
    ],
    related: ["vault-locked", "agora-vote"],
  },
  {
    id: "offline", title: "No connection", module: "general", kind: "idea",
    summary: "Files on this computer still open. Check out and check in need the server.",
    also: "offline internet server down wifi network asking",
    body: [
      { p: "Files already on this computer open as always, and so do logs, notes and CFD. Lists stay as they were and say from when." },
      { p: "Check out and check in need the server, so two people can never both think they have a file. They are dimmed and say so. What you typed into a note is kept." },
      { p: "Behind a campus sign-in page, open the browser first." },
    ],
  },
  {
    id: "keys", title: "Keys", module: "general", kind: "idea",
    summary: "Every key of the new look. Keys of a module work while it is on screen.",
    also: "shortcuts keyboard hotkeys",
    try: { label: "Keys in Settings", kind: "settings" },
    body: [{ keys: "*" }],
  },
  {
    id: "report", title: "Report a problem", module: "general", kind: "task",
    summary: "Tell the people who build Helios what went wrong. You can read the answer here.",
    also: "bug feedback broken issue",
    try: { label: "Report a problem...", kind: "report" },
    body: [
      { p: "Report a problem..., in the menu under your name, opens a form. Nothing is sent before you press Send report." },
      { p: "My reports, in this list, shows what you sent and any answer." },
    ],
  },

  {
    id: "cars", title: "Switching cars", module: "general", kind: "task",
    summary: "The car at the top left is the one Helios is on. Choose another there, and Projects, Vault, Agora and Today follow.",
    also: "car project season switch change vault electric combustion ev ic",
    body: [
      { p: "A team that builds more than one car works on one at a time. Its name is at the top of the sidebar, or of the bar when the sidebar is hidden. Press it, or [[car]], and choose another." },
      { list: [
        "Projects shows that car's season.",
        "Vault opens the car's vault, where it was left. Admin, Cars says which vault that is: the vault of the car's master assembly. A car with none chosen leaves the vault where it is.",
        "Agora asks new requests for that car, and a sheet showing one car shows this one. Both cars stays both cars.",
        "Today shows that car's plan and vault.",
      ] },
      { p: "Opening something of the other car, a task from Search or a file from a notice, switches to that car. The switcher says so for a moment." },
      { note: "While files are being sent or got, or while a line, plan or question is open in the Vault, the vault waits: it switches when they are done or closed. The switcher shows a turning mark until then. Its menu can switch the vault now (never during a transfer) or keep it where it is." },
      { p: "Helios remembers the car on this computer, for your account." },
    ],
    related: ["vault", "pm", "agora"],
  },

  /* ---------- Today ---------- */
  {
    id: "today", title: "Today", module: "today", kind: "place",
    summary: "What you left open, the next days, and what waits on you.",
    show: { label: "Open Today", module: "today" },
    body: [
      { p: "The top opens on the thing you left open: a file, a log, a task. Under it are the next days of your plan." },
      { p: "At the right, Waiting on you comes first: files that could lose work, your tasks, parts that moved and newer files. Then what you are waiting on, and tasks with nobody on them." },
      { p: "Right-click a row for what you can do. Check out and Check in open the file in Vault first; nothing is sent from Today without the line in Vault." },
      { p: "Under the date, the car's countdown says how many days are left to the day it counts to, such as competition. It is the same for everyone on the car. Roles that may plan the season right-click the date to set, change or remove it, and may fill it from a milestone." },
    ],
    related: ["today-waiting", "pm-done"],
  },
  {
    id: "today-waiting", title: "What waits on you", module: "today", kind: "idea",
    summary: "Red rows could lose work. The rest are tasks, asks and parts that need you.",
    also: "waiting on you inbox to do",
    body: [
      { p: "A red row is a file you edited without checking it out, or one on two versions. Those come first because work could be lost." },
      { p: "Ask... on a task adds a comment there, and Helios posts it in the team Slack. Ask... on a file copies a message for the person who has it: Helios cannot send that one." },
      { p: "Take it... and Give... put a task with nobody on it on you, or on someone in its subteam. A line says what is posted in the team Slack before it is saved, and Undo takes it back." },
      { p: "Get, on the row of newer files, gets them all." },
    ],
  },

  /* ---------- Vault ---------- */
  {
    id: "vault", title: "Vault", module: "vault", kind: "place",
    summary: "The team's CAD files, with who has what and every version.",
    also: "pdm solidworks files cad",
    show: { label: "Open Vault", module: "vault" },
    body: [
      { p: "Vault keeps the team's files. Each one has versions, and at most one person who has it checked out." },
      { p: "Your copies live in the Helios folder on this computer. SolidWorks opens them from there. Helios looks at the folder and marks what changed." },
      { steps: [
        "Find the file: the folders at the left, or [[search]].",
        "Check it out with [[Mod+E]] before you change it.",
        "Open it, change it, save it.",
        "Check it in with [[Mod+Shift+E]]. Write what changed.",
      ] },
      { p: "List, Gallery and Assembly ([[Mod+1]] to [[Mod+3]]) show the same files. Details at the right say who has the file, its versions, what it contains and where it is used." },
    ],
    related: ["vault-marks", "vault-checkout", "vault-get", "vault-left-out"],
  },
  {
    id: "vault-marks", title: "What the marks mean", module: "vault", kind: "idea",
    summary: "No mark means current, with nobody. Every other state has a shape of its own.",
    also: "badge icon state status symbol",
    show: { label: "Open Vault", module: "vault" },
    body: [
      { p: "No mark means the copy here is current and nobody has it. Everything else has a shape of its own, so it reads in grey too." },
      { marks: ["gold", "pencil", "unsaved", "newer", "cloud", "leftout", "draft", "loose", "fork", "nostore", "ask", "check"] },
      { p: "Red is only ever work that could be lost." },
    ],
    related: ["vault-grey", "vault-two"],
  },
  {
    id: "vault-grey", title: "Why is this file grey?", module: "vault", kind: "idea",
    summary: "Grey marks are quiet: not on this computer, left out, only here, or not stored. Nothing is wrong.",
    also: "gray dim faded dimmed pale cloud",
    body: [
      { p: "A grey mark means nothing is wrong. It says where the file is, not what you must do." },
      { marks: ["cloud", "leftout", "draft", "nostore"] },
      { p: "Not here and Not synced: Get brings it. Only here: check it in to give it to everyone. Not stored: the vault keeps no copy of it." },
      { p: "A dimmed menu item is something else: it cannot be done now, and hovering it says why." },
    ],
    related: ["vault-marks", "vault-left-out"],
  },
  {
    id: "vault-checkout", title: "How do I check out a part?", module: "vault", kind: "task",
    summary: "Select it and press Mod+E. It is yours until you check it in or give it back.",
    also: "lock edit take start working",
    show: { label: "Open Vault", module: "vault" },
    body: [
      { steps: [
        "Find the file in Vault, or with [[search]].",
        "Select it and press [[Mod+E]], or right-click it and choose Check out.",
        "The gold mark says it is yours. Open it in SolidWorks and change it.",
      ] },
      { p: "From then on others can read it, and nobody else can check it in." },
      { p: "Check out is dimmed when someone else has it, when you have no role that changes files, or when Helios cannot reach the server. Hover it to see which." },
      { p: "Edited it before checking it out? Check out offers to keep your edits." },
    ],
    related: ["vault-checkin", "vault-giveback", "vault-locked"],
  },
  {
    id: "vault-checkin", title: "How do I check in my changes?", module: "vault", kind: "task",
    summary: "Save in SolidWorks, press Mod+Shift+E, write what changed, press Enter.",
    also: "upload commit save submit send",
    body: [
      { steps: [
        "Save the file in SolidWorks.",
        "Select it and press [[Mod+Shift+E]], or right-click it and choose Check in....",
        "A line opens. Write what changed and press Enter.",
      ] },
      { p: "The next version is everyone's, and your check out ends. A note with Take it back... comes up for a moment if you change your mind." },
      { p: "If SolidWorks has the file open and Helios cannot tell whether it is saved, it counts as unsaved and Helios asks." },
      { p: "Several at once: select them, right-click, Check in.... A plan lists what goes and what does not." },
    ],
    related: ["vault-checkout", "vault-two"],
  },
  {
    id: "vault-giveback", title: "Give back, or throw away", module: "vault", kind: "task",
    summary: "Give back ends a check out with no new version. Throw away my changes puts the vault's copy back and ends the check out.",
    also: "undo check out cancel discard revert unlock",
    body: [
      { p: "Changed your mind, or changed nothing: right-click, Give back. Nothing new is made, and the file is free again." },
      { p: "Give back is dimmed while the file has edits here: check them in, or Throw away my changes..., which puts the vault's newest version over yours and ends your check out. Nothing brings the edits back after that." },
      { p: "A file you added that was never checked in has Throw away... instead. It leaves the vault; the copy on this computer stays." },
    ],
  },
  {
    id: "vault-get", title: "Getting the newest version", module: "vault", kind: "task",
    summary: "Get brings newer versions and missing files. It never sends anything.",
    also: "download update sync pull newer latest",
    show: { label: "Show updates", module: "vault", place: { kind: "newer" } },
    body: [
      { p: "A file with a newer version in the vault has the circle with an arrow. Right-click it, or a folder, and choose Get." },
      { p: "Updates available, in the sidebar of Vault, lists every file that has a newer version. Today has them too." },
      { p: "Get never writes over your edits without asking: an edited file has Get vN instead of mine... with a line that says what is lost." },
      { p: "A big Get can be a plan first: it says how many files and how big before anything moves." },
    ],
    related: ["vault-auto-sync", "vault-left-out"],
  },
  {
    id: "vault-left-out", title: "What does Left out mean?", module: "vault", kind: "idea",
    summary: "A left out folder or format is not downloaded by itself. It is still in the vault; Get brings it.",
    also: "not synced leave out exclude skip cloud line",
    show: { label: "Open Vault settings", module: "vault", place: { kind: "settings" } },
    body: [
      { p: "Some folders and formats are big and not needed by everyone. Left out, Helios does not download them by itself. They are still in the vault, with their versions." },
      { marks: ["leftout"] },
      { p: "Hover the mark: it says whether it is left out for everyone or only on this computer." },
      { steps: [
        "To get it anyway, right-click it and choose Get. It stays left out: newer versions come when you get them.",
        "To leave a folder out here, right-click it and choose Leave out on this computer.",
        "Vault settings lists everything left out, here and for everyone.",
      ] },
      { note: "SolidWorks does not find parts in a left out folder that you have not got." },
    ],
    related: ["vault-get", "vault-auto-sync"],
  },
  {
    id: "vault-auto-sync", title: "Auto sync", module: "vault", kind: "idea",
    summary: "On, Helios keeps every file that is not left out. Off, you choose what to get.",
    also: "automatic download sync switch",
    show: { label: "Open Vault settings", module: "vault", place: { kind: "settings" } },
    body: [
      { p: "While a vault with auto sync is open, Helios gets every file of it that is not left out, and replaces older copies you have not edited." },
      { p: "What you have edited is never replaced. Turning it on asks first, and says how much there is to get." },
    ],
  },
  {
    id: "vault-locked", title: "Someone else has the file", module: "vault", kind: "task",
    summary: "You can read and get it. Ask them, or someone whose role manages the vault can release the lock.",
    also: "locked by checked out by blocked who has it release",
    show: { label: "Who has what", module: "vault", place: { kind: "everyone" } },
    body: [
      { p: "Their face and since when are beside the file. You can open it, get it and save a copy. You cannot check it in." },
      { p: "Ask... copies a message about the file for Slack or mail. Helios cannot send it itself." },
      { p: "All check-outs, in the sidebar of Vault, lists every check out, by person." },
      { p: "If they are away, someone whose role manages the vault can Release the lock..., with a reason that goes in the record. What they changed stays on their computer as an edit that is not checked out." },
    ],
  },
  {
    id: "vault-two", title: "Two versions", module: "vault", kind: "idea",
    summary: "You and someone else both changed a file. Compare, then keep one.",
    also: "conflict fork red",
    show: { label: "Needs attention", module: "vault", place: { kind: "differs" } },
    body: [
      { p: "It happens when you edit a file that is not yours to edit, or that was released from you, and someone checks in meanwhile. The row turns red and says Two versions." },
      { p: "Nothing is thrown away by itself. Open the file in Vault: it says whose version is which, and what each choice does before it does it." },
    ],
  },
  {
    id: "vault-versions", title: "Versions", module: "vault", kind: "task",
    summary: "Every check in is a version. Get one, save a copy of one, or put one back.",
    also: "history older previous revision restore compare",
    body: [
      { p: "Right-click a file and choose Versions. Each version has who, when and its note." },
      { list: [
        "Get vN... puts that version on this computer only. Nothing changes for anyone else.",
        "Save a copy... saves it somewhere else, under another name.",
        "Put vN back... writes it again as the next version, for everyone. The newest stays in the history.",
        "Compare with vN compares it with the version before.",
      ] },
      { p: "Set revision... gives the newest version a number for good. It cannot be removed." },
    ],
  },
  {
    id: "vault-refs", title: "What uses a part, and what it contains", module: "vault", kind: "idea",
    summary: "Details lists Used in (where used) and Contains (references). Assembly shows the tree.",
    also: "where used references contains assembly bom parents children",
    body: [
      { p: "Select a file. Details at the right lists the assemblies it is Used in, and for an assembly what it Contains." },
      { p: "Assembly, [[Mod+3]], draws what contains what for one assembly." },
      { p: "The check in line says how many assemblies use the part." },
    ],
  },
  {
    id: "vault-add", title: "Adding new files", module: "vault", kind: "task",
    summary: "Save into the Helios folder. The file shows as Only here until you check it in.",
    also: "new file add upload draft only here",
    body: [
      { p: "Save a new file into a folder inside the Helios folder. Helios sees it and marks it Only here: nobody else has it yet. If it is not added by itself, right-click it and choose Add to the vault." },
      { p: "Check it in to give it to everyone. Throw away... removes it from the vault and leaves the copy here." },
      { p: "A very big file asks first, because everyone's Helios would download it. Solver output is not stored." },
      { p: "Programs, installers and what they unpack (.exe, .dll, a _temp folder) are never added by themselves. More than 25 new files at once wait too: the sync button says how many, with Add all and Not these. Choosing another Helios folder stops any adding at once." },
    ],
  },
  {
    id: "vault-deleted", title: "Deleted, and putting back", module: "vault", kind: "task",
    summary: "Deleted keeps files with their history. Whoever deleted it, or someone who manages the vault, can put it back.",
    also: "trash recycle restore undelete",
    show: { label: "Open Deleted", module: "vault", place: { kind: "deleted" } },
    body: [
      { p: "Delete... moves a file or folder to Deleted, for everyone. It keeps its history there." },
      { p: "Up to three files that nobody has checked out, that hold nothing that is in no version, were not changed in the last ten minutes and that no assembly uses go at once, with Undo. Parts and assemblies ask while anyone has an assembly checked out, since a reference not yet checked in cannot be seen. Anything else, and folders, ask in a line first." },
      { p: "You can delete a file you have checked out. A role that manages the vault can delete any." },
      { p: "In Deleted, right-click and Put back. It comes back not checked out." },
    ],
  },
  {
    id: "vault-drag", title: "Drag into SolidWorks", module: "vault", kind: "task",
    summary: "Drag rows, pictures or search results into an assembly. Always a copy; nothing is checked out.",
    also: "drag drop insert assembly windows",
    body: [
      { p: "On Windows, drag files out of Helios into an assembly, or anywhere files are taken. Several at once work too." },
      { p: "It is always a copy, and nothing is checked out by it. A file that is not on this computer says so instead, with Get." },
    ],
  },
  {
    id: "vault-addin", title: "The SolidWorks pane", module: "vault", kind: "idea",
    summary: "Inside SolidWorks, the Helios pane checks out, checks in and gets, and says whether the open file is synced.",
    also: "add-in addin solidworks pane task pane",
    body: [
      { p: "The Helios pane in SolidWorks answers one question first: is this file synced. A green check stands only for what is proven." },
      { p: "From it you can check out, check in with a note, get the newest version, see versions, and for an assembly see which parts are synced and act on them together." },
      { p: "When Helios is closed, starting or offline, the pane says which and shows nothing as live." },
    ],
  },

  /* ---------- Projects ---------- */
  {
    id: "pm", title: "Projects", module: "pm", kind: "place",
    summary: "The season's tasks: who has what, until when, and what waits on what.",
    also: "tasks plan pm",
    show: { label: "Open Projects", module: "pm" },
    body: [
      { p: "Projects holds the season's tasks. The title menu chooses the view, the subteam and the season." },
      { list: [
        "Table, Board and Calendar list tasks by row, by column and by day.",
        "Gantt and Timeline draw them as bars on their dates.",
        "Graph shows what waits on what. Dashboard and Productivity show how it goes.",
      ] },
      { p: "Right-click a task for what you can do with it. [[Mod+N]] makes a new one." },
    ],
    related: ["pm-new-task", "pm-done", "pm-timeline"],
  },
  {
    id: "pm-new-task", title: "How do I add a task?", module: "pm", kind: "task",
    summary: "Press Mod+N in Projects. Name it, give it an owner and a due date.",
    also: "new task create todo add",
    show: { label: "New task...", module: "pm", place: { create: {} } },
    body: [
      { steps: [
        "Open Projects, in the subteam it belongs to.",
        "Press [[Mod+N]]. A sheet opens.",
        "Give it a name, an owner and dates. Nothing is saved until you press Add task.",
      ] },
      { p: "Right-click a task and choose New subtask... to put one under it." },
    ],
  },
  {
    id: "pm-done", title: "Changing a task", module: "pm", kind: "task",
    summary: "Your own tasks change at once and can be undone. Others' ask first and say who is told.",
    also: "mark done status owner due date priority edit",
    body: [
      { p: "Right-click a task: Mark done ([[Mod+Enter]]), Status, Priority, Owner..., Due.... Several selected change together." },
      { p: "A change to your own task saves at once, and [[undo]] takes it back." },
      { p: "A change that reaches someone else, such as marking their task done, opens a line first. It names who is told, and nothing is saved until you press its button." },
      { p: "Ask... adds a comment to the task for its owner and posts in the team Slack." },
    ],
  },
  {
    id: "pm-waiting", title: "Waiting on another task", module: "pm", kind: "idea",
    summary: "A task can wait on others. The longest chain decides when the work is done.",
    also: "dependency blocked critical path chain predecessor",
    body: [
      { p: "Right-click a task and choose Waiting on... to say it cannot start before another one is done. Helios refuses a wait that would run in a circle." },
      { p: "The longest chain of tasks, each waiting on the one before, decides when the work can be done. Gantt can dim what is not on it; Graph can highlight it." },
      { p: "A hatched bar is blocked." },
    ],
  },
  {
    id: "pm-timeline", title: "Reading the timeline", module: "pm", kind: "idea",
    summary: "Bars are exactly their dates. Hatch means blocked. Outline means no owner. A dotted tail is late.",
    also: "gantt bars dates late",
    show: { label: "Open the Timeline", module: "pm", place: { view: "timeline" } },
    body: [
      { p: "A bar is exactly its dates, in the color of its subteam. Solid is in progress, soft is not started, hatched is blocked, outlined has no owner. A dotted tail up to today is late." },
      { p: "Moving your own bar saves at once, and [[undo]] takes it back. If that makes other people's tasks start too early, a line says which, and asks before anything of theirs moves." },
    ],
  },
  {
    id: "pm-milestones", title: "Milestones and events", module: "pm", kind: "idea",
    summary: "Milestones are days the season works toward. Events are things on a day.",
    also: "milestone event deadline calendar google",
    body: [
      { p: "A milestone is a day the season works toward. Your role decides whether you may set them. The Timeline groups tasks by them." },
      { p: "An event is something on a day, such as a meeting. People who change tasks add them, from More or by right-clicking a day in Calendar." },
      { p: "Copy deadlines..., under More, lists what is late and what is due in two weeks, as text to copy or save." },
    ],
  },
  {
    id: "pm-subteams", title: "Subteams in the list", module: "pm", kind: "idea",
    summary: "Hide a subteam for yourself, or, with the right role, for everyone this season.",
    also: "hide show subteam sidebar",
    body: [
      { p: "Right-click a subteam in the sidebar. Hide for me hides it on this computer only." },
      { p: "Hide for everyone... hides it from everyone's list this season. Its tasks stay where they are." },
    ],
  },

  /* ---------- Agora ---------- */
  {
    id: "agora", title: "Agora", module: "agora", kind: "place",
    summary: "Buying parts: asking, voting, ordering, receiving, and the money.",
    also: "purchasing buy money",
    show: { label: "How it works", module: "agora", place: { at: "guide" } },
    body: [
      { p: "Agora is where the team buys things. A part goes from asked, to approved, to ordered, to in your hands." },
      { p: "How it works, in Agora's sidebar, shows each step with who does it and where." },
      { p: "Right-click a part for what you can do with it. Items you may not use are dimmed and say who can." },
    ],
    related: ["agora-request", "agora-vote", "agora-order", "agora-budgets"],
  },
  {
    id: "agora-request", title: "How do I request a purchase?", module: "agora", kind: "task",
    summary: "New request, fill in the part, Save. Send for approval when it is settled.",
    also: "buy part ask purchase request new",
    show: { label: "New request", module: "agora", place: { new: true } },
    body: [
      { steps: [
        "In Agora, open the new request form. Today has Request... too.",
        "Fill in the item, quantity, price, vendor and budget. A link and part number help.",
        "Save. Saved is not sent: it is the team's forecast, and nobody is told.",
        "When the design is settled and priced, Send for approval.... Everyone who may approve is told, with your name.",
      ] },
      { p: "You can change it until it is approved. A new price or vendor starts the votes over. Take it back... makes it yours again." },
      { p: "When the part is in your hands, press I have it. Delivered only means it reached the door." },
    ],
    related: ["agora-vote", "agora-order"],
  },
  {
    id: "agora-vote", title: "Voting on requests", module: "agora", kind: "task",
    summary: "People whose role may approve vote. The number needed is set for the team; one decline stops it.",
    also: "approve decline vote yes no",
    show: { label: "Votes", module: "agora", place: { at: "votes" } },
    body: [
      { p: "Votes lists what waits on a decision. [[y]] marks the selected request approved and [[n]] declined; [[Delete]] clears the mark. Marks touch nobody and stay in this window." },
      { p: "Send, or [[Mod+Enter]], sends every mark at once and says what the server answered on each. There is no undo after Send." },
      { p: "Different people have to say yes before anything is bought; how many is set for the team. One no stops it, and the person who asked reads why." },
    ],
  },
  {
    id: "agora-order", title: "Request and order", module: "agora", kind: "idea",
    summary: "A request asks for a part. An order is the team buying it, with an order number.",
    also: "order tracking shipped bought difference",
    show: { label: "Your requests", module: "agora", place: { at: "requests" } },
    body: [
      { p: "A request is the ask. Once enough people approve it, someone whose role may order buys it and records the order number. From then on it counts against the budget." },
      { p: "Tracking comes next, then delivered, then I have it, from you." },
      { p: "Spread shipping and tax... shares those costs over the parts of one order." },
    ],
  },
  {
    id: "agora-budgets", title: "Budgets", module: "agora", kind: "idea",
    summary: "Each budget line has an amount for the season. Spent and on order count against it.",
    also: "budget line money left spend",
    show: { label: "Budgets", module: "agora", place: { at: "budgets" } },
    body: [
      { p: "A budget line is money set for one subteam or purpose in a season." },
      { p: "Budget left is the budget, less what was spent and what is on order. With the list, it is also less what is still only asked for." },
      { p: "A request over what is left says so before it is sent." },
    ],
  },
  {
    id: "agora-paid-back", title: "Paid with your own money", module: "agora", kind: "task",
    summary: "Only when it is urgent and someone said yes. Keep the receipt and ask to be paid back.",
    also: "reimburse reimbursement receipt refund",
    show: { label: "Ask to be paid back", module: "agora", place: { at: "paid", form: true } },
    body: [
      { steps: [
        "Keep the receipt. A photo is fine.",
        "Ask to be paid back: the amount, what it was for, your subteam and the receipt.",
        "The people who keep the books approve or decline it with a reason, then pay it.",
      ] },
      { p: "Only you and they see it. Until it is decided you can add receipts or withdraw it." },
    ],
  },
  {
    id: "agora-books", title: "The books", module: "agora", kind: "idea",
    summary: "The ledger, loose ends and balances, for roles that see the books.",
    also: "ledger finance balances loose ends season statements",
    show: { label: "How it works", module: "agora", place: { at: "guide" } },
    body: [
      { p: "Roles that see the books have Season, Ledger, Loose ends, Balances and Bring in files." },
      { p: "Every charge needs a category and a subteam. Loose ends lists what is missing: a receipt, a part, a subteam." },
      { p: "Money counts once, on the statement line where it moved. Paying the card is a transfer, never spending." },
    ],
  },

  /* ---------- the rest ---------- */
  {
    id: "logs", title: "Logs", module: "logs", kind: "place",
    summary: "Data from the car: laps, channels, maps and math.",
    also: "telemetry data motec link csv laps",
    show: { label: "Open Logs", module: "logs" },
    body: [
      { p: "Drag a CSV from MoTeC or Link onto Logs, or open one with [[Mod+O]]. Link's own .llgx file is not read: in PCLink use Export to CSV first." },
      { keys: "Logs" },
    ],
  },
  {
    id: "cfd", title: "CFD", module: "cfd", kind: "place",
    summary: "Engine designs, their runs, studies and laps.",
    also: "engine simulation intake exhaust",
    show: { label: "Open CFD", module: "cfd" },
    body: [
      { p: "A design holds the engine's inputs. A run is one calculation of it; a study runs many with changed inputs." },
      { p: "Right-click a design, run or study for what you can do with it." },
    ],
  },
  {
    id: "paddock", title: "Paddock", module: "paddock", kind: "place",
    summary: "Test days, mileage, tires, part life and problems.",
    also: "testing track mileage distance reliability service life fuel weather presentation judges",
    show: { label: "Open Paddock", module: "paddock" },
    body: [
      { p: "Read a testing folder and Helios adds up the distance and engine hours of every log in it. You see each test day before anything is added." },
      { list: [
        "Distance comes from one corrected speed, worked out from GPS, all four wheels, the gearbox and the IMU together. A wheel that locks or spins, a sensor that drops out and a lost GPS fix are left out for as long as they last.",
        "Pick a test day or a run to see under Speed what each sensor added and which ones are not working.",
        "The same log saved in two folders counts once.",
        "Fuel and weather are typed in on the test day. The logs do not hold them.",
      ] },
      { p: "Choose the tires that were on for each test day. The distance then goes to them, and to every part that was on the car." },
      { note: "These records are on this computer only. To share them, use Save records to a file." },
    ],
    related: ["paddock-tires", "paddock-fatigue", "paddock-cycles", "setup"],
  },
  {
    id: "paddock-cycles", title: "Loading cycles, rainflow and frequency", module: "paddock", kind: "idea",
    summary: "How often, how hard and how fast each load came, and how much of a part's life that used.",
    also: "fatigue rainflow matrix range mean spectrum psd hertz damage miner goodman swt exceedance load transfer tire force drop link droplink arb roll bar blade damper pot spring",
    show: { label: "Open Loading cycles", module: "paddock", place: { at: "cycles" } },
    body: [
      { p: "Each analysis is one load, on the days you pick. It can be a damper, the roll of an axle, a spring, a drop link, a tire, the g itself, or the stress at a place on a part. Helios counts it by rainflow: each swing is matched to the one that closes it, so a bump in the middle of a corner counts apart from the corner." },
      { list: [
        "Rainflow shows how big the cycles were, up the side, and what steady load they sat on, along the bottom.",
        "How often compares kinds of running over the same distance.",
        "Frequency shows how fast the load moves. A hump is where the car bounces by itself, or a wheel hops.",
        "Biggest shows the ten largest cycles as they happened, so you can tell a curb from a bad sample.",
      ] },
      { p: "Type a stress for each unit of load and the material's curve, and it adds up the life used. For a place on a part, both come from the part. Steady load says how to treat a constant pull under the cycles: Goodman needs the material's strength, and Smith-Watson-Topper needs nothing more." },
      { p: "Forces use the springs, blades and roll bars on each day's setup sheet, all solved together, so give each test day its setup. Weight, motion ratios and roll centers come from the car model in Setup. Use what was measured on the car if it was not built as drawn." },
      { note: "Loads from the dampers have bumps in them. Loads from the accelerometer do not: it only reads a few times a second." },
    ],
    related: ["paddock", "paddock-fatigue", "setup"],
  },
  {
    id: "paddock-tires", title: "Tire wear and what it says", module: "paddock", kind: "idea",
    summary: "How Helios works out wear, distance left and worn shoulders.",
    also: "tread depth pressure camber inner outer shoulder durometer serial",
    show: { label: "Open Tires", module: "paddock", place: { at: "tires" } },
    body: [
      { p: "Measure each tire at the inner, middle and outer groove. Wear is the depth lost between two readings, over the distance run between them." },
      { list: [
        "One shoulder wore most: look at camber and toe.",
        "The middle wore most: the pressure may be too high.",
        "Both shoulders wore most: the pressure may be too low.",
      ] },
      { p: "Distance left needs a replace depth. Set it at the right, for the set." },
      { note: "A tire turned around on its rim swaps inner and outer. Depth lost with no logged distance is left out of the wear rate." },
    ],
    related: ["paddock"],
  },
  {
    id: "paddock-fatigue", title: "Load cycles and fatigue life", module: "paddock", kind: "idea",
    summary: "How Helios counts braking, turning and power loads, and what they use up.",
    also: "fatigue cycles per kilometer km s-n curve stress roll bar arb disconnected upright rocker spindle brake pedal endurance autocross",
    show: { label: "Open Parts", module: "paddock", place: { at: "parts" } },
    body: [
      { p: "Helios counts each time the car brakes, turns or accelerates hard, from the accelerometer, and each time a roll bar twists, from the dampers. With no part picked, Parts shows how many come with each km of endurance and autocross." },
      { list: [
        "On a part, tick the loads it carries. A left part counts right turns, because they load the left side.",
        "Say on each test day what kind of running it was. Distance with no usable log gets the cycles of that kind of running.",
        "To get a fatigue life, add a stress result and its load, and the material's curve of cycles and stress.",
      ] },
      { p: "Roll bar parts count only the days the bar was connected. Helios reads that from the setup sheet of the test day. Tick or clear a day to overrule the sheet, or type the distance yourself." },
      { note: "If nobody wrote down whether the bar was on, the day counts. If the blade setting is not known, the worst one is used. Fatigue life is only as good as the stress result: use it to plan inspections, not to skip them." },
    ],
    related: ["paddock", "setup"],
  },
  {
    id: "setup", title: "Setup", module: "setup", kind: "place",
    summary: "Every version of the car's setup, the ride model, studies and courses.",
    also: "camber toe springs bars dampers alignment ride height roll study autocross",
    show: { label: "Open Setup", module: "setup" },
    body: [
      { p: "Each column of the setup sheet is a version. What changed from the version before is bold. Cells copy and paste to and from Excel." },
      { p: "Ride and roll works out roll, pitch, ride frequency and the gap to the ground from the car's numbers. A study tries many springs and geometries against your targets." },
      { p: "In Sim runs, say which setup a simulator run was driven on, or make a new setup from the run." },
      { note: "These records are on this computer only. To share them, use Save setups to a file." },
    ],
    related: ["paddock", "sim"],
  },
  {
    id: "sim", title: "Sim", module: "sim", kind: "place",
    summary: "Runs from the simulator, leaderboards, replays and records.",
    also: "simulator driving leaderboard replay",
    show: { label: "Open Sim", module: "sim" },
    body: [
      { p: "Each drive is a run. The leaderboard ranks the best laps by course and car." },
      { p: "Right-click a run to open it, watch its replay, open it in Logs, or drive against it." },
    ],
  },
  {
    id: "amethyst", title: "Amethyst", module: "amethyst", kind: "place",
    summary: "Notes from a folder on this computer, with links between them.",
    also: "notes wiki markdown obsidian graph",
    show: { label: "Open Amethyst", module: "amethyst" },
    body: [
      { p: "Amethyst reads the notes in a folder you choose, and draws how they link in the graph." },
      { p: "Right-click a note to read it, find it in the graph, pin it or copy a link to it." },
    ],
  },
  {
    id: "games", title: "Games", module: "games", kind: "place",
    summary: "Arcade and casino games, with standings.",
    show: { label: "Open Games", module: "games" },
    body: [{ p: "Pick a game to play it. Standings rank everyone." }],
  },
  {
    id: "marketplace", title: "Market", module: "marketplace", kind: "place",
    summary: "Plugins that add tools to Helios.",
    also: "plugins install tools store",
    show: { label: "Open Market", module: "marketplace" },
    body: [
      { p: "Install a plugin to add a tool under Tools in the sidebar. Install and update ask first, and say what the plugin may do." },
      { p: "Right-click a plugin to open, update or remove it." },
    ],
  },
  {
    id: "org", title: "Admin", module: "org", kind: "place",
    summary: "People, subteams, roles and what each role can do.",
    also: "admin people roles access subteams",
    show: { label: "Open Admin", module: "org" },
    body: [
      { p: "Admin is for people whose role lets them manage the team: letting people in, giving roles, and choosing what each role can do." },
          ],
    related: ["roles"],
  },
];

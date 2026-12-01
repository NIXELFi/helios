# Helios Vault, the SOLIDWORKS add-in

The Helios vault inside SOLIDWORKS: a task pane with the file in front, the parts of
the open assembly, what you have checked out, and the vaults. Windows only.

The add-in holds no account and talks to no server. It asks the running Helios app over
a loopback connection (`apps/desktop/src-tauri/src/bridge/`), which decides and refuses.

## Where things are

| | |
|---|---|
| `src/SwAddin.cs` | Loads in SOLIDWORKS, makes the task pane and its tab picture, passes on document changes. |
| `src/HeliosVaultControl.cs` | The WinForms window SOLIDWORKS docks: hosts the WPF pane, polls, asks for the keyboard. |
| `src/SwHost.cs` | Everything asked of SOLIDWORKS (save, reload, read-only, open, insert, colours). |
| `src/HeliosBridge.cs` | The client of the Helios app. |
| `src/Core/PaneLine.cs` | Whether Helios is there and what it says is live; work that the line was cut under. |
| `src/Core/PaneDrag.cs`, `src/Ui/DragOut.cs` | Dragging files out of the pane: what may be, and Windows's own drag. |
| `src/Core/GuardedSw.cs` | SOLIDWORKS until the pane is closed; after that nothing touches it. |
| `src/Core/Verdict.cs` | Whether a file is synced, and the checks that rests on. Not known is a dash, never a check. |
| `src/Core/` | What the pane knows and does, and its sentences. No WPF, no SOLIDWORKS: this is what the tests run. |
| `src/Ui/` | How it looks. `Nx.cs` holds the new look's colours, name for name from `apps/desktop/src/next/styles/tokens.css`. |
| `icons/` | The tab picture per size, made from `apps/desktop/src-tauri/icons/source.png`, embedded in the DLL. |
| `tests/` | The tests, and the pictures of every state. |

Rules that must hold:

- Nothing thrown may get out of an event: it would end SOLIDWORKS. Events go through
  `PaneController.Run` or `PaneView.Safe`.
- SOLIDWORKS is asked on its own thread only, and only while it rests (`Rest`, `Settled`):
  after `OnIdleNotify`, with its window enabled, never inside another call (its message loop
  runs in the middle of a load or a rebuild, so timers do too). What is only looked at is
  skipped and what was known stands; what must be done waits. A walk over every document or
  part has a limit, and no file is looked for on its thread.
- What SOLIDWORKS shows may be older than the disk (`_owed`, `Core/PaneStep.cs`): a reload that
  was refused, or a version that came under an open document. Such a document never becomes
  writable and is not checked out or in until it was read again or closed (`Reread`, `Owes`).
  Every reload goes through `Reread`, which asks what else is unsaved right before.
- Who has what is settled after an interrupted op only from a list read after it (`ListKnows`).
- Every document reference is got through `With` or `Front`, which give it back.
- The event handlers touch nothing. `FileCloseNotify` and `FileOpenPostNotify` are not used:
  they come once per file of an assembly, and in the middle of a close.
- `DestroyNotify` pauses (nothing is read again) and an idle some seconds later, with the window there, resumes. Closing (`DisconnectFromSW`): timers and calls first, then the events one by one, the pane,
  its window, the references. No window of SOLIDWORKS's is subclassed, nothing waits for the
  finalizers, the Dispatcher is left alone. References to documents are given back as soon as
  they are done with (`Done`), as often as they were got.
- `AssemblyVersion` stays 1.0.0.0. Bump `FileVersion`: Helios stages a new DLL by it.
- One DLL. WPF is part of .NET Framework; the pane is built in code, with no XAML files.
- Nested JSON lists are read with `Json.List` (they are ArrayLists, not object[]).
- Every resource has one name: a style and a colour of the same name throw inside WPF's
  layout, which would end SOLIDWORKS (there is a test).
- SOLIDWORKS sizes the pane's window only while a document is open, so the window fills its
  parent by itself (`Fit`, four times a second), and leaves a size that SOLIDWORKS gave it alone.
- A newer Helios with an older add-in and the other way round both work. `/health` says
  `api: 2` when Helios has `/browse`, `/search`, `/mine`, `/local` and `/show`, and `api: 3`
  with `/people`, `/picture`, `/home`, `/recent`, `/refs`, `/version-copy`, and `check` in
  `/cancel-checkout` (an older Helios does not know that word and would undo: it is never
  sent to one).

### When Helios is not simply there

`/health` is asked every 3 s by its own timer and on connections of its own. An answer older
than 14 s is not live. "Dead" below: actions are disabled with the reason, a press says
"Nothing was done", no check mark stands, lists are faint, nothing is asked of SOLIDWORKS.

| State | How it is known | The pane says | Reading | Actions | Open question, picks, place |
|---|---|---|---|---|---|
| Live | answers, list there, check-outs under 2 min old | Connected to Helios | yes | yes | kept |
| One miss | one refused connect | Looking for Helios again | last known, faint | dead | kept |
| Not running | its process is gone (`pid` and start in bridge.json), or two misses | Helios is not running | last known / a page that says so | dead | kept |
| Hangs | no answer for 14 s | Helios is not answering, last answer ... | last known, faint | dead | kept |
| Window hangs or crashed | no answer to pings for 50 s (`uiAgeMs`) | Helios's window is not answering | last known | dead | kept |
| Starting | `ready: false` | Helios is still starting | nothing is said of any file | dead | kept |
| No folder | `noFolder` | No Helios folder is chosen | none | dead | kept |
| No server | `serverOk: false` | No answer from the server | last known | dead | kept |
| Old check-outs | `locksAgeMs` over 2 min (hidden, asleep, offline) | As of 10:02 | last known | dead | kept |
| Sign in ran out | `signInRanOut`, after one try to renew it | Your sign in ran out | last known | dead | kept |
| Signed out, or somebody else | `hasSession`, `userId` | Nobody is signed in | nothing of the last person's is kept | dead | the note is kept |
| Another Helios or program | a plain 401/403 twice, or another `service` | Another Helios is answering | none | dead | kept |
| Back, or another Helios | any of these over, or another `pid` | as it is | everything read again by itself | yes | as they were left |

What an action ends as:

| What comes back | Said | SOLIDWORKS | Then |
|---|---|---|---|
| done | what was done | in step | |
| refused (JSON) | Helios's reason | has its file again | |
| nobody took it | "nothing was done" | as it was, or has its file again | a check-in's note is asked again |
| `ui_not_ready`, `not_ready` | Helios's reason, nothing done | as it was | the same |
| cut, half an answer, silence, `unknown` | "may or may not have gone through" | has its file again (unsaved edits are saved) | read when Helios answers and is not at it (`working`); said which; check-out: writable, check-in and undo: read-only unless saved again, get: read again |
| in a run of several | done / not known / not started | as each | the rest is not tried; a check-in asks for it again |
| pane closed | | what it had let go of is read again, then nothing | calls are cancelled |
| document closed | | nothing | |

Helios's side: an op is refused at once (`ui_not_ready`) while no op handler is there, waited
for as long as the window names it in its answer to a ping (every 5 s), called not known to
the caller after 60 s without a word, and still followed up when its answer comes later. The
claim on the file lasts as long as the work. Pings are events from Rust: a hidden window's
timers come as late as once a minute, so a ping also does what they are late with (check-outs
after 45 s, files after 6.5 min, everything after a sleep). A realtime heartbeat of a hidden
window may be late; the bridge does not rest on it.

### Putting a newer version under an open document

SOLIDWORKS holds the file of an open document, so it lets go first
(`ForceReleaseLocks`), Helios replaces the file, and SOLIDWORKS reads it again
(`ReloadOrReplace`), whichever way it went. Never with unsaved changes in the document,
which is looked at again right before the reload; and never for an assembly or a drawing
while anything else is unsaved. Undoing a check-out discards only after the question that
says what is deleted. Before SOLIDWORKS lets go for an undo, Helios is asked whether it
would be refused; if it is refused after all, unsaved changes are saved, so SOLIDWORKS has
its file again and nothing is lost.

### Dragging files out

A row of Vault, Parts, Yours or Home, or the picture of the file in front, is dragged as
Explorer does it: Windows's own data object for the files (so SOLIDWORKS gets what it gets
from Explorer), copy and link only. A move is not among what is allowed, so no target can take
the vault's copy out of its folder. What is in the way is said when the drag would begin, and
there is none: not here (with Get), saved in a newer SOLIDWORKS, not found, outside the Helios
folder, saved inside the assembly, the open assembly itself, a folder among the picks, more than
500, a path longer than 259, a Helios folder that is a whole drive. An older copy goes, with a
warning that gets the newest. Nothing is got or checked out by dragging. A finger or a pen does
not drag.

The data carries the mark of Helios's own drags (`DragOut.Mark`, as in
`apps/desktop/src-tauri/src/commands/drag_out.rs`), naming no files: dropped on Helios nothing is
added and nothing moved. Where it cannot be put on, there is no drag.

Windows runs a message loop for as long as the button is down, on SOLIDWORKS's thread, with
SOLIDWORKS's own handling of the drop inside it. Meanwhile:

| | |
|---|---|
| `Poll`, `DocChanged`, `Refresh`, `Go`, pictures | run on, and find SOLIDWORKS in the middle of a call (`GuardedSw.Enter`): nothing is asked of it |
| `Idle`, `Settled`, `Rest` | not at rest until the drag is over: what has to be done to a document waits |
| `Beat` | goes on: whether Helios is there is no business of SOLIDWORKS's |
| `Busy`, `CanAct` | no verb begins; none begins a drag either, nor does one begin inside another |
| drawing | held back: the row that is dragged stays, and is drawn once after |
| `Pause`, `Close`, the window gone | the drag is called off at its next step; what comes after finds a pane that is gone |

One begins only when SOLIDWORKS was at rest as the button went down (`Rests`: while it is down
SOLIDWORKS may say nothing more) and asks nothing now (`Calm`). After a drop the parts are
read again, soon and once more.

Dragged out of the Helios window, the drag runs on that window's thread, and the call to the
program it is dropped on with it: while SOLIDWORKS works at the drop (a large part, a question of
its own) the Helios window stands still. A thread of its own for the drag was not tried: the
mouse belongs to the thread of the web view, and nothing short of a real pointer would prove it.
What that does to data: what the add-in asks of the window waits in the queue, the bridge says
"not known" after `SILENCE` and goes on waiting, so nothing is called failed that then happens;
reading what a copy was made from gives up after 15 s and refuses the check-out; the file system
calls of a check-in wait, they have no limit; and the updater is held (`vault:drag`).

## Build and test

Needs SOLIDWORKS installed (for its interop DLLs) and a .NET SDK.

```sh
./build-test.sh                                 # builds both, runs the tests
tests/bin/Release/net48/HeliosVault.Tests.exe shots <folder>   # pictures of every state, nothing on the screen
pnpm --filter @helios/desktop build:addin       # build and put the DLL in the app's resources
```

Other interop folder: `-p:SolidWorksApiPath="..."`. The DLL in
`apps/desktop/src-tauri/resources/addin/` is committed and shipped as it is: rebuild and
commit it after every change here.

The bridge has tests of its endpoints against a fake server: `cargo test --lib --features
bridge-e2e bridge::` (on Windows the test binary needs a manifest beside it, see the note in
`bridge/mod.rs`). `--ignored what_an_hour_costs --nocapture` prints what an hour of the pane
asks of the server.

## How it gets to people

On every launch Helios (`apps/desktop/src-tauri/src/addin_injector/`) stages the bundled
DLL in a folder per version under `%LOCALAPPDATA%\Helios\addin\` and registers it: the COM
class and the enable flag per user, and once, with one administrator prompt, the list
entry `HKLM\SOFTWARE\SolidWorks\AddIns\{guid}`, the only place SOLIDWORKS looks for
add-ins. SOLIDWORKS has to be restarted to load a newer one. "Install or repair" in
Settings tries again. The tab pictures are written beside the DLL at run time.

For development, `regasm /codebase` from an administrator prompt registers a build by
hand (`%windir%\Microsoft.NET\Framework64\v4.0.30319\RegAsm.exe`); copy the three
`SolidWorks.Interop.*.dll` next to it first if RegAsm cannot find them.

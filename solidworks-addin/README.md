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
| `src/Core/Verdict.cs` | Whether a file is synced, and the checks that rests on. Not known is a dash, never a check. |
| `src/Core/` | What the pane knows and does, and its sentences. No WPF, no SOLIDWORKS: this is what the tests run. |
| `src/Ui/` | How it looks. `Nx.cs` holds the new look's colours, name for name from `apps/desktop/src/next/styles/tokens.css`. |
| `icons/` | The tab picture per size, made from `apps/desktop/src-tauri/icons/source.png`, embedded in the DLL. |
| `tests/` | The tests, and the pictures of every state. |

Rules that must hold:

- Nothing thrown may get out of an event: it would end SOLIDWORKS. Events go through
  `PaneController.Run` or `PaneView.Safe`.
- SOLIDWORKS is asked on its own thread only, and never made to wait.
- `AssemblyVersion` stays 1.0.0.0. Bump `FileVersion`: Helios stages a new DLL by it.
- One DLL. WPF is part of .NET Framework; the pane is built in code, with no XAML files.
- Nested JSON lists are read with `Json.List` (they are ArrayLists, not object[]).
- Every resource has one name: a style and a colour of the same name throw inside WPF's
  layout, which would end SOLIDWORKS (there is a test).
- SOLIDWORKS sizes the pane's window only while a document is open, so the window fills its
  parent by itself (`Fit`), and leaves a size that SOLIDWORKS gave it alone.
- A newer Helios with an older add-in and the other way round both work. `/health` says
  `api: 2` when Helios has `/browse`, `/search`, `/mine`, `/local` and `/show`, and `api: 3`
  with `/people`, `/picture`, `/home`, `/recent`, `/refs`, `/version-copy`, and `check` in
  `/cancel-checkout` (an older Helios does not know that word and would undo: it is never
  sent to one).

### Putting a newer version under an open document

SOLIDWORKS holds the file of an open document, so it lets go first
(`ForceReleaseLocks`), Helios replaces the file, and SOLIDWORKS reads it again
(`ReloadOrReplace`), whichever way it went. Never with unsaved changes in the document,
which is looked at again right before the reload; and never for an assembly or a drawing
while anything else is unsaved. Undoing a check-out discards only after the question that
says what is deleted. Before SOLIDWORKS lets go for an undo, Helios is asked whether it
would be refused; if it is refused after all, unsaved changes are saved, so SOLIDWORKS has
its file again and nothing is lost.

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

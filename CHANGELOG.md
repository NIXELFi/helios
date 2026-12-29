# Changelog

All notable, user-facing changes to Helios are recorded here, newest first.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions
follow [semver](https://semver.org/).

<!--
  ┌─────────────────────────────────────────────────────────────────────────┐
  │ AGENTS & CONTRIBUTORS — READ THIS BEFORE YOU FINISH A CHANGE.             │
  │                                                                           │
  │ Every user-facing change MUST get a bullet under [Unreleased] below, in   │
  │ the right group (Added / Changed / Deprecated / Removed / Fixed /         │
  │ Security). THIS FILE IS THE SINGLE SOURCE FOR RELEASE NOTES:              │
  │                                                                           │
  │   CHANGELOG.md  →  GitHub release body  →  team Slack channel             │
  │                                                                           │
  │ At release time `node scripts/bump-version.mjs <version>` promotes        │
  │ [Unreleased] to a dated version section; the Release workflow             │
  │ (.github/workflows/release.yml) drops that section into the GitHub        │
  │ release body and posts it to Slack. `scripts/check-versions.mjs` FAILS    │
  │ the release if the tagged version has no section here — a missing         │
  │ changelog blocks the release. So: if you don't add your entry here, your  │
  │ change does not propagate. (Older per-change dev-notes live in            │
  │ v2_changes/ and in past GitHub releases.)                                 │
  └─────────────────────────────────────────────────────────────────────────┘
-->

## [Unreleased]

## [6.14.1] - 2026-12-29

### Fixed
- The help pages no longer say that Helios comes with sample logs. Logs starts empty, and the pages now say how to open your first file.
- **Projects: people added in Admin can comment, and engineers and leads can add events.** Those saves were refused for anybody whose access came only from Admin, although the buttons were there. Presidents, chief engineers and other officers added there can also set milestones.
- **Projects: every lead can add, change and delete milestones**, also one who leads a single subteam. Only admins had the buttons.
- **CFD lap sim: small corrections to lap times and points.** A gear shift right on the start/finish line now costs its time, and no corner on the 2026 courses is tighter than the 4.5 m the rules allow. For our cars an endurance lap gets about 0.02 s slower and the total drops by about 0.15 points, so compare designs scored in the same version.
- **CFD lap sim: the brake trace on an endurance lap reads right.** It shows braking as a share of what the managed race pace allows, as the throttle does, so the hardest braking reads about 94% instead of 55%.
- **Lap Sim add-on 1.0.1: the same lap sim as CFD again.** The one that came with Helios was missing the corrections above. It updates with Helios; there is nothing to install.
- **Logs: switching to a run without the channel you had open no longer breaks the details panel.** It says the channel is not in this run.
- **Logs: tiles and panes follow a change at once.** A number, round gauge or steering wheel showed the old channel or run until the playhead moved; in the classic look the time, channel and sector reports kept the old laps after the lap setup changed; and an edited math channel stayed drawn with its old formula.
- **Vault: the properties of a file are read when its copy arrives or changes.** After Get Latest the card kept saying that the file has to be downloaded, or showed the values of the older copy, until another file was picked.
- **Projects: days until due are right across a clock change.** Where the clocks change, a task due the day after could read "today", and one a day late read two.
- **Vault: opening a file you have edited no longer changes its properties for everybody.** When a version had no stored properties, Helios read them from your copy, also one with changes not checked in yet, and stored them for the team. Now it stores them only from an exact copy of that version.
- **A task title that starts like a formula is text in the exported file.** The Projects history and the CFD exports now do what the other exports already did, so a spreadsheet does not run it.

## [6.14.0] - 2026-12-29

### Added
- **Tire Lab**: a new marketplace add-on for Vehicle Dynamics that turns tire test data into tire models (Pacejka MF5.2, MF6.1 and MF6.2). Import TTC `.dat` and `.mat` runs, CSV files and `.tir` models; clip, bin, combine and split runs; and fit the coefficients step by step, with the error of each step shown in newtons beside R². Plot models over the test data as curves, heat maps, contours or 3D surfaces, compare tires side by side, and export `.tir` files, plots and a report. Projects save to one file, and every change can be undone.
- **Marketplace add-ons can open several files at once, or the files they need from a folder you pick, and copy a picture or text to the clipboard.** Copying is a new permission that Helios lists before you install. An add-on can never read the clipboard.

## [6.13.0] - 2026-12-22

### Added
- **Paddock**: a new module that tracks testing. Pick a testing folder and Helios reads the logs for the distance and engine hours of each test day, counting copies of a log once. Distance comes from one corrected speed made from GPS, all four wheels, the gearbox and the IMU, so lock-ups, wheelspin, slides and lost GPS do not distort it; each test day and run shows which sensors were used and which are not working. Tires have serial numbers, tread readings, a wear rate and the distance left; parts collect mileage, engine hours and load cycles (braking, turning, power and roll bar twist, counted from the logs) against their service life or a fatigue curve; roll bar parts count only the days the setup sheet says the bar was connected, unless you overrule it; problems and fixes give the distance between failures. "Present" shows the results full screen.
- **Paddock, Loading cycles**: a workspace for counting loads. Pick a damper, axle roll, spring, drop link, tire, g or the stress at a place on a part, and see its rainflow plot, how often each size came, its frequency content and the ten biggest cycles as they happened. Give it a stress and a material and it adds up the life used, with the steady load counted by Goodman or Smith-Watson-Topper. Forces follow each day's setup sheet. Helios now keeps each run's driving with its record, so a new question needs no log read again. A test day shows how the car compared with its setup sheet, and Paddock files carry the sheets, analyses and load histories.
- **Setup**: every version of the car's setup side by side, with what changed since the version before. Copy and paste cells to and from Excel. Drivers rate each setup and pin notes on the course. Ride and roll works out roll, pitch, ride and the gap to the ground; a study tries spring and geometry combinations against your targets. Simulator runs link to the setup they were driven on, and courses are checked against the FSAE autocross rules.

### Fixed
- **The Slack alert form in Vault settings keeps your changes.** A tick made as the form opened, or a change not saved yet when the spotlight file changed, could be put back.
- **Projects: a menu entry that opens a picker works again.** With several tasks picked, "Due on...", "Subsystem..." and "Move to a subteam..." took the whole window down; so did "Existing task..." and "Move to another subteam..." in the details of one task.
- **Projects: undoing a move to another subteam keeps the sharing.** A task that was shared with that subteam before the move is shared with it again after Undo.
- **Projects: picking a day in the calendar of the Dates box works.** The calendar opened in place of the box and the day was lost. It now lies over the box, the day lands in the field, and Enter saves it. The same goes for "Between two days..." in the filter and the dates of the Agora ledger.
- **Projects: Enter in the Dates box saves**, or asks first when the task is someone else's. The line under a title or notes you are typing now says which of the two will happen.
- **Projects: dates moved with the keys are not lost.** Moving a second task, dragging a bar or leaving the Timeline right after moving a task with the arrow keys saves the first move. Escape still drops it. On someone else's task, pressing again while Helios asks goes on from the date shown.
- **Projects: dragging one end of a task changes that end only.** If someone else changed the other date meanwhile, theirs stays. If the two no longer fit together, Helios says so and changes nothing.
- **Projects: the tasks drawn as "too early" stay drawn** while Helios asks about them, also after you moved someone else's task.
- **Clearing a price clears its total.** A part whose price or quantity was emptied kept the old total and still counted against the budget. The total now goes with it, and Undo brings both back. A total typed by hand stays. Parts without a price say "No price" instead of $0.00.
- **A new date on a ledger line moves the bank's balance too.** Before, the balance kept counting the line on its old day.
- **Orders typed in without a total add up.** The subtotal and tax you type are now what gets spread over the parts, not the parts' old estimates.
- **A budget shared by several subteams opens all of them.** "Its parts" and "Its lines" showed only the first subteam. "Its ledger lines" on a balance now shows that account instead of all of them.
- **What is in a budget is complete.** Lists of more than 1,000 entries were cut off.
- **Undoing an order puts the old tax and shipping back.** The order's share stayed on the part.
- **Square refunds.** A fee that Square gave back was booked as another charge.
- **Assemblies: large vaults show all their parts.** Helios read only the first 1,000 references of each batch of assemblies, so some assemblies looked empty or short.
- **Assemblies: a new check-in shows its parts by itself.** The list said "References not recorded" until you left it. It now says it is reading them, and fills in when they arrive, also for someone else's check-in.
- **Deleted: putting one folder back brings only that folder.** Helios used to put back everything that was deleted with it.
- **Deleting a folder checks it once more.** If someone added a file to it or checked one out while the question was open, nothing is deleted and Helios asks again with the new files named.
- **The delete question no longer opens over another file.** If you pick something else while Helios is still checking where a part is used, it leaves a note with "Delete..." instead.
- **The property filter in the Vault no longer hangs on "reading"** after you leave another page that was loading the same properties.
- **Assemblies: repeated parts are counted.** Four of the same bolt were listed as one, so piece counts, masses and the saved parts list came out too low. Helios now counts every instance that is not suppressed. Suppressed parts are left out of the list. An assembly checked in before this says "at least" until it is checked in again, or until an admin presses "Read references" in the vault's settings.
- **Agora: what you typed stays when you look at another row.** Unsaved changes to a ledger line or a request were dropped as soon as another one was picked. They are kept now, the row says "Not saved yet", and Quit still asks about them.
- **Agora: withdrawing a reimbursement an exec already looked at no longer deletes its receipts.** The request stood, but the receipts were gone.
- **Agora: receipts are not sent twice.** When one of several failed, pressing Send again sent the earlier ones once more. Only what did not arrive stays in the list now, and a file of the wrong kind is named before anything is sent.
- **Opening a .helios file starts Helios with that file.** With Helios closed, the file was lost in the new look.
- **Logs: finding a run again at the same place keeps it** instead of taking it off the list.
- **Sim: a teammate's lap that was only half fetched is fetched again** when you open it. It used to stay broken.
- **Sign out works without a connection.** Offline, or with the server down, Sign out did nothing and the next person at that computer was still you. The same goes for "Forget this server".
- **Live updates come back when the server closes them.** Projects and the vault could stay quiet until a restart.
- **A window snapped to half the screen starts there again** instead of in the middle.
- **Installing an update no longer risks freezing the window**, and a maximised window comes back maximised after it.
- **Pressing Quit twice quickly asks once.**
- **A card on the Projects board no longer goes to a subsystem of another subteam.** Its own subteam's subsystems, the shared ones and "No subsystem" work as before.
- **A subteam's calendar shows its own events and the whole team's**, by day and in the year too, not only as spans.
- **The year calendar no longer counts a task with only a start date as due that day.**
- **Google events over several days show on each day** instead of the first one only. One that ends at midnight stops the day before.
- **A list where all tasks are done keeps its filters.** It said there was nothing here; Show all now brings the done tasks back.
- **Subteams and subsystems are said to be added, saved or removed only when they are.** A refusal keeps the sheet open, with what was typed and the reason.
- **"Show what's in it" works from Checked out.** It opens the assembly at once, in its folder.

## [6.12.1] - 2026-12-17

### Fixed
- **Vault checks assembly references before deleting files.** A long version history could hide a current assembly. When deleting several files, you can now see which parts are in use and which checks failed. You can cancel while Helios checks, and it stops waiting after ten seconds.
- **Vault details follow your selection.** Switching parts or assemblies clears the previous file's links right away. If Helios cannot load the parts list, it says so instead of reporting missing parts.
- **Projects protects shared work during Delete and Undo.** If someone changes a task, adds a subtask or attaches work before deletion, Helios asks you to review again. If deletion fails, subtasks you chose to keep stay with their parent.
- **Projects reports partial copies.** If a copied task was created but an owner or subteam could not be saved, Helios counts the copy and explains what failed.
- **Open tasks only** now hides completed tasks when grouping by status and exporting that list. The Open and Done tiles in Productivity also open the matching task lists.

## [6.12.0] - 2026-12-10

### Added
- **Text size.** Settings, Appearance, "Easier to see" now has a text size from 90% to 150%; the whole window grows or shrinks with it. Ctrl+= and Ctrl+- (Cmd on a Mac) change it anywhere, Ctrl+0 goes back to normal.
- **Quitting asks first when something is not saved.** Quit from the tray, or closing the window when it is set to quit, now lists what is not saved or not finished (a math channel, a CFD design, a vote not sent, a check-in being sent) and offers Quit anyway or Cancel. With nothing open it quits at once, as before. A window that does not answer within 3 seconds is quit anyway. Closing to the tray and restarting for an update are unchanged.
- **Vault, Assembly view: "Get N older or missing".** One button gets the newest of every part and sub-assembly in the assembly that is older on this computer or not here, with the count on it. It goes through the sync panel with Stop like any Get, asks first above twenty files, and never writes over a file you changed or have open.
- **Vault, several files picked:** the right-click menu now has Watch, Copy vault paths, Copy paths on this computer and Set revisions (one number on each, or each its next number).
- **Today: Status and Move dates** in a task's right-click menu, saved at once with Undo. A task that is also someone else's is changed in Projects, where they are asked first.
- **Projects: Duplicate** in the task menu copies a task with every subtask under it, all Not started, with Undo.
- **Projects: Save as CSV...** (in More, and in Search) saves the tasks the view lists, with the filter as it is.
- **CSV files open right in Excel.** Saved CSVs (Projects, Agora ledger and discrepancies) start with a UTF-8 mark so names with accents read right, and any cell that could run as a formula is kept as text.
- **Search finds Settings.** Type appearance, shortcuts, account or updates to open that page of Settings; "Check for updates", "Dark theme", "Light theme" and "Theme as the system" are there too.
- **Search finds Sim runs before Sim was opened** (the runs on this computer; the team's come once Sim is open).
- **Settings, Shortcuts** now lists the keys of CFD, Sim and Notes, and the text size keys.

### Changed
- **The window opens where you left it.** Helios remembers its size, place and whether it was maximised. A place on a monitor that is no longer there comes back onto the main screen, and a size too big for this screen is shrunk to fit (the first launch on a 1366x768 laptop now fits).
- **The Projects filter is kept** between visits and launches, for your account, as you last picked it in the filter bar (not the words typed in the search field, and not a filter a link set for you).
- **Vault: deleting a few files nobody has goes at once, with Undo.** Up to three files that nobody has checked out, that hold nothing that is in no version, are not open, were not changed in the last ten minutes and are used by no assembly are moved to Deleted without the line; Undo puts them back. The menu then says "Delete" without the dots. Parts and assemblies still ask while anyone has an assembly checked out, because a reference that is not checked in yet cannot be seen. Anything else, and folders, still ask first.
- **Vault: the list filter finds SolidWorks properties** too, such as part number, material and description, once they are read (the first time you type in the filter). `material=6061` asks one property.
- **Notes remembers** which folders were open and the last search, for each notes folder.

## [6.11.0] - 2026-12-07

### Added
- **Vault, Assembly view: versions and weights.** Every part and sub-assembly in an assembly now shows its version and revision, and "(v3 here)" when this computer has an older one. Sub-assemblies show their weight, added up from their parts and marked "≥" when some parts have no mass. When parts are missing a mass, the assembly's own SOLIDWORKS Mass property is used instead if it is at least what the known parts weigh. The total at the top uses the same rule. "Save parts list..." adds Version, Revision and sub-assembly weight columns; Ext Mass still adds up to the whole assembly.
- **"Show what's in it"** on an assembly's right-click menu opens the Assembly view on it.

### Fixed
- **Live updates after sleep.** After a laptop slept past its sign-in token, the PM and vault live channels kept rejoining with the expired token ("InvalidJWTToken: Token has expired") until the token refresh caught up. They now refresh the session as soon as a channel drops, so the automatic rejoin carries a fresh token, and retry at once when the network or the window comes back. A rebuilt channel no longer risks picking up the old one while it is still closing, which could leave live updates off until Helios was restarted.
- **Console spam from dropped live channels.** A dropped connection used to log two warnings per retry for as long as it was down. Now it logs one line when it drops, one every 20 rebuilds while it stays down, and one when it is back.

## [6.10.1] - 2026-12-05

### Fixed
- Mac: the car switch at the top left of the sidebar is no longer cut short by the window's close, minimise and zoom buttons. It now sits on its own row just below them, so the whole car name shows.

## [6.10.0] - 2026-12-04

### Changed
- **The new look is now the default for everyone.** This update moves every computer to the new look once, including ones that were on classic. Classic is still there: Settings → General → Appearance → Interface in classic, or the "Use the new look" switch in the new look's settings. If you switch back to classic after this update, Helios keeps you on classic from then on. The look picker no longer says "beta".

## [6.9.2] - 2026-12-03

### Fixed
- Vault: choosing another Helios folder now stops new files being added by themselves straight away. Before, the files already found in the old folder kept being added one after another.
- Vault: programs, installers and what they unpack are no longer added by themselves. That covers .exe, .msi, .dll, .pak, half-downloaded files, and anything in a `_temp…` or `$…` folder. A MATLAB installer saved into a vault folder had unpacked over a thousand files next to it, and they were being added as drafts. You can still add any of these by hand.
- Vault: more than 25 new files at once (counting the last ten minutes) are no longer added by themselves. Helios says how many there are and where, and waits for Add all or Not these, in the sync panel (new look) or above the file list (classic look). Saving a part or two still adds them by themselves as before.

## [6.9.1] - 2026-12-02

### Added
- New look: Help opens on the page for where you are (F1). Search it as you type, with typos forgiven: "how do I check out a part", "why is this file grey", "request a purchase". Pages for every place and the common jobs, a Words list, every key, and What's new.
- New look: Show me buttons in Help take you to the place a page talks about. They only go there; nothing is changed for you.
- New look: every right-click menu ends in What's this?. It says what the thing is, what each item does, and why a dimmed item is dimmed.
- New look: Shift+F1, then press anything on screen to learn what it is. Nothing you press in this mode acts. Esc stops.
- New look: Search also finds Help's own pages.
- New look, Today: a countdown under the date, such as "42 days to Competition", one per car and the same for everyone. Admins of the car right-click the date to set, change or remove it, and can fill it from a milestone. It shows "Today: Competition" on the day and goes away after. Needs the server update `20261202100000_pm_project_countdowns`; until then Today shows the date alone.
- New look: one car for the whole window. Its name is at the top of the sidebar (or of the bar when the sidebar is hidden); press it, or Ctrl+Shift+P (Cmd+Shift+P on a Mac), to switch. Projects, the Vault, Agora and Today all follow, and it is remembered on this computer. With one car it only shows the name.
- New look: switching cars opens that car's vault, where you left it, when Admin, Cars knows the car's master assembly. While files are being sent or got, or while a check in line, plan or question is open in the Vault, the vault waits and switches when they are done or closed; the menu can switch it now (never during a transfer) or keep it where it is, also after a restart.
- New look: opening a task or a file of the other car (from Search, a notification or the Vault's menu) switches the car with it, and says so beside the switcher.
- Start-up: Helios opens in your theme with no dark flash. The Helios icon fades up, then the app settles in from soft focus to sharp. If it takes a while, a quiet "Signing in…" line shows what it is waiting for.
- Coming back from minimized or the tray, the window fades in through a brief soft focus instead of just appearing. Reduce motion in Windows or macOS turns both into a plain fade.

### Changed
- New look, Projects: the season list in the title menu and the Season place is the car switcher's list; choosing there switches the whole window. Rename and New season stay.
- New look, Agora: new requests are for the car the window is on, and a sheet showing one car follows a switch. Both cars stays both cars.
- New look, Agora: on a new purchase request, Send for approval... is the main button. The total and who must approve show above the buttons, and Send asks once more before every exec is told. Save draft (Ctrl+Enter) keeps it without telling anyone.
- New look, Vault: Ctrl+E on several files checks them all out at once when each one simply can. Files that are edited here, open, held by somebody, a folder, or more than 20 still show the plan first.
- New look: opening a person from Search lists their open tasks across every subteam in Projects.

### Fixed
- Updates: "What is new" shows the release's notes again, not only its number, in both looks.
- New look: a selected row in a list you are not typing in was hard to see; it now has a bar at its start as well as its fill.
- New look: an error now looks like an error, with a red rule and an alert mark, and no longer like an empty page.
- New look: faster and slower (green-blue and orange) read better on the light theme everywhere: CFD, Sim, Logs and Games.
- New look: small print grows with the rest of the text on Windows.
- New look: with Windows contrast themes on, Admin, Store, Sim and Search keep their selections, bars and ticks, and selected rows in Agora and Projects keep their marks. More contrast now also reaches the Agora request slip.
- New look: the Projects graph's small map shows status in the same colours as the list.
- New look, Settings: the Projects view keys name the views in the order Ctrl+1 to 9 opens them.
- New look: the "let me in" note says where to look: Admin, People, in the sidebar.
- New look, Agora: every one of your subteams is in the sidebar; past the first three they fold under More.
- New look: a plain message no longer pushes an Undo or an error off the screen. It shows above them, and they stay after it goes.
- New look: Ctrl+Z presses the Undo on the message in every module, not only in some.
- New look: opening a notification marks it read, for Projects and watched files. Agora notifications are still read all at once.
- New look, Logs: a classic layout keeps channels that were laid over each other on one pane, each with its own scale, and its tiles in their order (TPS and APS are still never side by side). The message names the kinds of tiles that did not come over.
- 3D view of a SolidWorks file (the car on Today, parts and assemblies in the Vault): an assembly drawn with Z up, like the car, now stands upright the way SolidWorks' own picture shows it, instead of lying on its side.
- 3D view: carbon fibre is near black instead of white. SolidWorks keeps carbon as a white tint over a picture of the weave; Helios now uses the weave's colour.
- 3D view: a colour or appearance given to a part in the assembly (black engine covers, see-through body panels) now shows. Before, many such parts were drawn in SolidWorks' pale default blue-grey.

## [6.9.0] - 2026-12-01

### Added
- Vault, both looks: right-click empty space in any view (list, gallery, assembly, the folder tree) for New folder, in the folder you are in.
- SOLIDWORKS add-in: a new pane in the look of the new Helios, light and dark (it follows SOLIDWORKS, or choose one in its menu), with the Helios logo on its tab.
- Drag files out of Helios, and out of the SOLIDWORKS pane, into an assembly (or anywhere files are taken): rows, pictures and search results, several at once, in both looks. Windows only. Always a copy; nothing is checked out by it. A file that is not on this computer, or that a newer SOLIDWORKS saved, says so instead, with Get; an older one goes with a warning. Dropped back on Helios, a file of Helios is a move for an admin and nothing for others; more than one is asked about first. New, and not yet tried much: say so if a drag does not take. While SOLIDWORKS takes in what was dropped, the Helios window does not answer.
- SOLIDWORKS add-in: one clear answer to "is this synced", with the checks it rests on, and the state of the connection to Helios always at the foot. A green check stands only for what is proven; an answer that has grown old never looks live.
- SOLIDWORKS add-in: with nothing open, a page to begin from: the connection, your check-outs, newer files, recent documents and the team's last check-ins.
- SOLIDWORKS add-in: the part's picture, people's faces, and versions as a timeline. Open a copy of an older version, the drawing of a part, and what uses it.
- SOLIDWORKS add-in: for an assembly, how many parts are synced and what the others are; check in everything of yours that changed with one note, get all newer parts, add the new ones, and see which parts are outside the Helios folder.
- SOLIDWORKS add-in: one press to check out a file you are already changing; "Tell me when it is free"; material, properties and mass; export to STEP, PDF and DXF, never over a file that is there.
- SOLIDWORKS add-in: check in with a note; see who has a file by name and since when; see that your copy is older and get the newest without closing the file; the version history with notes.
- SOLIDWORKS add-in: a list of the open assembly's parts (who has them, which are older, which are not in the vault), everything you have checked out, and the vaults with search. Pick several to check out, get or check in; double click to open; insert into the open assembly; show in Helios or in File Explorer.
- Vault, both looks: a folder or file that is left out of downloads has a mark, a cloud with a line through it, and reads Not synced. Hover it for whether that is for everyone or only on your computer, and how to get it anyway. Inside such a folder a line says so, with a button that gets what is missing. It stays left out: newer versions come when you get them.

### Fixed
- SOLIDWORKS add-in: parts that SOLIDWORKS did not load were all called "Not in vault", because an assembly keeps the paths it was saved with on somebody else's computer. The pane now says where they were found, which are missing and can be got, which were saved in a newer SOLIDWORKS, and never acts on a file it only found by name.
- SOLIDWORKS add-in: when Helios is hidden, starting, frozen, restarted, signed out or offline, the pane says which and shows nothing as live; what was typed and picked stays, and it fills in by itself. Whether Helios is there is asked for apart from everything else, so a long check-in no longer makes the pane look frozen.
- SOLIDWORKS add-in: work that is cut off is never called failed. The pane says it may or may not have gone through, looks when Helios answers again, says which, and brings the open document in step.
- A check-in from SOLIDWORKS that takes longer than three minutes is waited for as long as Helios is at it, and its lock, version and read-only mark are applied also when the answer comes late.
- Helios tells the add-in nothing about files before its list of the person signed in has come; a sign-out or another person leaves nothing of the last one behind. After a start without a network it looks again within seconds instead of five minutes.
- Two Helios at once (a preview beside the released one): the one that stays takes the add-in over when the other closes. Quit and a relaunch wait up to 20 seconds for what SOLIDWORKS asked for.
- SOLIDWORKS add-in: a newer version put under an open document that SOLIDWORKS did not read again (somebody typed meanwhile, or it refused) is never made editable or checked in: the older model would have replaced the newest version. The pane says so until the document is closed or read again.
- SOLIDWORKS add-in: an assembly is not read again while another file is unsaved, asked right before and not only when the work began; the helper of Helios does the same.
- SOLIDWORKS add-in: closing SOLIDWORKS and pressing Cancel at its question brings the pane back. Only SOLIDWORKS files are opened from it; anything else in a vault is shown in File Explorer, never run.
- One vault that cannot be read no longer keeps the add-in waiting for all of them; nothing is said of the files in that one.
- SOLIDWORKS add-in: versions, references and the team's check-ins are kept, so a change of document costs the server next to nothing.
- SOLIDWORKS add-in: SOLIDWORKS is asked nothing while it is busy or closing, opening a large assembly is looked at once instead of once per file, and closing SOLIDWORKS no longer waits for anything of ours.
- The helper that talks to SOLIDWORKS from Helios gives back every reference before it ends.
- SOLIDWORKS add-in: the pane fills its space while no document is open (it was a small square on black), and a version's author is never blank.
- SOLIDWORKS add-in: the vault tree was always empty and the parts of an assembly always looked untracked. A part saved inside an assembly is shown as that.
- SOLIDWORKS add-in: a check-in that takes longer than 15 seconds no longer reads as failed, a refusal stays until you close it, a file that SOLIDWORKS could not save is not checked in, and undoing a check-out says what is deleted before it deletes it.
- Settings (the Helios folder, auto sync, what is left out, which look, and the rest) reach the disk promptly. They could take ten minutes, and a Helios that was killed or lost power before then forgot them. The Projects copy kept for an instant open now has a place of its own.
- New look, Vault: getting or checking out a version of a file that SOLIDWORKS holds open says so and names what to close, instead of "did not arrive". Other failures give their reason.
- New look, Vault settings: folders left out of downloads show their names when Settings is opened before the Vault, instead of "A folder that is gone".

### Changed
- Vault: files dragged onto a folder are moved one after the other, what somebody else has checked out stays, and what stayed is said. More than one is asked about first, in both looks.

## [6.8.2] - 2026-12-01

### Added
- New look, Admin: each car can show a vault file of your choice, such as its master assembly. One computer that has the file makes the picture, and everyone sees it. A check-in of that file brings a new one.
- New look, Sim: the rig's monitor plays a recording of the simulator, with the SDM26 from its CAD on a real Autocross lap.
- Settings, Appearance: go almost black after a time with nobody at the computer. Off unless you turn it on. Sync and downloads go on.

### Fixed
- Games: Space flaps in Flappy, and drops in Tetris, after a press on a button outside the game. In Flappy nothing else in Helios takes the key first.

## [6.8.1] - 2026-12-01

### Added
- New look, Vault: get any version of a file, and get the newest on a conflict, from the side panel, the right-click menu or the version strip. Your edited copy is kept first unless you say otherwise, and a check-out stays.
- New look, Vault: Give back several files at once, Get buttons for files that are not downloaded or left out, and "Show them" for files a Get left alone.
- New look: "Switch to the classic look..." in the account menu and in Search.
- New look, Logs: compare two whole runs, also when they have no counted laps.

### Changed
- **New look, Projects has the views and layout of Classic again:** Dashboard, Table, Board, Calendar, Gantt, Graph, Activity and Productivity, All subteams, visible filters, a table you edit in place, and the same shared dashboards. Timeline stays, as a view of its own after Gantt.
- SolidWorks add-in: Cancel Check-Out is refused when the file has saved changes, and keeps them. Discard them in Helios with Undo check-out, which asks first.
- A file you last checked in from the SolidWorks pane may once say a newer version was checked in, when it is your own. Check it in from the Helios window; nothing is lost. The SolidWorks add-in changes were not tried on a real SolidWorks computer before this release.
- New look, Agora: one approval is sent with one press of Send. Declines and several votes still ask first.
- New look, Logs: Save is called Export. Math channels, panes, removing a plot, resetting the zoom and closing a run are in plain sight.
- Games: leaderboards refresh every 10 seconds while you play, for the tab you look at.
- Projects: a window nobody touches for 10 minutes asks the server less often, and catches up when you come back.
- New look: Admin has its own row in the sidebar, for those who can see it.

### Fixed
- SolidWorks add-in: checking out gets the newest version first or says why not, and checking in an older copy is refused, so nobody's newer version is replaced. Slow check-ins finish on their own.
- Classic, Vault: emptying or moving the vault folder no longer deletes the files you had checked out for everyone.
- Classic, Vault: Check Out, Get Latest and Restore no longer write over edits without asking.
- Vault: a new file's first check-in reaches everyone at once. A copy that is exactly an older version is no longer shown as a conflict. Auto sync updates untouched older copies it used to skip.
- New look, Vault: a check-out can be given back while SolidWorks runs.
- New look, CFD: "What to run" no longer stops Helios, and a pop-up that fails never takes the window with it.
- New look: hiding Details no longer takes away the main actions in Market, Admin, Sim and CFD.
- New look, Projects: a week of the calendar with more than 60 overlapping tasks no longer closes Projects.
- The turning assembly on Today keeps turning after full screen on a Mac, and recovers when the graphics card drops it.
- Updates and the look switch wait for a running check-in in Classic.
- Downloads are tried again after a dropped connection. Half downloaded files are cleaned up.
- Less traffic: Projects, the Vault and the SolidWorks bridge ask only for what changed. Hashing is faster on Apple silicon.

## [6.8.0] - 2026-11-30

### Added
- **A new look for Helios, in beta.** Classic stays the default. Try it under Settings, General, Interface: New look (beta), and switch back there at any time.
- Vault: Open in SolidWorks, on the file and in its right-click menu. It says why when SolidWorks does not open it.
- Vault: says which SolidWorks a file was saved in, warns when it is newer than the one on your computer, and warns before a check-in moves a file to a newer SolidWorks.
- Vault: leave folders and file formats (such as .csv and .bin) out of downloads, on your computer or, for vault admins, for everyone. Left-out files stay in the vault and can still be downloaded on purpose.
- New look, Vault: a status line over the list (needs attention, updates, checked out by you, not downloaded, up to date), plain words in every row, an auto sync switch, auto sync per vault in Vault settings, and a way back from settings.
- Vault: says when SolidWorks has unsaved changes in files you have not checked out. Restart SolidWorks once after updating, for the new add-in.
- New look, Vault: pictures of older versions, cut out of the stored file by the server.
- Vault: part references are read from today's SolidWorks files (before, only from files older than 2015), at check-in and on the server, so Used in and Contains fill in. New look: a part says which assemblies it is linked to and who has them.
- New look: Sim courses as tabs with a Launch simulator button; the Amethyst graph groups notes by subteam.

### Changed
- Vault: files are listed by type: assemblies, parts, drawings, other CAD, then the rest. In the new look, sort by name or anything else from the list menu.
- Vault: checking out a part that assemblies use says so instead of asking first.
- Logs: speeds, distances and limits follow the units written in the file. A log whose speed is in km/h shows km/h, and its lap distances are right; math channels follow remapped channels.
- New look, Today: the car turns slowly in 3D.
- New look: the games are redrawn in light and dark. Rules, scores and bets are unchanged.
- New look, Vault: checking in or giving back many unchanged files takes seconds, and the version compare slider drags anywhere on the picture.

### Fixed
- Vault: a moment without the server no longer makes your checked-out files read-only, on the disk or in SolidWorks.
- Vault: an older version you fetched over a checked-out file can no longer be checked in as if it were an edit.
- CFD: retyping a value that looks the same is kept, and Compare adds up with each design's own fuel map.
- Games: a score that arrives late no longer lands on the next game.
- Amethyst: Back and Forward open a note at its top, and links inside quoted tables work.
- New look, Logs: opening a CSV no longer fails when a channel has no limits.
- Vault: a file no longer reads as open in SolidWorks after SolidWorks crashed.
- Vault: a new file needs a file type in its name; a SolidWorks file without one is pointed out.
- Vault: files whose names start with a dot (ANSYS keeps some) can be checked in again.
- Vault: the first check-in of a new file records its references and properties.
- Vault: a checked-out file whose copy you removed to save space is no longer deleted for everyone when a leave-out rule goes away or you switch looks.
- Vault: read-only marks stay right without the SolidWorks add-in, in manual mode too: after an admin takes a lock away, when a file open in SolidWorks cannot be replaced, and when Windows refuses the change (Helios now says so).
- Vault: Helios says when SolidWorks is running but could not be reached, instead of taking its files for closed.
- Vault: it recovers by itself when the network is back. In the new look, going offline no longer empties the page.
- Vault: a refused check-out no longer forgets which version your copy came from; Get during auto sync no longer blames another program; classic moves say what really happened.
- Agora: a cell you are typing in stays on its part when the list changes, and the sheet, ledger lines, splits, budget lines and seasons no longer write over somebody else's change without asking.
- Projects: leaving a task's title or notes no longer writes over what somebody else saved meanwhile.
- New look: F5 in a cell or note no longer reloads Helios; the title drags the window; previews work with the Helios folder on a whole drive; CFD axis labels are no longer cut off on small screens; High Contrast keeps bars and chart lines visible.

### Security
- The member directory, calendar sync and revision functions can no longer be run without signing in.

## [6.7.2] - 2026-11-16

### Fixed
- **Vault: adding lots of files at once is much faster.** Dropping a folder of test data (or any big batch) into your vault folder used to add only one or two files at a time, then pause, reload the whole vault and start over — a 240-file MoTeC drop took over half an hour of stop-and-go. Auto-add now works through the whole batch in one go, refreshes the vault once at the end, and no longer sits idle for up to 30 seconds waiting to notice new files.
- **Vault: far less background traffic while files are being added or checked in.** Search properties are now fetched only for the new files instead of re-downloading them for the entire vault after every change, repeated refresh requests for the file list and checkouts are merged into one, and the local folder tree is no longer re-created hundreds of times per added file.
- **Vault: a file can no longer be added into a folder someone just deleted.** It used to land invisibly inside the deleted folder and stall auto-add for the whole vault until the folder was restored; now the add fails cleanly and is retried against the current folder tree.
- **Vault: no request flood when your laptop wakes up or changes network.** The "did anything change?" check could fire hundreds of times in a couple of seconds; it now runs at most once at a time.

## [6.7.1] - 2026-11-09

### Fixed
- **Auto-update can no longer get stuck in a loop.** If Helios hands an update to the installer and then starts up still on the old version (antivirus or SmartScreen blocked the installer, or an older second copy of Helios is the one starting at login), it used to find the same update, count down and launch the installer again, every launch and every boot. Helios now remembers each attempt. After two that didn't land, it stops installing that release automatically, explains what happened in the update dialog and links to the installer to run by hand. **Install and restart** still works if you want to try again.

## [6.7.0] - 2026-11-09

### Added
- **Vault: back and forward like File Explorer.** The mouse thumb buttons, Alt+← / Alt+→ and new ← → buttons beside the folder path go back and forward through the folders you've visited in Browse.
- **Vault: a warning before adding or checking in a huge file.** Anything over 250 MB asks first: "This file is huge and could brick Helios for everyone. Please ask a maintainer." Every teammate's Helios downloads every vault file, so one big file is downloaded once per person. "Add anyway" / "Check in anyway" still goes ahead. Check-in, drag-and-drop and the add banner ask every time. Auto-add and the SOLIDWORKS add-in don't add a file that big themselves: they show the warning and leave it for you to add or check in from the Helios Vault window.
- **Vault auto-sync stops itself if it's downloading far too much.** If a file has already been downloaded 3 times today on your computer, auto-sync stops fetching it and tells you (Get Latest still works). If a vault has downloaded more than one and a half times its full size today, auto-sync pauses and the sync status shows a Continue syncing button. A normal first-time sync never comes close.
- **Archived vaults for previous years' cars.** Vault admins can mark a vault archived in Vault Settings. Helios then doesn't auto-sync it on anyone's computer: you can still browse it and download the files or folders you need, and copies you already have stay put. A banner in Browse says when a vault is archived. SDM25 and SDM26 are archived as of this release.
- **Vault: resize or hide the details pane.** Drag the left edge of the details/history pane to make it wider or narrower (double-click the edge to reset), or hide it with the new Details button at the end of the path bar. Helios remembers both on this computer.

### Fixed
- **Checking out a file that's already open in SOLIDWORKS makes it editable without the add-in.** Helios's helper used to ask SOLIDWORKS once and ignore the answer, so a refused switch left the file read-only and you found out only when Save failed. It now retries and checks the result. If the file is still read-only and has no unsaved changes, Helios reloads it from disk as editable. Otherwise Helios tells you which file needs closing and reopening. Bulk and folder check-outs now include every file, not just ones SOLIDWORKS had marked with a lock file, and all files go through one helper run. Helios never switches an unrelated open file that just shares the name. If a teammate checked in a newer version since you opened the file, check-out reloads the newer version in SOLIDWORKS instead of unlocking your old copy; if that old copy has unsaved changes, Helios leaves it alone and tells you. Checking in while SOLIDWORKS still has unsaved changes to the file now warns you that those changes weren't included. The add-in's own fallback had the same problem: it reloaded the file read-only again. That is fixed as well.
- **Large vault files no longer download over and over.** When someone checked a file in or out, auto-sync started its pass again. It threw away a big download that was still running and started the same file from the beginning. On a busy day a 1 GB file could be fetched dozens of times without ever finishing; in early November that used up the team's storage bandwidth. A restarted pass now picks up the download already in progress. A file that keeps failing to download is retried after 30 s, then 1 min, 2 min and so on (at most every 30 min) instead of on every pass.
- **Check-in can't spin forever on a dropped connection.** If the upload or the server stops answering, the check-in stops with an error after a time limit based on the file size. You keep the checkout and can try again.
- **The title bar's minimize/maximize/close stay responsive during big vault operations.** Setting files read-only during sync and bulk check-outs no longer runs on the thread the window controls use. If a window button fails or is slow, Helios now records it for bug reports.

## [6.6.2] - 2026-11-04

### Fixed
- **The SOLIDWORKS add-in keeps working while Helios is minimized.** Helios stopped renewing its sign-in while its window was hidden, so about an hour after you minimized it the add-in's requests started failing (it could no longer read file status or versions) until you brought Helios back to the front. Helios now keeps the sign-in fresh in the background.
- **Big syncs ride out storage rate limits.** When a large pull got a "too many requests" reply from storage, that file failed for the whole sync pass. Helios now waits and retries it.

## [6.6.1] - 2026-11-04

### Fixed
- **Vault downloads no longer load whole files into the app window.** The faster native downloader added in 5.7.1 never actually turned on in installed copies of Helios (it was looking for the Supabase key in a place that only exists in development builds), so every download, including 1 GB ANSYS archives, was held in the window's memory while it was decompressed and checked. Big files could exhaust that memory and turn the window black. Downloads now stream straight to disk.
- **Helios no longer freezes or goes black while the Vault syncs big files.** Helios used to react to every small write to a file in the vault folder separately, and Windows reports one for every few KB written. Downloading a large file (or ANSYS writing results inside the vault folder) buried the app under those notifications until the window stopped drawing. They are now grouped, about one per file per second.

### Changed
- **ANSYS solver output can't be added to the Vault.** Files in a Workbench solver folder (`<project>_files/dpN/SYS/MECH/` and `_ProjectScratch/`, such as `file.rst`, `ds.dat`, `solve.out` and `cleanup-ansys-*.bat`) and MAPDL result/scratch files are skipped by auto-add, the "add to vault" banner, drag-and-drop and check-in. Helios shows a note instead. If a solve needs to be in the Vault, zip it up into a .zip file and add that. The `.wbpj`, `SYS.mechdb`, engineering data, design points and journals are still vaulted as before.
- **Auto-sync no longer downloads ANSYS solver output that is already in the Vault.** Those files are hundreds of MB each and regenerated on every solve. Get Latest on a file still downloads it if you really want it.

## [6.6.0] - 2026-10-31

### Added
- **Slack alert when someone checks out a car's master assembly.** Vault admins can set this up per car in Vault Settings: turn it on, pick the assembly file, and paste a Slack webhook URL. When someone checks that file out, the channel gets "Name is ON the assembly!" If they undo the check-out within about 20 seconds, no message is sent.

## [6.5.0] - 2026-10-28

### Added
- **Vault check-in refuses to overwrite a newer version.** When you check in, Helios now tells the server which version your copy started from. If someone checked in a newer version since then, the check-in stops (nothing is uploaded and you keep the checkout) instead of silently replacing their work. Checking in a single file offers "Check in anyway" for when your copy already includes their changes; folder check-in lists those files and points you there.
- helios-bench: `helios-bench vrli <study.toml> --out DIR` designs a variable-length intake runner (VRLI; finding 0037). It simulates torque over a grid of runner lengths and engine speeds, then, for each stroke (how far the runners can move), finds the best range and scores it against the VRLI requirements: average-torque gain, the no-dip requirement, actuator speed, added mass and packaging. It writes a runner-position table for the ECU. Results are cached, so a study can be resumed or re-scored without re-running the engine.
- CFD engine sim: telescoping-runner geometry for these studies (`physics.runner_mouth_extension`, plus `physics.vrli_trumpet_od` for the plenum volume the trumpets take up). Both are off by default.
- CFD engine sim: opt-in physics fixes from the September engine-sim audit (finding 0032), each behind its own `physics` flag and off by default: the intake junction applies the entry loss to plenum→runner flow and the sudden-expansion loss to backflow (they were the wrong way round); a venturi restrictor model with diffuser pressure recovery, so the restrictor chokes at a realistic ~95 kPa plenum pressure; open-end corrections on runners and the collector; a physical exhaust open-end reflection; fuel from trapped air with O2-limited burning on rich mixtures; and valve timing entered at 1 mm lift, the way the service manual quotes it.
- CFD: two experimental example configs, "SDM26/SDM25 — physics v2", with all of the above plus the real CBR600RR cam timing. They are not calibrated and read high above 10k rpm on SDM26. The shipped SDM25/SDM26 examples are unchanged.
- CFD configs: plenum length and cell count, per-runner bellmouth radius / entry loss / end correction, and residual-gas tracking can now be set in the config file.
- CFD: experimental example config "SDM26 — as-built intake" (finding 0033) with the car's measured intake: 36/20/38 mm venturi, 1.44 L bell plenum, 248 mm tapered runners, and an estimated head port. It is not calibrated. Config files can now give the plenum and runners a diameter profile (`diameter_profile`) and set the restrictor diffuser outlet diameter (`restrictor.outlet_diameter`).
- CFD: experimental example configs "SDM26 — as-built intake + exhaust" and "SDM26 — as-built + logged WOT tune" (finding 0034). The first adds the car's as-built 4-2-1 exhaust (1.25 in primaries, two 2-into-1 collectors, 1.5 in secondaries, stepped tail pipe and a 12 in straight-through muffler; head-port and tail lengths are estimates). The second also runs the ignition and lambda the car logged at full throttle. Neither is calibrated. Config files can now give exhaust primaries, secondaries and the collector a `diameter_profile`, and set a per-rpm air-fuel ratio with `physics.afr_map`.
- CFD: experimental example config "SDM26 — as-built, dyno-calibrated" (finding 0036). It is the as-built car running its logged tune, with Tempe air pressure and temperature (97.3 kPa, 305 K; the model assumed sea level before), a lossier restrictor and realistic exhaust wall temperatures. The only value fitted to the team dyno is a constant 94 % drivetrain efficiency; it reads within about 2 kW RMS of the dyno across 6–12.5k rpm. Treat it as a reference point, not a validated model: it was fitted on the default 20-cell plenum, and finding 0039 later showed that mesh is too coarse for the bell plenum and that the restrictor-loss match came partly from two model errors cancelling. The same caveat applies to the other as-built examples.
- CFD engine sim: diagnostic multipliers for pipe wall friction and heat transfer (`physics.pipe_friction_multiplier`, `pipe_heat_transfer_multiplier`, `exhaust_heat_transfer_multiplier`). They default to 1, which leaves results unchanged.
- CFD engine sim: three opt-in physics models from finding 0035, each off by default:
  - An exhaust collector merge model (`physics.exhaust_junction_momentum`). Pulses leaving one primary now pull on its partner primary, as in a real 2-into-1 collector, instead of every pipe at the merge sitting at one pressure.
  - Per-pipe bend and muffler losses (`local_losses`).
  - Burned-gas properties in the exhaust pipes (`physics.exhaust_gas_gamma` and `exhaust_gas_r`); exhaust pressure waves were travelling about 2 % too fast.

  On SDM26 with the logged tune, these cut the dyno error at 7–11.5k rpm from 2.4 to 1.9 kW. The shipped configs are unchanged.
- helios-bench: `[[sweep.grid]]` runs a sweep at every value of a parameter, for example one RPM sweep per runner length when studying a variable-length intake.
- helios-bench: `helios-bench ensemble` runs uncertainty ensembles. It samples the engine inputs we could not measure within plausible ranges, runs each sample across the rpm range, and writes resumable results, so a study can show bands of likely outcomes instead of a single curve (finding 0038).
- CFD engine sim: valve flow-coefficient multipliers and head-port length adjustments (`intake_cd_multiplier`, `exhaust_cd_multiplier`, `intake_port_length_delta`, `exhaust_port_length_delta`), for studies of inputs the team could not measure. They default to no change.
- CFD engine sim: restrictor air-column inertia (`physics.restrictor_inertance`, finding 0039). Without it the venturi responds instantly to plenum pressure pulses and under-delivers by 1–7 %; transient Fluent of the real part shows about 0.6 %. Values of about 270–400 1/m match the as-built restrictor. Off by default (0), which leaves results unchanged.
- CFD studies: the full 1D intake/exhaust research record for SDM26 is in `physics_findings/0032`–`0039` (audit, as-built intake and exhaust, collector model, dyno calibration, VRLI design, uncertainty bands, and the intake design study with its Fluent 3D cross-checks).

### Changed
- CFD optimizations now apply the same physics preset as sweeps and default to 40 max / 30 min cycles (was 8 / 3), so optimizer rankings match sweep results.
- CFD: the "Stagnation" junction option is labelled "not for wave tuning". It absorbs almost all pressure-wave reflections.

### Fixed
- **Files in the Deleted list can't be checked out or checked in.** The server now refuses both (live on the vault server since 2026-10-28), so an out-of-date file list can't lock or add a version to a deleted file. Restore it first.
- CFD: a misspelled or unknown key in an engine config (for example a physics flag typo) is now shown as a warning on the Studies screen and in the log. Before, it was silently ignored and the run used the old physics.
- CFD: new configs started from the SDM25/SDM26 templates now carry the full calibrated physics block, so they match the shipped examples.
- CFD: a config without `drivetrain_efficiency` now defaults to 0.85, the same as the built-in default, and shows a warning. It was 0.91, which read wheel power about 7 % high; old hand-written configs that relied on the 0.91 fallback will now read about 7 % lower.
- CFD: on configs that give a pipe a `diameter_profile` (the as-built examples), the optimizer no longer offers plenum volume/length or that pipe's diameters, and a study that overrides them stops with a message. The profile defines that geometry, so those knobs used to change nothing and gave flat results.
- CFD: `plenum.n_cells` written as a decimal (`160.0`) now loads. Before, it was silently ignored and the plenum kept the 20-cell default; a fractional value is now an error.
- CFD: the "SDM26 — as-built, dyno-calibrated" example is now included in installed builds (it only showed in development builds), and CI fails if a committed example config is missing from the installer.

## [6.4.1] - 2026-10-28

### Added
- **Vault: check out or check in a whole folder.** Right-click a folder and pick Check out folder or Check in folder, or use the new Check out / Check in buttons in the toolbar (they act on the folder you're in and all its subfolders, or the whole vault at the top level). Right-clicking a multi-selection in the folder tree offers the same. Before anything happens you see what will happen: files already checked out to you, files someone else has checked out (with their name and how long ago), local edits that won't be overwritten, and checkouts missing a local copy. One click does the rest, and the results list every file that didn't go through and why.
- **Folder check-in releases unchanged checkouts and takes one comment.** Files you checked out but didn't change are checked back in without a new version, like SolidWorks PDM. The comment you type applies to every changed file.

### Changed
- **Bulk check-out and Get Latest are faster.** They now work on 6 files at a time (was 3).
- **Big check-outs and check-ins no longer flood the app with refreshes.** Lock changes are batched, so a 300-file folder check-out triggers a handful of lock reloads instead of hundreds, and auto-sync isn't restarted after every file.
- **Bulk actions are hidden from viewers.** Check Out, Cancel Checkout and Check In Changes no longer show to members who can't edit, since every file would fail.
- **The Checkouts screen's "Check in all mine" uses the same engine as folder check-in**, so it records references and data cards and releases unchanged checkouts.

### Fixed
- **Bulk check-in could overwrite a teammate's newer work.** Selecting files and pressing Check In Changes would check in an old read-only copy if a teammate had checked in a newer version you hadn't synced yet. Only real local edits (writable copies) are checked in now.
- **A file checked out on another computer isn't checked in from an old copy.** If this computer only has an older copy you never edited, folder check-in lists it under "your copy is an older version" and leaves it alone instead of replacing the latest.
- **Check-out no longer overwrites unsaved local edits.** Bulk and folder check-out skip a writable copy that differs from the vault. Single-file check-out asks whether to keep your copy or replace it with the latest.
- **Bulk check-in now records assembly references and data cards**, like a single check-in. Before, files checked in together lost both.
- **Saving a file during check-in no longer loses the new edit.** If the file changes while it's uploading, it stays writable instead of being locked read-only and later overwritten by sync.
- **Undo check-out can no longer delete a published file.** It treated a file as a never-checked-in draft when its latest version hadn't loaded yet. Undo also skips re-downloading files you didn't change.
- **Restore Version is only offered when you hold the checkout** (the server requires it), and the restored copy is now recorded for sync.
- **Large check-outs no longer start a SolidWorks helper process per file.** The in-session read-only switch runs one at a time, and only for files that are open in SolidWorks.

## [6.4.0] - 2026-10-28

### Added
- **Vault — who did it and when.** Every version in History and the file panel now shows who checked it in and the exact date and time, plus a short relative time like "3h ago". Your own check-ins show as "You". Recent check-ins show the person and time on each row.
- **Vault History opens on recent activity.** Before you pick a file, History lists the most recently changed files (up to 50) across the vault or in the selected folder. Each row shows who checked it in last and when, and you can filter to one person. Click a row to open that file's history.
- **Vault bulk actions show progress.** Bulk Check In, Get Latest, Check Out, Undo Checkout and Delete show a progress bar, a count ("Checking in 4 of 12…") and the current file name. A Stop button ends the run early.
- **Vault Deleted screen shows who deleted each item.** Restoring a file or folder now shows a confirmation toast.

### Changed
- **Vault bulk Check In, Get Latest and Check Out are faster.** They now handle 3 files at a time instead of one after another.
- **Names show for every vault member, not just admins.** Non-admin members used to see "Locked by other" or a shortened user ID. They now see real names in History, Recent check-ins, notifications, Insights, the Deleted screen and lock labels.

### Fixed
- **The vault "restored from vault" banner no longer fills the screen.** When many files are restored at once (for example after a vault folder was wiped), it shows the first few names and an "and N more" list you can expand. The wording no longer implies you deleted each one.
- **Interrupted downloads no longer end up in the vault.** Leftover download temp files (`<name>.<id>.part`) were being picked up by the folder scan and added to the vault as new files. They are now ignored.
- **Vault notifications no longer run off the bottom of the screen.** The panel now opens upward from the bell and stays within the window.
- **Vault Get Latest no longer overwrites changes you haven't checked in.** On a file row it asks first; a bulk Get Latest keeps those files and reports them as "kept — local changes". It used to replace them without warning.
- **Failed Check Out, Check In and Get Latest now show an error toast.** Before, the only sign was a red "Retry" button with the reason in its tooltip.
- **Escape now closes vault dialogs** (bulk Delete, Undo Checkout, Action failed, the new-folder prompt and the bulk download window). It no longer clears your tree selection instead.
- **Vault wording is consistent:** "Checked out by <name>" everywhere (it was a mix of "Locked by", "Holder" and "checked out"). Names show the same way on every screen.
- **Set Revision and Settings → Clear now ask before acting.** Set Revision also confirms when it is done.
- **Drag-and-drop import shows real progress** ("Importing 3 of 10…") and failure reasons in the list, not only on hover.
- **Smaller vault fixes:** long file and folder names show in full on hover; the row ⋯ menu and "Open →" are faintly visible before you hover; arrow keys in search keep the highlighted result in view; version rows no longer look clickable when they aren't; and the new-file prompt says which folder it creates into.

## [6.3.0] - 2026-10-20

### Added
- Agora: a **Finance team** role (org-wide) for the CFO's helpers: see and keep the books and record orders, without approvals or any other exec power. Grant it from Admin like any other role. The signup list already offered "Finance".
- Games: **Tetris** in the Arcade, with next and hold previews, a ghost piece, and levels that speed up every 10 lines. Scores count toward the subteam standings like the other arcade games.

### Fixed
- macOS: links in Agora (product pages, Buy, tracking numbers) open in your browser again. On Mac they used to do nothing. The same fix applies to links in Help, Amethyst notes and bug-report screenshots.
- "On Helios" (sidebar) now shows everyone who's online, and updates promptly. Helios was sending a burst of presence updates every time it connected (one per person already online), so the server rate-limited it and most people dropped off everyone's list.
- Org → Pulse no longer times out the first time it opens. The cron history it reads had grown unbounded; it is now trimmed to 7 days every night.

## [6.2.1] - 2026-10-17

### Added
- Agora: **Update with Claude** (Finance, execs only). Save a snapshot of Agora with instructions for Claude built in, give it to Claude along with new order emails and invoices, and load the **agora-changes.json** it sends back. Every change (part shipped, invoice attached to a charge, charge split between subteams...) is shown as old value to new value with Claude's reason, and only the ones you tick are made. A changes file can't add or alter statement amounts or delete anything, and can't approve parts (the CFO's own override still applies when it marks a part ordered). The snapshot leaves out shipping addresses. Needs finance edit rights.
- Agora: **Loose ends** (Finance, execs only). Every ledger line that isn't squared away, with what's missing on each (category, subteam, receipt, the part it paid for, an amount that differs, a flag) and a quick fix right on the line. A missing receipt or a small difference can be marked fine with a reason, which also resolves it on Discrepancies. The count shows in the sidebar.
- Agora Approvals: filters. Search, and narrow the queue by car, subteam, priority, who asked, vendor, how long it's waited and whether you've voted; sort by waiting time or cost. Remembered on your computer; a remembered choice nothing matches any more stays visible so it can be cleared.

### Fixed
- Agora Loose ends: raises a flag or a check-with-no-reason under exactly the conditions Discrepancies does, so the two pages agree; marking something fine no longer rewrites a resolution made earlier on Discrepancies; refunds and card credits need a subteam too, since the budgets count them; a line already split between subteams can't be collapsed to one by accident; the best-matching invoice or part is offered first.
- Agora Finance: editing a ledger line or attaching an invoice says so when nothing was saved (view-only role, or the line is gone) instead of reporting success.

### Changed
- Abacus is easier on the eyes: roomier rows, quieter grid lines and priority colours, one toolbar for search, group, sort, columns and adding parts, and subteam tabs that show the subteams in use (the rest are under "more"). Empty date cells no longer show mm/dd/yyyy, ticked rows are highlighted across, and the parts count and total sit under the sheet. Sorting, filtering, views, cell ranges and the fill handle work as before.

## [6.2.0] - 2026-10-13

### Added
- PM Gantt: new **Manual (my order)**, **Task A–Z** and **Subsystem** sort options. In Manual, use the ▲/▼ arrows next to each task to arrange rows within a subteam — your order is saved on your computer (separately for each car) and doesn't change anyone else's chart. The chosen sort is now remembered per view.

### Fixed
- macOS: the Helios window can be dragged again from every module — grab the HELIOS header at the top of the left rail (or the Agora page header). Double-click it to zoom. Previously only the Logs module had a drag area on Mac.
- PM Gantt: tasks with the same priority no longer shuffle around after edits — ties now fall back to the task name.
- PM notifications: editing an EV task no longer pings the IC lead of a shared subteam (e.g. EV Chassis → IC Chassis lead). In **Org → People & Roles**, each subteam Lead can now be tagged **IC**, **EV** or **Both**; task and comment pings go to the lead of the task's car. IC and EV leads for the shared subteams are already tagged.

## [6.1.0] - 2026-10-03

### Added

- **Agora: the CFO can change anything in Abacus.** Approvals often happen in
  person, so the CFO can approve a part alone (**Approve now** in Approvals, or
  Approved in Abacus's Status column) without a second exec. The CFO can also
  set any status, record an order on parts not yet approved (or imported by
  themselves), move parts to another subteam or car, and delete any part not
  matched to a ledger charge. It comes from a new permission, **Purchasing:
  override**, given to the CFO role (Admin can give it to another role), and
  every step goes in the part's history.
- **Agora: delete a reimbursement entered by mistake** (Finance >
  Reimbursements, Delete on its row or request), with its receipts. A check or
  cash withdrawal already in the ledger for it stays there. If its receipt
  files can't be removed, it says so instead of leaving them behind silently.

### Changed

- **Agora: Available to spend counts every account.** The Overview's headline
  figure is now Chase's Available plus the latest balance of each ASU account
  (dean's funding, the Foundation gift account), the cash box and GoFundMe,
  with a "Where the money is" breakdown. Chase's own Available is still shown
  next to it, and What if? starts from the same total.
- **Agora: Abacus is quicker to fill in.** The new-part row is pinned at the
  top of the sheet (no more scrolling to the bottom), and Enter adds the part
  and keeps the row ready for the next one, with its priority, status and
  vendor. Parts can be added from any tab: Abacus opens on a lead's own
  subteam, and the car and subteam new parts go to are picked beside **+ New
  part**. A new part can be sent for approval straight away. Empty price,
  vendor and link cells on planned parts say "price?", "vendor?" and "link?".
  The Item column stays put when scrolling sideways, and a **Why** column
  holds the reason for the execs approving it.
- **Agora: Abacus views, as in Airtable.** Built-in views (By status, Not
  ready, Ready to order, On the way, Done, My parts, Missing info) and views
  anyone can make: filter by status, priority, "mine" or missing info; group
  by status, priority, vendor, subteam, who asked, needed-by or funding, with
  counts and totals per group (fold a group, or tick all of it); sort; hide
  columns. Views are shared with the team or kept to yourself; Abacus
  remembers the view and tab you had open.
- **Agora: links in Abacus are clickable.** A product link shows an "open"
  beside it, also on rows you can edit; a link typed without https:// still
  opens.

## [6.0.2] - 2026-10-02

### Changed

- **Agora: each car's subteams come from Admin > Org Structure.** Abacus shows
  a car the subteams the org structure puts on it (plus any that already have
  parts there), and members can only add parts to those. Agora's own separate
  per-car list is gone; Abacus's tab bar and Budgets > Set up budgets now edit
  the org structure itself, for those allowed to.

### Added

- **Abacus works more like a spreadsheet.** Drag across cells (or click one
  and shift-click another) and the bar under the sheet shows their sum,
  average and count, as in Excel, Sheets or Airtable, so you can add up what
  an order will cost. Drag the gold corner of a selection down to copy it into
  the rows below (priority, vendor, funding, prices...), and Ctrl+C copies the
  range. Ticked rows show their combined total too.
- **Abacus: a Funding column**, like the Airtable sheets' "Funding Source".
  Members fill it in for their own parts, and Airtable uploads bring it in.
- **Agora: execs can delete parts from Abacus** (select, then Delete): parts
  that were never approved or ordered, or were cancelled. Approved and ordered
  parts count toward budgets, so they're cancelled (or the order undone)
  first. The parts history keeps the whole part and who deleted it. While the
  books are still empty, Bring in data can clear Abacus so the old ledger can
  be restored.

## [6.0.1] - 2026-10-02

### Added

- **Agora: set up budgets in the app.** Budgets > Set up budgets (execs): create
  a season and make it current, then add, edit or delete budget lines per car,
  each covering one or more subteams.
- **Agora: pay reimbursements in cash.** Besides a check, an exec can mark
  reimbursements paid in cash from the cash box (taken out of the Cash Box
  account in the ledger) or in cash withdrawn at Chase (the statement's
  withdrawal line is the record; if exactly that amount was withdrawn, it can
  go into the ledger straight away and the statement's line is matched to it).
  Cash from the cash box always goes in the ledger.
  Members see that they were paid in cash.
- **Agora: split a cart's shipping and tax over its parts.** Tick the parts
  bought together and paste the order confirmation or cart page (or drop its
  PDF): the subtotal, shipping, tax, fees and total are read off it and each
  part gets its share by price, to the cent. Members can save the shares as
  estimates for their own parts; execs can mark the order placed with what each
  part really cost (Orders & tracking > From the order confirmation, or Costs
  from the invoice for orders already placed).
- **Agora: estimated sales tax on approvals.** Where a request has no tax or
  shipping, the approval card shows a rough all-in figure at the team's tax rate
  (8.1%, a setting).
- **Agora: Bring in data** (Finance, execs only). Restore the CFO's standalone
  ledger export (helios-export.json) into an empty Agora in one step, keeping
  every line, split, invoice, balance, reimbursement, budget, resolved
  discrepancy and part as it was; or add Airtable CSV exports a whole folder at
  a time, with car and subteam read from the folder and file names, statuses
  carried over and parts already on a tab skipped. The restore asks when the
  season started, so last season's spending doesn't count toward this one's
  budgets.
- **Agora: each car has its own subteams.** Pick SDM27 and Abacus shows the IC
  subteams; pick SDM27e and it shows the EV ones. Execs add a subteam to a car
  from the tab bar or Budgets > Set up budgets (a budget line's subteams are
  added to its car). Once a car is set up, members can only add parts to a
  subteam that's on that car or already has parts there; until then, any.
- **Agora: What if?** (Finance, execs only). List big possible expenses (and
  money expected in), each paid from checking, the card or another account and
  optionally against a budget line, and see what Available, the card's room
  this cycle, the budget line and that account would be after each one,
  building on the ones above. It warns when anything goes negative, over the
  card's limit or below a cushion you set; untick a line to leave it out. It
  never touches the books, and "Copy as text" gives a summary for the meeting.
- **Agora: undo an order.** An order recorded by mistake can be undone (Orders &
  tracking, or the parts list's actions): the parts go back to Approved, or to
  Ready to order if they never had approvals (imported from Airtable already
  ordered). Parts imported already ordered skipped approvals, so the exec who
  imported them can't also record their order or cost; another exec does.
- **Agora: change an account's type, or delete it.** Accounts can now be
  retyped (a funding account added as "holding", say), and deleted while
  nothing is recorded against them.

### Changed

- **Agora: the parts list is called Abacus.**
- **Agora: only the SAE card's own payment counts as a card payment.** Any
  other autopay on the checking statement (a subscription) is now ordinary
  spending, not a transfer.
- **Agora: Airtable's "DATE NEEDED" is kept as written** whichever way a sheet
  comes in (it holds request or order dates, not need-by dates), and column
  headers that drift ("Unit Cost ($)", "Item Name (short)") are still recognised.
- **Agora: approval cards show the approval rule from the settings** rather
  than always "of 2".

### Fixed

- **Agora: Airtable rows already Ordered or Received can be uploaded.** Upload
  CSV failed on them ("hasn't been approved yet"); execs now bring them in with
  their status.
- **Agora: long pastes no longer push the Add button off screen.** The paste /
  upload preview (and the cart split) now fit the window and scroll inside.
- **Agora: statement PDFs no longer drop a same-day, same-amount line** (two
  $50 deposits from different people on one day, say).
- **Agora: a card payment uploaded before its card statement isn't counted
  twice.** The statement pairs with the payment already in the ledger.
- **Agora: a reimbursement with no amount can't be marked paid.**
- **Agora: recording an order again keeps "member who paid"** and the other
  details instead of wiping them.
- **Agora: the ledger line editor saves only what was changed**, so an upload
  that cleared a check meanwhile isn't undone, and the split shown stays current.
- **Agora: smaller fixes.** "Shipping - $5.00" was read as a negative amount;
  an Airtable file's second row with the same name was dropped; daily balances
  from a bank CSV listed oldest first were taken from the wrong row; "Ledger
  exported" showed even when the file wasn't written; each PDF read left
  PDF.js running.

## [6.0.0] - 2026-09-30

### Added

- **Agora (beta)**: purchasing and finance, a new sidebar module next to PM, behind the same access gate. A shared parts list per
  car (SDM27 / SDM27e) and subteam that works like a spreadsheet: type in rows
  or paste a Mouser / Digikey cart straight in. Any member can request parts;
  every request names who entered it and needs two exec approvals before it is
  bought. Approval cards show each budget line before and after. Execs record
  orders (one order can cover many parts; shared parts split across cars and
  subteams) and tracking; the delivery person is told when parts ship and land.
  Budgets page shows budget, spent, committed and planned per budget line, and
  members only see their own subteam's. Desktop notifications for Agora
  can be turned off in Settings.
- **Everyone sees the whole parts list** (as in Airtable), but only their own
  subteam's budget, and adds or edits parts only for their own subteam.
- **Get reimbursed**: anyone on the team can ask to be paid back for something
  they bought, with photos or PDFs of the receipts. Execs are told who asked;
  the requester is told when it's approved, declined or paid.
- **Finance (execs only)** inside Agora: an Overview of what the team can
  actually spend (bank balance minus card owed, uncashed checks and
  reimbursements owed), SAE card credit used this cycle, weekly balances for
  every account with history, the full ledger with running balances, subteam
  splits and attached invoices, reimbursements per person with pay-by-check,
  a discrepancy list, and accounts. Exports to CSV.
- **Uploads**: execs upload Chase checking and card statement PDFs (each is checked against its own printed totals before anything is saved), Chase, Square and invoice CSVs (preview first; duplicates, cleared checks and card autopays are recognised; a file imports once). Anyone can upload an Airtable CSV into their subteam's parts tab. Invoice files attach to ledger lines.
- **Budget breakdown**: click a budget line to see every part and charge in it.
- **Guides**: "How it works" for everyone and an exec-only guide, each with a clickable process map.

### Fixed

- Development builds (`pnpm dev`) no longer auto-install updates (which overwrote the build folder) or register themselves as the launch-on-login app in place of the installed Helios.
- Linux: the AppImage no longer opens a blank window on Wayland distributions such as CachyOS/Arch. The release build now removes the bundled `libwayland-*` libraries so the app uses your system's Wayland and Mesa stack (#48).

## [5.14.0] - 2026-09-30

### Added

- **Add to Marketplace — publish a plugin from inside Helios.** Subteam
  engineers, leads and VPs can now submit their own add-ons without a terminal:
  pick your plugin folder and Helios packs it, checks it, and submits it for
  review. The check is the same compliance scan your reviewer runs, so a green
  tick here means a green tick in review — and every finding is explained in
  plain English with a link to the help panel, rather than an error code. Until
  now every plugin in the marketplace had to be published by hand by one person.
- **A Review tab for leads and VPs.** Pending submissions arrive with a
  permission diff against the last approved version (so "asks for nothing new"
  and "now wants to run MATLAB" look nothing alike), a compliance scan Helios
  re-runs against the uploaded bundle rather than trusting the author's copy, and
  a Test-drive button that installs the pending build locally and an Open
  preview button to run it (clearly labelled as an unapproved preview) before
  deciding. If you already have that plugin installed, Helios asks before the
  preview replaces it. You still cannot approve your own submission, and a
  version its author has withdrawn can no longer be approved from a stale queue.
- **A My plugins tab** for anyone who can publish: every version you and your
  subteam have submitted with its review status and the reviewer's note inline,
  one-click withdraw of a pending submission, and yank of a bad release (anyone
  who already installed it keeps a working copy). Only the version's author or a
  lead/VP can withdraw or yank it, and "recommended for my subteam" is a lead/VP
  toggle.
- **A plugin author help panel**, reachable from the Marketplace header and from
  every step of the submit wizard: what the sandbox blocks and why, what each
  permission actually grants, how review works, and what to do after a rejection.

### Changed

- Marketplace: while self-serve publishing is new, plugin review is done by the
  owner role only, and owners can approve their own submissions. Everyone else
  still needs an independent reviewer.

### Fixed

- Marketplace: a plugin's owning subteam shows by name everywhere instead of as
  an internal id.
- Marketplace: a plugin whose only release was yanked no longer disappears from
  Installed. It stays openable and uninstallable, marked as pulled by its author.
- Marketplace: the plugin check now fails a normal multi-file build (a separate
  script or stylesheet next to index.html). Those passed before and then opened
  as a blank page, because a plugin runs from its entry HTML alone. The help
  panel and authoring docs no longer say relative files work.
- Marketplace: installs verify a plugin against the key it was actually signed
  with, so rotating the signing key will not break older versions; bundle
  downloads now time out instead of spinning forever on a stalled connection;
  approving a plugin shows it in Browse straight away.
- Marketplace (security): the function that signs plugin bundles could be called
  by any signed-in account; it is now reachable only from the publish step.
  Storage also enforces the 25 MB bundle cap itself, and a bundle that already
  exists under the same fingerprint is checked byte-for-byte before it is used,
  and the server refuses to publish a version whose bundle is not in storage.
- Marketplace: the plugin check no longer skips large files. A single-file build
  that inlines a big library used to go unread and still show all green; files
  over 16 MB are now named in the report, and an unread entry page blocks.
- Marketplace: packing a plugin no longer freezes Helios while it zips, and
  dotfiles such as `.env` are never packed.
- Marketplace: a failed Approve or Reject stays on screen with its error instead
  of the card silently reloading, and Refresh also reloads My plugins and Review
  without losing a scan, notes or a half-typed reason.
- Marketplace: Approve now waits for the reviewer's own scan of the uploaded
  bundle, and approving over blocking findings needs a written note. The scan
  also blocks when the bundle's manifest differs from what was submitted.
- Marketplace: a pending submission no longer renames the live plugin; the name
  changes when that version is approved.

## [5.13.5] - 2026-09-29

### Fixed
- Logs: with a log open, Helios kept running two animation loops at the display's full refresh rate (about 190 frames a second here) even while you were in PM, Vault or anywhere else: the FPS counter and an FFT chart retrying its first draw forever because a hidden module's chart has no size. Both now stop when Logs isn't on screen.
- PM task sheet dates: a date the sheet refuses (a start after the due date) now snaps back instead of staying on screen unsaved, and blanking just one part of a date (e.g. backspacing the day) no longer wipes the whole date. The Gantt also names tasks with a typo'd date when they are the only dated tasks in view.
- PM: opening a task no longer clears its subsystem. A subsystem shared into another subteam is remembered per computer, so on any other computer just viewing the task wiped it. The subsystem is now only cleared when you change the task's primary subteam to one it doesn't belong to, and the picker always shows the task's current subsystem.
- PM task sheet: the estimate saves when you leave the field or press Enter, not on every keystroke, and rejects negative or longer-than-10-year values.
- PM Productivity: typing a custom From/To date no longer freezes the view while the year is half-typed (0202); the range waits for a real year, and the weekly chart is capped at 10 years.
- PM: new tasks, events, milestones and the bulk Due field refuse a half-typed year (anything outside 2000-2100) and say why, instead of saving it. A new task's due date can't be before its start.
- PM Dashboard: one task with a typo'd year no longer squashes the date histogram into a bar or two (it counts as undated), and "upcoming events" no longer lists a repeating event with a typo'd start with a date centuries in the past.
- PM: the critical path ignores typo'd dates and caps any one task at 10 years, so one bad value can't take over the path.
- Logs: a large `smooth()` window in a math channel could freeze Helios, and freeze it again on every launch because the channel is saved. Smoothing now takes the same time whatever the window, and a window wider than the data returns gaps immediately.
- Logs: typing in the Math channels editor no longer recalculates every math channel on every loaded session after each keystroke. Changes are saved 0.4 s after you stop typing, when you leave the field, or when you close the editor, and only the edited channel and the ones after it are recalculated.
- Logs: saved math channels and lap-detection settings are checked when Helios loads them. Malformed entries are dropped and decimals are limited to 0-6, so a corrupt saved value can't stop Helios from starting.
- XY plot fit overlays: the polynomial degree is limited to 1-6 as you type and when a saved layout loads. The fit rejects degrees above 12, so a saved degree can no longer lock up the plot.
- Engine bar segments are limited to 1-200, and the decimals setting on numeric readouts and gauges is limited to 0-6 when you type it. Saved values are limited again when the widget draws. A large decimals value previously crashed the widget, and a huge segment count stalled every cursor move.
- CFD: typing an out-of-range run size (for example 1,000,000,000 "Max cycles") could make the solver try to reserve gigabytes of memory up front and crash Helios. The Single-RPM, Sweep and Optimization dialogs now disable Start and name the bad field (max cycles, RPM, convergence tol, min cycles, optimization step and seed), and the app refuses the same bad values (plus a zero, negative or non-numeric RPM, pipe cell count or pipe size in the engine config) with a clear error instead of running them.
- CFD Optimization: "Max cycles per RPM" is now held to the 50 the field has always shown as its maximum; higher values used to be accepted silently.
- CFD lap-sim VD sweep: a tiny step or an unbounded range no longer freezes the app; a sweep is capped at 500 points.
- Less background work everywhere: a teammate opening Helios, leaving, or switching module no longer re-renders every module you have open (PM, Logs, Vault, CFD, Sim, Org...) on every signed-in client. Only the "On Helios" roster updates, and only when it actually changed.
- Modules you are not looking at no longer re-render with the shell (the auto-update countdown, opening a dialog, switching modules), and the update download bar redraws at most four times a second instead of on every network chunk.
- Org & Access Pulse stops refreshing its four admin queries every minute while it is hidden or the window is minimised, and catches up once when you come back.
- Amethyst's graph stops animating once the layout settles or the module is hidden, and picks up again when you hover, drag, zoom or select a note. Plinko stops redrawing 60 times a second when no ball is falling.
- Vault: matching vault files to the local folder is now a direct lookup instead of a scan of every local file for every vault file, so auto-sync passes, the file table and the bulk-action bar stay fast on large vaults (~13k files).
- Vault: folder paths are worked out once per folder list instead of once per file, which removes another per-file cost from every sync pass.
- Vault: a periodic local rescan that finds nothing changed no longer restarts an in-progress auto-sync or recomputes every file's status. A pass that ends with failed downloads now retries them after 30 seconds, since an unchanged rescan no longer does.
- Vault: the sync ledger stays in memory and is saved in batches (within a few seconds, and when a sync or bulk download finishes). It used to rewrite the whole ledger file once per downloaded file, which slowed large syncs down more and more. Deletion markers older than the 7-day cool-off are cleaned out.
- SOLIDWORKS add-in bridge: looking up a file by its path no longer scans the whole vault each time, so status checks for many files at once are faster.

## [5.13.4] - 2026-09-29

### Fixed
- PM Gantt: one task with a typo'd year (start 0202-08-18) stretched the timeline across 1,800 years, about 2.2 million elements, and pushed Helios to 3-5 GB of memory with lag everywhere. The Gantt now skips dates outside 2000-2100, names the affected tasks in its header so they can be fixed, and caps the timeline at about 10 years.
- PM: the task sheet's start/due dates and the table's due date no longer save the partial years a date field reports while you type a year (0002, 0020, 0202); only a real year is saved.

## [5.13.3] - 2026-09-29

### Fixed
- Sign-up now states the 12-character password minimum plainly and counts characters live as you type (e.g. "5/12"), instead of a soft "most vaults require" hint and an error only after pressing Create account.
- Sign-up subteam dropdown now uses your system's native colors, so the list can't render unreadable/blank on some Windows setups.
- If the subteam list ever loads empty, sign-up now says "No subteams available" instead of showing a blank dropdown.

## [5.13.2] - 2026-09-28

### Fixed
- Sign-up with a non-approved email (anything but @asu.edu) now says so right on the form, instead of failing with a generic server error.
- PM Gantt: the task-name column stays frozen on the left however far you scroll right (it used to slide off-screen).
- PM Gantt and Calendar now open on today instead of the project's earliest date.

## [5.13.1] - 2026-09-28

### Fixed
- Windows: no more empty terminal windows flashing open and closed when Helios starts (or while the Sim tab is open).

## [5.13.0] - 2026-09-24

### Added
- Sim: a sync pill in the header ("Synced 2 min ago", "Offline — showing this machine only", "Fetching Josh's lap…"), and errors now stay on screen as toasts until dismissed instead of vanishing on the next refresh.
- Sim: "Recent records" strip on the leaderboard, with NEW badges for records and PBs set in the last 24 h, each judged on its own board.
- Sim: Chase and Compare buttons on every leaderboard row, your own row highlighted, and the run panel opens beside the board instead of jumping to Runs.
- Sim: the run panel says which board a run is on, its position and gap, and offers "Compare in Logs with my PB / leader".
- Sim: "Drive against" has its own reference choice (this lap / my PB / leader); Sign in buttons on the Launch tab and board.

### Changed
- Sim: "Open in Logs" lands on the run's best lap in the lap-analysis workspace.
- Sim: bests are per course everywhere ("AX 40.870 · Accel 4.352"), and "new PB" compares against the same board (course, car model, device, physics revision).
- Sim: off-course laps are struck through and left out of gaps; unranked runs show a short reason chip; the ghost picker is "Ghost in replay" and lists ranked laps on the same car model, your PB first.
- Sim: today's runs open automatically when they include yours; tables and tabs work from the keyboard; the Launch tab no longer waits for the run archive to load.

## [5.12.3] - 2026-09-23

### Fixed
- Sim leaderboard: runs shared before 5.12.2 are re-shared once with their per-sector cones, so sector records and perfect laps fill in; until then a theoretical slower than a lap actually driven shows as a dash instead of a wrong number.
- Sim leaderboard: tables no longer spill out of their card on a 1280-wide window (the date column shows from 1536 px up).

## [5.12.2] - 2026-09-23

### Added
- Sim: launch the 4-wheel model from the Launch tab (new "Car model" choice) and straight from its leaderboard with a "Launch 4-wheel" button on each course. Needs simulator 0.7.5.
- Sim: "N not ranked" on a board now says why when you hover it (e.g. "14 the car was modified").

### Changed
- Sim leaderboard: physics eras are picked per course, not per model, so looking back at one course's older board leaves the others alone. A course nobody has driven on the current physics says so.
- Sim leaderboard: roomier tables. The setup sits on its own line under the driver, numbers have space between them, and the page uses more of a wide screen.
- Sim: the "best lap anyone has scored" banner only counts lapped courses; a skidpad score or accel time no longer takes it.
- Sim: "Time found" compares a driver's runs on the same car model and physics only.

### Fixed
- Sim: a run with a single off-course lap was taken off the board as if the car had been modified (simulators 0.7.2–0.7.4). Runs already on disk are corrected and re-shared.
- Sim: a shared run from simulator 0.7.x whose car model was lost in sharing no longer ranks as a bicycle time by default.
- Sim: skidpad no longer shows a ~24 s "Theoretical" or "Perfect lap" beside a ~4.9 s best.
- Sim: a run with an untimed sector no longer disappears from the Runs list and the board, and per-sector cone counts now reach the shared board, so sector records and theoretical bests fill in for laps with cones.
- Sim: keeping lap telemetry is judged per car model, so a driver's 4-wheel laps can no longer push out their bicycle bests.

## [5.12.1] - 2026-09-23

### Added
- **Simulator leaderboards keep their history through physics updates.** Each board is now per physics era: when a simulator update changes a car's physics enough to move lap times, that model's board starts fresh, and the older era stays one click away (the "rev" chips above the board) instead of being wiped or mixed in. The simulator stamps the era on every run (0.7.4+) and refuses to ship a physics change without deciding whether it is a new era; older runs are placed by version (the 4-wheel beta's rev 1 ended at simulator 0.7.3).

## [5.12.0] - 2026-09-23

### Added
- **Simulator leaderboards: the bicycle and the 4-wheel model side by side.** Every course now shows two boards next to each other, one per vehicle model, so a 4-wheel beta time never ranks against a bicycle time. Each row shows the setup its best lap was set on (roll stiffness split, brake bias, diff, launch rpm, final drive, and on the 4-wheel model its toe, camber and Ackermann). Needs simulator 0.7.2 to record the model and setup; older runs sit on the bicycle board.

### Fixed
- **4-wheel runs no longer show up as bicycle times.** The simulator marked them "not counted", but Helios never read that and ranked them anyway. Runs recorded before simulator 0.7.2 are classified from the car they were driven on, and a shared row is re-uploaded once it can say which model it was, so an existing 4-wheel time moves to its own board when its driver's Helios updates. Runs driven on a modified car no longer rank at all.

## [5.11.0] - 2026-09-23

### Added
- **Simulator: Skidpad and Acceleration on the Launch tab.** The two new rulebook events in simulator 0.7.0+ can now be started from Helios. Skidpad is the FSAE figure of eight, scored (right + left) / 2 with 0.125 s a cone; Acceleration is 75 m timed from the line with the car staged 0.3 m behind it. Each gets its own leaderboard.

## [5.10.0] - 2026-09-21

### Changed
- **Helios keeps looking for its own updates.** It used to check once, a few
  seconds after it opened, so a copy left open for days never saw a release
  and its auto-install never had anything to act on. It now also checks every
  five minutes, whenever the network comes back, and within seconds of a
  release being published (announced over realtime). Background checks are
  quiet: the update pill only changes when one is found, and never in the
  middle of an update.
- Sim: **the simulator updates itself from anywhere in Helios.** A new build
  used to be picked up only when somebody opened the Sim module. Now Helios
  checks the build feed when it starts, every five minutes, and within seconds
  of a build being published, whichever module is open. As before, only a
  machine that already has the simulator is updated, and only with the build
  the feed names, verified by its SHA-256 before it is installed; the
  announcement itself is never trusted.

## [5.9.3] - 2026-09-21

### Added
- Sim: **team sector records can be watched and compared.** Click a sector
  record on the leaderboard and a card says whose it is, which lap, how many
  cones are in it, and how far off it your own best in that sector is. "Watch
  in sim" opens the record lap at that sector with your own lap as the ghost;
  "Compare in Logs" opens both laps with the record as Main and yours as Ref,
  in Lap Analysis, zoomed to the sector. Your own Theoretical time is clickable
  too, and shows where your best sectors beat your best lap. When a lap is no
  longer stored, the buttons are off and the card says why. Positioning at a
  lap and sector needs a simulator that understands `--replay-lap`,
  `--ghost-lap` and `--sector`; older ones open the replay from the start.
- Sim: a lap that holds a team sector record or a course's best lap keeps its
  telemetry, on top of the best-three / latest-three rule, so records stay
  watchable. The storage budget still has the last word: a lap it removed is
  not put back.

### Changed
- Sim: **sector records now include cone penalties.** A sector counts two
  seconds for every cone struck in it, so a run that went through the slalom
  can no longer hold that sector's record. Records and theoretical bests are
  worked out from each lap rather than from a run's summary. Runs from
  simulators that do not record which sector a cone was in only count laps
  with no cones at all.

### Fixed
- Sim: replaying a run against a teammate's ghost no longer shows "GHOST NOT
  LOADED". The ghost's lap is now downloaded along with the replay, and runs
  whose lap was never shared are no longer offered as ghosts.

## [5.9.2] - 2026-09-21

### Fixed
- Sim: laps driven before the 2026 courses gained their slaloms no longer rank.
  Every run the simulator recorded before 19 September stamped itself `1.0.0` —
  a version that never shipped — and because that sorts above every real
  version, those runs were read as *newer* than the course change and survived
  the clear-out meant to remove them. One of them, a lap through open road
  where the current course has cones, had been sitting on top of the autocross
  board. Twenty-five such times have been removed from the team's boards; the
  runs themselves stay on the machines that recorded them.

### Changed
- Sim: a generated course now keeps your best 2 laps and your latest 1, rather
  than the best 3 and latest 3 a fixed course keeps. Seeds are effectively
  unlimited, so the old rule gave every new one its own six-lap allowance and
  storage grew with how much the team practised. Times are unaffected — every
  run's time is still shared and kept for good; this is only about which laps
  are stored for replay.

## [5.9.1] - 2026-09-21

### Changed
- Sim: the leaderboard keeps generated courses on their own tab. The
  competition board shows the 2026 Michigan courses only; a "Generated
  courses" tab appears once somebody has driven one, with a board per seed.

## [5.9.0] - 2026-09-21

### Added
- Sim: the Launch tab can start a **generated course** — "Generated autocross" or
  "Generated endurance" plus a seed. The simulator (0.6.0+) lays out a course
  nobody has driven from the seed, to the FSAE course rules, and the same seed
  gives the same course on every rig, so a seed is something to put in the
  group chat. "New seed" picks one; the course id is `gen-ax-SEED` /
  `gen-en-SEED` and shows up on the board and in the runs table under its own
  name. Chasing a run on a generated course relaunches that course.

### Changed
- Sim: the 2026 autocross and endurance courses gained their slaloms (from the
  published course maps) in simulator 0.6.0, and slalom gates that score a
  cone passed on the wrong side as an off course. Times set before that were
  driven on a different course, so **runs on those courses from before
  2026-09-20 18:10 (or from a simulator older than 0.6.0; for endurance, which
  gained a third slalom in 0.6.1, before 18:28 or older than 0.6.1) no longer
  rank**, are not pushed to the team's board, and say why in the runs table.
  The team's board was cleared of them. Every slalom cone now has a pointer
  cone lying beside it showing which side to pass.
- Sim: the runs table's course filter lists every course in the archive, not
  only the fixed three.

## [5.8.4] - 2026-09-20

### Added

- **Sim leaderboard: rank by average, not only by the one good lap.** An
  "Average of last 15" switch beside "Fastest lap" ranks each driver by the
  mean of their newest fifteen clean runs on the course, with the spread, the
  best lap inside that window and how many runs the average covers. Three
  clean runs to rank; drivers short of that are listed as pending. Off-course
  and aided runs stay out of the average instead of dragging it down.

### Fixed

- **Sim on macOS: "not installed" was the wrong diagnosis.** The build feed
  had only ever carried a Windows build, so a Mac found nothing for itself and
  the panel implied the driver had missed a step, with no install button to
  press. The panel now says what is true — no macOS build has been published
  yet, and which platforms the feed does have — and a macOS build is published
  alongside the Windows one from this release on.

## [5.8.3] - 2026-09-19

### Added
- **The simulator keeps itself current.** Helios used to offer a newer
  simulator build as a banner with a button, which at a test day nobody
  pressed, so a fix published to the feed reached only the rigs whose driver
  happened to notice. Now whenever the Sim module is open it reads the build
  feed and, if the feed names a build other than the one installed, fetches
  it, verifies it and installs it on its own — with a progress line on the
  Launch tab and in the module header, and the launch button held until it
  is done. Difference, not order: rolling the feed back rolls every rig
  back with it. A machine that never had the simulator is still asked first.
- **Every run says whether its lap went up.** The team's copy keeps a
  driver's lap (the telemetry) for their best 3 and latest 3 runs on each
  course; every run's time is shared regardless. That rule is now printed
  where runs are started, at the foot of the runs table, and on each run of
  your own — "time and lap" or "time only", with why.

### Changed
- **Best three, not best two.** The telemetry kept per course per driver is
  now the best 3 plus the latest 3, as the team was told; it was 2 and 3.

## [5.8.2] - 2026-09-19

### Added
- **A leaderboard per device, and Helios works out which one you were on.**
  A wheel, a controller and a keyboard are not the same instrument — a wheel
  has a real stop at a real angle and two hundred times the resolution of a
  thumbstick, and a keyboard is a switch that software ramps into a steering
  command — so one list of all three ranked hardware rather than drivers.
  The leaderboard now has a tab per class, and only for classes somebody has
  actually driven, so a team all on wheels never sees the question.

  Which board a run lands on is measured, not asked. The simulator records
  what actually steered the car, frame by frame, and decides from the device
  itself: a base the rig opened for force feedback, or a wheel that says so
  by name. The control profile in the settings screen is a dropdown, and
  ranking by a dropdown ranks what people say — pick "Controller", steer the
  wheel anyway, and the controller record was yours for free. Runs recorded
  before this still fall back to the profile, which is all anybody had for
  them.

### Fixed
- **A run already shared with the team could never be corrected.** Runs were
  uploaded once and then only ever read back, so anything learned about a run
  afterwards never reached the server. That showed the moment the leaderboard
  started separating boards by device: every run the team had already driven
  sat under "Unrecorded device" and the wheel board, the one everybody is
  actually on, was empty — and nothing would have fixed it, because those
  runs were already up there. Helios now compares what it has against what
  the server holds and sends up anything that no longer matches. It settles
  after one sign-in and writes nothing on the next. Sending a run up again
  leaves the lap it shared exactly where it was; and anything in your storage
  folder that no run points at any more is cleared out, so a shared lap can
  neither be lost by a correction nor left behind by one.
- **Signing in on a second machine no longer deletes the laps you shared from
  the first.** Helios decided which of your laps to keep shared by looking
  only at the runs on the machine it was running on. A laptop holding one of
  your runs therefore judged the five the rig had shared, found none of them
  on its own list, and removed all four of their laps — and the rig, on its
  next sync, put them back and removed the laptop's, and the two went on
  trading megabytes for as long as both stayed open. The rule is now judged
  over every run you have, wherever it was driven, so every machine reaches
  the same answer and nothing changes hands twice.
- **A jittery log read as a faster one.** Helios measures a telemetry group's
  real sample rate from the rows it finds, and re-labels the group when that
  disagrees with the nominal rate by a fifth — which moves every filter cutoff
  derived from it. A 100 Hz log recorded on a 144 Hz display has gaps that
  alternate between one frame and two, and the old estimate landed on one of
  the two rather than between them: a real 45-second run measured 141 Hz
  against an actual 99.3. It now reads 99.3 — the rate the simulator itself
  recorded — and a log with a ten-second dropout in the middle still reads
  100 rather than collapsing.
- Telemetry shared from a run that was not driven on a wheel now goes up at
  10 Hz rather than 100. Nobody studies a thumbstick's steering trace sample
  by sample, and an endurance run stops being eleven megabytes.
- **The leaderboard's tooltip described a scoring rule nobody uses.** It said
  an excursion costs ten seconds, "which is what an event scores". FSAE scores
  an off course at twenty seconds, and this board — since 5.8.1 — gives such
  a lap no time at all. The tooltip now says exactly that, and the footnote
  under the runs table and the empty-board message list going off course
  among the reasons a run is not ranked, which until now they did not.
- **A run whose only lap went off course was described as having "no
  completed lap".** The lap was completed and then thrown out, which is a
  different thing from never finishing one, and the reason is what you hover
  a time for. The runs table, the detail panel and the end-of-session card
  now say the lap went off course.
- **A teammate's shared run opened with a red error and the wrong numbers.**
  The detail panel read a manifest it does not have and put "cannot find the
  file specified" at the bottom, reported "0 samples at 99 Hz" and no
  telemetry, offered "Watch replay" for a run whose lap was never shared and
  refused "Open in Logs" for one whose lap was — the opposite of what the runs
  table beside it said about the same run. It now knows the run is not on
  this machine: it shows the size of the shared lap, the real sample count
  where the row carries one, offers replay, Logs and "Drive against this lap"
  exactly when the lap was shared (fetching it first, as the table does), and
  drops "Show the files" for a run that has none here.
- **Deleting a run did not delete it from the team.** "Delete for good"
  removed the directory and left the row on the server, so the run came
  straight back with a cloud icon, still ranked. Deleting one of your own
  runs now takes it off the team's board as well, lap included, and the
  confirmation says how far the delete reaches — this machine, the board, or
  both — before you press it. A machine of yours that still holds the files
  will share the run again the next time it syncs; delete it there too.
- **The team's board stopped growing at a thousand runs, silently.** Helios
  asked Supabase for two thousand shared runs in one request; the server sends
  at most a thousand and says nothing about the rest, so past that point the
  board kept the newest thousand and dropped the oldest without a word. Newest
  first meant the ones it dropped were the season's earliest — where a
  driver's first time on a course lives, and the whole of "time found". It now
  reads the board a page at a time and gets all of it.
- **Helios no longer talks to the server every six seconds while the Sim tab
  is open.** It synced the whole archive with Supabase on every re-read of
  the disk whether or not anything had changed, and one run the server would
  not accept blocked every other run from being shared, ten times a minute.
  It now pushes on sign-in and when a run is written or deleted, re-reads the
  team's board once a minute, and the refresh button does both at once.
- **Driving against a lap you were just watching no longer ends the session
  before it starts.** "Watch that lap" and then "Drive against this lap" put
  the session summary over an empty simulator window with the driver still on
  the grid, and when that window really closed nothing happened. The
  simulator is single-instance, so the drive had been handed to the replay's
  window and its own process had exited at once; Helios now watches the
  window whatever it was opened for, and speaks when that closes.
- **A simulator update that could not replace the running simulator left a
  `.part` file behind.** Rolling back to the build you are currently running,
  which the update banner offers, fails on Windows because a running
  executable cannot be replaced — and the half-installed download stayed
  beside it. The download is now removed whichever step refuses, and the
  error says to close the simulator and try again.

## [5.8.1] - 2026-09-19

### Added
- **The simulator's runs are the team's, not your machine's.** Until now the
  archive was local files and nothing else, so the Runs table and the
  leaderboard only ever showed drives made at the rig you were sitting at —
  and looked exactly like a team board while doing it. Every run's times,
  penalties and stats now sync to Supabase and everybody sees everybody's.
  A run that sets its driver's best on a course also shares its telemetry, so
  you can watch that lap and race its ghost; clicking watch on a teammate's
  run fetches it onto your machine first, after which it behaves like any
  other run. Practice laps share their time only, which is what keeps a
  season of them from being a season of megabytes.

  Identity is stamped server-side from your session and the client's is
  ignored, so a time can only ever be posted as yourself, and you can read
  everyone's rows but write only your own. On a shared rig Helios pushes only
  the runs recorded against the account that is signed in — the rest belong to
  whoever else drove there, and they will share their own.

  Local files stay the source of truth and a rig with no network is unchanged.
- **An update button for the simulator.** Helios only ever asked the build
  feed what it had when it could not find a simulator at all — so once you
  had one it never looked again, and a fix published to the feed could not
  reach anybody who had already installed. The Launch tab now offers a build
  the feed has and this machine does not, with the version you have, the
  download size and the release notes. It offers an OLDER build too: rolling
  back to something known to work at an event is a real thing to want.

### Changed
- **A lap that left the course does not go on the leaderboard.** It is
  recorded in full — telemetry, excursion count, raw time — and it is not a
  time: not a best, not a reference, not a sector best. This is deliberately
  stricter than FSAE, which scores an off course at +20 s and keeps the time.
  At a competition an off course is seen, marshalled and re-run; a board
  people practise against with nobody watching is a different problem, and a
  penalty smaller than the time a driver can save by cutting rewards the thing
  it is meant to punish. Runs already in the archive were scored under the old
  rule, so Helios checks the lap itself and unranks the ones that went off.

### Fixed
- **A downloaded simulator is marked executable again** on macOS and Linux.
  Broken after 5.8.0 by a refactor that inserted the `chmod` at a new call
  site and then removed it by a pattern that matched the one just inserted.
  Windows was unaffected.
- **The simulator's build feed is no longer read from a stale cache.**
  Supabase serves public storage through a CDN, and publishing a second build
  left the edge handing out the previous feed — the upload fine, the origin
  correct, and Helios blind to it.

## [5.8.0] - 2026-09-19

### Added
- **Sim.** A new module, last of the everyday modules in the rail: the
  launcher, the archive and the leaderboards for the driver-in-loop simulator.
  It installs the simulator on demand from Supabase storage rather than
  shipping inside Helios, so anyone who does not want a driving simulator does
  not download one. Launching a drive needs you signed in — a lap time is a
  claim about a person — and Helios then decides what the run *is*: who is
  driving, which course, which driver aids, whether it is logged, and which
  lap to chase. The simulator decides what the rig is. `docs/SIM_SETTINGS.md`
  states the rule and where every setting lives.
- **Every run is archived and replayable.** The simulator writes
  Helios-canonical telemetry at 100 Hz — 78 channels, the names in
  `docs/channels.yaml`, loadable by the Logs module with no conversion — plus
  a manifest with the lap and sector times, the penalties, the vehicle setup
  the run was driven on and the course it was driven at. Runs are files under
  `%LOCALAPPDATA%\Helios\sim-runs`, so a rig with no network still works. The
  Runs table groups them by day, filters to yours, and opens any of them
  either in the simulator's replay or straight into Logs.
- **Per-course leaderboards.** Scored the way the event is: raw time plus two
  seconds a cone plus ten an off-course. A run is ranked only if it completed
  a lap, was launched from Helios by a signed-in driver, and was driven with
  **traction control, ABS and the automatic gearbox all off** — the real car
  has none of them. Runs that miss any of that still list and still replay,
  with the reason on the row.
- **Session summary.** Closing the simulator brings Helios to the Runs tab
  with what you just did: runs, laps, your best, cones, and whether anything
  was a personal best.
- **`system.beacon` in the channel registry**, alongside the 55 new `sim.*`
  channels. It was simply missing.

### Changed
- **The Runs table opens with every day rolled up.** It is the whole team's
  archive, so on a shared machine the newest day is somebody else's session as
  often as it is yours; a screen of day headers says what is there — how many
  runs, how many laps, the day's best — and you open the one you came for.
  "Expand all" is one click, and a run opened from a leaderboard or from the
  session summary opens its own day.
- **A run with no completed lap is not saved at all.** A drive that never
  crossed the finish line has no time to rank and nothing to compare, and
  keeping them filled the archive and people's disks with runs nobody would
  open. The simulator says why rather than letting the run vanish quietly.
  Note that free roam at MIS has no finish line, so it never files a run; the
  launcher now says so before you drive it.
- **A log's rate groups are measured from the log, not looked up.** When a
  group's real sample rate differs from the channel registry's nominal by more
  than 20%, Helios now uses the measured rate and says so. This affects every
  log, not only simulator runs: filter cutoffs on `lowpass`/`highpass` math
  channels are computed from it, and a 100 Hz file read as 10 Hz filters at a
  tenth of the frequency you asked for.

### Fixed
- **The whole window scrolled.** Anything that outgrew the viewport scrolled
  the document rather than its own pane, which slid the title bar off the top
  of a window with no way to get it back. The shell is one screen tall and
  every scrolling region inside it is now its own — the module rail included,
  which is where this actually came from.
- **Presence put people in the wrong module.** The "who's on Helios" roster
  kept its own hand-written list of module names, and anyone sitting in Org,
  Sim or Amethyst was reported to everyone else as being in Logs — a wrong
  answer that looks exactly like a right one. It is now derived from the
  rail's own table, which the compiler will not let go stale.

## [5.7.4] - 2026-09-16

### Added
- **Settings.** An app-wide Settings dialog (Ctrl/⌘+, · the gear in the rail
  · the account menu) with General, Notifications, Data, Shortcuts and About
  tabs: which module Helios opens on, launch at login, what the close button
  does (keep in tray / quit), desktop-notification switches per source with
  quiet hours and a test button, the CFD team data folder, a one-click clear
  of the PM workspace cache, a link to the app-data folder, the full
  shortcut list, updater status with a manual check, and "Copy diagnostics"
  for bug reports. Launch-at-login moved here from Vault → Settings.
- **Automatic updates.** On by default: when a new version is found Helios
  downloads it and restarts after a 20-second countdown shown in the update
  dialog (it waits while Logs playback is running). You can postpone once
  for 30 minutes; after that it installs. Turn it off in Settings → General
  to go back to being asked.
- Desktop notification when an update is ready (Settings → Notifications).
- **Light mode.** Settings → General → Appearance: System, Dark or Light.
  Every module, dialog, chart and canvas widget follows the choice. In light
  the accent is ASU maroon instead of gold (buttons, active states, the
  wordmark), the page and cards are white with light-grey side strips, status
  and role chips use darker text so they read on white, avatars go pastel,
  the arcade lobby follows the theme while each game screen stays a dark
  display like a real cabinet, and switching themes
  crossfades the whole window instead of snapping. Dark stays the default.
  Under the hood the whole
  palette moved to design tokens (CSS variables + a runtime lookup for canvas
  and SVG), replacing ~2,300 hardcoded colours.

### Fixed
- **macOS: the post-update restart now actually brings the new Helios up.**
  The old build launched the new copy while it was still running, so the
  single-instance guard swallowed the launch and the app just vanished.
  The relaunch is now handed to a detached shell that waits for the old
  process to exit first.

### Changed
- **Helios now opens on PM.** A signed-in member lands on the PM tab (the
  project's last-used view) instead of Logs; PM moved to the top of the
  module rail to match. Signed-out launches still land on Logs, which works
  offline. Logs is no longer booted in the background on every launch, so a
  PM-bound start does less work.
- **One branded boot screen.** The HELIOS splash covers sign-in at launch;
  opening a module for the first time shows a light placeholder (the module's
  glyph, its name, a thin gold line along the top) that only appears if the
  open takes longer than a blink, and the module then fades in. Replaces the
  bare "Loading…" / "Checking access…" panes.
- The rail's user pill shows a quiet placeholder while your session is
  restored instead of flashing "Sign in" at a returning user.

## [5.7.3] - 2026-09-15

### Added
- **Admin has a new Pulse tab: Supabase health and team growth in one place.**
  Owners and global admins see who is online right now, how many members had
  Helios open each day, sign-ups, vault files, versions and stored content over
  30 days, 90 days or since launch, activity split by Vault / PM / Games, a
  day-by-hour heatmap of when the team works, per-vault size and activity, a
  people list sorted by last active with a 30-day activity bar per person, and
  an infrastructure strip (database size, connections, cache hit rate,
  notification queue, scheduled jobs, largest tables). A nightly job snapshots
  the day's numbers so the history keeps growing even after auth sessions age
  out; the backfill covers every day since the first sign-up.
- **Vault rows show which revision your local copy is.** The version column
  now reads "v14" when your file matches the latest, "v12 of v14" when it is an
  older revision, or "edited" when it matches no vault version, so you can tell
  at a glance whether you have the latest Master Assembly.
- **2048 moves like the original.** Tiles slide into place, merges bump, and
  new tiles pop in, instead of the board repainting.

### Fixed
- **Subteam leads can create, rename and delete subsystems for their subteam.**
  The subsystem write policy keyed on a legacy project team-membership row that
  most accounts never received (every EV-side lead included), so "Add
  subsystem" was denied. It now follows the pm.manage_subsystems capability.
- **Auto-sync refreshes files that fell behind.** A local copy that was a
  clean older revision but had lost its read-only bit was held back forever as
  a "possible unsaved edit", so new revisions never arrived. If the local bytes
  match what Helios last downloaded to that path, the newer revision now
  replaces them; genuinely edited files are still left alone.
- **SDM27 vault now shows every file imported from glassyPDM.** Imported
  files had landed as private drafts nobody could see; they have been
  published on the server (no app change; the import tooling was fixed so it
  cannot recur).

## [5.7.2] - 2026-09-14

### Added
- **Cellular telemetry ingest (server side).** The HTP/1 wire protocol, `telemetry` schema, `telemetry-ingest` edge function and staging compactor from the June pipeline branch are now on main. No user-facing change yet.
- **Project Manager has a new Productivity view — a lead's Monday page.** Four
  tiles up top answer the questions a lead asks first: how many tasks got done
  this window (against the previous one, with a twelve-week sparkline), what is
  due this week (with a Monday-to-Sunday strip and the overdue count), what is
  stuck in Blocked or Needs Review, and the share that landed on or before its
  due date. Under them, a Weeks strip charts completions per ISO week stacked
  by subteam (or by owner, for leads), with gridlines, a hover breakdown, the
  current week banded and the project's milestones marked as diamonds. An
  Attention column lists the tasks to chase — overdue, due by Sunday, waiting
  on review for more than a week, blocked, and in progress but untouched for a
  fortnight — each opening the task on click. A Subteams panel compares open
  work by status, stuck-first, and a Workload panel shows who is carrying how
  much, with Unowned as its own row, sorted by load rather than by finishes.
  Every number links into the Table with the matching filters. Pick This week
  (the default), 4 weeks, 12 weeks, Season or a custom range; scope to a
  subteam from the picker or by opening the view inside a team. Person-level
  rows are only shown to people who can manage that scope's dashboard —
  everyone else sees their own row, the unowned pile, and the team picture.
- **Task history exports to CSV.** The Export CSV button on the Productivity
  view saves every task event in the window — when it happened, what changed,
  the task and its subteam, due date, estimate and actual days — so you can take
  the numbers into a spreadsheet. The person column is included only when you
  are allowed to see it.

## [5.7.1] - 2026-09-09

### Changed
- **Helios asks the server far less of the time.** The Vault and Project
  Manager background change-checks are now a single server call each instead of
  four or five row-counting requests, and the row-level read policies evaluate
  your membership once per query instead of once per row. The database work
  behind an idle Helios drops by roughly half, so the app — and everyone
  else's — stays responsive when the whole team is online at once.
- Logs opens as soon as your primary session is loaded; the other recent sessions come in behind it instead of holding up the first paint (at most 12 are reopened automatically).
- The map widget and the built-in help pages are loaded the first time they are used instead of at launch.
- Vault and Project Manager stop their background checks while you are in another module or the window is hidden, and catch up with one small request when you come back. Coming back to the window no longer re-downloads the whole workspace.
- Modules other than Logs are loaded the first time you open them, which makes launch lighter.
- **The Vault's local-folder scan and file downloads now run in the native
  layer.** Launch no longer re-reads and re-hashes every local file through the
  app window — the hashes are remembered between runs, so a folder that hasn't
  changed is scanned almost instantly — and a 200-file sync no longer holds the
  files in memory.
- **The Vault reads its file catalog once per vault instead of twice**,
  refreshes only the part that changed when a teammate edits, and keeps one live
  connection per vault instead of two. Moving between folders is instant now
  that a folder view is read from the catalog already in memory rather than
  fetched again.
- **Project Manager applies a teammate's edit directly from the live event
  instead of re-downloading the whole workspace**, so the board no longer
  flickers when someone else saves. A comment, link, milestone, calendar event
  or dependency now costs your computer nothing at all to take in, and a task
  edit costs one small read of just that task.

### Fixed
- **Rescans of large vault folders no longer stutter the interface on slower
  laptops.**
- A background Project Manager refresh no longer re-writes the local cache on
  every change; edits arriving in a burst are saved once, a moment later.

## [5.7.0] - 2026-09-02

### Added
- **The New task form can name co-owners.** Co-owners already existed on a task
  you'd already made, but the create form had no field for them — so every new
  shared task meant opening it again in the detail sheet just to add the second
  person. They now go on at creation, and promoting a co-owner to primary owner
  quietly drops them from the co-owner list instead of listing them twice
  (changing the primary back restores them). If a co-owner can't be saved the
  task itself still lands, and you're told what didn't.
- **Owner pickers put your own subteam first.** Every place you pick an owner —
  the New task form, a task's detail sheet, the co-owner chips, the Table view's
  inline Owner cell, the bulk "Set owner" action, and the owner filter on
  Board/Table/Calendar — now shows the current subteam's people under their own
  heading at the top, with everyone else below. Nobody is hidden:
  cross-subteam assignment still works, and the picker's search still reaches
  the whole directory. Membership is drawn from Org & Access grants plus whoever
  already owns work on that subteam, so it stays useful even where membership
  rows were never filled in. Typing in a picker's search box is no longer wiped
  by a background refresh.

### Changed
- **Description boxes grow as you type.** The description field on the new-task
  form and the task detail sheet sizes itself to its content instead of holding
  three lines and scrolling.
- **The window comes up sooner on launch.** The SOLIDWORKS add-in provisioning
  that runs on every start was holding up the very first page load; it now
  runs alongside boot instead of ahead of it.

### Fixed
- **The Board no longer stutters on big projects.** Every background refresh,
  realtime update or filter keystroke was re-rendering all of the cards on the
  board rather than the ones that actually changed. On a full project this cut
  idle frame time by about a fifth and stopped the hitching while typing in the
  filter bar.
- **Plinko no longer lags when you spam the DROP button.** Every drop was
  triggering a refresh of all fourteen standings boards, and each of those
  asked the auth server who you were while holding the sign-in lock that every
  drop also needs. A burst of drops paid for that lock over and over. The
  standings now read your identity locally, and a bet only re-pulls the open
  cabinet's own boards right away — the others refresh when you next look at
  them.

## [5.6.2] - 2026-08-29

### Changed
- **Blackjack is now dealt by the house.** Every card comes from a server-side
  shoe and every hand is settled by the server in the same transaction that
  drew the cards. The table plays exactly as before — same rules, same coaching
  line, same shared subteam chips — but the dealer's hole card genuinely does
  not exist on your machine until the reveal. Older app versions can no longer
  open a blackjack hand; update to keep playing.
- **Games leaderboards got routine maintenance.** Score submission checks were
  tightened server-side and standings were recalculated.

### Fixed
- **A signed-out Helios no longer polls the server forever.** When a machine's
  login expired while the app sat open (a shop PC left running for weeks), the
  SOLIDWORKS bridge kept requesting vault data it could never receive. It now
  goes quiet the moment the session ends and resumes at the next sign-in.

## [5.6.1] - 2026-08-26

### Fixed

- **Plinko paid out before the ball landed.** The balance jumped to the final
  number the moment the server answered, while the ball was still falling — so
  you knew the result before you could watch it. The payout now arrives as the
  ball hits the bucket. Dropping again while one is still in the air no longer
  makes the balance bounce either.
- **The standings never updated while you played.** Boards only refreshed when a
  game ended with a score to submit, and casino games have no score — so chips
  moved but the leaderboard sat still until you restarted the app. Money games
  now refresh the boards as the chips move.
- **Blackjack's CASH OUT and LEAVE TABLE buttons did nothing.** They tried to
  end a session that no longer had anything to submit once blackjack stopped
  being rated. Both now return you to the lobby.
- **Opening the subteams standings scrolled the whole panel** — including the
  game — instead of just the list, shoving the table up the screen. Only the
  standings list scrolls now.

## [5.6.0] - 2026-08-26

### Added

- **Casino: shared subteam money.** Every subteam now has one chip budget,
  seeded at 10,000, that all of its members spend from. A single bet can never
  be more than 5% of what the budget currently holds, checked against the live
  balance at the moment the bet is placed — so two teammates playing at the
  same time can't both spend the same chips.
- **Blackjack now plays for the subteam's money.** The 200-chip stack the
  table used to hand you is gone: chips come from the shared budget, capped at
  5% per bet like everything else in the casino, and doubling down takes a
  second, separately capped stake. The chips leave the budget when the cards
  come out and come back when the hand finishes. **Leaving mid-hand forfeits
  the bet**, exactly like walking away from a live table — the cabinet clears
  any hand left open by a previous session when you sit down.
- **Plinko** joins the casino, spending that shared budget. Three risk levels
  and 8/12/16-row boards, every one of them returning ~99% (deliberately close
  to blackjack's chart edge, so the choice is about variance rather than a
  worse deal). The ball is dropped by the SERVER — the path, the bucket, the
  payout and the ledger row all land in one transaction, and the cabinet only
  animates the result.
- **Casino standings are now chips on hand.** The arcade's placement-points
  scoring exists to make incomparable scores comparable; the casino has one
  shared pot per subteam, so the pot is the score. A money game's own boards
  show chips won and lost per member, which are frequently negative.

### Changed

- **Blackjack is no longer rated — the subteam's chips are the whole
  scoreboard.** The rating, the projected rating, the "playing like" number and
  the rating leaderboard are all gone; the chip budget now sits where the rating
  used to, showing your subteam's name and its balance at the top of the table.
  Hands are no longer scored or submitted, so the ladder no longer moves. Your
  existing rating has NOT been deleted — it is simply no longer shown or
  updated, so the ladder can be switched back on later without anyone losing
  their history. The per-hand coaching stays exactly as it was: the table still
  tells you which decision cost you and what the chart wanted instead, still
  counts how much of the session you played by the book, and still reports luck
  as its own number.

### Security

- Blackjack payouts are checked server-side against the only amounts a legal
  hand can produce (nothing, the stake back, twice the stake, or the 3:2
  natural on an unraised hand), and a player can have only one hand open at a
  time.
- Budgets and the bet ledger are readable by the team but writable only
  through the security-definer RPCs, so the 5% cap and the ledger row cannot be
  bypassed by talking to PostgREST directly. Every bet carries an idempotency
  nonce: a retry after a dropped connection replays the original ball instead
  of rolling a second one and charging for it twice.

## [5.5.1] - 2026-08-18

### Changed

- **Blackjack rating is now "skill money" — betting big on good play climbs
  instead of bleeding.** The previous formula quietly charged for any raise
  above the table minimum at a neutral count, so three of the four chip
  buttons lost rating even when played perfectly ("I win hands and still drop
  Elo"). The rating is still built on what your decisions and bets were
  *worth* — luck stays a separate stat — but it's now denominated in expected
  chips: flawless play at a 100-chip bet earns twenty times the climb of the
  same play at the minimum, sloppy play at 100 chips digs twenty times the
  hole, raising into a rich count pays extra, and only all-in spam pays a
  risk premium. Mimic-the-dealer still sits at 1000 and flawless flat-minimum
  play at 1400, but 1400 is no longer the ceiling. Because the scale changed,
  **everyone's blackjack rating has been reset to 1000** for a fresh climb;
  sessions from app versions older than this one no longer move the ladder.

## [5.5.0] - 2026-08-17

### Changed

- **Dashboard layouts are now shared and permanent.** Each dashboard (a
  subteam's, or the all-team one) now has a single layout shared by everyone
  who views it, saved on the server — so it survives reboots, app updates, and
  switching machines instead of living only in one machine's browser storage.
  Editing (Customize, tabs, widgets) is limited to those holding the
  manage-dashboard capability in that scope: a subteam's Leads/VPs, or
  Executives/Owners for the all-team dashboard. Which tab you're looking at
  stays your own. The first time an editor with a customized layout opens a
  dashboard that has no shared layout yet, that layout becomes the shared
  one — no edit required. If the network is down the dashboard shows the
  last layout your machine saw and says so, and an edit that didn't reach
  the server is re-sent on the next launch (unless someone else has saved a
  newer layout since — the newer save wins). The layout each machine had
  before this change is kept locally as a one-time backup.

## [5.4.1] - 2026-08-11

### Changed

- **Blackjack is now rated on how you play, not on whether you won.** The old
  score treated every hand as a coin flip against a fixed-1000 house, which
  made it mathematically unwinnable — under these house rules a flawless
  basic-strategy player scores about 0.478 per hand against an expectation of
  0.5, so perfect play drifted down to roughly 985 and could never hold 1000.
  It also paid you the same for being dealt 20 against a 6 as for grinding out
  16 against a 10, and rewarded hitting a hard 20 if you got away with it.
  Your rating is now driven by the expected value of your decisions and your
  bet sizing, computed exactly, with the cards that actually fell excluded.
  Every hand shows what it cost you and what the chart wanted instead, and
  "luck" is reported as its own number so you can see the shoe robbing you
  without it touching the ladder. The landmarks: play like the house rule
  (draw to 17, never double) and you sit at 1000; flat-bet the minimum and
  never misplay a hand and you settle at 1400; above that is earned only by
  raising your bet when the shoe is genuinely rich, and by not going broke.
- **Your blackjack rating now carries across sessions.** It is a number you
  hold, not a high score you beat: the board shows what you are on right now,
  so it can go down, and a hot three-hand cash-out is worth about a tenth of a
  full session instead of topping the leaderboard. Sessions are weighted by
  length and applied server-side, and the rating settles more slowly the more
  hands you have behind you.
- Blackjack's weekly board is now "biggest climb this week" rather than a best
  score, and the casino subteam standings count how far members have climbed
  above 1000 (so they measure a subteam's play, not its headcount).
- ALL-IN finally costs something on the scoreboard: staking a large slice of
  the bankroll is priced as the risk it is, separately from expected value.

## [5.4.0] - 2026-08-10

### Added
- **The Games tab has a casino now.** The lobby heading splits into ARCADE / CASINO — click to switch rooms (Helios remembers which one you were in). First table in the back room: **Blackjack**. House chips only: sit down with 200, bet with 5/25/100 chips (or shove all-in), hit/stand/double against a dealer who stands on all 17s, blackjack pays 3:2. Bust the bankroll and the session is over; cash out to bank your result. Your leaderboard score is an **Elo rating**, not chips — every hand is a rated game against a fixed-1000 house (win 1, push ½, loss 0), so climbing above 1000 means beating the house edge, and the further you climb the harder every point gets. The table shows your live rating, per-hand swing, and W-L-P record; keyboard players get H/S/D and Enter. The casino keeps **its own standings** — its boards and subteam points live entirely in the casino room, so the arcade Grand Prix is exactly what it was before.



### Added
- **A Values panel — the readout table i2 users live in.** New "Values" widget: pick your channels and see each one's value under the cursor for every visible session, side by side, with a Δ-vs-primary column when you're overlaying runs and min/max/avg over whatever you've zoomed to. Channel names, units, and decimal places come from the channel registry, so `engine.rpm` reads "RPM" with no decimals instead of "10234.00".
- **Arrow keys scrub the cursor.** ←/→ nudge the cursor by a fraction of what's on screen (hold Shift for coarse steps, hold the key to keep scrubbing) — the further you zoom in, the finer the step. ⌘/Ctrl+arrows still do text navigation.
- **`U` zooms back out one level.** Every zoom you make is remembered (up to 32 deep), so drilling into a corner and pressing `U` walks you back the way you came instead of dumping you at the full session. Also in the command palette as "Zoom out one level".
- **Datum markers can finally be removed one at a time.** Alt-click (Option-click on Mac) near a datum line deletes just that marker; "Clear datums" still clears them all. The shortcuts overlay documents both.
- **Gauges can now alarm low.** Bar gauge, round gauge, and numeric readout accept "warn below" / "alarm below" thresholds alongside the existing high-side pair — so oil pressure, fuel pressure, and battery voltage can go amber and red on the way down, with matching low-side tick marks and arc bands. The numeric readout's thresholds are also editable from the config panel for the first time.
- **The strip chart's "x = time" pill is now a real button.** Click it to flip between time and distance axes without opening the config panel — the toggle the pill's tooltip always promised.
- **Sessions can be renamed and recolored.** Double-click a session's name in the sidebar to give it a label that means something ("Kaden stint 2" instead of a log filename) — the rename shows up everywhere the session is named, and the tooltip still tells you which file it came from. Click the color chip next to the name to pin the trace color, or set it back to auto. Both survive restarts, and re-adding the same file later brings them back.
- **Hidden sessions stay hidden.** The visibility checkbox is now remembered per session, so the runs you unchecked yesterday don't all flood back onto every widget at the next launch. Explicitly re-opening a file always brings it back visible.

### Changed
- **The workspace tab bar stays visible while editing.** Entering edit mode used to hide the tabs entirely, leaving ⌘1-9 as the only way to switch workspaces mid-edit.
- **Big files load faster, without freezing the app.** Session data now crosses from the loader to the UI as raw binary instead of being expanded into JSON text (which inflated it roughly 4×) and is unpacked in bulk rather than value by value — and the parse itself runs off the window's thread, so Helios stays responsive while a large CSV loads instead of locking up.
- **Tile headers say what the tile is.** Headers used to show an internal id like `strip-chart-2`; now they show the widget's name plus what it's configured to display ("Strip Chart · RPM, Throttle"), and you can give any tile your own title from its config panel.
- **Dashboards are all data now.** Outside edit mode the per-tile title bar no longer takes a strip of every tile — the header fades in when you rest the pointer on a tile, and edit mode keeps the full bar as the drag handle.
- **Charts use Helios's own typeface.** Axis labels on the strip chart and Lap Δt rendered in the browser's fallback font; they now use the same monospace numerals as the rest of the app. The strip chart's live readout also shows channel display names, registry decimal places, and units — "RPM 10234" instead of "engine.rpm 10234.00" — and the FFT, XY plot, and histogram headers got the same naming treatment.
- **The Add Tile menu is scannable.** Widgets are grouped into Charts, Gauges, Timing, and Data sections, each entry led by a small pictogram of the widget — instead of nineteen identical text cards.
- **Empty widgets all explain themselves the same way.** Every "nothing to show yet" state now says what's missing and how to fix it, in one voice — "No laps detected · Configure lap detection in the Sessions panel" — where the wording, casing, and styling used to differ per widget. Config-panel inputs and dropdowns share one control style too.

### Fixed
- **Lap Δt and Sector Splits actually work now.** Both widgets need a speed channel to build their distance axis, but the app never included one in the data it handed them — so they permanently showed "sessions need a speed channel" no matter what you loaded. They were also missing from the Add Tile menu. Both are fixed; the speed channel your Lap Config picks now takes priority over the built-in guesses, for the distance-mode strip chart too.
- **The FFT and XY plot honor the zoom window again.** Both advertise "analyze the zoomed range", and both silently kept showing the range from when the tile first drew. Drag-zooming a strip chart now genuinely recomputes the spectrum and refilters the scatter.
- **Overlaid sessions draw as continuous lines.** Two runs whose sample clocks didn't line up exactly rendered as fields of disconnected fragments in time mode — the core comparison workflow looked broken. (Trade-off worth knowing: a genuine logger dropout is now bridged by a straight line rather than a gap.)
- **Peak-hold markers stop resetting themselves.** The peak tick on the bar gauge and engine bar was wiped by any unrelated click in the app (selecting a lap, toggling a panel). It now resets only when you switch session, channel, or data range — which is what "peak hold" was supposed to mean.
- **A stalled engine reads "0", not "—".** The engine bar treated zero rpm as missing data; zero is real data. Genuinely missing samples still show the dash (and no longer render as the literal text "NaN" before the first sample arrives).
- **`highpass()` math no longer jolts after a data gap.** A single NaN sample reset the filter's internal state to zero, injecting a full-amplitude step into the output at every dropout. The filter now holds its state across gaps and resumes cleanly — damper-velocity math built on `highpass()` is trustworthy around dropouts again.
- **Time Report: the best lap's "Δ best" column shows 0.000 instead of a dash**, and the report no longer recomputes itself on every unrelated UI update.
- **Zone Stats no longer rescans the whole session on every cursor tick** in live datum→cursor mode — the window is found by binary search now, so long sessions stay smooth while scrubbing.
- **A missing sample no longer reads as zero.** When the loader marked a sample as absent, the value handed to widgets quietly became 0 — indistinguishable from a real reading of zero. Absent samples now come through as gaps, the same way math-channel gaps already behave.

## [5.3.2] - 2026-08-04

### Fixed
- **The Vault stops re-downloading the entire file list every 15 seconds.** Helios keeps an eye on your vault with a cheap "has anything changed?" check, and only reloads the full catalog when the answer is yes. One part of that check was asking the server a question it couldn't answer, so it failed every single time — and a failed check is treated as "something changed", which meant every open Vault window quietly re-pulled the whole catalog (thousands of files) four times a minute, forever. The check now works, so an idle vault costs almost nothing. Expect the Vault to feel faster and your network usage to drop sharply.

### Security
- **Releases are now verified before they reach you.** Every installer and update package is re-downloaded and cryptographically checked against Helios's signing key before a release is published. A damaged or tampered download now blocks the release instead of reaching your computer — see the v5.3.1 note below.

## [5.3.1] - 2026-07-31

_Re-released 2026-08-04._ The originally published Windows and Intel-Mac downloads were corrupted after the build and could not be installed or updated to; Apple Silicon and Linux were unaffected. All downloads were rebuilt, signature-verified, and republished under the same version. If Helios told you an update failed, it will now install normally.

### Fixed
- **Vault no longer deletes your local working copies when the folder list arrives incomplete.** If a folder in the middle of a file's path hadn't loaded yet, Helios computed a shortened path (`Frame/part.sldprt` instead of `Chassis/Frame/part.sldprt`). That path matched nothing, so clean read-only working copies looked like leftovers from a moved file and were removed. Vault now treats a folder chain it can't fully verify as "unknown" and skips those files for the pass instead of acting on a guess — the same rule that already protects files whose own folder is missing.
- **Bulk "Check In Changes" no longer leaves files checked out to you when the check-in fails.** If a part was open in SOLIDWORKS (or the upload failed), the file was reported as failed but stayed locked to you, and only an admin could clear it. The lock is now handed back on every failure, including when you change your selection mid-run. The same applies to bulk Check Out if you navigate away while it's downloading.
- **Folders whose names Windows can't store verbatim now sync.** A folder named `Rev1.` or one containing `:` `*` `?` `"` `<` `>` `|` produced a path Windows silently rewrote, so those files were re-downloaded every pass and never showed as in sync. Such names are now mapped to a valid folder name (as vault names already were), including the reserved names `CON`, `NUL`, `COM1`, and friends.
- **Adding a file no longer files it into a similarly-named folder.** A folder name containing `*` was treated as a wildcard when looking for an existing folder, so a file destined for `R*D` could land in `RandD`. Names are now matched literally, and an unexpected match creates the correct folder rather than reusing the wrong one.
- **The SOLIDWORKS add-in refuses to act when two vaults share one folder.** Vaults whose names differ only by capitalisation map to the same folder on disk; the add-in used to pick whichever came first, so a check-in could land in the wrong vault. It now reports a clear error instead.
- **Check-out rollback tells you the truth.** When a check-out couldn't be completed, Helios said the check-out was rolled back even if releasing the lock had also failed. If the file is still checked out to you, it now says so and points you at Undo check-out.
- **A hiccup talking to the server no longer fails a check-in of content already stored.** A momentary error while checking whether the content was already uploaded turned what should have been an instant check-in into a hard failure with your file still checked out.
- **The "Importing dropped files…" banner always clears.** Cancelling or superseding a drag-and-drop import left the banner up until you left the Vault screen.
- **An update that installs but can't restart Helios no longer looks like a network error.** Previously the app fell back to a restart path that isn't shipped in the bundle, so the failure surfaced as a misleading "offline" pill on a perfectly good, already-installed update. You now get a clear "Helios vX.Y.Z is installed — please restart Helios manually" message instead.
- **A bulk task edit you're only partly allowed to make no longer looks like it saved.** Selecting tasks across subteams and changing them in one go reported success even when permissions blocked some of them, and those rows quietly reverted on the next refresh. Helios now detects the partial save, undoes the on-screen change, tells you how many rows actually changed, and reloads from the server automatically so what you're looking at is what really saved.
- **A failed save while you're switching projects now tells you.** If an edit was rejected after you'd already moved to another season, the error was discarded and the change vanished with no message. You now get the error, and it names the project the edit belonged to.
- **Project Management no longer reverts recent edits about once an hour.** Your sign-in is refreshed periodically in the background; PM mistook that for a new sign-in and reloaded itself from an older cached copy, undoing edits made since. It now ignores refreshes of the same account.
- **Your PM project selection is no longer shared with whoever signs in next** on the same computer. (Everyone will pick their project once more after this update.)
- **Undoing a check-out no longer silently discards your edits when the restore fails.** If Helios couldn't fetch the vaulted copy back, it still marked your file as a clean synced copy, so a later Get Latest overwrote your work without warning. The file is now left as-is and you're told the restore didn't happen.
- **Get Latest refuses to overwrite a file it can't inspect.** If the file was locked by SOLIDWORKS or blocked by permissions, the safety check that protects unsaved edits was skipped entirely and the file was overwritten. Helios now stops and explains instead of guessing.
- **A file checked out by a teammate no longer keeps showing as available** until you restart Helios, and an admin force-unlock now becomes visible right away.
- **An assembly Helios can't read no longer wipes its "where used" links.** An unreadable assembly file was treated as one with no references at all, erasing the relationships that Get Latest with references depends on. It's now reported as a read failure and the existing links are left intact.
- **Uninstalling an add-on now asks first.** The trash icon sat right next to Open and removed the add-on and its saved data immediately, with no undo.
- **A failed add-on update no longer leaves you with no add-on at all.** The old version was deleted before the new one was unpacked, so an update that failed verification removed the working copy while still showing as installed. The previous version now stays in place unless the new one is fully verified.
- **Add-on data is no longer visible to the next person who signs in** on a shared computer, and is now erased when you uninstall. Your own saved add-on settings carry over to the new per-person storage.
- **Dragging files onto a folder that hasn't finished loading no longer dumps them at the top of the vault.** Helios now says to refresh and try again instead of importing them to the wrong place.
- **Launch-on-login no longer turns itself back on (macOS/Linux).** The marker recording your launch-on-login choice was written to a temporary folder the OS periodically clears, so a few days later Helios treated you as a first-run user and silently re-enabled launch-on-login. It's now stored in Helios's own app data folder. Existing Windows preferences are read from the old location too, so nothing changes for you there.

- **The Lap Sim brake trace now reads as a true percentage of available braking.** On endurance laps the channel was measured against full-attack grip rather than the managed pace the lap is actually driven at, so a driver at the limit showed roughly 55-60% brake. Lap times are unaffected — only the displayed trace changed.
- **Engine configs with mismatched pipe counts are rejected with a clear message** instead of crashing the solver mid-run, and headers whose runners or collectors genuinely differ from each other now use their real per-pipe geometry instead of copying the first pipe's. No shipped SDM25/SDM26 config changes behaviour.
- **Traced tracks respect the minimum-corner-radius floor** after length scaling rather than before, so a scaled trace no longer ends up with corners tighter or looser than the floor intended.

## [5.3.0] - 2026-07-24

### Added
- **Windows now gets a custom Helios title bar.** The stock Windows frame is replaced by an in-app bar that matches the rest of the app — the Helios logo + wordmark, the module you're in, and minimize/maximize/close controls (close hides to tray, exactly like before). Drag, double-click to maximize, Win+arrow snapping, and edge snapping all still work. The sidebar no longer repeats the wordmark on Windows (the title bar owns the brand). macOS is unchanged (native traffic lights).

### Fixed
- **Modals no longer cover the Windows title bar.** Full-screen dialogs, backdrops, and pickers now start below the custom title bar, so you can always drag, minimize, or close the window even while a modal is open.
- **No more white flash while Helios starts up.** The window now opens with the app's dark background instead of a blank white webview, and a small spinner appears (only if startup takes more than a moment) until the interface finishes loading.

## [5.2.3] - 2026-07-23

### Fixed
- **Vault — no more phantom "file was deleted / added" detections.** The local-sync engine treated "absent from a snapshot" as truth, and several windows made snapshots stale or wrong. All are closed:
  - **Vault switch no longer mass-warns "deleted locally — restored from vault" or re-downloads the whole vault.** The previous vault's disk scan stayed published while the new vault's (slow, full re-hash) scan ran, so the new vault's files all looked locally deleted — and a writable local file with unsaved work could be overwritten. The scan now drops its snapshot the instant the root changes, and every consumer verifies the snapshot came from the active vault's folder.
  - **A missing/unplugged vault drive can no longer soft-delete your checked-out files.** Restarting Helios with the vault root unreachable published an empty scan while the sync ledger still listed everything this machine had downloaded — classifying every file "locally deleted" and propagating vault-wide deletes for checked-out ones. Deletion inference now stands down when the root is missing, and a completely empty scan with a populated ledger is treated as an observation problem, never a mass delete.
  - **A file SolidWorks (or antivirus) is holding open is no longer reported as "deleted locally".** The scanner silently skips files it can't read; the sync pass now re-probes the disk before warning or restoring, so an unreadable-but-present file is left completely alone.
  - **Files whose folder hasn't loaded yet are skipped instead of being downloaded to the vault root.** A teammate's folder restore / bulk import could momentarily reference a folder the app hadn't fetched; the path silently collapsed to the vault root, stranding orphan copies (which then looked like phantom "new local files"). Every disk-touching path (sync, check-in, get-latest/get-version, bulk actions) now refuses to act on an unresolvable folder for that pass — check-in in particular could previously read an unrelated same-named root file's bytes and publish them as a new version.
  - **Deleting a folder now cleans up teammates' local copies of its files.** The reaper resolved deleted files' paths against live folders only, so a folder-cascade delete left the whole subtree on everyone's disk forever (reading as phantom "add" candidates) — and could even delete an unrelated same-named root-level file. It now resolves against the combined live+deleted folder set.
  - **Moving a file no longer leaves a stale copy at the old path on everyone else's machine.** The reaper now removes read-only local copies that this machine materialized from the vault (ledger-verified, byte-identical) once no vault row maps to their path — writable or user-created files are never touched.
  - **"Add to vault" candidates are only computed from a consistent snapshot.** During a vault switch, local files could be diffed against the other vault's file list and genuinely added as drafts into the wrong vault.
  - **The SOLIDWORKS add-in can no longer resurrect a deleted file.** The bridge's file snapshot included recycle-bin files (so Get Latest could re-materialize one), and bridge downloads weren't recorded in the sync ledger (so auto-add re-vaulted the copy as a "new" file, silently undoing the delete). Both fixed.
  - **Case-variant duplicate folders/files are no longer created.** The DB treats `Chassis` and `chassis` as different, but Windows/macOS map them to one directory — an add whose on-disk case differed created a twin row that then fought the original over the same local file (endless re-download churn). Folder/file lookups are now case-insensitive client- and server-side (migration `20260723000000`; inserts keep the exact case you typed).

## [5.2.2] - 2026-07-22

### Fixed
- **PM — members onboarded through Org & Access can edit tasks in the UI.** The PM module read roles from the legacy membership table only, so anyone granted access via Org & Access (the standard path) saw every edit control disabled with "You don't have access…" even though the server accepted their edits. `my_team_roles` now reports the same effective role the server's edit rules use (migration `20260722000000`).
- **Vault — capability-granted admins get their admin controls.** The "New vault" form (Vault switcher) and the Insights spotlight picker were gated on the legacy global admin probe, hiding them from admins granted via Org & Access capabilities (and, for spotlight, from per-vault admins) — the server accepted both all along. Both now probe the same rule the database enforces.
- **Org & Access — role editors and structure editors can reach the tool.** The rail entry only admitted role-granters; an account holding just Manage-roles or Manage-org-structure couldn't open the module its capabilities serve. The People tab hides for accounts the server's people-directory would refuse, instead of erroring.
- **Org — leads can assign roles again.** The "+ role" button in People & Roles never appeared for subteam leads: the button's gate only recognized *org-wide* grant capabilities, while a lead holds `pm.grant_subteam_roles` scoped to their subteam (the server accepted lead grants all along — only the button was missing). The button now appears whenever there is at least one role the signed-in user can actually grant. Role chips likewise only show their remove (×) button when the revoke would be accepted — leads no longer see remove buttons on org-wide or other-subteam roles that always failed with a permissions error.

### Security
- **SOLIDWORKS bridge: `checkin` and `getLatest` are now confined to the vault folder**, like `add` already was. Before, a caller holding the per-launch loopback token could point `checkin` at any local file (arbitrary read → exfiltrate into the vault) or `getLatest` at any destination (arbitrary write). Both ops now refuse paths that don't resolve to a location inside a vault folder.

## [5.2.1] - 2026-07-21

### Changed

- **Bug-report screenshots are now capped at 10 MB and must be images**
  (PNG, JPEG, WebP, or GIF). The Report modal explains the rejection inline
  instead of failing on upload, and the storage bucket enforces the same cap
  server-side.

### Fixed

- **Two admins removing owners at the same moment can no longer leave the org with zero owners.**
  Owner-revokes are now serialized, so the second removal always sees the first and the
  "cannot remove the last owner" guard holds under concurrency.
- **Performance-sim vehicle inputs now refuse zero and negative physical values.**
  Typing 0 into mass, track, wheelbase, tire radius, CG height, driveline η, or air density
  used to silently turn accel and lap-sim results into NaN; those fields now only accept
  sane positive values.
- **Slack notifications no longer silently drop an edit when two people touch the same task at the same moment.**
  The notification queue now coalesces concurrent edits atomically instead of discarding the
  loser's update.
- **Adding an identical file to the vault now matches its checksum regardless of letter case.**
  The add-and-lock duplicate check compared SHA-256 hashes case-sensitively (unlike check-in
  and restore), so an uppercase-hex client would be wrongly told the file "already exists with
  different content".

## [5.2.0] - 2026-07-21

### Added

- **Accounts can now be deleted from Org & Access → People & Roles.** A trash
  button on each person row (with a confirmation) permanently deletes the
  account: releases their checkouts, un-assigns their work, and preserves
  authorship history as an unknown user. The action previously only existed on
  an unreachable legacy vault screen. Org admins (anyone who can grant roles)
  can delete regular members; admin-tier accounts — role carrying
  `org.grant_roles` or `org.manage_admins`, or a legacy global admin — can only
  be deleted by the owner. Profile edits (name / signup subteam) follow the
  same rules.

### Fixed

- **A deleted folder's name can be used again.** Creating a folder with the
  same name, in the same place, as one sitting in the recycle bin used to fail
  with a raw "duplicate key" error — permanently, because the recycle-bin entry
  still owned the name. Creating it now revives that folder, empty; its old
  contents stay in the recycle bin and restore exactly as before. Applies to
  the New-folder button, drag-drop imports, Add-from-local-folder, and the
  SOLIDWORKS bridge alike.
- **Failed local-file adds no longer strand empty folders.** When adding a file
  creates its folder path and a later step fails (unreadable file, upload
  error), the add now removes the folders it had just created instead of
  leaving empty husks behind in the vault tree.
- **Renaming or deleting a subteam no longer leaves its old name in the signup
  picker.** The signup picker offers a merged list of the org registry and a
  legacy seed table that only an unreachable admin screen could ever edit — so
  a renamed or deleted subteam's old name stayed on offer to new signups
  indefinitely. A database trigger now keeps the legacy half in step with
  every registry change (made in Org Structure or the PM sidebar alike), and
  the orphaned legacy picker-editing functions lost their execute rights.

### Removed

- **The orphaned vault "Users & roles" admin screen was deleted.** Nothing
  linked to it since the Org & Access module took over role management; its two
  remaining unique abilities (account deletion, signup-picker subteam edits)
  moved into Org & Access, above.

## [5.1.2] - 2026-07-16

### Security

- **The SOLIDWORKS bridge "add to vault" now refuses paths that escape the vault folder.**
  The bridge matched a local file to its vault with a purely textual
  prefix check, so a crafted path with `..` segments that still began with a vault
  folder (e.g. `…/SDM26/../../../.ssh/id_rsa`) passed the check while the file it
  actually read lived outside the vault — a caller could pull an arbitrary local
  file into the vault. Reaching the bridge at all requires the machine-local,
  per-launch token (it is not remotely reachable), so this was never web- or
  network-exploitable, but the add path now rejects any `..`/`.`, absolute, or
  drive-relative remainder. Found by the red-team review below.

### Security review response

- **Red-team assessment (Sam, 2026-07-15) reviewed and triaged.** A member ran an
  authorized red-team of the Vault authorization model against a throwaway copy of
  the database. It was good work — the reproduction was clean and one real finding
  came out of it (fixed above). Full verdicts and decisions follow so everyone has
  the same picture.
- **Cross-vault access (reported HIGH): intended for now, not a regression.**
  Any member with a role can currently read every vault (`vault.view` is carried by
  every role), and members whose role also carries `vault.edit` (Engineer and up in
  our current role config) can write across vaults too — so the finding is real and
  the reproduction is accurate. This is deliberate and documented in the code:
  subteam roles are subteam-scoped while vaults are season-scoped, with no
  vault-to-subteam mapping yet, so a vault capability grants team-wide access — the
  same team-wide model we had under the old "global viewer row" rows. It was not
  introduced by the July capability-bridge migration and is not a regression; the
  same day's default-deny change actually tightened access (a brand-new signup now
  gets nothing until a lead grants a role). Decision: for a single FSAE team sharing
  its own CAD, team-wide access is acceptable today; true per-subteam isolation is
  deferred until the vault-to-subteam mapping lands, which is the real fix if and
  when we decide to wall subteams off.
- **Bridge arbitrary-file "add" (reported MED): fixed this release.**
  See Security above. Real, but gated behind the machine-local bridge token.
- **Marketplace signature omits declared permissions (reported MED): already defended.**
  Install already refuses any bundle whose
  manifest requests a permission that was not consented and reviewed, and the
  bundle's manifest is covered by the signed content hash — so a plugin can never run
  with more than the user approved. Signing the separately-submitted database
  manifest as well is out of scope by our stated threat model (it does not defend
  against a full database compromise, which could read the signing key regardless).
- **Native commands could amplify a future in-app XSS (reported MED): acknowledged, tracked.**
  There is no known XSS today; this is defense-in-depth. Scoping the
  sensitive Tauri commands is tracked for a dedicated hardening pass rather than a
  patch release.
- **Forgeable game scores + vulnerable deps (reported LOW): accepted / routine.**
  Leaderboard scores on an internal team game do not warrant per-game
  server-side validation right now (a blunt cap would reject legitimate scores). The
  dependency advisories are low-impact for a desktop tool; patch-level fixes ride
  this release's lockfile refresh, and anything needing a major version bump is
  tracked separately.
- **Confirmed solid (credit where due):** no secrets in the repo or its history; the
  loopback bridge auth (per-launch token, Origin rejection, loopback-only bind), the
  server-side role re-checks on sensitive actions, the default-deny pass, and the
  asu.edu signup gating all held up under testing.

## [5.1.1] - 2026-07-14

### Security

- **Default-deny for accounts with no role — team data is IP.** A brand-new
  signup no longer gets any access: the automatic baseline vault role is gone,
  and the remaining world-readable tables (vault list, PM reference data,
  dashboard photos, synced calendar, games leaderboards, marketplace listings
  and bundles, telemetry storage) now require an org role. Instead of empty
  screens, role-less accounts see a clear "contact your team lead" page with
  a one-click re-check once they've been added.

### Fixed

- **Roles granted in Org & Access now work everywhere.** Members whose only
  role comes from the org tool (Engineer, Lead, VP, …) can now open the Vault
  (the module's access check consulted only the legacy role table and told
  them they weren't authorized), create and edit PM tasks (task permissions
  had the same gap), and — for leads and execs — open the Org & Access tool
  itself and manage vaults.
- **PM Slack notifications are flowing again.** A stuck retry wedged the
  notification queue on June 30 and every dispatch since failed silently; the
  dispatcher now supersedes stale retries instead of colliding with newer
  ones. Subteam leads are also resolved from Org & Access roles now (the old
  lookup only knew the legacy table), and notifications to subteams without a
  lead no longer get rejected by Slack.
- **Clear message when you can't check in.** Uploading without vault write
  permission now says exactly that — "ask your team lead for a role that can
  check in files" — instead of the raw database policy error.
- **Read-only vault users are no longer offered "Add to vault"** (or
  background auto-add attempts) that could only fail.
- **Your role shows up as your role.** The sidebar user pill and vault
  Settings now display your Org & Access role (Engineer, Lead, Executive, …)
  instead of "(no role assigned)" when your access comes from the org tool.
- **Leads can triage bug reports.** The in-app reports viewer (and the
  presence roster) now opens for anyone with role-granting capabilities, and
  the backend permits them to read, re-status, and clean up reports and their
  screenshots — not just legacy global admins.

- **Vault now honors Org & Access roles.** Granting a role that carries the
  vault edit capability (Engineer, Lead, VP, …) now actually grants vault
  check-in/upload rights, and vault view/admin capabilities likewise take
  effect. Previously the vault only consulted its own legacy role table, so
  members granted a role in the Org tool since 2026-06-22 stayed read-only and
  hit "new row violates row-level security policy" when adding or checking in
  files. Legacy vault roles keep working unchanged; capability edits made in
  the role editor apply immediately. (Server-side fix — no app update needed.)

## [5.1.0] - 2026-07-07

### Added

- **Amethyst — an in-app knowledge base.** A new side tab that reads an
  Obsidian-style vault folder of markdown notes and figures, giving the team a
  fast, linked reader for the whole design record, meeting history, and
  reference registers. Point it at a folder and it reads the files live (with a
  filesystem watcher) — nothing is copied or synced, and no sign-in is needed.
  - **Search everything:** full-text with phrase-aware ranking, an "Exact
    phrase" toggle, Car/Subteam/Type filters, results grouped by category and
    subteam, keyboard navigation (↑/↓/Enter), and jump-to-match with a match
    navigator.
  - **Reader:** clickable `[[wikilinks]]`, embedded figures with click-to-zoom,
    callouts, tables, and clickable frontmatter chips / tags / breadcrumbs to
    pivot; an outline that tracks your position, backlinks, hover previews, and
    in-note find (Ctrl+F).
  - **Graph view** of how notes link together, colored by subteam.
  - **Dashboard** with vault stats and composition charts, a command-palette
    quick-switcher (Ctrl+O), and browser-style back / forward navigation.

## [5.0.2] - 2026-07-01

### Added

- Marketplace: a **Refresh** button in the header to re-check for new plugins and
  versions on demand, plus an automatic re-check when the Helios window regains
  focus — so a freshly published plugin or version appears without reloading the app.

## [5.0.1] - 2026-07-01

### Fixed

- Marketplace: installed plugins now execute their code. They were mounted in an
  iframe via `srcDoc`, and an `about:srcdoc` document inherits the host window's
  CSP (`script-src 'self' 'wasm-unsafe-eval'`, no `'unsafe-inline'`), which
  intersected with and blocked every plugin's self-contained inline bundle — the
  plugin rendered its static HTML but ran no JavaScript (blank frame). Plugins now
  load from their own `plugin://<id>` origin (`src=` instead of `srcDoc`), so the
  frame applies the plugin-host's response-header CSP (which allows `'unsafe-inline'`)
  instead of inheriting the host's. `frame-src` widened to allow `plugin:`.

## [5.0.0] - 2026-06-30

### Added

- **Marketplace (v5 plugin platform) — early beta**: a new Marketplace module — the
  first cut of where Helios is heading: first-party "Built-in" apps, bundled
  sandboxed plugins, and a live catalog of installable marketplace plugins, side by
  side. **This is an early beta — try it out and expect rough edges.** Add-ons run in
  a locked-down sandbox (opaque-origin iframe + strict CSP) that cannot reach the DOM,
  the database, the network, or the filesystem on their own; they declare capabilities
  in a manifest (default-deny) and reach the host only through a permission-checked
  broker (`@helios/plugin-sdk`) — user-picked file open/save and private per-plugin
  storage, with a curated high-trust MATLAB engine bridge designed for later.
  Installing fetches the content-addressed bundle, verifies its sha256 **and** an
  Ed25519 signature before unpacking, and shows an explicit consent screen (with an
  unmissable warning before anything high-trust). **CFD** now appears as a first-party
  Built-in app; the **Lap Sim** ships as a bundled sandboxed plugin (extracted from
  CFD and versioned independently of Helios); and **COAST** — the chassis-optimization
  + 3D torsional-FEA tool — is the first plugin published through the real
  sign-and-review pipeline and installable straight from the catalog. Includes an
  Agent Authoring Kit for AI-assisted plugin authors and a `helios-plugin check`
  compliance validator. In-app publishing isn't built yet — the "Upload plugin" button
  is a disabled placeholder, and new plugins are published server-side for now.

### Changed

- **CFD has moved off the main sidebar into the Marketplace** (as a first-party
  Built-in app) — open it from the Marketplace tab. It runs exactly as before.

## [4.5.6] - 2026-06-30

### Added

- **Custom subteam icons**: a subteam's icon can now be set explicitly and persists
  for everyone, instead of only being auto-derived from its name/code. Leads,
  Executives, and Owners click a subteam's icon in the PM sidebar to pick from the
  built-in glyph bank (now expanded with tires, battery/accumulator, electrical,
  cooling, fuel, turbo/intake, exhaust, and manufacturing marks), or reset it back
  to automatic. The ability isn't tied to which subteam you belong to — any
  lead/exec/owner can set any subteam's icon. Picks inherit the subteam color.

## [4.5.5] - 2026-06-29

### Added

- **PM — "Primary only" view toggle**: in any subteam-scoped view (dashboard,
  table, board, calendar, gantt) a new "Primary only" toggle hides tasks where
  the subteam is merely a secondary contributor, leaving just the tasks it
  primarily owns. Off by default and remembered per user, so it never changes
  what teammates see. (Tasks dropped from the owned list still surface as a
  dependency bridge when they connect to the team's work.)
- **Vault — check in from the Checkouts screen**: each of your own checkouts now
  has a "Check in" action on the Checkouts ("Who has what") screen, plus a
  "Check in all mine" button that checks in every file you have checked out in
  the active vault at once — no more hunting each file down folder-by-folder in
  the Browse tree. Freshly-uploaded drafts are published as-is; files you edited
  locally land a new version. (Acts on the active vault, where your local working
  copies live.)

### Changed

- **PM Slack notifications restructured for readability**: each notice now leads
  with who did what and lists field changes one per line (friendly status labels,
  `old → new`), and includes the task **owner and its subteam lead** as recipients
  so leads are notified of changes regardless of who owns the task. (Owner and lead
  are sent to the Slack workflow as user emails — via a new `lead` variable — so the
  workflow can either ping them or show their name.)

## [4.5.4] - 2026-06-24

### Added

- **CFD Lap Sim — vehicle-dynamics (VD) parameter sweeps**: sweep total mass,
  roll-stiffness distribution (RSD), and tire-µ load-sensitivity ("%dropoff")
  across the existing lap sim, with a "lap time vs parameter" plot (baseline
  marked) and a sweep-summary CSV export, reusing the A/B compare workflow. CG
  height is also surfaced as an editor input; CG-height sweeps run on
  lumped-model vehicles, while on roll-config cars they're gated pending the
  quasi-steady-state model work (the current per-axle model keys lateral load
  transfer on roll-arm height, not raw CG).
- **PM — per-project subteam visibility**: a new "Hidden subteams" menu below
  the project subteam sidebar. Project owners/executives can hide subteams that
  aren't relevant to a project for everyone; any member can unhide them for
  themselves or hide additional subteams in their own view. Display-only —
  hidden subteams' tasks stay assigned and remain filterable everywhere else.
- **CFD — sortable Studies list**: sort saved studies by name, kind, status, or
  start date (ascending/descending) via clickable column headers; your choice is
  remembered.

### Fixed

- **Report a bug/feature dialog**: typing in the Details field no longer
  randomly jumps the cursor back to the Title field (it was triggered whenever a
  teammate's presence update re-rendered the app while the dialog was open).

## [4.5.3] - 2026-06-23

### Changed

- **PM task editing**: any **editor (engineer or above)** of a project or subteam
  can now edit every task in their scope — including reassigning its owner and
  changing any other property — not just tasks they personally own or created.
  Admins and leads were already unrestricted; viewers remain read-only.

## [4.5.2] - 2026-06-22

### Changed

- Org admin panel now surfaces the full set of grantable permissions for each
  role and subteam, clearly distinguishing the ones you're allowed to grant from
  the ones you aren't (rather than silently rejecting on save).

### Fixed

- Sign-up: the **subteam picker loads again**. The `list_signup_subteams` lookup
  was addressed to the wrong Postgres schema (`pdm` instead of `public`), so the
  picker errored out with "Could not find the function" and dead-ended sign-up.
- Vault: the sync ledger no longer fails intermittently with "No such file or
  directory" when checking files in. The app-data folder it writes to may not
  exist yet, and the write did not create it; the directory is now ensured first.
  (Harmless before this -- it only meant local-deletion detection lagged a pass --
  but it logged a console warning on check-in.)
- Vault: a corrupted folder parent chain no longer hangs or crashes the whole
  Vault -- folder-path lookups are now cycle-guarded.
- Vault: the vehicle mass KPI no longer double-counts assembly rollup mass
  against its own parts (it was inflated 2x or more).
- CFD: result, lap, and sweep pages no longer white-screen on empty or
  degenerate data; a single-RPM study no longer gets permanently stuck after a
  solver error (which previously blocked all further single-RPM runs that session).
- PM: the bulk "Due date" field no longer clears the due date on every selected
  task when left empty and blurred; task title/description edits no longer write
  to the database on every keystroke (which also destroyed the undo stack); and
  creating a task with dependencies or extra subteams no longer races and
  silently drops them.
- Games: retrying a score submission on a flaky network can no longer create
  duplicate leaderboard rows, and tied scores now share a rank.
- CSV import: semicolon/tab-delimited MoTeC and Link exports, and
  thousands-separated dyno values, now import correctly.
- Many additional correctness, state-reset, and stale-data fixes across CFD,
  Vault, PM, Org, and shared chart widgets. See
  docs/audits/2026-06-22-v4-bug-vault.md.

### Security

- New self-signup accounts are now provisioned as read-only viewers instead of
  global editors, so a newly created account cannot read or modify vault contents
  until an admin promotes it.
- Sign-up is now restricted to approved email domains, enforced server-side
  (seeded with asu.edu and configurable in the database -- not hardcoded in the
  app), so only organization accounts can register.
- Per-vault (subteam-scoped) admins can no longer act as global admins: deleting,
  updating, or listing users org-wide, viewing other vaults' rosters, or granting
  and revoking global roles now requires a true global admin.
- CFD capture loading rejects directory-traversal in job identifiers, confining
  reads to the captures folder.
- CSV exports are now guarded against spreadsheet formula injection.

## [4.5.1] - 2026-06-21

A small follow-up addressing three member feature requests.

### Added

- CFD: **overlay multiple sweep runs** on the result graphs — pick several past
  sweeps from the Overlay strip to compare them on the same charts (e.g. to find
  the best collector length), each with its own color and legend (up to 5).
- CFD: **zoom into result graphs** — click-drag on a chart to zoom the RPM axis;
  a "Reset zoom" button restores the full range.

### Fixed

- Sign-up: the **subteam dropdown now includes every subteam** an admin has added
  in either admin area (e.g. the EV subteams High Voltage / Low Voltage / Battery),
  instead of only the original identity list.

## [4.5.0] - 2026-06-20

This is a focused **Vault audit pass**: a deep bug + feature sweep of the Vault
module (SolidWorks PDM parity) followed by TDD'd fixes. Highlights are several
data-loss / data-integrity fixes in local sync and the recycle bin, plus a fix
for new members landing without vault access.

> Note: the backend (Supabase) migrations below have been applied to the hosted
> database and verified.

### Added

- Vault: **mass / weight-budget dashboard** on the Insights screen — total vehicle
  mass, heaviest parts, mass by subsystem, parts missing mass data, and a delta vs an
  admin-set target mass, all from the Mass already parsed off each part's data card.
- Vault: **impact warning before checking out or deleting a referenced part** — if
  other assemblies currently use the part, you're shown which ones first.
- Vault: **bill of materials (BOM)** for assemblies — open it from a `.sldasm` file's
  details for an indented or flattened parts list with quantity roll-up, total mass,
  and CSV export, built from the stored reference graph.
- Vault: **search by custom property** — type a value like `7075` to find parts by
  their data-card properties, or use `prop:Material=7075` / `prop:Status="In Review"`
  filters, in addition to filename search.
- Vault: **watch files + a notification feed** — star a file to get a bell-icon feed of
  check-ins, check-outs, force-unlocks, deletes and restores on the parts you care
  about. (v1 is per-device; a shared server-side feed is a planned follow-up.)

### Security

- Vault: **closed a cross-vault audit-log leak** — a member of one vault could read
  another vault's activity (check-ins, force-unlocks, role changes) by reading the
  audit log directly. Reads are now limited to your own activity, with full access
  for global admins/owners.
- Vault: **only the owner can edit the owner account** is now enforced on the server
  (not just hidden in the UI), matching the existing owner-delete protection.
- Vault: restoring a file or folder from the recycle bin now requires you to
  **currently** hold edit rights — a member whose role was revoked after deleting can
  no longer restore.
- Vault: deleting a file that someone else has checked out now **records who broke the
  checkout** (force-unlock attribution + audit entry) instead of releasing it silently.

### Fixed

- Vault: **a checked-out file you delete locally and then "undo check-out" is no
  longer soft-deleted for the whole team.** Deletion propagation now re-checks
  that you still hold the lock at the moment of deletion, not just at the start of
  the sync pass.
- Vault: **a file you intentionally deleted no longer silently comes back.** When
  a copy reappears on disk (SOLIDWORKS rewriting it, antivirus restore, a re-copy),
  auto-add is suppressed for a cool-off window instead of re-vaulting it and undoing
  the deletion.
- Vault: **the SOLIDWORKS bridge "get latest" no longer overwrites a writable local
  copy** that may hold unsaved edits — it now skips the same way the drop-import and
  auto-sync paths do.
- Vault: deleting a folder you're currently inside now navigates to the nearest
  still-existing parent folder instead of leaving an empty file list; the breadcrumb
  no longer shows a dead path.
- Vault: a partial multi-file delete now un-checks only the files that were actually
  deleted, keeping the failures selected so you can retry.
- Vault: right-clicking a folder always shows the folder actions (New folder, Delete
  folder) even when other files/folders are selected.
- Vault: bulk check-out and bulk delete now stop immediately when you change the
  selection, switch vaults, or close the panel; an interrupted bulk delete reports
  how many files were removed.
- Vault: **Where Used** now lists only assemblies whose current version actually
  references the part — assemblies that dropped the part in a later check-in no longer
  appear, so archive/rename decisions are safe.
- Vault: a file's property data card now refreshes when another member's check-in
  changes a property value (not only when the number of properties changes).
- Vault: **Who Has What** now shows the holder's name for checkouts held by members
  of other vaults, instead of a raw id.
- Vault: an admin can no longer edit the owner account's profile from the Users &
  roles screen (the owner row is now protected, matching the role/revoke controls).
- Vault: custom properties (Material, Mass, Description, Part Number, …) are now
  extracted from very large assemblies (> 24 MB) instead of occasionally coming back
  empty when SOLIDWORKS stored the property block in the middle of the file.
- Vault: restoring a single file whose folder was deleted now brings the folder back
  too, so the file is browsable again instead of being stranded in a deleted folder.
- Vault: **Where Used / Contains stay correct across delete and restore** — deleting a
  part now marks references to it unresolved, and restoring it re-links them, instead
  of waiting for the next check-in.
- Vault: restoring an old version now points its references at each child's current
  version rather than re-pinning stale ones.
- Vault: assembly references can now be recorded for imported (migrated) versions.
- Vault: Insights no longer count recycle-bin files in its totals, and the "orphans"
  metric now counts genuinely unreferenced parts (it previously missed top-level
  assemblies).
- Vault: **new members now get vault access automatically on sign-up** — every new
  account is granted the baseline Editor role instead of landing with no access at
  all (officers/leads are still promoted to Admin by an admin). Existing members who
  had slipped through without a role were backfilled.
- Vault: the bill of materials no longer merges two different unresolved parts that
  happen to share a filename into one row with a combined quantity.
- Vault: opening a bill of materials that fails to load now shows an error with a
  Retry instead of hanging on "Loading…"; deleting a file shows its where-used impact
  without a blank pause.
- Vault: restoring an old assembly version no longer shows parts that were deleted in
  the meantime as still-present, and restoring a part no longer re-links it under an
  assembly that is itself in the recycle bin.
- Vault: Insights/mass dashboard now resets cleanly when you switch vaults instead of
  briefly showing the previous vault's numbers.
- Internal: audit-log entries carrying an action from a newer server build no longer
  fail to load in older clients.

## [4.4.6] - 2026-06-18

This release is a broad **pre-release polish pass**: a full-repo bug audit followed
by fixes across the Vault, PM, CFD, Games, the SOLIDWORKS add-in, and the Supabase
backend. Highlights are the vault data-loss and PM project-loss fixes.

### Added

- PM: **Creating a new project (season) now works end-to-end.** It saves through the
  secure server path and opens immediately, so the project and any tasks you add
  persist instead of vanishing on the next refresh. Creating a season is admin-only
  and now asks for the car year and a unique car code (e.g. `SDM28`); duplicate codes
  and permission errors are explained instead of failing silently.

### Changed

- PM: co-owner and task-link changes made in other sessions now appear live instead
  of waiting for the next full refresh.
- Vault: the Users & roles screen distinguishes an inherited global role from a
  per-vault override and disables Revoke on inherited rows.
- Vault: the SOLIDWORKS bridge sync backs off after repeated failures and refreshes
  an expired session instead of repeatedly re-pulling the catalog with a dead token.
- CFD: area-under-curve objectives now show the rpm-integrated unit (e.g. `kW·rpm`).
- Vault: "Set revision" returns a clear message when the revision number is already
  used on a file, instead of a raw database error.

### Fixed

- Vault: **auto-sync could silently soft-delete a checked-out file for the whole
  team** when its local copy was momentarily unreadable (e.g. open/locked by
  SOLIDWORKS). A deletion is now propagated only after confirming the file is
  actually gone from disk.
- PM: **a write that failed after you switched projects could overwrite the project
  you switched to.** Optimistic rollbacks are now scoped to the originating project.
- CFD: **importing a CSV with `NaN`/`Inf` corrupted the time axis and poisoned
  channel min/max/sum.** Non-finite times are now rejected and non-finite data cells
  load as null.
- CFD: **engine sweeps and optimizations aborted entirely** when the solver hit an
  unrecoverable state in a single RPM or trial; the failure is now isolated and
  reported as a divergence while the rest of the run continues.
- CFD: charts and readouts that mix channels from different sample-rate groups no
  longer pair data with the wrong time axis (which could show incorrect values).
- PM: co-owners added while creating a task are now saved (previously only the
  primary owner persisted); deleting a subteam no longer leaves an orphaned subsystem
  on re-homed tasks; a background refresh that collided with an in-flight save no
  longer drops the update; task links no longer record the wrong author.
- PM: a task can no longer end up with two primary owners.
- Vault: drag-and-drop import no longer silently overwrites a checked-out (writable)
  working copy; such files are skipped with a clear message.
- Vault: a new file version is no longer briefly hidden when a file update and
  check-in arrive together over realtime.
- Vault: lock-holder names now resolve for per-vault admins (previously
  "Locked by other") in both the Browse tree and Who-has-what; file delete in the
  right-click menu uses per-vault admin rights; Force unlock appears for admins of the
  active vault; a lock change in an unrelated vault no longer forces a full refresh.
- Vault: re-adding a file that was previously sent to the recycle bin now resurrects
  it instead of silently doing nothing; Where-Used no longer shows no results for a
  part whose name once belonged to a since-deleted file.
- Vault/SW: launch-on-login is no longer re-enabled on every startup after you disable
  it; the add-in auto-install prompt is no longer permanently suppressed after a
  declined or failed elevation; stale/truncated add-in and Explorer shell DLLs are now
  refreshed; icon-overlay registration no longer reports false success; a just-
  completed check-out/check-in from the add-in is no longer reverted by a concurrent
  vault refresh.
- CFD: dyno CSV import no longer silently drops rows using European decimal commas
  (skipped rows are counted and a warning shown); the master-report convergence chart
  is no longer drawn out of trial order; line charts no longer drop duplicate-x
  samples non-deterministically; clipboard TSV exports now escape tabs/newlines; a job
  could get stuck showing "running" on a poisoned lock and now records its status.
- Games: the breakout ball no longer tunnels through bricks at high levels; tied
  subteams in the standings now share a rank/medal.
- Org: the role and subteam grant dropdowns no longer offer subteam-only granters
  options the server would reject; the role editor no longer shows a spurious
  "unsaved changes" state from a color-case mismatch.
- Account deletion no longer fails for users who had filed a report or created a task
  link or co-owner record.
- Data: reading an empty Arrow IPC stream returns a graceful error instead of
  crashing; legacy SOLIDWORKS assemblies with UTF-16LE reference paths are now parsed;
  malformed mass-property vectors no longer render nonsense on the data card.
- Misc: lap-time/clock displays no longer show garbage for negative values; a rare
  cursor / view-state / lap-selection update is no longer skipped or double-delivered;
  the XY-plot filter and formula caches no longer grow unbounded.

### Security

- RBAC: fixed a privilege over-grant where signups whose subteam didn't match a known
  team received org-wide engineer/lead capabilities; they are now confined to an
  "Unknown" subteam, and subteam-scoped grants can no longer be saved without a
  subteam.
- Vault: checking in or cancelling a checkout is no longer allowed after a user's
  editor role is revoked while they hold the lock; a user can no longer move their own
  lock onto a file in a vault they cannot edit.
- Vault/SW: add-in registry installs now use a per-launch private temp directory,
  hardening the elevated import against local tampering; "reveal in Explorer" and the
  read-only file toggle reject malformed/symlinked paths.
- Database: enabled row-level security (default-deny) and revoked client grants on
  internal `pm` backup snapshot tables (`tasks_project_move_backup`,
  `deleted_tasks_backup`, `tasks_status_backup`) that were exposed in an API-visible
  schema without RLS, resolving the two Supabase Security Advisor errors.

## [4.4.5] - 2026-06-18

### Fixed

- PM: fixed a crash that could make the Project Management module fail to load
  ("Spread syntax requires ...iterable") right after updating, when a workspace
  cached by an older version was missing a newer field. Hydration is now
  crash-proof and stale caches refresh automatically.
- Games: the **subteam standings** no longer let one game decide everything. Raw
  scores were summed across games, so 2048 (scores in the thousands) buried Snake,
  Breakout, and Flappy (scores in the tens). Subteams are now scored
  **Grand Prix style** -- ranked within each game for placement points
  (10/8/6/5/...) that sum across games, so every game counts equally.

## [4.4.3] - 2026-06-18

### Added

- PM: tasks can now have **multiple owners**. The Owner field still sets the
  primary owner; a new "Co-owners" control on the task detail panel adds other
  members who can also edit the task. (Requested in-app by Alex Rumer.)
- PM: attach **hyperlinks** to a task. A new "Links" section on the task detail
  panel lets you add labeled URLs (docs, drawings, specs) that open in your
  browser. (Requested in-app by Jaxson Whitelaw.)

## [4.4.2] - 2026-06-17

### Added
- **Admin section (new, owner/admin only).** A top-level **Admin** area that
  manages access across both Vault and PM from one place:
  - **People & Roles** — assign each person a role; edit their name and subteam.
    Roles are a clean rank-per-subteam model — Engineer / Lead / VP within a
    subteam, plus org-wide **Executive** and specific officer titles (President,
    COO, CFO, Chief Engineer). All grants are guarded server-side (you can only
    grant what you hold; the Owner can't be removed).
  - **Org Structure** — map which subteams build which car and tag each car
    **IC** or **EV**; create and remove subteams (a subteam in two cars is
    "shared").
  - **Role Editor** — create and edit roles and exactly which capabilities each
    one grants — no more hard-coded permissions.
- **Google Calendar on the PM calendar.** The team Google Calendar is pulled in
  automatically (refreshed hourly), with recurring meetings expanded to every
  date and cancellations/changes reflected. Toggle the layer on/off (your choice
  is remembered) and click any event for full details.
- **Dashboard photos.** A Photos widget lets a subteam (or the all-team)
  dashboard carry images — editable by that subteam's lead+ (or an executive),
  visible to everyone.
- **Dashboard "Date histogram" widget.** A new customizable dashboard widget
  charts your tasks bucketed across time by their **start** or **due** date —
  from the earliest to the latest — so you can see when work is scheduled to
  ramp. Buckets auto-widen (daily → weekly → monthly) as the span grows, or you
  can pin a fixed size, and filter to all / open / due-window tasks.

### Changed
- **User & role management moved out of the Vault** into the new **Admin**
  section, since roles now govern both Vault and PM.

### Fixed
- **Shared subsystems can now be picked on tasks.** A subsystem shared into a
  subteam (in the Subsystem Editor) was missing from the Subsystem dropdown when
  creating or editing a task under that subteam, so only the owning subteam could
  use it — defeating the point of sharing. The create dialog and task detail
  panel now list shared subsystems alongside owned ones.

## [4.4.1] - 2026-06-17

### Added
- Admins can leave a **resolution note** on a bug/feature report. The note shows
  in the reports viewer and is visible to the person who filed the report.

### Fixed
- **Project tasks: edits that silently reverted now save — or tell you why.**
  Changing a task's priority, owner, status, or other fields could look like it
  worked and then revert after switching tabs or restarting, whenever you didn't
  have permission to edit that task. PM now rolls the change back and shows the
  real reason (e.g. "engineers can only edit tasks they own or created") instead
  of silently dropping it. This covers all of PM — tasks, milestones, vendors,
  calendar events, subteams, subsystems, and dependencies — not just tasks.
- **You can now edit tasks you created.** New tasks record their creator, so
  whoever makes a task can edit it even if it isn't assigned to them. (Tasks
  created before this update keep their existing owner/lead/admin edit rules.)
- Task detail fields are now **read-only with an explanation** when you can't
  edit that task, instead of showing editable controls whose changes wouldn't
  save.

## [4.4.0] - 2026-06-16

### Added
- In-app **Bug / Feature report** tool — a "Report a bug" button in the sidebar
  that captures a diagnostics snapshot (recent breadcrumbs + last error) and an
  optional screenshot, plus an admin-only **reports viewer** with status triage
  (new → triaged → fixed).
- Reports viewer is **color-coded** by kind (bug / feature), severity, and
  status, and shows the reporter's **name, subteam, and email**.
- Admins can **delete reports** (and their screenshot attachments) from the
  viewer.

### Changed
- **App-wide visual refresh.** The intended typography (Inter for UI, JetBrains
  Mono for numbers) is now actually bundled and renders identically on every
  machine instead of falling back to OS fonts. The primary module rail and the
  per-module sidebars (Vault/CFD/PM) now share one icon-row design language with
  a consistent grey rail and gold-tint active state. Added consistent focus
  rings, panel elevation, modal entrance motion (all reduce-motion aware), global
  scrollbars, branded empty states, and a refined loading screen.
- Renamed the Vault "Who has what" screen to **"Checkouts"**.
- Report screenshots are now attached by **uploading an image file** rather than
  the in-app window capture.

### Removed
- The native window-capture command (`capture_app_screenshot`) and its `xcap`
  dependency, which never reliably captured the report screenshot.

### Fixed
- Vault PDM cutover hardening: bulk check-in/out/cancel now keep the read-only
  bit correct, file create+lock no longer reports false success, a stale move
  ledger entry can no longer soft-delete a live file, and per-vault role/admin
  affordances are scoped correctly.

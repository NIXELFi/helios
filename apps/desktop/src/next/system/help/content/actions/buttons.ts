import type { ActionHelp } from "../../model";

/** Buttons on the page, not in menus: the bars, panes and forms of each place. */

const V = ["vault"] as const;
const P = ["pm"] as const;
const A = ["agora"] as const;
const T = ["today"] as const;

export const VAULT_BUTTONS: readonly ActionHelp[] = [
  { id: "vault.b.archive", label: "Archive...", in: V, text: "Puts the vault away for everyone: its files stay, nobody can change them. It asks first, and it can be made active again." },
  { id: "vault.b.ask-again", label: "Ask again", in: V, text: "Checks again whether your account may open the vault, after someone gave you a role.", topic: "roles" },
  { id: "vault.b.folder", label: ["Change...", "Choose folder..."], in: V, text: "Chooses the Helios folder on this computer: where the vault's files are kept.", topic: "vault" },
  { id: "vault.b.forget", label: "Forget it...", in: V, text: "Stops using this folder on this computer. The files in it stay where they are. It asks first." },
  { id: "vault.b.continue", label: "Continue today", in: V, text: "Starts syncing again on this computer after it was paused.", topic: "vault-auto-sync" },
  { id: "vault.b.addin", label: "Install or repair", in: V, text: "Puts the Helios pane into SolidWorks on this computer, or fixes it.", topic: "vault-addin" },
  { id: "vault.b.make", label: "Make vault", in: V, text: "Makes a new, empty vault with this name." },
  { id: "vault.b.refs", label: "Read references", in: V, text: "Reads which parts each assembly and drawing uses, so Where used and Contains can answer. Only reads.", topic: "vault-refs" },
  { id: "vault.b.stop", label: "Stop", in: V, text: "Stops what is running. What is done stays done." },
  { id: "vault.b.add-format", label: "Add", in: V, text: "Adds the file kind you typed to the list that is left out.", topic: "vault-left-out" },
  { id: "vault.b.show-all", label: "Show all", in: V, text: "Takes the filter off." },
];

export const PROJECTS_BUTTONS: readonly ActionHelp[] = [
  { id: "pm.b.new-task", label: ["New task", "New task..."], in: P, text: "Opens a new task. Nothing is saved until you press Add task.", topic: "pm-new-task" },
  { id: "pm.b.add-task", label: "Add task", in: P, text: "Saves the new task.", topic: "pm-new-task" },
  { id: "pm.b.link", label: "Add link", in: P, text: "Adds the address you pasted to the task." },
  { id: "pm.b.tiles", label: ["Add tiles", "Remove tile", /^Delete tab .+/], in: P, text: "Changes the tiles and tabs of the dashboard." },
  { id: "pm.b.comment", label: "Comment", in: P, text: "Posts your comment on the task. Everyone who can see the task sees it." },
  { id: "pm.b.photo", label: "Remove photo", in: P, text: "Takes the photo off the task." },
  { id: "pm.b.boxes", label: "Put the boxes back", in: P, text: "Puts the boxes of the graph back where the layout had them. Only how it looks." },
  { id: "pm.b.sheet", label: ["Save a file...", "Cancel edit"], in: P, text: "Saves the sheet as a file on this computer, or drops the edit." },
  { id: "pm.b.dates", label: "Set dates", in: P, text: "Saves the new start and due dates.", topic: "pm-done" },
  { id: "pm.b.show-them", label: ["Show them", "Show all"], in: P, text: "Shows the tasks the filter or the view leaves out." },
  { id: "pm.b.bulk", label: ["Move...", "More..."], in: P, text: "What to do with every selected task at once." },
  { id: "pm.b.zoom", label: ["Wider days", "Narrower days", "Taller rows", "Shorter rows", "More weeks", "Fewer weeks"], in: P, text: "How much the timeline or calendar shows. Only how it looks." },
  { id: "pm.b.step", label: ["Earlier", "Later", /^(Earlier|Later) (week|month|year)$/, "Today", "Previous", "Next"], in: P, text: "Moves what is shown in time. Nothing changes." },
  { id: "pm.b.move-time", label: ["Move earlier", "Move later"], in: P, text: "Moves the task's dates a step earlier or later.", topic: "pm-done" },
  { id: "pm.b.move-row", label: [/^Move .+ (up|down)$/], in: P, text: "Moves it up or down the list." },
  { id: "pm.b.scroll", label: /^Scroll to .+, (earlier|later)$/, in: P, text: "Scrolls the timeline to where the task is." },
];

export const AGORA_BUTTONS: readonly ActionHelp[] = [
  { id: "agora.b.request", label: ["Request a part...", "New part"], in: A, text: "Opens a new request. Nothing is sent until you send it.", topic: "agora-request" },
  { id: "agora.b.paid", label: ["Ask to be paid back...", "Add for someone..."], in: A, text: "Starts a request to pay back money someone spent of their own.", topic: "agora-paid-back" },
  { id: "agora.b.send-paid", label: /^Send to the .+\.\.\.$/, in: A, text: "Sends your paid back request to the people who pay. A line asks first.", topic: "agora-paid-back" },
  { id: "agora.b.withdraw", label: "Withdraw...", in: A, text: "Takes your paid back request back before it is paid. It asks first." },
  { id: "agora.b.attach", label: ["Attach a file...", "Choose a PDF...", /^Remove .+/], in: A, text: "Adds or removes a receipt or a quote." },
  { id: "agora.b.track", label: "Track it", in: A, text: "Opens the carrier's tracking page in your browser.", topic: "agora-order" },
  { id: "agora.b.putaway", label: "Put away", in: A, text: "Hides a declined request of yours from your list." },
  { id: "agora.b.news", label: ["Mark all read", "Show reimbursements"], in: A, text: "Marks your messages read, or opens what a message is about." },
  { id: "agora.b.ledger-lines", label: ["New line...", "Add to the ledger", "Add a line", "In the ledger", "Its lines"], in: A, text: "Lines of money in the books: add one, or see the ones that belong here.", topic: "agora-books" },
  { id: "agora.b.split", label: "Save the split", in: A, text: "Saves how the line is split between subteams.", topic: "agora-books" },
  { id: "agora.b.flags", label: ["Take the flag off", "It is a team purchase", "Mark as fine", "All of it is fine"], in: A, text: "Says a line that was flagged for a look is fine. Undo puts the flag back.", topic: "agora-books" },
  { id: "agora.b.accounts", label: ["Add an account...", "Delete the account...", "Record it"], in: A, text: "The bank and card accounts and their balances.", topic: "agora-books" },
  { id: "agora.b.season", label: ["Start the season", "Make current"], in: A, text: "Starts a new season of budgets, or makes this one the season everyone sees.", topic: "agora-budgets" },
  { id: "agora.b.files", label: ["Bring in files...", "Bring in a CSV", "Choose a folder...", "Save the snapshot...", "Restore everything...", "Put it back"], in: A, text: "Brings in statements, or saves and restores a snapshot of the books. Restore only works on an empty Agora, and asks first.", topic: "agora-books" },
  { id: "agora.b.whatif", label: ["Take out", "Earlier", "Later"], in: A, text: "Changes the What if list. It is only on this computer." },
  { id: "agora.b.parts", label: ["All parts", "Show and sort"], in: A, text: "Which parts the list shows, and in what order." },
  { id: "agora.b.add", label: "Add", in: A, text: "Adds what the form holds." },
];

export const TODAY_BUTTONS: readonly ActionHelp[] = [
  { id: "today.b.folder", label: "Choose the folder...", in: T, text: "Opens Settings to choose the Helios folder on this computer.", topic: "vault" },
];

/** Words of panes and forms everywhere. */
export const FORM_BUTTONS: readonly ActionHelp[] = [
  { id: "any.close", label: "Close", text: "Closes it. Nothing is lost." },
  { id: "any.cancel", label: "Cancel", text: "Stops without saving." },
  { id: "any.done", label: "Done", text: "Finishes. What you changed is already saved." },
  { id: "any.save", label: "Save", text: "Saves what you changed." },
  { id: "any.clear", label: "Clear", text: "Empties the field or the filter." },
  { id: "any.more", label: "More", text: "Opens a menu of what else you can do here." },
  { id: "any.put-back", label: "Put back", text: "Drops what you changed in the form and shows it as saved." },
  { id: "any.csv", label: "Save as CSV", text: "Saves what is shown as a spreadsheet file on this computer." },
];

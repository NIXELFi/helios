import type { ActionHelp } from "../../model";

const V = ["vault"] as const;
const VT = ["vault", "today", "search"] as const;

/** Vault: files, folders, versions, Deleted and who has what. */
export const VAULT_ACTIONS: readonly ActionHelp[] = [
  // a file
  { id: "vault.open-part", label: ["Open in SolidWorks", /^Open in SolidWorks/], in: VT, text: "Opens the copy on this computer in SolidWorks. A large assembly takes a while. It does not check the file out.", topic: "vault-checkout" },
  { id: "vault.get", label: [/^Get v\d+$/, "Get it", "Get", /^Get \d[\d,]*(, .+)?$/, "Get it back", /^Get, .+/], in: VT, text: "Brings the newest version to this computer. It never sends anything, and it never writes over your edits.", topic: "vault-get" },
  { id: "vault.get-instead", label: /^Get v\d+ instead of mine/, in: V, text: "Replaces your edited copy with the newest version from the vault. A line says what is lost before anything happens.", topic: "vault-get" },
  { id: "vault.get-again", label: "Get it again", in: V, text: "Downloads the newest version again. The copy here is already that version.", topic: "vault-get" },
  { id: "vault.get-version", label: /^Get v\d+\.\.\.$/, in: V, text: "Puts this version on this computer only. Nothing changes for anyone else. A line asks first.", topic: "vault-versions" },
  { id: "vault.save-copy", label: [/^Save a copy of the newest/, "Save a copy..."], in: ["vault", "cfd"], text: "Saves a copy of the version under another name, somewhere you choose. The vault does not change.", topic: "vault-versions" },
  { id: "vault.versions", label: "Versions", in: V, text: "Shows every version of the file under it: who checked it in, when, and the note.", topic: "vault-versions" },
  { id: "vault.asm-get-all", label: ["Get older or missing", /^Get \d[\d,]* older or missing(\.\.\.)?$/], in: V, text: "In the Assembly view: gets the newest of every part and sub-assembly in it that is older on this computer or not here, with the sync panel and Stop. More than twenty asks first. What you changed, have checked out with changes, or have open is not written over.", topic: "vault-versions" },
  { id: "vault.show-assembly", label: "Show what's in it", in: V, text: "Opens the Assembly view on this assembly: every part and sub-assembly in it, how many, their versions and revisions, and what each weighs. Recorded at its last check-in.", topic: "vault-versions" },
  { id: "vault.watch", label: "Watch", in: V, text: "Tells you when someone checks this file out or in. Kept on this computer. A tick means it is on. With several files picked it is on or off for all of them.", topic: "vault" },
  { id: "vault.checkout", label: ["Check out", /^Check out \d+ and keep the edits$/, "Check out and keep the edits", "Check out too"], in: ["vault", "search"], text: "Takes the file for you. Others can still read it; nobody else can check it in until you check it in or give it back. Shown when nobody has it. When it is dimmed, the reason is beside it.", topic: "vault-checkout" },
  { id: "vault.checkout-many", label: ["Check out...", "Check out everything in it..."], in: ["vault", "today"], text: "Takes these files for you. A plan lists which can be checked out and which cannot, before anything happens.", topic: "vault-checkout" },
  { id: "vault.checkout-quick", label: [/^Check out \d+$/], in: ["vault"], text: "Takes all these files for you at once. Shown only when every one of them simply can be checked out: none is edited here, open, held by someone, or still on its way. Otherwise the plan comes first.", topic: "vault-checkout" },
  { id: "vault.checkin", label: ["Check in...", /^Check in yours as v\d+/], in: ["vault", "today", "search"], text: "Sends your saved copy as the next version, with a note on what changed. Your check out ends. A line opens for the note first.", topic: "vault-checkin" },
  { id: "vault.checkin-many", label: ["Check in everything in it...", "Check in everything of mine here..."], in: V, text: "Checks in every file of yours here. A plan lists what goes and what does not, and asks for one note.", topic: "vault-checkin" },
  { id: "vault.giveback", label: ["Give back", /^Give back \d[\d,]*/], in: V, text: "Ends your check out without a new version. Only when nothing changed; with edits it is dimmed and says why.", topic: "vault-giveback" },
  { id: "vault.throwaway-mine", label: "Throw away my changes...", in: V, text: "Puts the vault's newest version over your copy and ends your check out. It asks first. Nothing brings the edits back.", topic: "vault-giveback" },
  { id: "vault.throwaway", label: "Throw away...", in: V, text: "Removes a file you added and never checked in from the vault. The copy on this computer stays.", topic: "vault-add" },
  { id: "vault.ask", label: /^Ask [A-Z0-9][^ ]*\.\.\.$/, in: V, text: "Copies a message about the file for the person who has it, for Slack or mail. Helios cannot send it itself.", topic: "vault-locked" },
  { id: "vault.revision", label: ["Set revision...", "Set revisions...", /^Set revisions on \d[\d,]*\.\.\.$/], in: V, text: "Gives the newest version a revision number for good, for everyone. It cannot be removed. It asks first. With several files picked, one number goes on each, or each gets its own next number.", topic: "vault-versions" },
  { id: "vault.release", label: "Release the lock...", in: V, text: "Ends someone else's check out. Only roles that manage the vault, with a reason that goes in the record. What they changed stays on their computer.", topic: "vault-locked" },
  { id: "vault.copy-vault-path", label: ["Copy vault path", "Copy vault paths"], in: V, text: "Copies where it is in the vault, folder by folder, to paste elsewhere. Several files: one per line." },
  { id: "vault.copy-local-path", label: ["Copy path on this computer", "Copy path", "Copy paths on this computer", /^Copy \d[\d,]* paths on this computer$/], in: ["vault", "today"], text: "Copies where the file is on this computer, to paste elsewhere. Several files: one per line, for those that are here." },
  { id: "vault.move", label: "Move...", in: V, text: "Moves it to another folder, for everyone. Only roles that manage the vault move files.", topic: "roles" },
  { id: "vault.delete", label: ["Delete...", "Delete"], in: V, text: "Moves it to Deleted, for everyone, with its history. Delete (no dots) goes at once with Undo: a few files nobody has, with nothing here that is in no version, not changed in the last ten minutes, used by no assembly, and for parts and assemblies only while nobody has an assembly checked out (a reference not yet checked in cannot be seen). Delete... asks in a line first. You can delete a file you have checked out; a role that manages the vault can delete any, and folders that hold files.", topic: "vault-deleted" },
  { id: "vault.delete-gone", label: "Delete from the vault...", in: V, text: "Deletes a file that is not on this computer from the vault, for everyone. It stays in Deleted. A line asks first.", topic: "vault-deleted" },
  { id: "vault.compare", label: [/^Compare (yours )?with v\d+$/, /^Compare v\d+ with v\d+$/], in: V, text: "Puts the two versions side by side to see what changed. Nothing changes.", topic: "vault-versions" },
  { id: "vault.putback-version", label: /^Put v\d+ back\.\.\.$/, in: V, text: "Writes this older version again as the next version, for everyone. The newest stays in the history. A line asks first.", topic: "vault-versions" },
  { id: "vault.copy-note", label: "Copy note", in: V, text: "Copies the note written with this version." },
  { id: "vault.copy-sha", label: "Copy SHA", in: V, text: "Copies the fingerprint of this version's bytes. Two files with the same one are the same." },
  { id: "vault.takeback", label: "Take it back...", in: V, text: "Checks the file out to you again and keeps your edits. The version you just made stays in the history.", topic: "vault-checkin" },
  { id: "vault.keep-yours", label: ["Check out and keep yours...", "Check out and keep the edits..."], in: V, text: "Checks the file out and keeps what you changed here, so you can check it in. A line asks first.", topic: "vault-checkout" },
  { id: "vault.newest", label: ["Newest", "Yours"], in: V, text: "Goes back from an older version to the copy you have." },
  // a folder
  { id: "vault.folder-open", label: "Open", in: V, text: "Opens the folder in the list." },
  { id: "vault.pin", label: ["Pin to the sidebar", "Pin this folder"], in: V, text: "Keeps the folder in the sidebar of Vault, on this computer.", topic: "start" },
  { id: "vault.unpin", label: ["Unpin", "Unpin this folder"], in: V, text: "Takes the folder out of the sidebar. Nothing else changes." },
  { id: "vault.get-left-out", label: /^Get the left out too/, in: V, text: "Gets also what is left out here. It stays left out: newer versions come only when you get them again.", topic: "vault-left-out" },
  { id: "vault.get-everything", label: [/^Get everything in .+/, /^Get all \d/], in: V, text: "Gets every file here that is newer in the vault or not on this computer. Left out files stay out unless you ask for them too.", topic: "vault-get" },
  { id: "vault.leave-out", label: "Leave out on this computer", in: V, text: "Stops Helios getting this folder by itself on this computer. What is here stays. A tick means it is left out; dimmed when it is left out for everyone or by a folder above it.", topic: "vault-left-out" },
  { id: "vault.new-folder", label: ["New folder in it...", "New folder..."], in: V, text: "Makes a new folder, for everyone. A line asks for its name.", topic: "vault" },
  { id: "vault.look-again", label: "Look again", in: V, text: "Asks the vault again and looks at the folder on this computer again. Nothing is sent.", topic: "vault" },
  // a file only on this computer
  { id: "vault.add", label: ["Add to the vault", "Add to the vault..."], in: V, text: "Adds the file to the vault as Only here: nobody else has it until you check it in. A very big file asks first.", topic: "vault-add" },
  { id: "vault.putback", label: ["Put back", /^Put \d[\d,]* back$/, /^Put \d[\d,]* (files?|folders?) back$/], in: V, text: "Brings it back from Deleted, with its history, not checked out. Whoever deleted it, or a role that manages the vault, can.", topic: "vault-deleted" },
  { id: "vault.show-deleted", label: "Show in Deleted", in: V, text: "Opens Deleted on this file.", topic: "vault-deleted" },
  // the title menu
  { id: "vault.new-vault", label: "New vault...", in: V, text: "Makes a new vault. A line asks for its name." },
  { id: "vault.about", label: /^About ([A-Z0-9][^]*|this vault)$/, in: V, text: "Numbers about this vault: its files, mass, storage and check-ins." },
  { id: "vault.recent", label: "Changed lately", in: V, text: "Lists the files checked in lately, by day." },
  { id: "vault.everyone", label: ["Checked out, everyone", "All check-outs"], in: V, text: "Lists every check out in the vault, by person.", topic: "vault-locked" },
  { id: "vault.deleted", label: "Deleted", in: V, text: "Opens Deleted: what was deleted, with its history, to put back.", topic: "vault-deleted" },
  { id: "vault.settings", label: "Vault settings", in: V, text: "The Helios folder on this computer, auto sync, what is left out, and the SolidWorks add-in.", topic: "vault-left-out" },
  { id: "vault.whatmatters", label: "What matters", in: V, text: "The order a list has when nobody chose one: assemblies, then parts, then drawings, then other files." },
  { id: "vault.subfolders", label: "Subfolders too", in: V, text: "Lists the files of every folder inside this one too. A tick means it is on." },
  // who has what
  { id: "vault.show-folder", label: ["Show in its folder", /^Open .+ here$/], in: V, text: "Opens the file where it is in the vault." },
  { id: "vault.only-who", label: ["Only yours", /^Only what .+ has$/], in: V, text: "Lists only this person's check outs." },
  // more
  { id: "vault.group-sort", label: "Group and sort", in: V, text: "How the list is grouped and in which order. Kept per place." },
];

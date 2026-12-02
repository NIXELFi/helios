import type { MarkHelp } from "../model";

/** The marks beside files, tasks and folders. Each is a different shape, so it reads in grey too. */
export const MARKS: readonly MarkHelp[] = [
  { name: "gold", title: "You have it", text: "Checked out by you. Others can read it, and nobody else can check it in.", topic: "vault-checkout" },
  { name: "pencil", title: "Edited", text: "Saved here, not checked in yet. Nobody else has your change.", topic: "vault-checkin" },
  { name: "unsaved", title: "Unsaved", text: "Open in SolidWorks with changes, or Helios cannot tell. Save it there before you check it in.", topic: "vault-checkin" },
  { name: "newer", title: "Newer in the vault", text: "Someone checked in after your copy. Get brings the new one.", topic: "vault-get" },
  { name: "cloud", title: "Not here", text: "In the vault, not on this computer. Get brings it.", topic: "vault-get" },
  { name: "leftout", title: "Not synced", text: "Left out of downloads, for everyone or only on this computer. Helios does not get it by itself. Right-click it and choose Get to have it anyway.", topic: "vault-left-out" },
  { name: "draft", title: "Only here", text: "Added on this computer and never checked in. Nobody else has it until you check it in.", topic: "vault-add" },
  { name: "loose", title: "Not checked out", text: "You edited it without checking it out. Someone else can check it out meanwhile. Check it out to keep your edit.", topic: "vault-checkout" },
  { name: "fork", title: "Two versions", text: "You and someone else both changed it. Nothing is thrown away by itself.", topic: "vault-two" },
  { name: "nostore", title: "Not stored", text: "The vault does not keep it: solver output, or a file too big to be added by itself.", topic: "vault-add" },
  { name: "ask", title: "Asking", text: "Helios is waiting for the server, or moving the file. It goes away by itself.", topic: "offline" },
  { name: "check", title: "Up to date, or done", text: "In Vault, this computer has the newest version. On a task, it is done.", topic: "vault-get" },
  { name: "blocked", title: "Others have it, or it stopped", text: "In Vault, files someone else has checked out. On a run, it failed. The words beside it say which.", topic: "vault-locked" },
  { name: "late", title: "Late, or worth a look", text: "Something needs a look: a failed job, a warning. The words beside it say what." },
];

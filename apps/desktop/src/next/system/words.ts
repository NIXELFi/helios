import type { UpdaterState } from "../../lib/use-updater";
import { dateText, dayDiff, sizeText } from "../kit";

/** What the updater is doing, as a fact. */
export function updateLine(u: UpdaterState, current: string): string {
  switch (u.kind) {
    case "checking": return "Looking for a newer Helios.";
    case "up_to_date": return `Helios ${u.current || current} is the newest.`;
    case "available": return `Helios ${u.update.version} is ready. You have ${u.update.currentVersion}.`;
    case "downloading": return u.waiting ? `Helios ${u.update.version} is ready. It restarts when nothing is in the way.` : `Getting Helios ${u.update.version}${u.total ? `, ${sizeText(u.downloaded)} of ${sizeText(u.total)}` : ""}.`;
    case "installing": return `Installing Helios ${u.update.version}. It opens again by itself.`;
    case "installed": return `Helios ${u.version} is installed. Quit and open Helios to use it.`;
    case "offline": return "The update server does not answer.";
  }
}

/** How a release date of the updater reads. It is not a date `new Date` parses everywhere. */
export function releaseDay(raw: string | null): Date | null {
  const m = raw ? /^(\d{4})-(\d{2})-(\d{2})/.exec(raw) : null;
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

/** Sign-in trouble in words that say what to do. The server's own words otherwise. */
export function authWords(text: string): { text: string; detail?: string; away?: boolean } {
  if (/failed to fetch|networkerror|load failed|fetch failed|network request failed|retryable/i.test(text)) return { text: "The Helios server does not answer. What you typed is kept.", detail: text, away: true };
  if (/invalid login credentials/i.test(text)) return { text: "That email and password do not match." };
  if (/email not confirmed/i.test(text)) return { text: "Confirm your email first. The link is in your inbox." };
  if (/already registered|already been registered/i.test(text)) return { text: "That email has an account. Sign in, or use Forgot password." };
  if (/token has expired|otp.*expired|invalid.*(otp|token)|(otp|token).*invalid/i.test(text)) return { text: "That code is wrong or has ended. Send a new one." };
  if (/invalid api key|no api key/i.test(text)) return { text: "The server refused the public key. Check the server address and key.", detail: text };
  if (/different from the old password/i.test(text)) return { text: "That is the password you have now. Choose another." };
  return { text };
}

/** Classic words for a field, said the new way. */
export function fieldWords(text: string): string {
  const only = /^Sign-up is restricted to (.+) accounts\.$/.exec(text);
  if (only) return `This team takes ${only[1]}. Use that email.`;
  switch (text) {
    case "Supabase URL is required.": return "Type the server address.";
    case "Anon key is required.": return "Paste the public key.";
    case "Supabase URL is not a valid URL.":
    case "Supabase URL must start with https:// or http://.": return "A server address starts with https://.";
    case "Enter a valid email address.": return "That is not an email address.";
    case "Enter your email.": return "Type the email you sign in with.";
    case "Display name is required.": return "Type your name, so people find you.";
    case "Select your subteam.": return "Pick the one you work with most. A lead can add others.";
    case "Enter the numeric code from your email.": return "The code in the email is all digits.";
    case "Passwords don't match.": return "The two passwords are not the same.";
    case "Password must be at least 12 characters.": return "Twelve characters or more.";
    case "Not connected.": return "Helios is not connected to a server.";
    default: return authWords(text).text;
  }
}

/** What each status of a report means to the one who sent it. */
export const STATUS_WORDS = { new: "Sent", triaged: "Looked at", fixed: "Fixed" } as const;
export const SEVERITY_WORDS: Record<string, string> = {
  blocker: "Stops me",
  annoying: "Slows me down",
  minor: "Small",
  important: "Important",
  "nice-to-have": "Nice to have",
};
export const severityWord = (s: string): string => SEVERITY_WORDS[s] ?? s;

/** Long dashes from older text read as a comma. */
export const plainDashes = (s: string): string => s.replace(/\s*[\u2013\u2014]\s*/g, ", ");
/** The manual's keys as words, and no long dashes. Code stays as it is. */
export const plainManual = (md: string): string =>
  md
    .split(/(```[\s\S]*?```)/)
    .map((part) => (part.startsWith("```") ? part : plainDashes(part).replace(/\u2318\s?/g, "Cmd ").replace(/\u21E7\s?/g, "Shift ").replace(/\u2325\s?/g, "Option ").replace(/\u2303\s?/g, "Control ").replace(/ \u2192 /g, ", then ").replace(/\u00B7/g, ",").replace(/ ,/g, ",")))
    .join("");
/** Plain words out of a release's Markdown notes, one line each. */
export function noteLines(md: string | null): { head: boolean; text: string }[] {
  return plainDashes(md ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^(-{3,}|\*{3,})$/.test(l))
    .map((l) => ({ head: /^#{1,6}\s/.test(l) || /^\*\*[^*]+\*\*:?$/.test(l), text: l.replace(/^#{1,6}\s+/, "").replace(/^[-*+]\s+/, "").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") }));
}

/** A day with no hour: `Today`, `Friday`, `Nov 21`. */
export const dayText = (d: Date, now: Date = new Date()): string => (dayDiff(d, now) === 0 ? "Today" : dateText(d, { now }));

/**
 * Machines write errors for machines. One plain sentence for the ones that are
 * known; null when the text is somebody's own words (the server's refusals are)
 * and can be printed as it is. The raw text belongs behind Copy details.
 */
const KNOWN: readonly [RegExp, string][] = [
  [/jwt (has )?expired|invalid jwt|PGRST30[123]/i, "Your sign in ran out."],
  [/failed to fetch|networkerror|\bload failed|fetch failed|network request failed|connection refused|error sending request|err_internet/i, "No answer from the server."],
  [/statement timeout|lock timeout|\b57014\b|gateway time-?out|\b504\b|timed out|timeout/i, "The server took too long."],
  [/\b429\b|too many requests/i, "The server is busy. Wait a moment."],
  [/row-level security|permission denied for|\b42501\b/i, "Your role does not allow this."],
  [/duplicate key|\b23505\b/i, "It is there already."],
  [/violates (foreign key|check|not-null)|\b2350[0-9]\b|\b2351\d\b/i, "The server did not accept it."],
  [/schema cache|does not exist\b.*(function|column|relation)|(function|column|relation) .*does not exist|PGRST\d+/i, "This server is older than this Helios."],
  [/no such file|os error 2\b|os error 3\b|cannot find the (file|path)/i, "Its file is not on this computer."],
  [/permission denied|access is denied|os error (5|13|32)\b|being used by another process/i, "This computer did not allow it. Is it open in another program?"],
  [/no space left|os error (28|112)\b|not enough space/i, "This computer's disk is full."],
  [/\b(50[0-3])\b|internal server error|bad gateway|service unavailable|too many clients|remaining connection slots|connection (reset|terminated|closed)/i, "The server had a problem."],
];

/** The plain sentence, or null when it is not a machine's text we know. */
export function plainError(raw: string | null | undefined): string | null {
  const t = (raw ?? "").trim();
  if (!t) return null;
  return KNOWN.find(([re]) => re.test(t))?.[1] ?? null;
}

const MACHINE = /^[A-Za-z]*(Error|Exception):|[{}\[\]<>]|\bat \S+:\d+|::|\bundefined\b|\bnull\b|\bsql\b|^[a-z_]+\.[a-z_]+:/;

/** What may be printed: the plain sentence, or the text itself when it reads as one. Null: only Copy details. */
export function errorText(raw: string | null | undefined): string | null {
  const plain = plainError(raw);
  if (plain) return plain;
  const t = (raw ?? "").replace(/\s*[\u2013\u2014]\s*/g, ", ").trim();
  return !t || t.length > 200 || MACHINE.test(t) ? null : t;
}

/** Nothing answered: what was sent may or may not have arrived. */
export const isUnreached = (raw: string | null | undefined): boolean => plainError(raw) === "No answer from the server.";

// Normalize a user-entered URL: add an https:// scheme if missing, and accept
// only http/https (the DB CHECK and the Rust opener enforce the same). Returns
// null when the value can't be made into a valid http(s) URL.
export function normalizeUrl(raw: string): string | null {
  const t = raw.trim();
  if (!t) return null;
  const withScheme = /^https?:\/\//i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.toString();
  } catch {
    return null;
  }
}

// A compact display string for a bare URL (host + path, no scheme/query).
export function linkDisplay(url: string): string {
  try {
    const u = new URL(url);
    const path = u.pathname === "/" ? "" : u.pathname;
    return `${u.host}${path}`;
  } catch {
    return url;
  }
}

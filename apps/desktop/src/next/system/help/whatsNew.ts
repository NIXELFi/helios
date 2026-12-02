/**
 * What changed, from CHANGELOG.md: the same words the release notes and the
 * team's channel get. Pure: the build reads the file with it.
 */
export interface Release {
  version: string;
  date: string | null;
  groups: { title: string; items: string[] }[];
}

/** Bold, code and links of the markdown, as plain words. */
const plain = (s: string): string =>
  s.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\s+/g, " ").trim();

/** Released versions, newest first. Unreleased is left out: it is not in anybody's hands. */
export function parseChangelog(md: string, most = 4): Release[] {
  const out: Release[] = [];
  let cur: Release | null = null;
  let group: Release["groups"][number] | null = null;
  let item: string[] | null = null;
  const end = () => {
    if (item && group) group.items.push(plain(item.join(" ")));
    item = null;
  };
  for (const raw of md.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/)) {
    const line = raw.trimEnd();
    const v = /^## \[([^\]]+)\](?:\s*-\s*(\S+))?/.exec(line);
    if (v) {
      end();
      if (out.length >= most) break;
      cur = /unreleased/i.test(v[1]!) ? null : { version: v[1]!, date: v[2] ?? null, groups: [] };
      if (cur) out.push(cur);
      group = null;
      continue;
    }
    if (!cur) continue;
    const g = /^### (.+)/.exec(line);
    if (g) {
      end();
      group = { title: g[1]!.trim(), items: [] };
      cur.groups.push(group);
      continue;
    }
    const b = /^[-*] (.+)/.exec(line);
    if (b && group) {
      end();
      item = [b[1]!];
      continue;
    }
    if (item && /^\s+\S/.test(raw)) item.push(raw.trim());
    else if (!line.trim()) end();
  }
  end();
  return out.filter((r) => r.groups.some((g) => g.items.length));
}

/** Parsed when the app is built (vite-plugins/whatsNew.ts): only the last few versions ship. */
export async function loadReleases(): Promise<Release[]> {
  return (await import("virtual:whats-new")).default;
}

import { useMemo } from "react";
import { Command, DataList, Face, PartPicture, Strip, TickLine, TimeStrip, dateText, openContextMenu, plural, sizeText, NO_SELECTION, coldSelection, type Column, type MenuItem, type TimeItem } from "../kit";
import type { VaultFile, Version } from "../../modules/vault/data/types";
import { useBrowser } from "./ctx";
import { getVersionWhy, putBackWhy } from "./guards";
import { usePictureDiff } from "./pictureDiff";
import { useAnyPicture } from "./usePictured";
import { hasEdits, noteText, type FileState } from "./state";
import { useSavedAt } from "./useSavedAt";

/** `here` is the working copy when it is not any version. */
export const HERE = "here";

const line = (v: Version): string | null => {
  const n = noteText(v.comment);
  return n.restored !== null ? `v${n.restored} put back${n.text ? `, ${n.text}` : ""}` : n.text;
};

/**
 * One version. Where the picture differs from the one before, the place is
 * marked and tinted under the pointer. The note is under it, once.
 */
function VersionPicture({ path, sha, name, prev }: { path: string | null; sha: string; name: string; prev: { path: string | null; sha: string } | null }) {
  const d = usePictureDiff(prev, { path, sha }, name, "thumb");
  return (
    <span className="nx-vault-ver">
      <PartPicture remote path={path} sha={sha} name={name} />
      {d?.same && <span className="nx-vault-versame nx-s12">No visible change</span>}
      {d && !d.same && d.share >= 0.4 && <span className="nx-vault-versame nx-s12">Most of it changed</span>}
      {d && !d.same && d.share < 0.4 && (
        <span className="nx-vault-verframe" aria-hidden>
          <img src={d.b} alt="" draggable={false} />
          <img src={d.mask} alt="" draggable={false} />
        </span>
      )}
    </span>
  );
}

export function VersionStrip({ file, st, versions, error, onRetry, mode }: { file: VaultFile; st: FileState; versions: Version[] | null; error: string | null; onRetry: () => void; mode: "pictures" | "ticks" | "notes" }) {
  const b = useBrowser();
  const { v } = b;
  const mine = hasEdits(st) || (st.draft && st.local && file.latest && st.local.sha256.toLowerCase() !== file.latest.sha256.toLowerCase());
  const draftAt = useSavedAt(st.draft ? (st.local?.absolutePath ?? null) : null, st.local?.sha256);
  const items = useMemo<TimeItem[]>(() => {
    // Nothing of a draft is a version yet: one tile, and no number on it.
    if (st.draft) {
      const x = versions?.[versions.length - 1];
      if (!st.local && !x) return [];
      const at = draftAt ?? (x ? x.created_at : null);
      const when = at ? dateText(at, { column: true }) : "";
      return [{
        id: x?.id ?? HERE, label: "Only here", date: "", person: v.nameOf(v.me), note: when ? `Saved ${when}` : "Not checked in yet", tag: null,
        describe: `Private to you${when ? `, saved ${when}` : ""}, not checked in yet`,
        picture: <PartPicture remote path={st.local?.absolutePath ?? null} sha={st.local?.sha256 ?? x?.sha256 ?? null} name={file.name} dashed />,
      }];
    }
    const out: TimeItem[] = (versions ?? []).map((x, i) => {
      const who = x.author_id ? v.nameOf(x.author_id) : null;
      const note = line(x);
      const local = st.local && st.local.sha256.toLowerCase() === x.sha256.toLowerCase() ? st.local.absolutePath : null;
      return {
        id: x.id, label: `v${x.version_num}`, date: dateText(x.created_at, { column: true }), person: who, note, tag: x.revision !== null ? `Rev ${x.revision}` : null,
        describe: [`Version ${x.version_num}`, dateText(x.created_at), who, note ? `note ${note}` : "no note", x.revision !== null ? `revision ${x.revision}` : null].filter(Boolean).join(", "),
        // Never the newest picture as an old version: an old one is drawn only if this computer has seen its bytes.
        picture: <VersionPicture path={local} sha={x.sha256} name={file.name} prev={i > 0 ? { path: st.local && st.local.sha256.toLowerCase() === versions![i - 1]!.sha256.toLowerCase() ? st.local.absolutePath : null, sha: versions![i - 1]!.sha256 } : null} />,
      };
    });
    if (mine && st.local) {
      out.push({
        id: HERE, label: "Yours", date: "edited", person: v.nameOf(v.me), note: st.baseNum !== null ? `from v${st.baseNum}` : "not in the vault", tag: null,
        describe: `Your copy on this computer${st.baseNum !== null ? `, edited from version ${st.baseNum}` : ""}, not in the vault`,
        picture: <PartPicture remote path={st.local.absolutePath} sha={st.local.sha256} name={file.name} dashed />,
      });
    }
    return out;
  }, [versions, st, file, v, mine, draftAt]);

  const value = st.draft ? (items[0]?.id ?? null) : (b.scrub ?? (mine ? HERE : file.latest_version_id));
  const pickId = (id: string) => b.setScrub(st.draft || id === HERE || (id === file.latest_version_id && !mine) ? null : id);
  const byId = new Map((versions ?? []).map((x) => [x.id, x]));
  const prev = (id: string | null): Version | null => {
    const i = (versions ?? []).findIndex((x) => x.id === id);
    return i > 0 ? versions![i - 1]! : null;
  };
  const at = value === HERE ? null : value;
  const before = st.draft ? null : value === HERE ? (byId.get(file.latest_version_id ?? "") ?? null) : prev(at);
  const compare = before ? { a: value!, b: before.id, text: value === HERE ? `Compare yours with v${before.version_num}` : `Compare v${before.version_num} with v${byId.get(at ?? "")?.version_num ?? ""}` } : null;

  const itemsOf = (id: string): MenuItem[] => {
    const x = byId.get(id);
    if (!x || st.draft) return [];
    const p = prev(id);
    const older = x.id !== file.latest_version_id;
    return [
      { label: `Get v${x.version_num}...`, why: st.local?.sha256.toLowerCase() === x.sha256.toLowerCase() ? "It is the one on this computer" : getVersionWhy(v, st, older), run: () => { b.setScrub(null); b.openLine({ kind: "getversion", fileId: file.id, version: older ? x : null }); } },
      { label: "Save a copy...", why: v.offlineSince ? "Needs the server" : null, run: () => void v.verbs.openCopy(file, x).then((r) => r.text && b.say(r.ok ? r.text : { text: r.text, tone: "error" })) },
      x.id !== file.latest_version_id ? { label: `Put v${x.version_num} back...`, why: putBackWhy(v, st, file), run: () => { b.setScrub(x.id); b.openLine({ kind: "putback", fileId: file.id, version: x }); } } : null,
      p ? { label: `Compare with v${p.version_num}`, run: () => b.openViewer({ kind: "compare", a: x.id, b: p.id }) } : null,
      "-",
      { label: "Copy note", why: line(x) ? null : "It has no note", run: () => void navigator.clipboard?.writeText(line(x) ?? "") },
      { label: "Copy SHA", run: () => void navigator.clipboard?.writeText(x.sha256) },
    ];
  };
  const menu = (id: string, e: React.MouseEvent) => {
    const list = itemsOf(id);
    if (list.length) openContextMenu(e, list);
  };

  if (!versions && v.offlineSince) return <Strip label="Versions" className="nx-vault-stripline"><p className="nx-q">Versions need the server.</p></Strip>;
  if (error && !versions) {
    return <Strip label="Versions" title="Versions" className="nx-vault-strip"><p className="nx-q nx-vault-stripmsg">Could not read the versions. <Command onClick={onRetry}>Try again</Command></p></Strip>;
  }
  if (!versions) return mode === "ticks" ? <div className="nx-ticks" aria-busy="true" /> : <Strip label="Versions" title="Versions" className="nx-vault-strip"><p className="nx-q nx-vault-stripmsg" aria-busy="true" /></Strip>;

  // Space on a version is the picture of that version, large. Again: back.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== " " || e.metaKey || e.ctrlKey || e.altKey) return;
    const id = (e.target as Element).closest<HTMLElement>("[data-key]")?.dataset.key;
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    if (b.viewer) return b.openViewer(null);
    pickId(id);
    b.openViewer({ kind: "part" }, (e.target as Element).closest("[data-key]")?.querySelector(".nx-timepic"));
  };
  if (mode === "ticks") {
    return (
      <div className="nx-vault-ticks" data-t="file-history" onKeyDown={onKeyDown}>
        <TickLine items={items} value={value} onChange={pickId} label={`Versions of ${file.name}`} menu={menu} />
        <span className="nx-vault-tickcmd">
          {compare && <Command onClick={() => b.openViewer({ kind: "compare", a: compare.a, b: compare.b })}>Compare</Command>}
          {!st.draft && <Command onClick={() => b.setNotes(true)}>All notes</Command>}
        </span>
      </div>
    );
  }
  if (mode === "notes" && !st.draft) {
    const rows = [...versions].reverse();
    const columns: Column<Version>[] = [
      { id: "pic", head: "", width: 28, cell: (x) => <span className="nx-vault-mini"><PartPicture remote path={st.local && st.local.sha256.toLowerCase() === x.sha256.toLowerCase() ? st.local.absolutePath : null} sha={x.sha256} name={file.name} mini /></span> },
      { id: "v", head: "", width: 44, cell: (x) => <span className="nx-b6 nx-num">v{x.version_num}</span> },
      { id: "rev", head: "", width: 52, hideBelow: 700, cell: (x) => (x.revision !== null ? <span className="nx-b5">Rev {x.revision}</span> : null) },
      { id: "note", head: "", width: "flex", min: 120, cell: (x) => (line(x) ? <span className="nx-cut" data-tip={(line(x) ?? "").length > 70 ? line(x)! : undefined}>{line(x)}</span> : <span className="nx-q">No note</span>) },
      { id: "size", head: "", width: 72, align: "end", hideBelow: 820, cell: (x) => <span className="nx-q nx-num">{sizeText(x.size_bytes)}</span> },
      { id: "who", head: "", width: 150, winWidth: 164, hideBelow: 560, cell: (x) => (x.author_id ? <span className="nx-mkt"><Face name={v.nameOf(x.author_id)} size={18} /><span className="nx-cut">{v.nameOf(x.author_id)}</span></span> : null) },
      { id: "at", head: "", width: 84, winWidth: 94, align: "end", cell: (x) => <span className="nx-q">{dateText(x.created_at, { column: true })}</span> },
    ];
    return (
      <section className="nx-strip nx-vault-notes" aria-label="Versions" data-t="file-history">
        <div className="nx-striphead">
          <span className="nx-b6">Versions</span><span className="nx-q">{versions.length}</span>
          <span className="nx-gcmd">
            {compare && <Command onClick={() => b.openViewer({ kind: "compare", a: compare.a, b: compare.b })}>{compare.text}</Command>}
            <Command onClick={() => b.setNotes(false)}>Pictures</Command>
          </span>
        </div>
        <DataList<Version> help="vault.version"
          label={`Versions of ${file.name}`}
          head={false}
          groups={[{ id: "v", items: rows }]}
          columns={columns}
          getId={(x) => x.id}
          getLabel={(x) => `v${x.version_num}`}
          describe={(x) => [dateText(x.created_at), x.author_id ? v.nameOf(x.author_id) : null, line(x) ?? "no note"].filter(Boolean).join(", ")}
          selection={value && value !== HERE ? { ...coldSelection(value), hand: true } : NO_SELECTION}
          onSelect={(s) => s.lead && pickId(s.lead)}
          multi={false}
          menu={(x) => itemsOf(x.id)}
        />
      </section>
    );
  }
  return (
    <div className="nx-vault-stripbox" data-t="file-history" onKeyDown={onKeyDown}>
      <TimeStrip
        items={items}
        value={value}
        onChange={pickId}
        label={`Versions of ${file.name}`}
        title={st.draft ? "Draft" : "Versions"}
        noCount={st.draft}
        menu={menu}
        command={
          <>
            {compare && <Command onClick={() => b.openViewer({ kind: "compare", a: compare.a, b: compare.b })}>{compare.text}</Command>}
            {!st.draft && <Command onClick={() => b.setNotes(true)}>All notes</Command>}
          </>
        }
      />
    </div>
  );
}

/** Nothing or several selected: the days things were last checked in here. */
export function DayStrip({ files }: { files: readonly VaultFile[] }) {
  const b = useBrowser();
  const days = useMemo(() => {
    const since = Date.now() - 14 * 86_400_000;
    const m = new Map<string, { iso: string; files: VaultFile[] }>();
    for (const f of files) {
      const at = f.latest?.created_at;
      if (!at || Date.parse(at) < since || b.v.states.get(f.id)?.draft) continue;
      const d = new Date(at).toDateString();
      const cur = m.get(d);
      if (cur) cur.files.push(f);
      else m.set(d, { iso: at, files: [f] });
    }
    return [...m.values()].sort((x, y) => (x.iso < y.iso ? -1 : 1));
  }, [files, b.v.states]);
  const n = days.reduce((x, d) => x + d.files.length, 0);
  const firsts = days.map((d) => d.files.reduce((x, f) => ((f.latest?.created_at ?? "") > (x.latest?.created_at ?? "") ? f : x)));
  const any = useAnyPicture(b.v, firsts);
  const hint = <span className="nx-q nx-vault-striphint">{n ? `${plural(n, "file")} in 14 days` : "Nothing changed in 14 days"}</span>;
  // No picture of any of them here: a row of file icons would say nothing.
  if (any === false) {
    return (
      <Strip label="Changed by day" className="nx-vault-daywords" currentKey={days.length ? days[days.length - 1]!.iso : null}>
        <div className="nx-vault-daywordrow">
          {days.map((d, i) => {
            const f = firsts[i]!;
            const day = new Date(d.iso).toDateString() === new Date().toDateString() ? "Today" : dateText(d.iso, { column: true });
            return (
              <button key={d.iso} data-key={d.iso} type="button" className="nx-vault-dayword" onClick={() => b.openFile(f.id)} data-tip={d.files.slice(0, 4).map((x) => x.name).join(", ")}>
                <span><span className="nx-b6">{day}</span> <span className="nx-q">{d.files.length}</span></span>
                <span className="nx-s12 nx-q nx-cut">{noteText(f.latest?.comment).text ?? f.name}</span>
              </button>
            );
          })}
        </div>
      </Strip>
    );
  }
  return (
    <Strip label="Changed by day" title="Changed by day" className="nx-vault-strip" count={undefined} currentKey={days.length ? days[days.length - 1]!.iso : null} command={hint}>
      <div className="nx-time">
        {days.map((d, i) => {
          const first = firsts[i]!;
          const s = b.v.states.get(first.id);
          const day = new Date(d.iso).toDateString() === new Date().toDateString() ? "Today" : dateText(d.iso, { column: true });
          return (
            <button key={d.iso} data-key={d.iso} data-tile type="button" className="nx-timeitem nx-vault-dayitem" onClick={() => b.openFile(first.id)} data-tip={d.files.slice(0, 4).map((f) => f.name).join(", ")}>
              <span className="nx-timepic nx-block" data-tilepic><PartPicture remote path={s?.local?.absolutePath ?? null} sha={s?.local?.sha256 ?? first.latest?.sha256 ?? null} name={first.name} /></span>
              <span className="nx-timecap"><span className="nx-b6">{day}</span><span className="nx-q">{d.files.length}</span></span>
              <span className="nx-timenote nx-s12"><span className="nx-cut">{first.name}</span></span>
            </button>
          );
        })}
      </div>
    </Strip>
  );
}

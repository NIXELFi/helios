import { useEffect, useMemo, useRef, useState } from "react";
import { IconBolt, IconDots, IconEngine, IconSearch } from "@tabler/icons-react";
import { useSupabaseClient } from "@helios/auth";
import { rankChoices, readAssemblies, readParts, type Car, type CarJob, type CarPicture, type Choice, type Choices } from "../../lib/car-pictures";
import { useCarHealing, useCarPictures } from "../../lib/useCarPictures";
import {
  Button, Command, DataList, Empty, ErrorBlock, Icon, LoadingRows, Mark, NO_SELECTION, Popup, Sheet, TextField, ToolButton,
  buttonOrder, cx, fileKind, handSelection, only, openContextMenu, openMenu, plural, sizeText, useIsDark, useNeedsLight, type Column, type DataListHandle, type MenuItem,
} from "../kit";
import { useModuleLive } from "../shell";
import type { Project } from "../../modules/org/data/useOrgData";
import { useAdmin } from "./data";
import { PROGRAM, say, type AdminPerson } from "./model";
import { putFieldsBack } from "./undo";
import carDark from "../art/car-dark.webp";
import carLight from "../art/car-light.webp";
import frameDark from "../system/art/team-CHA-dark.webp";
import frameLight from "../system/art/team-CHA-light.webp";

const ART = {
  ic: { light: carLight, dark: carDark },
  ev: { light: frameLight, dark: frameDark },
} as const;

/** The cars as the thing above; what kind each is, and which file it is, can be set here. */
export function Cars({ teams, whyNot }: { teams: ReadonlyMap<string, AdminPerson[]>; whyNot: string | null }) {
  const a = useAdmin();
  const live = useModuleLive();
  const manages = a.can("org.manage_structure");
  // Read again with the cars themselves.
  const q = useCarPictures(live, a.projects);
  useCarHealing(live && !a.capsLoading, manages);
  const [busy, setBusy] = useState<string | null>(null);
  const [choosing, setChoosing] = useState<Project | null>(null);
  if (!a.projectsQ.loaded || a.projects.length === 0) return null;
  const knows = a.mapQ.loaded;
  const set = async (pr: Project, program: "ic" | "ev" | null) => {
    setBusy(pr.id);
    const before = pr.program;
    const r = await a.mut.setProjectProgram(pr.id, program);
    setBusy(null);
    if (!r.ok) return a.note.show({ text: `Not changed. ${say(r.error)}`, tone: "error" });
    a.projectsQ.refetch();
    a.sayUndo(`${pr.name} is ${program ? `the ${PROGRAM[program]}` : "not given a kind"}.`, () => putFieldsBack<{ program: "ic" | "ev" | null }>(() => a.fresh.project(pr.id) as Promise<Record<string, unknown> | null>, { program }, { program: before }, async () => {
      const u = await a.mut.setProjectProgram(pr.id, before);
      return u.ok ? null : say(u.error);
    }));
  };
  /** Points the car at a file, or back at the drawing. The picture comes after. */
  const point = async (pr: Project, fileId: string | null, name: string | null): Promise<string | null> => {
    const was = q.book.get().cars.get(pr.id);
    const had = q.book.get().pictures.get(pr.id);
    const before = was?.fileId ?? null;
    if (before === fileId && fileId) {
      void q.book.fetch(pr.id, q.root);
      return null;
    }
    const no = await q.book.point(pr.id, fileId);
    if (no) return say(no);
    if (fileId) void q.book.fetch(pr.id, q.root);
    a.sayUndo(fileId ? `${pr.name} is ${name}.` : `${pr.name} is drawn.`, () => putFieldsBack<{ file_id: string | null }>(() => q.book.look(pr.id), { file_id: fileId }, { file_id: before }, async () => {
      const u = await q.book.point(pr.id, before);
      if (u) return say(u);
      if (before) void q.book.putBack(pr.id, before, was?.pictureSha ?? null, had, q.root);
      return null;
    }, () => "file"));
    return null;
  };
  const menuOf = (pr: Project): MenuItem[] => {
    const car = q.cars.get(pr.id);
    const job = q.jobs.get(pr.id);
    return [
      { label: "Choose the file...", why: whyNot, run: () => setChoosing(pr) },
      { label: "Get the picture again", why: whyNot ?? (car?.fileId ? (job && !job.error ? "Already getting it." : null) : "No file is chosen."), run: () => void q.book.fetch(pr.id, q.root) },
      { label: "Use the drawing", checked: !car?.fileId, why: whyNot, run: () => { if (car?.fileId) void point(pr, null, null).then((no) => { if (no) a.note.show({ text: `Not changed. ${no}`, tone: "error" }); }); } },
    ];
  };
  const few = a.projects.length <= 3;
  return (
    <div className={cx("nx-stage nx-ad-cars", !few && "nx-ad-many nx-scroll")}>
      {a.projects.map((pr) => {
        const subs = a.subteams.filter((s) => a.mapKeys.has(`${pr.id}:${s.id}`));
        const ppl = new Set(subs.flatMap((s) => (teams.get(s.id) ?? []).map((x) => x.user_id))).size;
        const car = q.cars.get(pr.id);
        const picture = car?.fileId ? q.pictures.get(pr.id) : undefined;
        const menu = manages && q.supported ? () => menuOf(pr) : null;
        return (
          <figure key={pr.id} onContextMenu={menu ? (e) => openContextMenu(e, menu()) : undefined}>
            {q.settled && <CarPictureBox program={pr.program} picture={picture} tip={factOf(car, !!picture)} />}
            <figcaption>
              <h2 className="nx-h-obj nx-cut" data-tip={pr.name}>{pr.name}</h2>
              <span className="nx-ad-kind">
                {busy === pr.id ? <Mark name="ask" title="Saving" /> : (
                  <Popup small label={`${pr.name} is`} value={pr.program ?? "none"} why={whyNot}
                    options={[{ id: "ic", label: "Combustion", lead: <Icon as={IconEngine} /> }, { id: "ev", label: "Electric", lead: <Icon as={IconBolt} /> }, { id: "none", label: "No kind" }]}
                    onChange={(v) => void set(pr, v === "none" ? null : (v as "ic" | "ev"))} />
                )}
                {menu && <ToolButton icon={IconDots} label={`Picture of ${pr.name}`} tip="Picture" menu onClick={(e) => openMenu(e.currentTarget, menu(), { label: `Picture of ${pr.name}` })} />}
              </span>
              {knows && <span className="nx-q">{plural(subs.length, "subteam")}{a.people ? `\n${plural(ppl, "person", "people")}` : ""}</span>}
            </figcaption>
            <CarLine car={car} drawn={!picture} job={q.jobs.get(pr.id)} settled={q.settled} onRetry={manages && !whyNot ? () => void q.book.fetch(pr.id, q.root) : undefined} />
          </figure>
        );
      })}
      {choosing && <ChooseFile project={choosing} car={q.cars.get(choosing.id)} onClose={() => setChoosing(null)} onPick={(c) => point(choosing, c.id, c.name)} />}
    </div>
  );
}

/** Which file it is, for the tooltip. */
export function factOf(car: Car | undefined, pictured: boolean): string | undefined {
  if (!car?.fileId) return undefined;
  const f = car.file;
  if (!f) return "A file in a vault you cannot open";
  return [
    [f.name, f.vault, f.num ? `v${f.num}` : null].filter(Boolean).join(", "),
    f.deleted ? "It is in the Deleted list." : pictured && car.pictureSha && f.sha !== car.pictureSha ? "The picture is of an older version." : null,
  ].filter(Boolean).join("\n");
}

/** One box for a drawing and for a real picture: they stand on one line. */
function CarPictureBox({ program, picture, tip }: { program: Project["program"]; picture: CarPicture | undefined; tip: string | undefined }) {
  const dark = useIsDark();
  const probe = useMemo(() => (picture ? { ...picture, luma: 128 } : null), [picture]);
  const light = useNeedsLight(probe, dark);
  const art = program ? ART[program][dark ? "dark" : "light"] : null;
  return (
    <div className="nx-ad-carbox">
      {picture ? (
        <span className={cx("nx-ad-carpic", picture.kind === "plain" && "nx-ad-carplain", light && "nx-ad-carlight")} data-tip={tip} style={{ "--car": picture.width / picture.height, "--carw": `${Math.round(picture.width * 1.25)}px` } as React.CSSProperties}>
          <img src={picture.url} alt={tip ? `Picture of ${tip.split("\n")[0]}` : ""} draggable={false} decoding="async" />
        </span>
      ) : art ? <img className="nx-ad-carart" src={art} alt="" draggable={false} decoding="async" data-tip={tip} /> : null}
    </div>
  );
}

/** What is going on with the picture. Nothing when there is nothing to say. */
function CarLine({ car, drawn, job, settled, onRetry }: { car: Car | undefined; drawn: boolean; job: CarJob | undefined; settled: boolean; onRetry?: () => void }) {
  if (job?.error) return <div className="nx-ad-carline" role="alert"><span className="nx-cut nx-danger" data-tip={say(job.error)}>{drawn ? "No picture." : "Not a new picture."} {say(job.error)}</span>{onRetry && <Command onClick={onRetry}>Try again</Command>}</div>;
  if (job) {
    const words = job.phase === "looking" ? "Looking for the file" : job.phase === "saving" ? "Saving the picture" : `Downloading${job.done ? `, ${Math.round(job.done * 100)}%` : ""}`;
    return <div className="nx-ad-carline" role="status"><Mark name="ask" title="Working" /><span className="nx-q nx-cut">{words}</span>{job.phase !== "saving" && <Command onClick={job.cancel}>Cancel</Command>}</div>;
  }
  if (settled && car?.file && drawn && !car.pictureSha) return <div className="nx-ad-carline"><span className="nx-q nx-cut" data-tip="Whoever has the newest version on their computer brings the picture when they open Admin or Today, or at the next check-in.">Waiting for a computer that has this file</span></div>;
  return null;
}

/* ---------- choosing ---------- */

const COLUMNS: readonly Column<Choice>[] = [
  { id: "name", head: "Name", width: "flex", grow: 1.3, min: 160, cell: (c) => <><Icon as={fileKind(c.name).icon} /><span className="nx-cut" data-tip={c.name}>{c.name}</span></> },
  { id: "vault", head: "Vault", width: 96, cell: (c) => <span className="nx-cut">{c.vault}</span> },
  { id: "where", head: "Folder", width: "flex", grow: 1, min: 100, hideBelow: 480, cell: (c) => <span className="nx-q nx-cut" data-tip={c.where || undefined}>{c.where}</span> },
  { id: "size", head: "Size", width: 76, align: "end", cell: (c) => <span className="nx-q">{sizeText(c.size)}</span> },
];
const MOST = 200;

export function ChooseFile({ project, car, onPick, onClose }: { project: Project; car: Car | undefined; onPick: (c: Choice) => Promise<string | null>; onClose: () => void }) {
  const client = useSupabaseClient();
  const [words, setWords] = useState("");
  const [got, setGot] = useState<Choices | null>(null);
  const [parts, setParts] = useState<{ words: string; list: Choice[] }>({ words: "", list: [] });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [no, setNo] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [picked, setPicked] = useState<string | null>(car?.fileId ?? null);
  const list = useRef<DataListHandle>(null);
  useEffect(() => {
    let live = true;
    setError(null);
    readAssemblies(client).then((c) => live && setGot(c), (e) => live && setError(say(e)));
    return () => { live = false; };
  }, [client, tries]);
  // Parts are asked for once the typing rests.
  useEffect(() => {
    const w = words.trim();
    if (!got || w.length < 2) return setParts({ words: w, list: [] });
    let live = true;
    const t = setTimeout(() => void readParts(client, w, got).then((l) => live && setParts({ words: w, list: l }), () => {}), 250);
    return () => { live = false; clearTimeout(t); };
  }, [client, got, words]);
  const found = useMemo(() => rankChoices(got ? [...got.all, ...parts.list] : [], words), [got, parts, words]);
  const shown = useMemo(() => found.slice(0, MOST), [found]);
  const choice = shown.find((c) => c.id === picked) ?? null;
  const go = async (c: Choice | null) => {
    if (!c || saving) return;
    setSaving(true);
    setNo(null);
    const why = await onPick(c);
    setSaving(false);
    if (why) return setNo(why);
    onClose();
  };
  return (
    <Sheet title={`The file that is ${project.name}`} width={720} onClose={onClose} actions={
      <>
        <span className="nx-q nx-s12 nx-sp nx-ad-choosenote">{no ? <span className="nx-danger" role="alert">Not changed. {no}</span> : "Everyone sees its picture. It is read from the copy on this computer, or the file is downloaded once."}</span>
        {buttonOrder(
          <Button key="a" busy={saving} why={choice ? null : "Choose a file."} onClick={() => void go(choice)}>Use this file</Button>,
          <Button key="c" onClick={onClose}>Cancel</Button>,
        )}
      </>
    }>
      <div className="nx-ad-choose">
        <TextField data-autofocus icon={IconSearch} label="Search the vaults" placeholder="Search assemblies and parts in every vault" value={words} onChange={setWords}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); if (!choice && shown[0]) setPicked(shown[0].id); list.current?.focus(); }
            if (e.key === "Enter" && shown.length === 1) { e.preventDefault(); void go(shown[0]!); }
          }} />
        <div className="nx-ad-chooselist">
          {error ? <ErrorBlock detail={error} onRetry={() => setTries((n) => n + 1)}>The vaults did not load.</ErrorBlock>
            : !got ? <LoadingRows rows={9} label="Reading the vaults" />
            : (
              <DataList<Choice> ref={list} label="Files" groups={[{ id: "all", items: shown }]} columns={COLUMNS} getId={(c) => c.id} getLabel={(c) => c.name} describe={(c) => `${c.vault} ${c.where}`}
                selection={choice ? handSelection(choice.id) : NO_SELECTION} onSelect={(s) => setPicked(only(s))} onOpen={(c) => void go(c)}
                empty={<Empty>{words.trim() ? "No assembly or part is called that." : "There are no assemblies in your vaults."}</Empty>} />
            )}
        </div>
        {got && found.length > shown.length && <p className="nx-q nx-s12">The first {MOST} of {found.length.toLocaleString("en-US")}. Type more of the name.</p>}
      </div>
    </Sheet>
  );
}

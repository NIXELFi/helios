import { useMemo, useState, type ReactNode } from "react";
import { IconBox, IconFolder, IconLayoutGrid, IconList, IconSearch, IconShare2, IconTrash } from "@tabler/icons-react";
import * as K from "../kit";
import { ModuleIdContext, useModuleKeys } from "../shell/keys";

/** Development only (`?kit=1`): every component in every state, in the real scope. Invented data. */
export function Gallery() {
  const [tab, setTab] = useState<"parts" | "list" | "grid" | "states">((new URLSearchParams(location.search).get("kit") as "parts") || "parts");
  const [open, setOpen] = useState(true);
  if (!open) return null;
  return (
    <ModuleIdContext.Provider value="today">
      <div className="nx-scroll" style={{ position: "fixed", inset: "var(--nx-bar) 0 0 var(--nx-side-w)", background: "var(--nx-content)", zIndex: 30, display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", gap: 12, padding: "12px 16px", alignItems: "center", flex: "none" }}>
          <K.Segmented label="Gallery" value={tab} onChange={setTab} items={[{ id: "parts", label: "Parts" }, { id: "list", label: "List" }, { id: "grid", label: "Gallery" }, { id: "states", label: "States" }]} />
          <K.Button small onClick={() => setOpen(false)}>Close</K.Button>
        </div>
        {tab === "parts" && <Parts />}
        {tab === "list" && <ListDemo />}
        {tab === "grid" && <GridDemo />}
        {tab === "states" && <States />}
      </div>
    </ModuleIdContext.Provider>
  );
}

function Box({ title, children, w }: { title: string; children: ReactNode; w?: number }) {
  return (
    <section style={{ breakInside: "avoid", marginBottom: 24, width: w }}>
      <h3 className="nx-q nx-s12" style={{ marginBottom: 8 }}>{title}</h3>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" }}>{children}</div>
    </section>
  );
}

function Parts() {
  const [seg, setSeg] = useState<"list" | "grid" | "tree">("list");
  const [txt, setTxt] = useState("");
  const [num, setNum] = useState<number | null>(2.5);
  const [date, setDate] = useState<string | null>("2026-12-08");
  const [pop, setPop] = useState<"a" | "b" | null>("a");
  const [on, setOn] = useState(true);
  const [tok, setTok] = useState(["Maya Okafor"]);
  const [dlg, setDlg] = useState<null | "confirm" | "sheet">(null);
  const [reach, setReach] = useState(false);
  const [busy, setBusy] = useState(false);
  const [radio, setRadio] = useState<"auto" | "ask">("auto");
  const note = K.useNote();
  const [ver, setVer] = useState("v14");
  const people = ["Maya Okafor", "Hana Ishikawa", "Wren Adeyemi", "Theo Lindqvist", "Luca Ferrante", "Diego Salcedo", "Jonas Abara", "Alexandria Vandermeer-Constantinopoulos"];
  const marks: K.MarkName[] = ["cloud", "newer", "loose", "gold", "pencil", "unsaved", "fork", "draft", "nostore", "ask", "check", "blocked", "late"];
  const versions: K.TimeItem[] = [
    { id: "v1", label: "v1", date: "Sep 16", describe: "Version 1, Sep 16, Maya Okafor, added from local folder", person: "Maya Okafor", note: null, picture: <K.Picture name="a.SLDPRT" /> },
    { id: "gap", label: "v2 to v7, not kept here", date: "", describe: "", gap: true },
    ...[8, 9, 10, 11, 12, 13, 14].map((n) => ({ id: `v${n}`, label: `v${n}`, date: `Nov ${n + 12}`, describe: `Version ${n}`, person: people[n % 6]!, note: n === 12 ? null : "wall 2.5 to 3.0 after FEA, FOS 1.9", tag: n === 8 ? "Rev A" : n === 11 ? "Rev B" : null, picture: <K.Picture name="a.SLDPRT" /> })),
  ];
  useModuleKeys({ "Mod+E": () => note.show({ text: "Check out pressed." }) });
  return (
    <div style={{ padding: "8px 24px 40px", columns: 2, columnGap: 40 }}>
      <Box title="Buttons">
        <K.Button kind="filled">{K.WORDS.openPart}</K.Button>
        <K.Button keys="Mod+E" tip="Check out" onClick={() => note.show({ text: "Checked in v15.", action: { label: "Take it back...", run: () => {} } })}>Check out</K.Button>
        <K.Button why="Needs the server">Check in...</K.Button>
        <K.Button kind="filled" why="Pick a file first">Open</K.Button>
        <K.Button busy={busy} onClick={() => { setBusy(true); setTimeout(() => setBusy(false), 1500); }}>Check in</K.Button>
        <K.Button kind="filled" busy>Open</K.Button>
        <K.Button small>Small</K.Button>
        <K.Command>Get 4, 48 MB</K.Command>
        <K.RowButton>Ask...</K.RowButton>
        <K.ToolButton icon={IconShare2} label="Share" />
        <K.ToolButton icon={IconFolder} label="New folder" on />
        <K.ToolButton icon={IconTrash} label="Delete" why="Leads delete folders" />
      </Box>
      <Box title="Segmented and popup">
        <K.Segmented label="View" value={seg} onChange={setSeg} items={[{ id: "list", label: "List" }, { id: "grid", label: "Gallery" }, { id: "tree", label: "Assembly", why: "No assembly here" }]} />
        <K.Segmented iconsOnly label="View" value={seg} onChange={setSeg} items={[{ id: "list", label: "List", icon: IconList }, { id: "grid", label: "Gallery", icon: IconLayoutGrid }, { id: "tree", label: "Assembly", icon: IconBox }]} />
        <K.Popup label="Priority" value={pop} onChange={setPop} options={[{ id: "a", label: "Critical" }, "-", { id: "b", label: "Normal", lead: <K.SubteamGlyph code="SUS" /> }]} />
        <K.Popup label="Owner" value={null} onChange={() => {}} options={[]} why="Suspension changes this" placeholder="No owner" />
      </Box>
      <Box title="Fields">
        <K.TextField value={txt} onChange={setTxt} placeholder="Name" icon={IconSearch} />
        <K.TextField value={txt} onChange={setTxt} placeholder="Search" soft icon={IconSearch} />
        <K.TextField value="FRT_upright" onChange={() => {}} error="A file with that name is already here" label="Name" />
        <K.NumberField label="Wall" value={num} onCommit={setNum} unit="mm" min={0} max={10} step={0.1} width={110} />
        <K.DateField label="Due" value={date} onCommit={setDate} />
        <K.Stepper label="Quantity" value={12} onChange={() => {}} />
        <K.TextArea value={txt} onChange={setTxt} placeholder="What changed?" />
        <div style={{ width: 280 }}><K.TokenField label="Owners" value={tok} onChange={setTok} options={people.map((p) => ({ id: p, label: p, lead: <K.Face name={p} size={16} /> }))} /></div>
      </Box>
      <Box title="Choices">
        <K.Checkbox checked={on} onChange={setOn}>As saved 1:52 PM</K.Checkbox>
        <K.Checkbox checked={false} mixed onChange={() => {}}>Mixed</K.Checkbox>
        <K.Checkbox checked={false} onChange={() => {}} why="Unsaved in SolidWorks">Not allowed</K.Checkbox>
        <K.Switch checked={on} onChange={setOn} label="Launch at login" />
        <K.Switch checked={!on} onChange={() => setOn(!on)} label="Other" />
        <div style={{ width: 260 }}><K.RadioList label="Mode" value={radio} onChange={setRadio} options={[{ id: "auto", label: "Get new versions automatically", note: "New files in this vault too" }, { id: "ask", label: "Ask me" }]} /></div>
      </Box>
      <Box title="Menus and floats">
        <K.Button onClick={(e) => K.openMenu(e.currentTarget, [{ head: "27-SU-0310 Upright LF.SLDPRT" }, { label: K.WORDS.openPart, keys: "Enter" }, { label: "Check out", keys: "Mod+E" }, "-", { label: "Give back", why: "You do not have it" }, { label: "Sort", items: [{ label: "Name", checked: true }, { label: "Changed", checked: false }] }, { label: K.WORDS.show }, "-", { label: K.WORDS.moveToTrash, keys: K.KEYS.trash }])} aria-haspopup="menu">Menu</K.Button>
        <K.Button aria-haspopup="true" onClick={(e) => K.openPopover(e.currentTarget, () => <div><h2 className="nx-h-pane">Vault</h2><p>Up to date, 2:08 PM.</p></div>, { label: "Vault", align: "start" })}>Popover</K.Button>
        <K.Button onClick={() => setDlg("confirm")}>Confirm</K.Button>
        <K.Button onClick={() => setDlg("sheet")}>Sheet</K.Button>
        <K.Button onClick={() => setReach(true)}>Check in...</K.Button>
      </Box>
      <Box title="Line that reaches someone, note" w={400}>
        <div style={{ width: 400 }}>
          {reach && <K.ReachLine commit="Check in" commitEmpty="Check in without a note" field={{ label: "What changed?", draftKey: "note:gallery" }} status="v14 to v15, 18.6 MB. Used in 3." onCommit={() => { setReach(false); note.show({ text: "Checked in v15.", action: { label: "Take it back...", run: () => {} } }); }} onClose={() => setReach(false)}>Check in <b className="nx-b6">27-SU-0310 Upright LF.SLDPRT</b></K.ReachLine>}
          <K.NoteBar note={note.note} onClear={note.clear} />
        </div>
      </Box>
      <Box title="Marks">{marks.map((m) => <span key={m} className="nx-mkt"><K.Mark name={m} /><span className="nx-q nx-s12">{m}</span></span>)}<K.Pie value={0.62} /><K.Pie value={null} /></Box>
      <Box title="Mark text"><K.MarkText name="loose">Not checked out</K.MarkText><K.MarkText name="fork">Two versions</K.MarkText><K.MarkText name="newer">11 / 13</K.MarkText><K.MarkText name="gold">You</K.MarkText><K.MarkText name="unsaved">Unsaved</K.MarkText></Box>
      <Box title="People">{people.map((p) => <K.PersonChip key={p} name={p} onClick={() => {}} />)}<K.FaceStack names={people} /><K.Face name="Maya Okafor" size={24} alone /></Box>
      <Box title="Subteams, task rings">{["AED", "AEM", "BAT", "BRK", "CHA", "DAQ", "DRI", "DRV", "ENG", "HV", "LV", "OPS", "PER", "SUS"].map((c) => <span key={c} data-tip={c}><K.SubteamGlyph code={c} /></span>)}{(["todo", "progress", "review", "blocked", "done"] as const).map((s) => <K.TaskRing key={s} state={s} code="SUS" />)}</Box>
      <Box title="Pictures">
        {["part.SLDPRT", "corner.SLDASM", "upright.SLDDRW", "calc.xlsx", "Upright_V4_ansys.wbpz"].map((n) => <div key={n} style={{ width: 109, height: 82 }}><K.Picture name={n} /></div>)}
        <div style={{ width: 109, height: 82 }}><K.Picture name="draft.SLDPRT" dashed here={<K.Mark name="pencil" />} withWho={<K.Mark name="gold" />} /></div>
        <div style={{ width: 109, height: 82 }}><K.Picture name="b.SLDPRT" here={<K.Mark name="loose" />} withWho={<K.Face name="Diego Salcedo" size={20} />} /></div>
      </Box>
      <Box title="Facts, quote" w={340}><div style={{ width: 340 }}><K.Facts rows={[["Part number", "27-SU-0310"], ["Material", "7075-T6"], ["Mass", null], ["Task", "Upright machining, left front. Blocked."]]} /><div style={{ height: 12 }} /><K.Quote face={<K.Face name="Hana Ishikawa" size={24} />} text="wall 2.5 to 3.0 after FEA, FOS 1.9" who="Hana Ishikawa" when="Thursday" /></div></Box>
      <Box title="Strip"><div style={{ width: "100%", height: 166, display: "grid" }}><K.TimeStrip title="Versions" label="Versions" items={versions} value={ver} onChange={setVer} command={<K.Command>Compare v13 with v14</K.Command>} /></div></Box>
      <Box title="Tick line"><div style={{ width: "100%" }}><K.TickLine label="Versions" items={versions} value={ver} onChange={setVer} /></div></Box>
      <Box title="Stage"><div style={{ width: "100%" }}><K.Stage label="Stage" height={180} picture={<K.Icon as={IconBox} size={96} stroke={1} />} title={<K.ObjectHead mark={<K.Mark name="gold" />} name="27-SU-A031 Front Left Corner.SLDASM" facts="v22, unsaved in SolidWorks. Saved 1:52 PM." actions={<><K.Button kind="filled">Open</K.Button><K.Button>Check in...</K.Button></>} />} /></div></Box>
      {dlg === "confirm" && <K.ConfirmDialog title="Throw away your edits?" confirm="Throw away" destructive list={["caliper_bracket_front.SLDPRT", "hub_front.SLDPRT"]} onConfirm={() => setDlg(null)} onClose={() => setDlg(null)}>They are only on this computer. This cannot be undone.</K.ConfirmDialog>}
      {dlg === "sheet" && <K.Sheet title="Rotor Lab wants to read files you pick" onClose={() => setDlg(null)} actions={<><K.Button onClick={() => setDlg(null)}>Not now</K.Button><K.Button>Allow</K.Button></>}>It cannot see others, or the network.</K.Sheet>}
    </div>
  );
}

interface F { id: string; name: string; state: string; who: string; days: number; changed: string; note: string }
function useFiles(n: number): F[] {
  return useMemo(() => {
    const names = ["27-SU-0310 Upright LF.SLDPRT", "SDM27 EV Motor Controller Mount Extrude Bracket Left Rear V7 FINAL.SLDPRT", "hub_front.SLDPRT", "Part1^Upright Mount.SLDPRT", "bearing_preload_calc.xlsx", "Rear_Rocker27_V9.SLDPRT"];
    const st = ["", "Edited", "Not checked out", "11 / 13", "", "Two versions"];
    return Array.from({ length: n }, (_, i) => ({ id: `f${i}`, name: i < 6 ? names[i]! : `27-SU-${String(i).padStart(5, "0")} ${["Shim", "Boss", "Clevis", "Insert", "Plate"][i % 5]}.${["SLDPRT", "SLDASM", "SLDDRW"][i % 3]}`, state: i < 6 ? st[i]! : "", who: i % 9 === 1 ? "You" : i % 7 === 3 ? "Diego Salcedo" : "", days: (i * 7) % 50, changed: "Nov 12", note: i % 4 ? "bulk check-in" : "check with lead before cutting" }));
  }, [n]);
}
const COLS: K.Column<F>[] = [
  { id: "pic", head: "", width: 28, cell: (f) => <span style={{ width: 28, height: 22 }}><K.Picture name={f.name} mini /></span> },
  { id: "name", head: "Name", width: "flex", grow: 3, min: 240, sortable: true, cell: (f, r) => <K.FileName name={f.name} row={r} /> },
  { id: "here", head: "Here", headTip: "What is on this computer", width: 124, winWidth: 144, cell: (f) => f.state === "Edited" ? <K.MarkText name="pencil">Edited</K.MarkText> : f.state === "Not checked out" ? <K.MarkText name="loose">Not checked out</K.MarkText> : f.state === "Two versions" ? <K.MarkText name="fork">Two versions</K.MarkText> : f.state ? <K.MarkText name="newer">{f.state}</K.MarkText> : null },
  { id: "with", head: "With", headTip: "Who has it checked out", width: 116, winWidth: 132, cell: (f) => f.who === "You" ? <K.MarkText name="gold">You</K.MarkText> : f.who ? <><K.Face name={f.who} size={18} /><span className="nx-cut">{f.who.split(" ")[0]}</span><span className="nx-q">{K.plural(f.days, "day")}</span></> : null },
  { id: "note", head: "Last note", width: "flex", grow: 2, hideBelow: 800, cell: (f) => <span className="nx-cut nx-q">{f.note}</span> },
  { id: "changed", head: "Changed", width: 64, winWidth: 76, align: "end", hideBelow: 620, sortable: true, cell: (f) => <span className="nx-q">{f.changed}</span> },
];

function ListDemo() {
  const files = useFiles(13000);
  const [sel, setSel] = useState<K.Selection>(K.coldSelection("f0"));
  const [shut, setShut] = useState<Record<string, boolean>>({});
  const groups = useMemo<K.ListGroup<F>[]>(() => [
    { id: "yours", title: "Yours", items: files.slice(0, 3), command: <K.Command>Check in 1...</K.Command>, collapsed: shut.yours },
    { id: "diff", title: "Differs from the vault", items: files.slice(3, 11), held: 3, command: <K.Command>Get 4, 48 MB</K.Command>, collapsed: shut.diff },
    { id: "cur", title: "Current", items: files.slice(11), collapsed: shut.cur },
  ], [files, shut]);
  return (
    <K.SplitPane id="gallery" axis="x" fixed="second" initial={300} min={240} max={480} label="Details width">
      <K.DataList label="Files" groups={groups} getId={(f) => f.id} getLabel={(f) => f.name} describe={(f) => [f.state, f.who && `with ${f.who}`].filter(Boolean).join(", ")} columns={COLS} selection={sel} onSelect={setSel} sort={{ id: "name", dir: "asc" }} onSort={() => {}} persist="gallery" onToggleGroup={(id, c) => setShut({ ...shut, [id]: c })} menu={(f, ids) => [{ head: ids.size > 1 ? `${ids.size} files` : f.name }, { label: K.WORDS.openPart }, { label: "Check out", keys: "Mod+E" }]} />
      <K.Inspector><K.Section><K.ObjectHead name={K.only(sel) ? files.find((f) => f.id === K.only(sel))?.name : `${sel.ids.size} files`} facts="v14, current. 18.4 MB." actions={<><K.Button kind="filled" why={sel.hand ? null : "Pick a file first"}>{K.WORDS.openPart}</K.Button><K.Button keys="Mod+E">Check out</K.Button></>} /></K.Section></K.Inspector>
    </K.SplitPane>
  );
}

function GridDemo() {
  const files = useFiles(13000);
  const [sel, setSel] = useState<K.Selection>(K.handSelection("f1"));
  const groups = useMemo<K.ListGroup<F>[]>(() => [{ id: "yours", title: "Yours", items: files.slice(0, 5) }, { id: "cur", title: "Current", items: files.slice(5) }], [files]);
  return <K.PictureGrid label="Files" groups={groups} getId={(f) => f.id} getLabel={(f) => f.name} picture={(f) => <K.Picture name={f.name} here={f.state === "Edited" ? <K.Mark name="pencil" /> : null} withWho={f.who === "You" ? <K.Mark name="gold" /> : null} />} caption={(f) => <><K.CaptionName name={f.name} /><div className="nx-q nx-s12 nx-cut">{f.state || "Part"}</div></>} selection={sel} onSelect={setSel} />;
}

function States() {
  return (
    <div style={{ padding: 24, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 24 }}>
      <div style={{ height: 240, border: "1px solid var(--nx-line)" }}><K.LoadingRows rows={6} label="Reading the vault, 1 of 11 folders" /></div>
      <div style={{ height: 240, border: "1px solid var(--nx-line)" }}><K.Empty action={<K.Button>Show them</K.Button>}>Three Suspension tasks have no owner.</K.Empty></div>
      <div style={{ height: 200, border: "1px solid var(--nx-line)" }}><K.ErrorBlock detail="new row violates row-level security policy" onRetry={() => {}}>Could not read the vault.</K.ErrorBlock></div>
      <div style={{ border: "1px solid var(--nx-line)" }}><K.MonthGrid value="2026-12-08" onPick={() => {}} /></div>
      <div style={{ height: 200 }}><K.Inspector foot={<K.NoteBar note={{ text: "Stopped at 93 of 148 MB. The lock is yours.", tone: "error", action: { label: "Try again", run: () => {} } }} onClear={() => {}} />}><K.Section title="Used in" count={3}>Three assemblies</K.Section></K.Inspector></div>
    </div>
  );
}

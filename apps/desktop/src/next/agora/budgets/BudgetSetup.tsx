import { useState } from "react";
import { Button, Checkbox, Command, ConfirmDialog, DateField, DraftField, Popup, Section, SubteamGlyph, TextField, TokenField, moneyText, plural, buttonOrder } from "../../kit";
import type { BudgetLine } from "../../../modules/purchasing/lib/api";
import { seasonName, useBudgetSetup, type BudgetDraft } from "../../../modules/purchasing/lib/budgetSetup";
import { centsToInput } from "../../../modules/purchasing/lib/money";
import type { AgoraServices } from "../services";
import { flash } from "../act";
import { Field, MoneyText } from "../parts/fields";

/** Seasons, budget lines, and which subteams each car has. */
export function BudgetSetup({ a }: { a: AgoraServices }) {
  const s = useBudgetSetup({ client: a.client, reload: a.reload, flash });
  const { projects, subteams } = a.pur;
  const [gone, setGone] = useState<BudgetLine | null>(null);
  const [busy, setBusy] = useState(false);
  const code = (id: string) => projects.find((p) => p.id === id)?.car_code ?? "";
  const opts = (taken: Set<string>) => subteams.filter((x) => !taken.has(x.id)).map((x) => ({ id: x.id, label: x.name, lead: <SubteamGlyph code={x.code} size={14} /> }));
  const total = s.lines.reduce((t, l) => t + l.amount_cents, 0);
  const run = async (f: () => Promise<unknown>) => { setBusy(true); await f(); setBusy(false); };
  return (
    <div className="nx-ag-setup nx-scroll" tabIndex={0} data-pane>
      <Section title="Season" command={<>{!s.newSeason && <Command onClick={() => s.setNewSeason({ name: seasonName(), starts_on: "", ends_on: "" })}>New season...</Command>}</>}>
        {s.newSeason ? (
          <div className="nx-ag-srow">
            <Field label="Name"><TextField value={s.newSeason.name} onChange={(name) => s.setNewSeason({ ...s.newSeason!, name })} label="Name" /></Field>
            <Field label="Starts"><DateField value={s.newSeason.starts_on || null} onCommit={(v) => s.setNewSeason({ ...s.newSeason!, starts_on: v ?? "" })} label="Starts" /></Field>
            <Field label="Ends" optional><DateField value={s.newSeason.ends_on || null} onCommit={(v) => s.setNewSeason({ ...s.newSeason!, ends_on: v ?? "" })} label="Ends" /></Field>
            <div className="nx-actions nx-ag-sbtn">{buttonOrder(<Button key="s" busy={busy} why={a.off ?? (s.newSeason.name.trim() ? (s.newSeason.starts_on ? null : "It needs a start date") : "It needs a name")} onClick={() => void run(() => s.addSeason(s.newSeason!))}>Start the season</Button>, s.seasons.length > 0 ? <Button key="c" onClick={() => s.setNewSeason(null)}>Cancel</Button> : null)}</div>
            <p className="nx-q nx-ag-swide">It becomes the current season for everyone. Its start date decides which charges count toward its budgets.</p>
          </div>
        ) : (
          <div className="nx-ag-srow">
            <Field label="Season"><Popup label="Season" value={s.seasonId} width="100%" options={s.seasons.map((x) => ({ id: x.id, label: x.is_current ? `${x.name}, current` : x.name }))} onChange={(id) => void s.load(id)} /></Field>
            {s.season && <Field label="Starts"><DateField value={s.season.starts_on} onCommit={(v) => void s.saveSeason({ starts_on: v })} label="Starts" why={a.off} /></Field>}
            {s.season && <Field label="Ends"><DateField value={s.season.ends_on} onCommit={(v) => void s.saveSeason({ ends_on: v })} label="Ends" why={a.off} /></Field>}
            {s.season && !s.season.is_current && <div className="nx-actions nx-ag-sbtn"><Button why={a.off} busy={busy} onClick={() => void run(() => s.saveSeason({ is_current: true }, `${s.season!.name} is now the current season.`))}>Make current</Button></div>}
            {s.season && !s.season.starts_on && <p className="nx-b5 nx-ag-swide">{s.season.name} has no start date, so every charge in the ledger counts toward its budgets.</p>}
          </div>
        )}
      </Section>
      {s.season && (
        <Section title="Budget lines" count={s.lines.length} command={<span className="nx-q nx-num nx-ag-w4">{moneyText(total)}</span>}>
          <div className="nx-ag-bl nx-ag-blh"><span>Car</span><span>Line</span><span className="nx-end">Amount</span><span>Subteams</span><span /></div>
          {[...s.lines].sort((x, y) => code(x.project_id).localeCompare(code(y.project_id)) || y.amount_cents - x.amount_cents).map((l) => (
            <LineRow key={l.id} l={l} code={code(l.project_id)} off={a.off} opts={opts(s.taken(l.project_id, l.id))} save={s.saveLine} remove={() => setGone(l)} />
          ))}
          <div className="nx-ag-bl nx-ag-bln">
            <Popup label="Car" value={s.draft.project_id || null} placeholder="Car" options={projects.map((p) => ({ id: p.id, label: p.car_code }))} onChange={(project_id) => s.setDraft({ ...s.draft, project_id, subteam_ids: [] })} />
            <TextField value={s.draft.name} placeholder="New line" label="Name of the new line" onChange={(name) => {
              const st = subteams.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
              s.setDraft({ ...s.draft, name, subteam_ids: s.draft.subteam_ids.length || !st || (s.draft.project_id && s.taken(s.draft.project_id, null).has(st.id)) ? s.draft.subteam_ids : [st.id] });
            }} />
            <MoneyText value={s.draft.amount} onChange={(amount) => s.setDraft({ ...s.draft, amount })} label="Amount" />
            <TokenField value={s.draft.subteam_ids} options={opts(s.draft.project_id ? s.taken(s.draft.project_id, null) : new Set())} onChange={(subteam_ids) => s.setDraft({ ...s.draft, subteam_ids })} label="Subteams" placeholder="Subteams" />
            <Button busy={busy} why={a.off ?? (!s.draft.project_id ? "Pick the car" : !s.draft.name.trim() ? "Name the line" : !s.draft.subteam_ids.length ? "Pick a subteam" : null)} onClick={() => void run(async () => { if (await s.saveLine(s.draft)) s.setDraft({ id: null, project_id: s.draft.project_id, name: "", amount: "", subteam_ids: [] }); })}>Add</Button>
          </div>
        </Section>
      )}
      <Section title="Subteams on each car">
        {projects.map((p) => {
          const mine = a.pur.carSubteams.filter((x) => x.project_id === p.id).map((x) => x.subteam_id);
          return (
            <div key={p.id} className="nx-ag-carrow">
              <b className="nx-b6">{p.car_code}</b>
              {a.can.structure
                ? <div className="nx-ag-vsg">{subteams.map((x) => <Checkbox key={x.id} checked={mine.includes(x.id)} why={a.off} onChange={(on) => void s.putSubteam(p.id, x.id, on)}>{x.name}</Checkbox>)}</div>
                : <span className="nx-q">{mine.length ? mine.map((id) => subteams.find((x) => x.id === id)?.name).filter(Boolean).join(", ") : "Every subteam"}</span>}
            </div>
          );
        })}
        <p className="nx-q">The same list as Admin, Structure. A subteam taken off a car keeps the parts it has there.</p>
      </Section>
      {gone && <ConfirmDialog title={`Delete the ${code(gone.project_id)} ${gone.name} budget line?`} confirm="Delete" destructive busy={busy} onClose={() => setGone(null)} onConfirm={() => void run(async () => { if (await s.removeLine(gone)) setGone(null); })} list={[`${moneyText(gone.amount_cents)}, ${plural(gone.budget_line_subteams.length, "subteam")}`]}>Its parts and charges stay. They count toward no budget until another line covers their subteam.</ConfirmDialog>}
    </div>
  );
}

function LineRow({ l, code, opts, save, remove, off }: { l: BudgetLine; code: string; opts: { id: string; label: string; lead: JSX.Element }[]; save: (d: BudgetDraft) => Promise<boolean>; remove: () => void; off: string | null }) {
  const base: BudgetDraft = { id: l.id, project_id: l.project_id, name: l.name, amount: centsToInput(l.amount_cents), subteam_ids: l.budget_line_subteams.map((x) => x.subteam_id) };
  const [d, setD] = useState(base);
  // A row that came in new is not this person's edit: what was not touched follows it.
  const [from, setFrom] = useState(base);
  if (JSON.stringify(from) !== JSON.stringify(base)) {
    const follow = <K extends keyof BudgetDraft>(k: K): BudgetDraft[K] => (JSON.stringify(d[k]) === JSON.stringify(from[k]) ? base[k] : d[k]);
    setD({ ...base, name: follow("name"), amount: follow("amount"), subteam_ids: follow("subteam_ids") });
    setFrom(base);
  }
  const [busy, setBusy] = useState(false);
  const changed = JSON.stringify(d) !== JSON.stringify(base);
  return (
    <div className="nx-ag-bl">
      <span>{code}</span>
      <DraftField value={d.name} onCommit={(name) => setD({ ...d, name })} label={`Name of ${l.name}`} />
      <MoneyText value={d.amount} onChange={(amount) => setD({ ...d, amount })} label={`Amount of ${l.name}`} />
      <TokenField value={d.subteam_ids} options={opts} onChange={(subteam_ids) => setD({ ...d, subteam_ids })} label={`Subteams of ${l.name}`} placeholder="Subteams" />
      <span className="nx-ag-blb">{changed ? <><Button small busy={busy} why={off} onClick={() => { setBusy(true); void save(d).then(() => setBusy(false)); }}>Save</Button><Command onClick={() => setD(base)}>Undo</Command></> : <Command why={off} onClick={remove}>Delete...</Command>}</span>
    </div>
  );
}

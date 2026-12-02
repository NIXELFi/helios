import { useMemo, useState } from "react";
import { Button, Command, ErrorBlock, Face, LoadingRows, NumberField, Popup, Section, Stage, ageText, count, plural, sizeText } from "../kit";
import { PartStage } from "../part3d";
import { useVaultMass } from "../../modules/vault/data/useVaultMass";
import { useVaultInsightsExtra } from "../../modules/vault/data/useVaultInsightsExtra";
import { aggregateMass, formatMass } from "../../modules/vault/lib/massStats";
import { loadTargetGrams, saveTargetGrams, topAreaNames } from "../../modules/vault/lib/massTarget";
import { computeVaultInsights } from "../../modules/vault/lib/vaultStats";
import { useBrowser } from "./ctx";
import { PicOf } from "./FileInspector";
import { writeWhy } from "./guards";
import { byName } from "./rows";
import { isAssembly, isCad } from "./state";

/** Bars on one scale, longest first. Values are printed: the length is only the shape of it. */
function Bars({ rows, text, label, onPick }: { rows: readonly { label: string; value: number; id?: string }[]; text: (n: number) => string; label: string; onPick?: (id: string) => void }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="nx-vault-bars" aria-label={label}>
      {rows.map((r) => (
        <li key={r.id ?? r.label}>
          {r.id && onPick ? <button type="button" className="nx-vault-link nx-cut" onClick={() => onPick(r.id!)} data-tip={r.label.length > 26 ? r.label : undefined}>{r.label}</button> : <span className="nx-cut" data-tip={r.label.length > 26 ? r.label : undefined}>{r.label}</span>}
          <span className="nx-vault-bar" aria-hidden><i style={{ width: `${Math.max(0.5, (r.value / max) * 100)}%` }} /></span>
          <span className="nx-num nx-q">{text(r.value)}</span>
        </li>
      ))}
    </ul>
  );
}

function Months({ rows, label }: { rows: readonly { month: string; n: number }[]; label: string }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <div className="nx-vault-months" role="img" aria-label={`${label}: ${rows.map((r) => `${r.month} ${r.n}`).join(", ")}`}>
      {rows.map((r) => (
        <div key={r.month} data-tip={`${r.month}, ${count(r.n)}`}>
          <span className="nx-s11 nx-q nx-num">{r.n || ""}</span>
          <i style={{ height: `${Math.max(r.n ? 2 : 0, (r.n / max) * 96)}px` }} />
          <span className="nx-s11 nx-q">{monthName(r.month)}</span>
        </div>
      ))}
    </div>
  );
}
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthName = (m: string) => MONTHS[Number(m.slice(5, 7)) - 1] ?? m;

/** What the car weighs and what the vault holds. */
export function About() {
  const b = useBrowser();
  const { v } = b;
  const vaultId = v.vaultId!;
  const mass = useVaultMass(vaultId, v.files);
  const extra = useVaultInsightsExtra(vaultId);
  const [target, setTarget] = useState<number | null>(() => loadTargetGrams(vaultId));
  const areas = useMemo(() => topAreaNames(v.folders ?? []), [v.folders]);
  const agg = useMemo(() => (mass.data ? aggregateMass(mass.data, areas) : null), [mass.data, areas]);
  const vaultLocks = useMemo(() => (v.locks ?? []).filter((l) => v.fileById.has(l.file_id)), [v.locks, v.fileById]);
  const stats = useMemo(() => (v.files && v.folders ? computeVaultInsights(v.files, v.folders, vaultLocks, []) : null), [v.files, v.folders, vaultLocks]);
  const spot = v.vault?.spotlight_file_id ? v.fileById.get(v.vault.spotlight_file_id) : undefined;
  const spotState = spot ? v.states.get(spot.id) : undefined;
  const [err, setErr] = useState<string | null>(null);
  const [all, setAll] = useState(false);

  const assemblies = useMemo(() => (v.files ?? []).filter((f) => isAssembly(f.name) || (f.id === spot?.id && isCad(f.name))).sort(byName).slice(0, 800), [v.files, spot]);
  const heaviest = useMemo(() => (agg ? agg.heaviest.map((h) => ({ ...h, id: v.files?.find((f) => f.name === h.label)?.id })) : []), [agg, v.files]);
  const ages = useMemo(() => {
    const bins = [["Today", 1], ["This week", 7], ["This month", 30], ["Longer", Infinity]] as const;
    return bins.map(([label, d], i) => ({ label, value: vaultLocks.filter((l) => { const days = (Date.now() - Date.parse(l.acquired_at)) / 86_400_000; return days < d && (i === 0 || days >= bins[i - 1]![1]); }).length }));
  }, [vaultLocks]);

  if (v.filesError && !v.files) return <div className="nx-vault-page"><ErrorBlock detail={v.filesError} onRetry={v.refresh}>Could not read {v.vault?.name ?? "the vault"}.</ErrorBlock></div>;
  if (!v.files || !stats) return <LoadingRows label="Reading the vault" />;
  const delta = agg && target !== null ? agg.totalGrams - target : null;
  const months = (extra.data?.activity_by_month ?? []).slice(-12).map((m) => ({ month: m.month, n: m.commits }));
  return (
    <div className="nx-vault-about nx-scroll" data-pane>
      {spot && spotState ? (
        <PartStage path={spotState.local?.absolutePath ?? null} sha={spotState.local?.sha256 ?? spot.latest?.sha256 ?? null} name={spot.name} height={300} wheel="focus"
          title={<><h2 className="nx-h-obj">{v.vault?.name}</h2><button type="button" className="nx-vault-link nx-q" onClick={() => b.openFile(spot.id)}>{spot.name}</button></>} />
      ) : (
        <Stage flat height={120} title={<h2 className="nx-h-obj">{v.vault?.name}</h2>} />
      )}
      <div className="nx-vault-aboutgrid">
        <Section title="In the vault">
          <p>{plural(stats.totalFiles, "file")} in {plural(stats.folderCount, "folder")}, {sizeText(stats.totalBytes)}.</p>
          <p className="nx-q">{plural(stats.totalVersions, "version")}. {stats.revisionedFiles ? `${plural(stats.revisionedFiles, "file")} with a revision. ` : ""}{v.locks ? (stats.activeCheckouts ? `${plural(stats.activeCheckouts, "file")} checked out.` : "Nothing checked out.") : ""}</p>
          {v.perms.isVaultAdmin && (
            <div className="nx-vault-spot">
              <span className="nx-q">Shown as the car</span>
              <Popup label="Shown as the car" value={spot?.id ?? null} placeholder="Choose an assembly" options={assemblies.map((f) => ({ id: f.id, label: f.name }))} why={writeWhy(v)} width={260}
                onChange={(id) => void v.verbs.setSpotlight(id).then((r) => setErr(r.ok ? null : r.text))} />
              {spot && <Command why={writeWhy(v)} onClick={() => void v.verbs.setSpotlight(null).then((r) => setErr(r.ok ? null : r.text))}>None</Command>}
              {err && <span className="nx-danger">{err}</span>}
            </div>
          )}
        </Section>

        <Section title="Mass">
          {mass.error ? <><p className="nx-q">Could not read the masses.</p><Command onClick={mass.refetch}>Try again</Command></>
            : !agg ? <p className="nx-q">Reading the masses</p>
            : agg.withMassCount === 0 ? <p className="nx-q">No part has a Mass property yet. It is read at check-in.</p>
            : (
              <>
                <p><span className="nx-h-obj nx-num">{formatMass(agg.totalGrams)}</span> <span className="nx-q">from {plural(agg.withMassCount, "part")}{agg.missingCount ? `, ${count(agg.missingCount)} without a mass` : ""}</span></p>
                <div className="nx-vault-target">
                  <label>Target <NumberField label="Target mass" value={target === null ? null : target / 1000} unit="kg" min={0} allowEmpty format={(x) => String(Math.round(x * 100) / 100)} width={96} onCommit={(n) => { const g = n === null || n <= 0 ? null : n * 1000; setTarget(g); saveTargetGrams(vaultId, g); }} /></label>
                  {delta !== null && <span className={delta > 0 ? "nx-danger nx-b5" : "nx-q"}>{formatMass(Math.abs(delta))} {delta > 0 ? "over" : "under"}</span>}
                  <span className="nx-q nx-s12">On this computer</span>
                </div>
              </>
            )}
        </Section>
        {agg && agg.bySubsystem.length > 0 && <Section title="Mass by area"><Bars label="Mass by area" rows={agg.bySubsystem.slice(0, 14)} text={formatMass} /></Section>}
        {heaviest.length > 0 && <Section title="Heaviest parts"><Bars label="Heaviest parts" rows={heaviest} text={formatMass} onPick={(id) => b.openFile(id)} /></Section>}
      </div>

      <div className="nx-vault-more">
        <Button onClick={() => setAll(!all)}>{all ? "Fewer numbers" : "More numbers"}</Button>
      </div>
      {all && (
        <div className="nx-vault-aboutgrid">
          <Section title="Storage by area"><Bars label="Storage by area" rows={stats.storageByArea} text={sizeText} /></Section>
          <Section title="Largest files"><Bars label="Largest files" rows={stats.largestFiles.map((x) => ({ ...x, id: v.files!.find((f) => f.name === x.label && f.latest?.size_bytes === x.value)?.id }))} text={sizeText} onPick={(id) => b.openFile(id)} /></Section>
          <Section title="Check-ins by month">
            {extra.error ? <p className="nx-q">Could not read the check-ins.</p> : !extra.data ? <p className="nx-q">Reading</p> : months.length ? <Months rows={months} label="Check-ins by month" /> : <p className="nx-q">None yet.</p>}
          </Section>
          <Section title="Checked out for">
            {v.locks === null ? <p className="nx-q">Asking the vault</p> : vaultLocks.length ? <Bars label="Checked out for" rows={ages} text={(n) => count(n)} /> : <p className="nx-q">Nothing is checked out.</p>}
            {extra.data && extra.data.checkouts.longest_active.length > 0 && (
              <ul className="nx-vault-people">
                {extra.data.checkouts.longest_active.slice(0, 3).map((l) => {
                  const f = v.fileById.get(l.file_id);
                  return f ? <li key={l.file_id}><Face name={v.nameOf(l.user_id)} size={18} /><button type="button" className="nx-vault-link nx-cut" onClick={() => b.openFile(f.id)}>{f.name}</button><span className="nx-q">{ageText(l.acquired_at)}</span></li> : null;
                })}
              </ul>
            )}
          </Section>
          {extra.data && extra.data.contributors.length > 0 && <Section title="Check-ins by person"><Bars label="Check-ins by person" rows={extra.data.contributors.slice(0, 10).map((c) => ({ label: c.author_id ? v.nameOf(c.author_id) : "Imported", value: c.commits }))} text={count} /></Section>}
          {extra.data && extra.data.reuse.most_referenced.length > 0 && (
            <Section title="Used the most">
              <div className="nx-vault-used">
                {extra.data.reuse.most_referenced.slice(0, 6).map((r) => {
                  const f = v.fileById.get(r.file_id);
                  return f ? <button key={r.file_id} type="button" className="nx-vault-usedpic" onClick={() => b.openFile(f.id)} data-tip={f.name}><span className="nx-vault-usedbox"><PicOf id={f.id} name={f.name} /></span><span className="nx-cut nx-s12">{f.name.replace(/\.[a-z]+$/i, "")}, {r.refs}</span></button> : null;
                })}
              </div>
            </Section>
          )}
        </div>
      )}
    </div>
  );
}

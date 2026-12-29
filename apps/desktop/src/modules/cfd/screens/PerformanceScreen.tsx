// Performance screen (P1): turns a study's torque curve into FSAE-relevant
// vehicle numbers — the tractive-effort map, the 75 m acceleration event, and
// the skidpad gear/RPM readout — under an editable VehicleConfig. All scoring is
// frontend math (see cfd/lib/performance); the source torque curve comes from a
// completed sweep or an optimization trial's stored sweepPoints.

import { useMemo, useState } from "react";

import { useCfd } from "../state/CfdContext";
import { LinePlot, type LineSeries } from "../components/charts/LinePlot";
import { TrackLayout } from "../components/charts/TrackLayout";
import { buildDesignReportHtml } from "../lib/export/designReport";
import { saveTextFile, fileTimestamp, slugify } from "../lib/export/io";
import {
  carKeyForConfig,
  vehiclePresetForKey,
  vehicleForCar,
  torqueCurveFromSweep,
  torqueCurveFromDyno,
  fuelMapFromSweep,
  designSensitivities,
  predictSkidpad,
  type SensitivityRow,
  type EngineFuelMap,
  peakTorque,
  topSpeedMps,
  tractiveMap,
  simAccel,
  skidpad,
  computeEvents,
  AUTOCROSS_2026,
  ENDURANCE_2026,
  AUTOCROSS_2026_VISUAL,
  ENDURANCE_2026_VISUAL,
  REFERENCE_2026,
  trackLength,
  TIGHTNESS_COLOR,
  sweepFinalDrive,
  comboLabel,
  type FdSweepRow,
  type TorqueCurve,
  type VehicleConfig,
  type ReferenceBaseline,
  type EventScores,
  type LapTelemetry,
} from "../lib/performance";
import { sourcesFrom } from "../lib/curveSources";
import { compareDynoBanded } from "../lib/analytics/dynoCompare";
import { distillTir, tirMuLat, tirMuLong, loadTeamData, G, dropoffPctFromSens } from "../lib/performance";
import { openTextFile, openDirectory } from "../lib/export/io";
import { ReportButton } from "../components/ReportButton";

import { tc } from "@helios/ui";
const GEAR_COLORS = ["#FFC627", "#4FC3F7", "#A5D6A7", "#F48FB1", "#CE93D8", "#FF8A65"];

// The lap sim scores against the real 2026 courses (see packages/lapsim-core/src/tracks).
const AX_LEN_M = trackLength(AUTOCROSS_2026);
const EN_LEN_KM = trackLength(ENDURANCE_2026) / 1000;

export function PerformanceScreen() {
  const { state, navigateTo, setVehicleConfig, setReferenceBaseline } = useCfd();
  const baseline = state.referenceBaseline;

  const sources = useMemo(() => sourcesFrom(state.studies), [state.studies]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [skidpadTime, setSkidpadTime] = useState(4.9);
  const [editorOpen, setEditorOpen] = useState(false);

  const selected = sources.find((s) => s.id === selectedId) ?? sources[0] ?? null;
  // The vehicle (esp. final drive) auto-matches the loaded config: an SDM25
  // config uses the SDM25 preset (3.5 final drive), SDM26 uses 3.0. Edits to the
  // active car stick; selecting a different car shows that car's preset.
  const carKey = selected ? carKeyForConfig(selected.configName) : "SDM26";
  // Car-identity (mass, final drive, gearing) is forced from the preset for a
  // known car — SDM25 is always 281 kg / 3.5 FD, SDM26 267 kg / 3.0 FD — so it
  // can't be thrown off by stale persisted state. User tuning (grip/aero) is kept.
  const vehicle = vehicleForCar(carKey, state.vehicleConfig);
  const simCurve = useMemo(
    () => (selected ? torqueCurveFromSweep(selected.points) : []),
    [selected],
  );

  // Measured engine option: when the selected study has an imported dyno
  // reference attached, the lap sims / events can run on the MEASURED curve
  // instead of the simulated one — ground truth for as-built scoring. The
  // dyno measures wheel torque, so the conversion divides out driveline loss
  // (torqueCurveFromDyno) before the tractive chain multiplies it back in.
  const study = selected ? state.studies[selected.id] : undefined;
  const dynoRef = study && "dynoRef" in study ? study.dynoRef : undefined;
  const dynoCurve = useMemo(
    () => (dynoRef ? torqueCurveFromDyno(dynoRef.points, vehicle.drivetrainEff) : []),
    [dynoRef, vehicle.drivetrainEff],
  );
  const [engineSource, setEngineSource] = useState<"sim" | "dyno">("sim");
  const usingDyno = engineSource === "dyno" && dynoCurve.length >= 2;
  const curve = usingDyno ? dynoCurve : simCurve;

  // Model-accuracy strip: banded sim-vs-dyno agreement (wheel power, the
  // finding-0028 calibration bands) whenever a dyno reference is attached.
  const accuracy = useMemo(() => {
    if (!dynoRef || !selected) return null;
    const sim = [...selected.points]
      .sort((a, b) => a.rpm - b.rpm)
      .map((p) => ({ rpm: p.rpm, powerKw: p.lastCycle.wheelPowerKW }));
    const bands = compareDynoBanded(sim, dynoRef.points);
    return bands.some((b) => b.cmp != null) ? bands : null;
  }, [dynoRef, selected]);

  const tractive = useMemo(
    () => (curve.length ? tractiveMap(curve, vehicle) : null),
    [curve, vehicle],
  );
  const accel = useMemo(
    () => (curve.length ? simAccel(curve, vehicle) : null),
    [curve, vehicle],
  );
  const skid = useMemo(() => skidpad(vehicle, skidpadTime), [vehicle, skidpadTime]);
  // Variable-throttle fuel model from the source sweep (null for dyno-only
  // sources → the lumped thermal model). Used by events, the FD optimizer,
  // and the sensitivity panel so all three score fuel identically.
  const fuelMap = useMemo(
    () => (selected ? fuelMapFromSweep(selected.points) ?? undefined : undefined),
    [selected],
  );
  const events = useMemo(
    () => (curve.length ? computeEvents(curve, vehicle, baseline, { fuelMap }) : null),
    [curve, vehicle, baseline, fuelMap],
  );
  const peak = useMemo(() => peakTorque(curve), [curve]);

  const [reportMsg, setReportMsg] = useState<string | null>(null);
  async function exportReport() {
    if (!selected || curve.length === 0) return;
    try {
      const html = buildDesignReportHtml({
        configName: selected.configName,
        generatedAt: new Date().toISOString(),
        vehicle,
        events,
        accel,
        skid,
        tractive,
        peak,
        autocross: AUTOCROSS_2026_VISUAL,
        endurance: ENDURANCE_2026_VISUAL,
      });
      const stem = `cfd-design-review-${slugify(selected.configName)}-${fileTimestamp()}`;
      const path = await saveTextFile(stem, "html", html);
      setReportMsg(path == null ? "Cancelled" : `Saved → ${path.split(/[\\/]/).pop()}`);
    } catch (e) {
      setReportMsg(e instanceof Error ? e.message : String(e));
    }
    setTimeout(() => setReportMsg(null), 4000);
  }

  return (
    <div className="flex h-full flex-col bg-helios-base text-helios-text">
      {/* Header */}
      <header className="flex flex-shrink-0 items-center gap-3 border-b border-helios-line bg-helios-base px-3 py-2">
        <div className="min-w-0 flex-1">
          <div className="text-[11px] uppercase tracking-wider text-asu-gold">Performance</div>
          <p className="text-[10px] text-helios-muted">
            {vehicle.name} · FD {vehicle.finalDrive.toFixed(2)} · {vehicle.massKg.toFixed(0)} kg ·{" "}
            {peak ? `peak τ ${peak.torqueNm.toFixed(1)} Nm @ ${peak.rpm.toFixed(0)}` : "no torque curve"}
          </p>
        </div>
        <label className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-helios-dim">
          Source
          <select
            aria-label="Torque-curve source"
            className="rounded-sm border border-helios-line bg-helios-deep px-2 py-1 font-mono text-[11px] text-helios-text focus:border-asu-gold focus:outline-none"
            value={selected?.id ?? ""}
            onChange={(e) => setSelectedId(e.target.value)}
          >
            {sources.length === 0 && <option value="">(no studies)</option>}
            {sources.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        {dynoCurve.length >= 2 && (
          <div
            role="group"
            aria-label="Engine curve source"
            className="flex overflow-hidden rounded-sm border border-helios-line text-[10px] uppercase tracking-wider"
            title="Run the vehicle model on the simulated curve or on the measured dyno curve attached to this study"
          >
            {(["sim", "dyno"] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={engineSource === k}
                onClick={() => setEngineSource(k)}
                className={
                  "px-2 py-1 " +
                  (engineSource === k
                    ? "bg-asu-gold text-helios-on-gold"
                    : "text-helios-dim hover:text-asu-gold")
                }
              >
                {k === "sim" ? "Simulated" : "Measured dyno"}
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          onClick={() => setEditorOpen((v) => !v)}
          className="rounded-sm border border-helios-line px-2 py-1 text-[10px] uppercase tracking-wider text-helios-dim hover:border-asu-gold hover:text-asu-gold"
        >
          {editorOpen ? "Hide vehicle" : "Vehicle setup"}
        </button>
        <button
          type="button"
          onClick={() => void exportReport()}
          disabled={!selected || curve.length === 0}
          title="Export a light-theme one-pager (HTML) for a design review — prints to PDF"
          className="rounded-sm border border-helios-line px-2 py-1 text-[10px] uppercase tracking-wider text-helios-dim hover:border-asu-gold hover:text-asu-gold disabled:opacity-50"
        >
          Export report
        </button>
        <ReportButton label="Full report (PDF)" />
      </header>

      {reportMsg && (
        <div role="status" className="flex-shrink-0 border-b border-asu-gold/40 bg-helios-panel px-3 py-1 text-[10px] text-helios-text">
          {reportMsg}
        </div>
      )}

      {/* Model-accuracy strip — banded wheel-power agreement vs the attached
          dyno (the finding-0028 calibration bands), so the trust level of the
          numbers below is visible where decisions are made. */}
      {accuracy && (
        <div className="flex flex-shrink-0 flex-wrap items-center gap-2 border-b border-helios-line bg-helios-deep px-3 py-1.5 text-[10px]">
          <span className="uppercase tracking-wider text-helios-muted">
            model vs dyno{dynoRef ? ` (${dynoRef.label})` : ""}
          </span>
          {accuracy.map((b) =>
            b.cmp ? (
              <span
                key={b.key}
                className="rounded-sm border border-[#CE93D8]/40 px-1.5 py-[1px] font-mono tabular-nums text-[#CE93D8]"
                title={`Wheel power, sim − dyno, ${b.cmp.n} pts. Positive bias = sim over-predicts.`}
              >
                {b.label}: RMSE {b.cmp.rmseKw.toFixed(2)} kW · bias {b.cmp.biasKw >= 0 ? "+" : ""}
                {b.cmp.biasKw.toFixed(2)}
              </span>
            ) : null,
          )}
          {usingDyno && (
            <span className="ml-auto rounded-sm border border-asu-gold/50 px-1.5 py-[1px] uppercase tracking-wider text-asu-gold">
              scoring on measured curve
            </span>
          )}
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto p-3">
        {editorOpen && (
          <VehicleEditor
            vehicle={vehicle}
            onChange={setVehicleConfig}
            resetTo={vehiclePresetForKey(carKey)}
          />
        )}

        {!selected || curve.length === 0 ? (
          <div className="m-4 rounded-sm border border-dashed border-helios-line p-8 text-center text-[11px] text-helios-muted">
            No torque curve available. Run a sweep or an optimization, then come back —
            this screen reads the engine torque curve from a completed study.
            <div className="mt-3">
              <button
                type="button"
                className="rounded-sm bg-asu-gold px-3 py-1 text-[10px] uppercase tracking-wider text-helios-on-gold hover:bg-asu-gold/90"
                onClick={() => navigateTo("studies")}
              >
                Go to studies
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <EventsSection events={events} baseline={baseline} onBaseline={setReferenceBaseline} />

            {events && <TelemetrySection events={events} />}

            <FdOptimizerSection curve={curve} vehicle={vehicle} baseline={baseline} fuelMap={fuelMap} />

            <SensitivitySection curve={curve} vehicle={vehicle} baseline={baseline} fuelMap={fuelMap} />

            {/* Track overview — the real 2026 course layouts, side by side. */}
            <section className="rounded-sm border border-helios-line bg-helios-base">
              <div className="flex items-center justify-between border-b border-helios-line px-3 py-2">
                <span className="text-[10px] uppercase tracking-wider text-helios-dim">Track overview</span>
                <div className="flex items-center gap-2 text-[8px] uppercase tracking-wider text-helios-muted">
                  {(["straight", "open", "medium", "tight", "hairpin"] as const).map((t) => (
                    <span key={t} className="flex items-center gap-1">
                      <span className="inline-block h-1.5 w-2.5 rounded-sm" style={{ background: TIGHTNESS_COLOR[t] }} />
                      {t}
                    </span>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 p-3 md:grid-cols-2">
                <div className="rounded-sm border border-helios-line bg-helios-deep">
                  <TrackLayout track={AUTOCROSS_2026_VISUAL} />
                </div>
                <div className="rounded-sm border border-helios-line bg-helios-deep">
                  <TrackLayout track={ENDURANCE_2026_VISUAL} />
                </div>
              </div>
              <p className="px-3 pb-2 text-[9px] leading-tight text-helios-muted">
                Real traced 2026 layouts (display only — the lap sim integrates the radius profile, not these).
                Centerline colored by local corner tightness; the surface is the ~3.5 m course width.
              </p>
            </section>

            {/* Tractive-effort map */}
            <section className="rounded-sm border border-helios-line bg-helios-base">
              {tractive && (
                <LinePlot
                  title="tractive effort vs speed"
                  xs={tractive.speedsMps.map((v) => v * 3.6)}
                  series={tractiveSeries(tractive)}
                  xLabel="km/h"
                  yLabel="N"
                  height={360}
                />
              )}
            </section>

            {/* Acceleration */}
            <section className="rounded-sm border border-helios-line bg-helios-base">
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-helios-line px-3 py-2">
                <span className="text-[10px] uppercase tracking-wider text-helios-dim">Acceleration (75 m)</span>
                <Stat label="time" value={accel ? `${accel.timeS.toFixed(3)} s` : "—"} highlight />
                <Stat label="trap" value={accel ? `${(accel.trapSpeedMps * 3.6).toFixed(1)} km/h` : "—"} />
                <Stat label="finish" value={accel ? `gear ${accel.finishGear}` : "—"} />
              </div>
              {accel && accel.shiftPoints.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 border-b border-helios-line px-3 py-1.5 text-[10px]">
                  <span className="uppercase tracking-wider text-helios-muted">shift points</span>
                  {accel.shiftPoints.map((sp, i) => (
                    <span
                      key={i}
                      className="rounded-sm border border-asu-gold/40 px-1.5 py-0.5 font-mono text-asu-gold"
                      title={`lands at ${sp.landRpm.toFixed(0)} rpm in gear ${sp.toGear}, ${sp.distanceM.toFixed(1)} m`}
                    >
                      {sp.fromGear}→{sp.toGear} @ {(sp.speedMps * 3.6).toFixed(0)} km/h · {sp.shiftRpm.toFixed(0)} rpm
                    </span>
                  ))}
                  <span className="text-helios-muted">· finish in gear {accel.finishGear}</span>
                </div>
              )}
              {accel && (
                <LinePlot
                  title="launch — speed & rpm vs distance"
                  xs={accel.trace.map((s) => s.x)}
                  series={[
                    { label: "speed (km/h)", y: accel.trace.map((s) => s.v * 3.6), color: "#4FC3F7" },
                    { label: "rpm", y: accel.trace.map((s) => s.rpm), color: "#FFC627", axis: "y2" },
                  ]}
                  xLabel="distance (m)"
                  yLabel="km/h"
                  y2Label="rpm"
                  height={300}
                />
              )}
              {accel && !accel.finished && (
                <p className="px-3 pb-2 text-[10px] text-amber-300">
                  Did not reach 75 m within the time limit — check gearing / torque curve.
                </p>
              )}
            </section>

            {/* Skidpad gear/RPM readout */}
            <section className="rounded-sm border border-helios-line bg-helios-base">
              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-b border-helios-line px-3 py-2">
                <span className="text-[10px] uppercase tracking-wider text-helios-dim">Skidpad gear / rpm</span>
                <label className="flex items-center gap-1 text-[9px] uppercase tracking-wider text-helios-muted">
                  target time (s)
                  <input
                    type="number"
                    step={0.01}
                    value={skidpadTime}
                    onChange={(e) => {
                      const n = parseFloat(e.target.value);
                      if (Number.isFinite(n) && n > 0) setSkidpadTime(n);
                    }}
                    className="w-16 rounded-sm border border-helios-line bg-helios-deep px-1.5 py-0.5 font-mono text-[11px] text-helios-text focus:border-asu-gold focus:outline-none"
                  />
                </label>
                <Stat label="radius" value={`${skid.radiusM.toFixed(2)} m`} />
                <Stat label="speed" value={`${skid.speedKph.toFixed(1)} km/h`} highlight />
                <Stat label="lateral" value={`${skid.lateralG.toFixed(2)} g`} />
                <span
                  className="flex items-baseline gap-1"
                  title="Grip-model PREDICTION at the 9.125 m skidpad path — the cleanest grip validation (no aero, no line, no engine). Real anchors: SDM26 5.02 s (comp, stickers), SDM25 4.98 s (scrubbed)."
                >
                  <span className="text-[9px] uppercase tracking-wider text-helios-muted">model predicts</span>
                  <span className="font-mono text-[13px] tabular-nums text-asu-gold">
                    {predictSkidpad(vehicle).timeS.toFixed(2)} s
                  </span>
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 p-3 sm:grid-cols-6">
                {skid.perGear.map((g) => {
                  const inBand = g.rpm <= vehicle.revLimitRpm && g.rpm >= 0.5 * vehicle.shiftRpm;
                  return (
                    <div
                      key={g.gear}
                      className={
                        "rounded-sm border px-2 py-1.5 text-center " +
                        (inBand ? "border-asu-gold/50 bg-asu-gold/5" : "border-helios-line")
                      }
                    >
                      <div className="text-[9px] uppercase tracking-wider text-helios-muted">gear {g.gear}</div>
                      <div className="font-mono text-[13px] text-helios-text">{g.rpm.toFixed(0)}</div>
                      <div className="text-[8px] text-helios-muted">rpm</div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

function tractiveSeries(tractive: NonNullable<ReturnType<typeof tractiveMap>>): LineSeries[] {
  const gears: LineSeries[] = tractive.perGearForce.map((y, i) => ({
    label: `g${i + 1}`,
    y,
    color: GEAR_COLORS[i % GEAR_COLORS.length],
    width: 1,
    showPoints: false,
  }));
  return [
    ...gears,
    { label: "envelope", y: tractive.envelopeForce, color: "#FAFAFA", width: 2, showPoints: false },
    {
      label: "traction limit",
      y: tractive.tractionLimit,
      color: "#FF6B6B",
      width: 1,
      showPoints: false,
    },
    { label: "drag + roll", y: tractive.resistance, color: tc("muted"), width: 1, showPoints: false },
  ];
}

function ptsStr(p: number | null): string {
  return p != null ? p.toFixed(1) : "—";
}

/** Model-predicted lap telemetry for autocross + endurance, side by side. Pulls
 *  everything the 2D sim now exposes: avg/max RPM, shift count, peak g's, time
 *  on throttle, top/avg speed, and a per-gear time-usage bar. */
function TelemetrySection({ events }: { events: EventScores }) {
  return (
    <section className="rounded-sm border border-helios-line bg-helios-base">
      <div className="flex items-center justify-between border-b border-helios-line px-3 py-2">
        <span className="text-[10px] uppercase tracking-wider text-asu-gold">Lap telemetry — model predictions</span>
        <span className="text-[9px] text-helios-muted">gear-explicit QSS sim</span>
      </div>
      <div className="grid grid-cols-1 gap-3 p-3 md:grid-cols-2">
        <TelemetryCard label="Autocross" lapTimeS={events.autocross.lapTimeS} tm={events.autocross.telemetry} />
        <TelemetryCard label="Endurance" lapTimeS={events.endurance.lapTimeS} tm={events.endurance.telemetry} perLap />
      </div>
    </section>
  );
}

function TelemetryCard({
  label, lapTimeS, tm, perLap,
}: {
  label: string;
  lapTimeS: number;
  tm: LapTelemetry;
  perLap?: boolean;
}) {
  return (
    <div className="rounded-sm border border-helios-line bg-helios-deep p-2.5">
      <div className="mb-2 flex items-baseline justify-between">
        <span className="text-[11px] uppercase tracking-wider text-helios-text">{label}</span>
        <span className="font-mono text-[12px] text-asu-gold">
          {lapTimeS.toFixed(2)} s{perLap ? "/lap" : ""}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
        <Stat label="avg rpm" value={tm.avgRpm.toFixed(0)} highlight />
        <Stat label="max rpm" value={tm.maxRpm.toFixed(0)} />
        <Stat label="shifts" value={String(tm.shiftCount)} />
        <Stat label="top spd" value={`${tm.vMaxKph.toFixed(0)} km/h`} />
        <Stat label="min spd" value={`${tm.vMinKph.toFixed(0)} km/h`} />
        <Stat label="on throttle" value={`${(tm.pctOnThrottle * 100).toFixed(0)}%`} />
        <Stat label="power-ltd" value={`${(tm.pctPowerLimited * 100).toFixed(0)}%`} highlight />
        <Stat label="corner-ltd" value={`${(tm.pctCornerLimited * 100).toFixed(0)}%`} />
        <Stat label="max lat" value={`${tm.maxLatG.toFixed(2)} g`} />
        <Stat label="max accel" value={`${tm.maxAccelG.toFixed(2)} g`} />
        <Stat label="max brake" value={`${tm.maxBrakeG.toFixed(2)} g`} />
        {tm.balanceMargin != null && (
          <span
            className="flex items-baseline gap-1"
            title="Mean axle-capacity margin while corner-limited: how much spare grip the NON-limiting axle holds. loose = rear axle limits (front has spare); push = front limits. Small % = nearly neutral."
          >
            <span className="text-[9px] uppercase tracking-wider text-helios-muted">balance</span>
            <span className="font-mono text-[13px] tabular-nums text-asu-gold">
              {Math.abs(tm.balanceMargin) < 0.015
                ? "neutral"
                : tm.balanceMargin > 0
                  ? `loose ${(tm.balanceMargin * 100).toFixed(1)}%`
                  : `push ${(-tm.balanceMargin * 100).toFixed(1)}%`}
            </span>
          </span>
        )}
      </div>
      <GearUsageBar frac={tm.timeInGearFrac} />
    </div>
  );
}

/** Horizontal stacked bar of time spent in each gear (colored g1…gN). */
function GearUsageBar({ frac }: { frac: number[] }) {
  const total = frac.reduce((a, b) => a + b, 0) || 1;
  return (
    <div className="mt-2.5">
      <div className="mb-1 text-[8px] uppercase tracking-wider text-helios-muted">time in gear</div>
      <div className="flex h-3 w-full overflow-hidden rounded-sm border border-helios-line">
        {frac.map((f, i) => {
          const pct = (f / total) * 100;
          if (pct < 0.5) return null;
          return (
            <div
              key={i}
              style={{ width: `${pct}%`, background: GEAR_COLORS[i % GEAR_COLORS.length] }}
              title={`gear ${i + 1}: ${pct.toFixed(0)}% of lap time`}
              className="flex items-center justify-center text-[7px] font-mono text-black/70"
            >
              {pct >= 9 ? i + 1 : ""}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function EventsSection({
  events,
  baseline,
  onBaseline,
}: {
  events: EventScores | null;
  baseline: ReferenceBaseline;
  onBaseline: (b: ReferenceBaseline) => void;
}) {
  const set = (patch: Partial<ReferenceBaseline>) => onBaseline({ ...baseline, ...patch });
  return (
    <section className="rounded-sm border border-helios-line bg-helios-base">
      <div className="flex items-center justify-between border-b border-helios-line px-3 py-2">
        <span className="text-[10px] uppercase tracking-wider text-asu-gold">FSAE events — projected</span>
        <button
          type="button"
          onClick={() => onBaseline(REFERENCE_2026)}
          className="rounded-sm border border-helios-line px-2 py-0.5 text-[9px] uppercase tracking-wider text-helios-dim hover:border-asu-gold hover:text-asu-gold"
        >
          Load 2026 reference
        </button>
      </div>
      <div className="grid grid-cols-2 gap-2 border-b border-helios-line p-3 sm:grid-cols-4">
        <BaselineField label="accel Tmin (s)" value={baseline.accelTMin} onChange={(n) => set({ accelTMin: n })} />
        <BaselineField label="autocross Tmin (s)" value={baseline.autocrossTMin} onChange={(n) => set({ autocrossTMin: n })} />
        <BaselineField label="enduro Tmin/lap (s)" value={baseline.enduranceTMin} onChange={(n) => set({ enduranceTMin: n })} />
        <BaselineField label="CO₂ min/lap (kg)" value={baseline.co2MinPerLap} onChange={(n) => set({ co2MinPerLap: n })} />
        <BaselineField label="CO₂ cap/lap (kg)" value={baseline.co2MaxPerLap} onChange={(n) => set({ co2MaxPerLap: n })} />
        <BaselineField label="EF min (field)" value={baseline.effMin ?? null} onChange={(n) => set({ effMin: n })} />
        <BaselineField label="EF max (field)" value={baseline.effMax ?? null} onChange={(n) => set({ effMax: n })} />
      </div>
      {events ? (
        <>
          <table className="w-full text-left font-mono text-[11px]">
            <thead className="bg-helios-deep text-[9px] uppercase tracking-wider text-helios-muted">
              <tr className="[&>th]:px-3 [&>th]:py-1.5 [&>th]:font-normal">
                <th>event</th>
                <th>sim metric</th>
                <th className="text-right">proj. points</th>
              </tr>
            </thead>
            <tbody className="[&>tr]:border-t [&>tr]:border-helios-panel [&>tr>td]:px-3 [&>tr>td]:py-1.5">
              <tr>
                <td className="text-helios-dim">Acceleration</td>
                <td>{events.accel.timeS.toFixed(3)} s</td>
                <td className="text-right text-helios-text">{ptsStr(events.accel.points)} <span className="text-helios-muted">/ 100</span></td>
              </tr>
              <tr>
                <td className="text-helios-dim">Autocross</td>
                <td>{events.autocross.lapTimeS.toFixed(2)} s/lap</td>
                <td className="text-right text-helios-text">{ptsStr(events.autocross.points)} <span className="text-helios-muted">/ 125</span></td>
              </tr>
              <tr>
                <td className="text-helios-dim">Endurance</td>
                <td>
                  {events.endurance.lapTimeS.toFixed(2)} s/lap ·{" "}
                  {(events.endurance.co2KgPerLap * 1000).toFixed(0)} g CO₂/lap
                </td>
                <td className="text-right text-helios-text">{ptsStr(events.endurance.points)} <span className="text-helios-muted">/ 275</span></td>
              </tr>
              <tr>
                <td className="text-helios-dim">Efficiency</td>
                <td>factor {events.efficiency.factor != null ? events.efficiency.factor.toFixed(3) : "—"}</td>
                <td className="text-right text-helios-text">{ptsStr(events.efficiency.points)} <span className="text-helios-muted">/ 100</span></td>
              </tr>
              <tr className="bg-helios-panel">
                <td className="text-helios-text">Total (modeled)</td>
                <td className="text-helios-muted">skidpad not modeled</td>
                <td className="text-right text-[13px] text-asu-gold">
                  {events.totalPoints != null ? events.totalPoints.toFixed(1) : "—"}
                </td>
              </tr>
            </tbody>
          </table>
          <p className="px-3 py-2 text-[10px] text-helios-muted">
            Autocross 2026 ({AX_LEN_M.toFixed(0)} m, flat-out) and Endurance 2026 ({EN_LEN_KM.toFixed(2)} km/lap, race-paced) — real 2026 layouts. Model calibrated to SDM26's autocross (42.9 s) and the field's endurance/efficiency (Mines CBR600RR/E85). Lap times are estimates; points project against the 2026 field anchors above.
          </p>
        </>
      ) : (
        <p className="p-4 text-[11px] text-helios-muted">Select a study with a torque curve.</p>
      )}
    </section>
  );
}

function BaselineField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | null;
  onChange: (n: number | null) => void;
}) {
  return (
    <label className="flex flex-col gap-0.5">
      <span className="text-[9px] uppercase tracking-wider text-helios-muted">{label}</span>
      <input
        type="number"
        step={0.01}
        value={value ?? ""}
        placeholder="—"
        onChange={(e) => {
          const n = parseFloat(e.target.value);
          onChange(Number.isFinite(n) ? n : null);
        }}
        className="w-full rounded-sm border border-helios-line bg-helios-deep px-2 py-1 font-mono text-[11px] text-helios-text focus:border-asu-gold focus:outline-none"
      />
    </label>
  );
}

function Stat({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <span className="flex items-baseline gap-1">
      <span className="text-[9px] uppercase tracking-wider text-helios-muted">{label}</span>
      <span className={"font-mono tabular-nums " + (highlight ? "text-[13px] text-asu-gold" : "text-[11px] text-helios-text")}>
        {value}
      </span>
    </span>
  );
}

function VehicleEditor({
  vehicle,
  onChange,
  resetTo,
}: {
  vehicle: VehicleConfig;
  onChange: (v: VehicleConfig) => void;
  resetTo: VehicleConfig;
}) {
  const set = (patch: Partial<VehicleConfig>) => onChange({ ...vehicle, ...patch });
  const [tirError, setTirError] = useState<string | null>(null);
  const [teamMsg, setTeamMsg] = useState<string | null>(null);

  // Team simulation-data folder: tire/*.tir + aero/*-aero-map.csv in one
  // pick. The path persists so the data can be re-applied next session.
  async function importTeamData(dirOverride?: string) {
    setTeamMsg(null);
    try {
      const dir = dirOverride ?? (await openDirectory());
      if (!dir) return;
      const td = await loadTeamData(dir, vehicle.name);
      const patch: Partial<VehicleConfig> = {};
      const applied: string[] = [];
      if (td.tire) {
        patch.tire = { ...td.tire, scale: vehicle.tire?.scale ?? td.tire.scale, scaleLong: vehicle.tire?.scaleLong ?? td.tire.scaleLong };
        applied.push(`tire ${td.tireFile}`);
      }
      if (td.aero) {
        patch.claM2 = td.aero.claM2;
        patch.cdaM2 = td.aero.cdaM2;
        if (Number.isFinite(td.aero.aeroFrontFrac) && vehicle.roll) {
          patch.roll = { ...vehicle.roll, aeroFrontFrac: td.aero.aeroFrontFrac };
        }
        applied.push(`aero ${td.aeroFile} (ClA ${td.aero.claM2.toFixed(2)} / CdA ${td.aero.cdaM2.toFixed(2)})`);
      }
      onChange({ ...vehicle, ...patch });
      localStorage.setItem("helios.cfd.teamDataDir", dir);
      setTeamMsg(
        applied.length ? `loaded: ${applied.join(" · ")}${td.notes.length ? ` — ${td.notes.join("; ")}` : ""}` : `nothing usable found — ${td.notes.join("; ")}`,
      );
    } catch (e) {
      setTeamMsg(e instanceof Error ? e.message : String(e));
    }
  }
  const rememberedDir = localStorage.getItem("helios.cfd.teamDataDir");

  async function importTir() {
    setTirError(null);
    try {
      const picked = await openTextFile("tir");
      if (!picked) return;
      const label = picked.path.split(/[\\/]/).pop() ?? picked.path;
      // Surface scale: TTC flat-belt grip never fully transfers to asphalt;
      // start at the literature-typical 0.7 and tune via the field below.
      onChange({ ...vehicle, tire: distillTir(picked.contents, label, vehicle.tire?.scale ?? 0.7) });
    } catch (err) {
      setTirError(err instanceof Error ? err.message : String(err));
    }
  }

  // Peak μ readout at static per-tire load — the sanity check on the fit.
  const fzStatic = (vehicle.massKg * G) / 4;
  const tire = vehicle.tire;

  return (
    <section className="mb-3 rounded-sm border border-helios-line bg-helios-base">
      <div className="flex items-center justify-between border-b border-helios-line px-3 py-2">
        <span className="text-[10px] uppercase tracking-wider text-helios-dim">Vehicle setup — {vehicle.name}</span>
        <button
          type="button"
          onClick={() => onChange(resetTo)}
          className="rounded-sm border border-helios-line px-2 py-0.5 text-[10px] uppercase tracking-wider text-helios-dim hover:border-asu-gold hover:text-asu-gold"
        >
          Reset to {resetTo.name}
        </button>
      </div>
      {/* Measured tire model (.tir) + team data folder. Proprietary data —
          lives only in local app state, never in the repo. */}
      <div className="flex flex-wrap items-end gap-3 border-b border-helios-line px-3 py-2">
        <button
          type="button"
          onClick={() => void importTeamData()}
          title={
            "Pick the team Simulation Data folder — loads tire/*.tir and aero/<car>-aero-map.csv automatically." +
            (rememberedDir ? `\nRemembered: ${rememberedDir}` : "")
          }
          className="rounded-sm border border-asu-gold/50 px-2 py-1 text-[10px] uppercase tracking-wider text-asu-gold hover:bg-asu-gold/10"
        >
          Load team data…
        </button>
        {rememberedDir && (
          <button
            type="button"
            onClick={() => void importTeamData(rememberedDir)}
            title={`Re-apply from ${rememberedDir}`}
            className="rounded-sm border border-helios-line px-2 py-1 text-[10px] uppercase tracking-wider text-helios-dim hover:border-asu-gold hover:text-asu-gold"
          >
            ↻ reload
          </button>
        )}
        <button
          type="button"
          onClick={() => void importTir()}
          className="rounded-sm border border-helios-line px-2 py-1 text-[10px] uppercase tracking-wider text-helios-dim hover:border-asu-gold hover:text-asu-gold"
        >
          {tire ? "Replace tire model…" : "Import tire model (.tir)…"}
        </button>
        {tire && (
          <>
            <span className="pb-1 font-mono text-[10px] text-[#CE93D8]" title="Imported Pacejka MF6.x peak-friction fit">
              {tire.label}
            </span>
            <span
              className="pb-1 font-mono text-[10px] tabular-nums text-helios-text"
              title="Peak friction at static per-tire load, surface scale included. Sanity-check against expectations — a .tir fit is only as good as its data."
            >
              μ_lat {tirMuLat(tire, fzStatic).toFixed(2)} · μ_long {tirMuLong(tire, fzStatic).toFixed(2)} @ static
            </span>
            <NumField
              label="lat scale"
              value={tire.scale}
              step={0.005}
              onChange={(n) => set({ tire: { ...tire, scale: n } })}
            />
            <NumField
              label="long scale"
              value={tire.scaleLong ?? tire.scale}
              step={0.005}
              onChange={(n) => set({ tire: { ...tire, scaleLong: n } })}
            />
            <button
              type="button"
              aria-label={`Remove tire model ${tire.label}`}
              onClick={() => {
                const { tire: _drop, ...rest } = vehicle;
                onChange(rest as VehicleConfig);
              }}
              className="mb-1 rounded-sm border border-helios-line px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-helios-muted hover:border-[#FF5252] hover:text-[#FF5252]"
            >
              remove
            </button>
          </>
        )}
        {!tire && (
          <span className="pb-1 text-[9px] text-helios-muted">
            no tire model — using μ lat/long + load-sensitivity below
          </span>
        )}
        {tirError && <span className="pb-1 text-[10px] text-[#FF5252]">{tirError}</span>}
        {teamMsg && <span className="basis-full pb-1 font-mono text-[9px] text-[#A5D6A7]">{teamMsg}</span>}
      </div>
      {tire && <TireMuChart tire={tire} fzStatic={fzStatic} />}
      {/* Roll balance (per-axle cornering limit) — from the team's ARB/RSD
          calculators. RSD front is the ARB-setting knob (SDM26 combos span
          ~0.38–0.60). */}
      {vehicle.roll && (
        <div className="flex flex-wrap items-end gap-3 border-b border-helios-line px-3 py-2">
          <span className="pb-1 text-[9px] uppercase tracking-wider text-helios-muted">roll balance</span>
          <NumField label="RSD front" value={vehicle.roll.rsdFront} step={0.005}
            onChange={(n) => set({ roll: { ...vehicle.roll!, rsdFront: n } })} />
          <NumField label="roll arm" unit="m" value={vehicle.roll.hRollArmM} step={0.005}
            onChange={(n) => set({ roll: { ...vehicle.roll!, hRollArmM: n } })} />
          <NumField label="RC front" unit="m" value={vehicle.roll.rcFrontM} step={0.001}
            onChange={(n) => set({ roll: { ...vehicle.roll!, rcFrontM: n } })} />
          <NumField label="RC rear" unit="m" value={vehicle.roll.rcRearM} step={0.001}
            onChange={(n) => set({ roll: { ...vehicle.roll!, rcRearM: n } })} />
          <NumField label="aero front" value={vehicle.roll.aeroFrontFrac} step={0.01}
            onChange={(n) => set({ roll: { ...vehicle.roll!, aeroFrontFrac: n } })} />
          <span className="pb-1 text-[9px] text-helios-muted" title="Per-axle cornering limit active: the lap sim saturates whichever axle gives up first (see lap telemetry balance readout)">
            per-axle limit active
          </span>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2 p-3 sm:grid-cols-4 lg:grid-cols-6">
        <NumField label="mass" unit="kg" value={vehicle.massKg} step={1} min={1} onChange={(n) => set({ massKg: n })} />
        <NumField label="front wt" value={vehicle.weightDistFront} step={0.01} onChange={(n) => set({ weightDistFront: n })} />
        <NumField label="CG height" unit="m" value={vehicle.cgHeightM} step={0.005} min={0.01} onChange={(n) => set({ cgHeightM: n })} />
        <NumField label="μ long" value={vehicle.muLong} step={0.05} onChange={(n) => set({ muLong: n })}
          disabled={!!tire} disabledHint="Overridden by the imported tire model — remove it to use this" />
        <NumField label="μ lat" value={vehicle.muLat} step={0.05} onChange={(n) => set({ muLat: n })}
          disabled={!!tire} disabledHint="Overridden by the imported tire model — remove it to use this" />
        <div className="flex items-end gap-2">
          <NumField label="tire load sens" value={vehicle.tireLoadSensitivity} step={0.01} onChange={(n) => set({ tireLoadSensitivity: n })}
            disabled={!!tire} disabledHint="Overridden by the imported tire model — remove it to use this" />
          {/* Same exponent, in the vehicle team's units: grip lost per load
              doubling = (1 − 2^(−sens))·100 (see loadSensitivity.ts). */}
          {!tire && Number.isFinite(vehicle.tireLoadSensitivity) && (
            <span
              className="mb-1.5 whitespace-nowrap font-mono text-[9px] tabular-nums text-helios-dim"
              title="μ drop per load DOUBLING implied by the load-sensitivity exponent — the affordance the lap-sim VD sweep uses"
            >
              ≈ {dropoffPctFromSens(vehicle.tireLoadSensitivity).toFixed(1)}% µ drop/doubling
            </span>
          )}
        </div>
        <NumField label="CdA" unit="m²" value={vehicle.cdaM2} step={0.01} onChange={(n) => set({ cdaM2: n })} />
        <NumField label="ρ air" unit="kg/m³" value={vehicle.airDensityKgM3} step={0.01} min={0.1} onChange={(n) => set({ airDensityKgM3: n })} />
        <NumField label="Crr" value={vehicle.crr} step={0.005} onChange={(n) => set({ crr: n })} />
        <NumField label="driveline η" value={vehicle.drivetrainEff} step={0.01} min={0.1} onChange={(n) => set({ drivetrainEff: n })} />
        <NumField label="track" unit="m" value={vehicle.trackWidthM} step={0.01} min={0.1} onChange={(n) => set({ trackWidthM: n })} />
        <NumField label="wheelbase" unit="m" value={vehicle.wheelbaseM} step={0.01} min={0.1} onChange={(n) => set({ wheelbaseM: n })} />
        <NumField label="shift" unit="rpm" value={vehicle.shiftRpm} step={100} onChange={(n) => set({ shiftRpm: n })} />
        <NumField label="rev limit" unit="rpm" value={vehicle.revLimitRpm} step={100} onChange={(n) => set({ revLimitRpm: n })} />
        <NumField label="shift time" unit="s" value={vehicle.shiftTimeS} step={0.01} onChange={(n) => set({ shiftTimeS: n })} />
      </div>
      <div className="border-t border-helios-line px-3 py-2">
        <div className="mb-2 flex flex-wrap items-end gap-3">
          <NumField label="final drive" value={vehicle.finalDrive} step={0.05} onChange={(n) => set({ finalDrive: n })} />
          <NumField label="primary" value={vehicle.primaryReduction} step={0.001} onChange={(n) => set({ primaryReduction: n })} />
          <NumField label="tire r" unit="m" value={vehicle.tireRadiusM} step={0.005} min={0.01} onChange={(n) => set({ tireRadiusM: n })} />
          <span className="pb-1.5 text-[9px] uppercase tracking-wider text-helios-muted">
            top {(topSpeedMps(vehicle) * 3.6).toFixed(0)} km/h
          </span>
        </div>
        <div className="mb-1 text-[9px] uppercase tracking-wider text-helios-muted">gearbox ratios (1st → top)</div>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
          {vehicle.gearRatios.map((r, i) => (
            <NumField
              key={i}
              label={`g${i + 1}`}
              value={r}
              step={0.001}
              onChange={(val) =>
                set({ gearRatios: vehicle.gearRatios.map((rr, j) => (j === i ? val : rr)) })
              }
            />
          ))}
        </div>
      </div>
    </section>
  );
}

function NumField({
  label,
  value,
  onChange,
  step = 1,
  min,
  unit,
  disabled,
  disabledHint,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  step?: number;
  /** Reject values below this (guards physical quantities used as divisors —
   *  0/negative mass, track, etc. would turn sim results into NaN). */
  min?: number;
  unit?: string;
  disabled?: boolean;
  disabledHint?: string;
}) {
  return (
    <label
      className={"flex flex-col gap-0.5" + (disabled ? " opacity-40" : "")}
      title={disabled ? disabledHint : undefined}
    >
      <span className="text-[9px] uppercase tracking-wider text-helios-muted">
        {label}
        {unit ? ` (${unit})` : ""}
      </span>
      <input
        type="number"
        step={step}
        min={min}
        value={value}
        disabled={disabled}
        onChange={(e) => {
          const n = parseFloat(e.target.value);
          if (Number.isFinite(n) && (min === undefined || n >= min)) onChange(n);
        }}
        className="w-full rounded-sm border border-helios-line bg-helios-deep px-2 py-1 font-mono text-[11px] text-helios-text focus:border-asu-gold focus:outline-none disabled:cursor-not-allowed"
      />
    </label>
  );
}

// ---- Tire μ(Fz) mini-chart ---------------------------------------------------
// The suspension team's view of what the sim actually uses: peak friction vs
// per-tire vertical load from the imported fit, with the static load marked.
// Derived from proprietary fit data — rendered live, never persisted/exported.
function TireMuChart({ tire, fzStatic }: { tire: NonNullable<VehicleConfig["tire"]>; fzStatic: number }) {
  const data = useMemo(() => {
    const xs: number[] = [];
    const lat: number[] = [];
    const long: number[] = [];
    for (let fz = 150; fz <= 2500; fz += 50) {
      xs.push(fz);
      lat.push(tirMuLat(tire, fz));
      long.push(tirMuLong(tire, fz));
    }
    return { xs, lat, long };
  }, [tire]);
  return (
    <div className="border-b border-helios-line px-2 pb-1">
      <LinePlot
        title="tire peak μ vs load (track-scaled)"
        xs={data.xs}
        series={[
          { label: "μ lateral", y: data.lat, color: "#FFC627", showPoints: false },
          { label: "μ longitudinal", y: data.long, color: "#4FC3F7", showPoints: false },
          {
            label: "static load/tire",
            xs: [fzStatic, fzStatic],
            y: [Math.min(...data.lat, ...data.long), Math.max(...data.lat, ...data.long)],
            color: "#CE93D8",
            width: 1,
            showPoints: false,
          } satisfies LineSeries,
        ]}
        xLabel="Fz per tire (N)"
        yLabel="μ"
        height={180}
      />
    </div>
  );
}

// ---- Design sensitivities ----------------------------------------------------
// One-at-a-time design levers (mass, aero, grip, driveline, shift, CG) re-run
// through the FULL scoring chain and ranked by Δpoints — "what should the team
// work on next", straight from the model. Collapsed; computes on first expand.
function SensitivitySection({
  curve, vehicle, baseline, fuelMap,
}: {
  curve: TorqueCurve;
  vehicle: VehicleConfig;
  baseline: ReferenceBaseline;
  fuelMap?: EngineFuelMap;
}) {
  const [open, setOpen] = useState(false);
  const result = useMemo(
    () => (open && curve.length ? designSensitivities(curve, vehicle, baseline, { fuelMap }) : null),
    [open, curve, vehicle, baseline, fuelMap],
  );
  const havePts = result != null && result.rows.some((r) => r.dPoints != null);
  const fmtD = (d: number, unit: string, invertGood = false) => {
    const good = invertGood ? d > 0 : d < 0;
    return (
      <span className={good ? "text-[#A5D6A7]" : d === 0 ? "text-helios-muted" : "text-[#FF8A65]"}>
        {d >= 0 ? "+" : ""}{d.toFixed(unit === "pts" ? 1 : 3)} {unit}
      </span>
    );
  };
  return (
    <section className="rounded-sm border border-helios-line bg-helios-base">
      <div className="flex flex-wrap items-center gap-2 border-b border-helios-line px-3 py-2">
        <span className="text-[10px] uppercase tracking-wider text-asu-gold">Design sensitivities</span>
        <span className="text-[9px] text-helios-muted">
          one realistic step per lever, full scoring chain, ranked by payoff
        </span>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="ml-auto rounded-sm border border-helios-line px-2 py-1 text-[10px] uppercase tracking-wider text-helios-dim hover:border-asu-gold hover:text-asu-gold"
        >
          {open ? "Hide" : "Analyze"}
        </button>
      </div>
      {open && result && (
        <div className="p-2">
          <table className="w-full text-left font-mono text-[10px]">
            <caption className="sr-only">Design levers ranked by projected points gained</caption>
            <thead className="bg-helios-deep text-[9px] uppercase tracking-wider text-helios-muted">
              <tr className="[&>th]:px-2 [&>th]:py-1 [&>th]:font-normal">
                <th>change</th>
                <th className="text-right">Δ autocross</th>
                <th className="text-right">Δ endurance</th>
                <th className="text-right">Δ accel</th>
                {havePts && <th className="text-right">Δ total pts</th>}
              </tr>
            </thead>
            <tbody>
              {result.rows.map((r: SensitivityRow) => (
                <tr key={r.key} className="border-t border-helios-panel text-helios-dim">
                  <td className="px-2 py-1 text-helios-text">{r.label}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{fmtD(r.dAxS, "s")}</td>
                  <td className="px-2 py-1 text-right tabular-nums">{fmtD(r.dEnS, "s")}</td>
                  <td className="px-2 py-1 text-right tabular-nums">
                    {fmtD(r.events.accel.timeS - result.base.accel.timeS, "s")}
                  </td>
                  {havePts && (
                    <td className="px-2 py-1 text-right tabular-nums text-[12px]">
                      {r.dPoints != null ? fmtD(r.dPoints, "pts", true) : "—"}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="px-2 pt-1.5 text-[9px] leading-tight text-helios-muted">
            One lever at a time vs the current setup (no interactions). Green = improvement.
            {!havePts && " Set a reference baseline above to rank in points instead of seconds."}
            {" "}Grip step scales the {vehicle.tire ? "imported tire's surface scales" : "μ constants"} —
            read it as compound/pressure/setup gains.
          </p>
        </div>
      )}
    </section>
  );
}

// ---- Final-drive (sprocket) optimizer ---------------------------------------
// Roadmap #1: gap attribution showed FD dominates endurance while a sprocket
// swap is the cheapest hardware change. Sweeps every real tooth combination
// through computeEvents (interactive post vCorner-memo) and plots total FSAE
// points vs FD, annotated in teeth. Collapsed by default — the sweep runs on
// first expand. The explicit `{ ...vehicle, finalDrive }` override happens
// AFTER vehicleForCar identity resolution (don't fight the preset).
function FdOptimizerSection({
  curve, vehicle, baseline, fuelMap,
}: {
  curve: TorqueCurve;
  vehicle: VehicleConfig;
  baseline: ReferenceBaseline;
  fuelMap?: EngineFuelMap;
}) {
  const [open, setOpen] = useState(false);

  const rows = useMemo<FdSweepRow[] | null>(() => {
    if (!open || curve.length === 0) return null;
    return sweepFinalDrive(curve, vehicle, baseline, undefined, { fuelMap });
  }, [open, curve, vehicle, baseline, fuelMap]);

  const scored = rows?.filter((r) => r.events.totalPoints != null) ?? [];
  const havePoints = scored.length > 0;
  // Rank by total points when scorable, else by endurance lap time.
  const ranked = rows
    ? [...rows].sort((a, b) =>
        havePoints
          ? (b.events.totalPoints ?? -Infinity) - (a.events.totalPoints ?? -Infinity)
          : a.events.endurance.lapTimeS - b.events.endurance.lapTimeS)
    : [];
  const best = ranked[0] ?? null;
  // The row the car is on today (nearest swept ratio to the vehicle's FD).
  const current = rows
    ? rows.reduce((c, r) => (Math.abs(r.fd - vehicle.finalDrive) < Math.abs(c.fd - vehicle.finalDrive) ? r : c))
    : null;

  return (
    <section className="rounded-sm border border-helios-line bg-helios-base">
      <div className="flex flex-wrap items-center gap-2 border-b border-helios-line px-3 py-2">
        <span className="text-[10px] uppercase tracking-wider text-asu-gold">Final-drive optimizer</span>
        <span className="text-[9px] text-helios-muted">
          sprocket sweep · current FD {vehicle.finalDrive.toFixed(2)} · same scoring chain as the events table
        </span>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="ml-auto rounded-sm border border-helios-line px-2 py-1 text-[10px] uppercase tracking-wider text-helios-dim hover:border-asu-gold hover:text-asu-gold"
        >
          {open ? "Hide" : "Sweep sprockets"}
        </button>
      </div>

      {open && rows && (
        <div className="flex flex-col gap-2 p-2">
          {havePoints ? (
            <LinePlot
              title="total FSAE points vs final drive"
              xs={scored.map((r) => r.fd)}
              series={[
                { label: "total pts", y: scored.map((r) => r.events.totalPoints as number), color: "#FFC627", showPoints: true },
                ...(current && current.events.totalPoints != null ? [{
                  label: `current (${vehicle.finalDrive.toFixed(2)})`,
                  xs: [current.fd], y: [current.events.totalPoints], color: "#4FC3F7", showPoints: true,
                } satisfies LineSeries] : []),
              ]}
              xLabel="final drive (rear/front)" yLabel="pts" height={260}
            />
          ) : (
            <p className="px-2 py-3 text-[10px] text-helios-muted">
              No reference baseline → no points to rank. Set one in the events table above;
              the table below ranks by endurance lap time meanwhile.
            </p>
          )}

          <table className="w-full text-left font-mono text-[10px]">
            <caption className="sr-only">Top final-drive options ranked by total FSAE points</caption>
            <thead className="bg-helios-deep text-[9px] uppercase tracking-wider text-helios-muted">
              <tr className="[&>th]:px-2 [&>th]:py-1 [&>th]:font-normal">
                <th>FD</th>
                <th>teeth (rear/front)</th>
                <th className="text-right">accel (s)</th>
                <th className="text-right">AX (s)</th>
                <th className="text-right">EN (s/lap)</th>
                <th className="text-right">eff pts</th>
                <th className="text-right">total pts</th>
                <th className="text-right">Δ vs current</th>
              </tr>
            </thead>
            <tbody>
              {ranked.slice(0, 8).map((r) => {
                const isCurrent = current != null && r.fd === current.fd;
                const isBest = best != null && r.fd === best.fd;
                const dTotal =
                  r.events.totalPoints != null && current?.events.totalPoints != null
                    ? r.events.totalPoints - current.events.totalPoints
                    : null;
                return (
                  <tr
                    key={r.fd}
                    className={
                      "border-t border-helios-panel " +
                      (isBest ? "text-asu-gold" : isCurrent ? "text-[#4FC3F7]" : "text-helios-dim")
                    }
                  >
                    <td className="px-2 py-1 tabular-nums">
                      {r.fd.toFixed(3)}
                      {isCurrent && <span className="ml-1 text-[8px] uppercase">current</span>}
                      {isBest && <span className="ml-1 text-[8px] uppercase">best</span>}
                    </td>
                    <td className="px-2 py-1">{r.combos.map(comboLabel).join(" = ")}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{r.events.accel.timeS.toFixed(3)}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{r.events.autocross.lapTimeS.toFixed(2)}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{r.events.endurance.lapTimeS.toFixed(2)}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{r.events.efficiency.points?.toFixed(1) ?? "—"}</td>
                    <td className="px-2 py-1 text-right tabular-nums">{r.events.totalPoints?.toFixed(1) ?? "—"}</td>
                    <td className="px-2 py-1 text-right tabular-nums">
                      {dTotal == null ? "—" : `${dTotal >= 0 ? "+" : ""}${dTotal.toFixed(1)}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="px-2 pb-1 text-[9px] leading-tight text-helios-muted">
            Ratios cover 520-chain sprockets {FD_RANGE_NOTE}. Identical ratios list every tooth pair that
            produces them. Scores use the vehicle, baseline, and fuel exactly as configured above.
          </p>
        </div>
      )}
    </section>
  );
}

const FD_RANGE_NOTE = "(front 12–16T, rear 36–56T, FD 2.4–4.4)";

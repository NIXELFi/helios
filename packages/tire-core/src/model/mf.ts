// Pacejka Magic Formula steady-state evaluator: MF5.2 (PAC2002), MF6.1, MF6.2.
//
// Conventions: SI units, ISO-W axes (Fz > 0 is load; a positive slip angle
// gives a negative Fy when PKY1 < 0). Equations follow Pacejka, "Tire and
// Vehicle Dynamics" (2nd ed. §4.3 for MF5.2; 3rd ed. §4.3.2 / App. 3 for
// MF6.1), arranged the way MFeval arranges them. Steady state only: no turn
// slip (all ζ factors = 1), no transient/relaxation behaviour, Vcx > 0.
// MF6.2 differs from MF6.1 mainly outside that scope (turn slip, vertical
// model), so for the forces and moments here mf62 evaluates like mf61.
//
// The evaluator works on a "resolved" model: every coefficient the equations
// read is present (missing → 0, scaling → 1, shape factors → registry
// default), so the inner loop never branches on presence.

import { COEFFS } from "../coeffs/registry";
import type { MfInput, MfOutput, MfVariant, TireModel } from "./types";

const EPS = 1e-6;
/** Degressive-friction constant A_mu (MF6.x). */
const AMU = 10;

export interface ResolvedModel {
  variant: MfVariant;
  c: Record<string, number>;
}

/** Coefficients that keep their registry default (instead of 0) when a
 *  model omits them: scaling factors, dimensions/operating conditions and
 *  the shape factors C that must never be 0. */
const KEEP_DEFAULT = new Set(
  COEFFS.filter(
    (c) =>
      c.group === "scaling" ||
      c.group === "dimension" ||
      c.group === "operating" ||
      c.group === "vertical" ||
      ["PCX1", "PCY1", "QCZ1", "RCX1", "RCY1", "PKY4", "QSY7"].includes(c.name),
  ).map((c) => c.name),
);
KEEP_DEFAULT.delete("LMUV");

/** Whether an unset coefficient is evaluated at its registry default (otherwise it is 0). */
export const keepsDefault = (name: string): boolean => KEEP_DEFAULT.has(name);

export function resolve(model: Pick<TireModel, "variant" | "coeffs">): ResolvedModel {
  const c: Record<string, number> = {};
  for (const info of COEFFS) {
    const v = model.coeffs[info.name];
    c[info.name] = v !== undefined && Number.isFinite(v) ? v : KEEP_DEFAULT.has(info.name) ? info.def : 0;
  }
  // Unknown extra numeric entries ride along (harmless, keeps .tir data).
  for (const [k, v] of Object.entries(model.coeffs)) if (!(k in c)) c[k] = v;
  if (!(c.INFLPRES > 0)) c.INFLPRES = c.NOMPRES;
  return { variant: model.variant, c };
}

const safe = (x: number): number => (Math.abs(x) < EPS ? (x >= 0 ? EPS : -EPS) : x);

/** Magic Formula core y = D·sin(C·atan(Bx − E(Bx − atan Bx))), without D. */
const mfSin = (B: number, C: number, E: number, x: number): number => {
  const bx = B * x;
  return Math.sin(C * Math.atan(bx - E * (bx - Math.atan(bx))));
};
/** Combined-slip weighting shape cos(C·atan(Bx − E(Bx − atan Bx))). */
const mfCos = (B: number, C: number, E: number, x: number): number => {
  const bx = B * x;
  return Math.cos(C * Math.atan(bx - E * (bx - Math.atan(bx))));
};

interface Fy0Parts {
  Fy0: number;
  Kya: number;
  Kyg: number;
  SHy: number;
  SVy: number;
  By: number;
  Cy: number;
  muY: number;
}

export function mfEval(r: ResolvedModel, inp: MfInput): MfOutput {
  const c = r.c;
  const is52 = r.variant === "mf52";

  const R0 = c.UNLOADED_RADIUS;
  const V0 = c.LONGVL > 0 ? c.LONGVL : 1;
  const Fz = Math.max(inp.Fz, 0);
  const p = inp.p ?? c.INFLPRES;
  const Vx = inp.Vx ?? V0;
  const Fz0p = safe(c.FNOMIN * c.LFZO);
  const dfz = (Fz - Fz0p) / Fz0p;
  const dpi = is52 || !(c.NOMPRES > 0) ? 0 : (p - c.NOMPRES) / c.NOMPRES;

  const kappa = inp.kappa;
  const alpha = inp.alpha;
  // MF6.x uses γ* = sin γ; MF5.2 uses γ directly.
  const gs = is52 ? inp.gamma : Math.sin(inp.gamma);
  const as = Math.tan(alpha); // α* (Vcx > 0)
  const cosA = Math.cos(alpha);

  // Speed-dependent and degressive friction scaling.
  const Vs = Math.hypot(kappa * Math.abs(Vx), as * Math.abs(Vx));
  const LMUXs = c.LMUX / (1 + (c.LMUV * Vs) / V0);
  const LMUYs = c.LMUY / (1 + (c.LMUV * Vs) / V0);
  const LMUXp = is52 ? LMUXs : (AMU * LMUXs) / (1 + (AMU - 1) * LMUXs);
  const LMUYp = is52 ? LMUYs : (AMU * LMUYs) / (1 + (AMU - 1) * LMUYs);

  // ── pure longitudinal Fx0 ────────────────────────────────────────────
  const SHx = (c.PHX1 + c.PHX2 * dfz) * c.LHX;
  const SVx = Fz * (c.PVX1 + c.PVX2 * dfz) * c.LVX * LMUXp;
  const kx = kappa + SHx;
  const Cx = c.PCX1 * c.LCX;
  const muX = (c.PDX1 + c.PDX2 * dfz) * (1 + c.PPX3 * dpi + c.PPX4 * dpi * dpi) * (1 - c.PDX3 * gs * gs) * LMUXs;
  const Dx = muX * Fz;
  const Ex = Math.min(
    (c.PEX1 + c.PEX2 * dfz + c.PEX3 * dfz * dfz) * (1 - c.PEX4 * Math.sign(kx)) * c.LEX,
    1,
  );
  const Kxk = Fz * (c.PKX1 + c.PKX2 * dfz) * Math.exp(c.PKX3 * dfz) * (1 + c.PPX1 * dpi + c.PPX2 * dpi * dpi) * c.LKX;
  const Bx = Kxk / safe(Cx * Dx);
  const Fx0 = Dx * mfSin(Bx, Cx, Ex, kx) + SVx;

  // ── pure lateral Fy0 (as a function of γ*, reused at γ* = 0 for Mz) ──
  const fy0 = (g: number): Fy0Parts => {
    let Kya: number;
    let Kyg = 0;
    let SHy: number;
    let SVy: number;
    if (is52) {
      Kya = c.PKY1 * Fz0p * Math.sin(2 * Math.atan(Fz / safe(c.PKY2 * Fz0p))) * (1 - c.PKY3 * Math.abs(g)) * c.LKY;
      SHy = (c.PHY1 + c.PHY2 * dfz) * c.LHY + c.PHY3 * g * c.LKYC;
      SVy = Fz * (c.PVY1 + c.PVY2 * dfz) * c.LVY * LMUYp + Fz * (c.PVY3 + c.PVY4 * dfz) * g * c.LKYC * LMUYp;
    } else {
      Kya =
        c.PKY1 * Fz0p * (1 + c.PPY1 * dpi) * (1 - c.PKY3 * Math.abs(g)) *
        Math.sin(c.PKY4 * Math.atan(Fz / Fz0p / safe((c.PKY2 + c.PKY5 * g * g) * (1 + c.PPY2 * dpi)))) *
        c.LKY;
      const SVyg = Fz * (c.PVY3 + c.PVY4 * dfz) * g * c.LKYC * LMUYp;
      Kyg = Fz * (c.PKY6 + c.PKY7 * dfz) * (1 + c.PPY5 * dpi) * c.LKYC;
      SHy = (c.PHY1 + c.PHY2 * dfz) * c.LHY + (Kyg * g - SVyg) / safe(Kya);
      SVy = Fz * (c.PVY1 + c.PVY2 * dfz) * c.LVY * LMUYp + SVyg;
    }
    const ay = as + SHy;
    const Cy = c.PCY1 * c.LCY;
    const muY = (c.PDY1 + c.PDY2 * dfz) * (1 + c.PPY3 * dpi + c.PPY4 * dpi * dpi) * (1 - c.PDY3 * g * g) * LMUYs;
    const Dy = muY * Fz;
    const Ey = Math.min(
      is52
        ? (c.PEY1 + c.PEY2 * dfz) * (1 - (c.PEY3 + c.PEY4 * g) * Math.sign(ay)) * c.LEY
        : (c.PEY1 + c.PEY2 * dfz) * (1 + c.PEY5 * g * g - (c.PEY3 + c.PEY4 * g) * Math.sign(ay)) * c.LEY,
      1,
    );
    const By = Kya / safe(Cy * Dy);
    return { Fy0: Dy * mfSin(By, Cy, Ey, ay) + SVy, Kya, Kyg, SHy, SVy, By, Cy, muY };
  };

  const pure = fy0(gs);
  const { Fy0, Kya, SHy, SVy, By, Cy, muY } = pure;
  const KyaP = safe(Kya);

  // ── pure aligning moment Mz0 ─────────────────────────────────────────
  const SHt = c.QHZ1 + c.QHZ2 * dfz + (c.QHZ3 + c.QHZ4 * dfz) * gs;
  const at = as + SHt;
  const SHf = SHy + SVy / KyaP;
  const ar = as + SHf;
  const LMUYsafe = safe(LMUYs);
  const Bt = is52
    ? (c.QBZ1 + c.QBZ2 * dfz + c.QBZ3 * dfz * dfz) * (1 + c.QBZ4 * gs + c.QBZ5 * Math.abs(gs)) * (c.LKY / LMUYsafe)
    : (c.QBZ1 + c.QBZ2 * dfz + c.QBZ3 * dfz * dfz) * (1 + c.QBZ5 * Math.abs(gs) + c.QBZ6 * gs * gs) * (c.LKY / LMUYsafe);
  const Ct = c.QCZ1;
  const Dt0 = Fz * (R0 / Fz0p) * (c.QDZ1 + c.QDZ2 * dfz) * (1 - c.PPZ1 * dpi) * c.LTR;
  const Dt = Dt0 * (1 + c.QDZ3 * (is52 ? gs : Math.abs(gs)) + c.QDZ4 * gs * gs);
  const Et = Math.min(
    (c.QEZ1 + c.QEZ2 * dfz + c.QEZ3 * dfz * dfz) * (1 + (c.QEZ4 + c.QEZ5 * gs) * (2 / Math.PI) * Math.atan(Bt * Ct * at)),
    1,
  );
  const Br = c.QBZ9 * (c.LKY / LMUYsafe) + c.QBZ10 * By * Cy;
  const Cr = 1;
  const Dr = is52
    ? Fz * R0 * ((c.QDZ6 + c.QDZ7 * dfz) * c.LRES + (c.QDZ8 + c.QDZ9 * dfz) * gs * c.LKZC) * LMUYs * cosA
    : Fz * R0 *
      ((c.QDZ6 + c.QDZ7 * dfz) * c.LRES +
        ((c.QDZ8 + c.QDZ9 * dfz) * (1 + c.PPZ2 * dpi) + (c.QDZ10 + c.QDZ11 * dfz) * Math.abs(gs)) * gs * c.LKZC) *
      LMUYs * cosA;
  const trail = (a: number): number => Dt * mfCos(Bt, Ct, Et, a) * cosA;
  const t0 = trail(at);
  const Mzr0 = Dr * Math.cos(Cr * Math.atan(Br * ar));
  // MF6.x multiplies the trail by the side force at zero camber (camber
  // moment is carried by Mzr); MF5.2 uses Fy0 itself.
  const fy0NoCamber = is52 || gs === 0 ? pure : fy0(0);
  const Mz0 = -t0 * fy0NoCamber.Fy0 + Mzr0;

  // ── combined slip ────────────────────────────────────────────────────
  const Exa = Math.min(c.REX1 + c.REX2 * dfz, 1);
  const Bxa = (c.RBX1 + (is52 ? 0 : c.RBX3 * gs * gs)) * Math.cos(Math.atan(c.RBX2 * kappa)) * c.LXAL;
  const Gxa = mfCos(Bxa, c.RCX1, Exa, as + c.RHX1) / safe(mfCos(Bxa, c.RCX1, Exa, c.RHX1));
  const Fx = Gxa * Fx0;

  const DVyk = muY * Fz * (c.RVY1 + c.RVY2 * dfz + c.RVY3 * gs) * Math.cos(Math.atan(c.RVY4 * as));
  const SVyk = DVyk * Math.sin(c.RVY5 * Math.atan(c.RVY6 * kappa)) * c.LVYKA;
  const SHyk = c.RHY1 + c.RHY2 * dfz;
  const Eyk = Math.min(c.REY1 + c.REY2 * dfz, 1);
  const Byk = (c.RBY1 + (is52 ? 0 : c.RBY4 * gs * gs)) * Math.cos(Math.atan(c.RBY2 * (as - c.RBY3))) * c.LYKA;
  const Gyk = mfCos(Byk, c.RCY1, Eyk, kappa + SHyk) / safe(mfCos(Byk, c.RCY1, Eyk, SHyk));
  const Fy = Gyk * Fy0 + SVyk;

  const k2 = (Kxk / KyaP) ** 2 * kappa * kappa;
  const atEq = Math.sqrt(at * at + k2) * Math.sign(at);
  const arEq = Math.sqrt(ar * ar + k2) * Math.sign(ar);
  const s = R0 * (c.SSZ1 + c.SSZ2 * (Fy / Fz0p) + (c.SSZ3 + c.SSZ4 * dfz) * gs) * c.LS;
  const t = trail(atEq);
  const Mzr = Dr * Math.cos(Cr * Math.atan(Br * arEq));
  const FyPrime = is52 ? Fy - SVyk : Gyk * fy0NoCamber.Fy0;
  const Mz = -t * FyPrime + Mzr + s * Fx;

  // ── overturning moment Mx ────────────────────────────────────────────
  const FyN = Fy / Fz0p;
  const Mx = is52
    ? R0 * Fz * (c.QSX1 * c.LVMX - c.QSX2 * gs + c.QSX3 * FyN) * c.LMX
    : R0 * Fz * c.LMX *
        (c.QSX1 * c.LVMX -
          c.QSX2 * gs * (1 + c.PPMX1 * dpi) -
          c.QSX12 * gs * Math.abs(gs) +
          c.QSX3 * FyN +
          c.QSX4 * Math.cos(c.QSX5 * Math.atan((c.QSX6 * Fz / Fz0p) ** 2)) * Math.sin(c.QSX7 * gs + c.QSX8 * Math.atan(c.QSX9 * FyN)) +
          c.QSX10 * Math.atan(c.QSX11 * Fz / Fz0p) * gs) +
      R0 * Fy * c.LMX * (c.QSX13 + c.QSX14 * Math.abs(gs));

  // ── rolling resistance My (opposes forward rolling) ──────────────────
  const vr = Vx / V0;
  const dir = Vx < 0 ? -1 : 1;
  const My = is52
    ? -dir * R0 * Fz * c.LMY * (c.QSY1 + (c.QSY2 * Fx) / Fz0p + c.QSY3 * Math.abs(vr) + c.QSY4 * vr ** 4)
    : -dir * R0 * Fz0p * c.LMY *
      (c.QSY1 + (c.QSY2 * Fx) / Fz0p + c.QSY3 * Math.abs(vr) + c.QSY4 * vr ** 4 + (c.QSY5 + (c.QSY6 * Fz) / Fz0p) * gs * gs) *
      (Math.pow(Fz / Fz0p, c.QSY7) * (c.NOMPRES > 0 ? Math.pow(p / c.NOMPRES, c.QSY8) : 1));

  // ── effective rolling radius (approximate: Ω·R0 ≈ Vx) ────────────────
  const Cz = safe(c.VERTICAL_STIFFNESS * (1 + (is52 ? 0 : c.PFZ1 * dpi)));
  const Romega = R0 * ((is52 ? 1 : c.Q_RE0) + (is52 ? 0 : c.Q_V1) * vr * vr);
  const Re = Romega - (Fz0p / Cz) * (c.DREFF * Math.atan((c.BREFF * Fz) / Fz0p) + (c.FREFF * Fz) / Fz0p);

  return { Fx, Fy, Mz, Mx, My, Fx0, Fy0, Mz0, Kxk, Kya, Kyg: pure.Kyg, muX, muY, t, Mzr, Re };
}

/** Convenience: evaluate a model (resolving it each call — use `resolve`
 *  + `mfEval` in loops). */
export function evaluate(model: TireModel, inp: MfInput): MfOutput {
  return mfEval(resolve(model), inp);
}

/** A fresh model of the given variant with the registry's starting values. */
export function newModel(variant: MfVariant, name = "New tire"): TireModel {
  const coeffs: Record<string, number> = {};
  for (const info of COEFFS) {
    if (info.variants === "all" || (info.variants === "6x" && variant !== "mf52") || (info.variants === "52" && variant === "mf52")) {
      coeffs[info.name] = info.def;
    }
  }
  return { name, variant, coeffs, strings: {} };
}

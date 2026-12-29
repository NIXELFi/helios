// Bounded Levenberg–Marquardt nonlinear least squares.
//
// - Marquardt scaling: damping is μ·diag(JᵀJ), so coefficients of very
//   different magnitude (PKY1 ≈ −40, PHY1 ≈ 0.001) are treated evenly.
// - Nielsen's damping update (smooth μ adaptation on the gain ratio).
// - Bounds by projection: every trial point is clamped into [lo, hi].
// - Optional Huber loss via iteratively reweighted residuals, so the
//   occasional rig spike or transient doesn't drag the fit.
// - Async: yields to the event loop every iteration, so a Web Worker can
//   receive a cancel message mid-fit and the caller can stream progress.

export interface LmProblem {
  /** Number of residuals. */
  m: number;
  /** Fill `out` (length m) with residuals at parameters `p`. */
  residuals(p: Float64Array, out: Float64Array): void;
}

export interface LmOptions {
  lo: Float64Array;
  hi: Float64Array;
  maxIter?: number;
  /** Stop when the relative cost decrease falls below this. */
  tolF?: number;
  /** Stop when the relative step falls below this. */
  tolX?: number;
  /** Huber threshold in residual units (0/undefined = plain least squares). */
  huber?: number;
  /** Central (more accurate, 2× cost) vs forward differences. */
  central?: boolean;
  /** Called after each iteration; return false to stop. */
  onIter?: (it: number, cost: number, p: Float64Array) => boolean | void;
  signal?: { aborted: boolean };
  /** Yield to the event loop between iterations (default true). */
  yieldEvery?: boolean;
}

export interface LmResult {
  p: Float64Array;
  cost: number;
  initialCost: number;
  iterations: number;
  reason: "converged" | "max-iterations" | "stalled" | "cancelled";
  /** Approximate 1σ standard error per parameter (NaN if singular). */
  stdErr: Float64Array;
  /** Parameters sitting on a bound at the end. */
  atBound: boolean[];
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** Solve the symmetric positive (semi)definite system A x = b in place via
 *  Gaussian elimination with partial pivoting. Returns false if singular. */
export function solveDense(A: Float64Array, b: Float64Array, n: number, x: Float64Array): boolean {
  const M = A.slice();
  const v = b.slice();
  for (let col = 0; col < n; col++) {
    let piv = col;
    let best = Math.abs(M[col * n + col]);
    for (let r = col + 1; r < n; r++) {
      const a = Math.abs(M[r * n + col]);
      if (a > best) {
        best = a;
        piv = r;
      }
    }
    if (best < 1e-300) return false;
    if (piv !== col) {
      for (let k = 0; k < n; k++) {
        const t = M[col * n + k];
        M[col * n + k] = M[piv * n + k];
        M[piv * n + k] = t;
      }
      const t = v[col];
      v[col] = v[piv];
      v[piv] = t;
    }
    const d = M[col * n + col];
    for (let r = col + 1; r < n; r++) {
      const f = M[r * n + col] / d;
      if (f === 0) continue;
      for (let k = col; k < n; k++) M[r * n + k] -= f * M[col * n + k];
      v[r] -= f * v[col];
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    let s = v[r];
    for (let k = r + 1; k < n; k++) s -= M[r * n + k] * x[k];
    x[r] = s / M[r * n + r];
  }
  return x.every(Number.isFinite);
}

function clampInto(p: Float64Array, lo: Float64Array, hi: Float64Array) {
  for (let j = 0; j < p.length; j++) p[j] = Math.min(hi[j], Math.max(lo[j], p[j]));
}

export async function levenbergMarquardt(prob: LmProblem, p0: Float64Array, opts: LmOptions): Promise<LmResult> {
  const n = p0.length;
  const m = prob.m;
  const { lo, hi } = opts;
  const maxIter = opts.maxIter ?? 100;
  const tolF = opts.tolF ?? 1e-9;
  const tolX = opts.tolX ?? 1e-9;
  const huber = opts.huber && opts.huber > 0 ? opts.huber : 0;
  const yieldEvery = opts.yieldEvery ?? true;

  const p = p0.slice();
  clampInto(p, lo, hi);
  const r = new Float64Array(m);
  const rTrial = new Float64Array(m);
  const w = new Float64Array(m).fill(1);
  const J = new Float64Array(m * n); // row-major m × n
  const A = new Float64Array(n * n);
  const g = new Float64Array(n);
  const dp = new Float64Array(n);
  const pTrial = new Float64Array(n);
  const rPlus = new Float64Array(m);
  const rMinus = new Float64Array(m);

  const loss = (res: Float64Array): number => {
    let s = 0;
    for (let i = 0; i < m; i++) {
      const a = Math.abs(res[i]);
      if (!Number.isFinite(a)) return Infinity;
      s += huber && a > huber ? huber * (2 * a - huber) : a * a;
    }
    return 0.5 * s;
  };
  const reweight = () => {
    if (!huber) return;
    for (let i = 0; i < m; i++) {
      const a = Math.abs(r[i]);
      w[i] = a <= huber ? 1 : huber / a;
    }
  };

  const jacobian = () => {
    for (let j = 0; j < n; j++) {
      const h0 = 1e-6 * Math.max(Math.abs(p[j]), 1e-3);
      const pj = p[j];
      let hp = h0;
      if (pj + hp > hi[j]) hp = -h0; // step inward at an upper bound
      if (opts.central && pj - h0 >= lo[j] && pj + h0 <= hi[j]) {
        p[j] = pj + h0;
        prob.residuals(p, rPlus);
        p[j] = pj - h0;
        prob.residuals(p, rMinus);
        for (let i = 0; i < m; i++) J[i * n + j] = (rPlus[i] - rMinus[i]) / (2 * h0);
      } else {
        p[j] = pj + hp;
        prob.residuals(p, rPlus);
        for (let i = 0; i < m; i++) J[i * n + j] = (rPlus[i] - r[i]) / hp;
      }
      p[j] = pj;
    }
  };
  const normal = () => {
    A.fill(0);
    g.fill(0);
    for (let i = 0; i < m; i++) {
      const wi = w[i];
      const row = i * n;
      const ri = r[i];
      if (!Number.isFinite(ri)) continue;
      for (let a = 0; a < n; a++) {
        const ja = J[row + a] * wi;
        if (ja === 0) continue;
        g[a] += ja * ri;
        for (let b = a; b < n; b++) A[a * n + b] += ja * J[row + b];
      }
    }
    for (let a = 0; a < n; a++) for (let b = 0; b < a; b++) A[a * n + b] = A[b * n + a];
  };

  prob.residuals(p, r);
  let cost = loss(r);
  const initialCost = cost;
  if (!Number.isFinite(cost)) throw new Error("The model can't be evaluated at the starting coefficients (non-finite residuals). Check the starting values and bounds.");
  reweight();
  jacobian();
  normal();
  let maxDiag = 0;
  for (let a = 0; a < n; a++) maxDiag = Math.max(maxDiag, A[a * n + a]);
  let mu = 1e-3;
  let nu = 2;
  let reason: LmResult["reason"] = "max-iterations";
  let it = 0;
  const scaled = new Float64Array(n * n);
  const negG = new Float64Array(n);

  for (; it < maxIter; it++) {
    if (opts.signal?.aborted) {
      reason = "cancelled";
      break;
    }
    // (JᵀWJ + μ·diag(JᵀWJ)) dp = −JᵀWr
    scaled.set(A);
    for (let a = 0; a < n; a++) {
      const d = Math.max(A[a * n + a], 1e-12 * Math.max(maxDiag, 1));
      scaled[a * n + a] = A[a * n + a] + mu * d;
      negG[a] = -g[a];
    }
    if (!solveDense(scaled, negG, n, dp)) {
      mu *= nu;
      nu *= 2;
      if (mu > 1e16) {
        reason = "stalled";
        break;
      }
      continue;
    }
    for (let j = 0; j < n; j++) pTrial[j] = p[j] + dp[j];
    clampInto(pTrial, lo, hi);
    prob.residuals(pTrial, rTrial);
    const trialCost = loss(rTrial);

    // Predicted decrease for the projected step.
    let pred = 0;
    for (let a = 0; a < n; a++) {
      const sa = pTrial[a] - p[a];
      let As = 0;
      for (let b = 0; b < n; b++) As += A[a * n + b] * (pTrial[b] - p[b]);
      pred -= g[a] * sa + 0.5 * sa * As;
    }
    const rho = pred > 0 ? (cost - trialCost) / pred : -1;

    if (Number.isFinite(trialCost) && trialCost < cost) {
      let stepNorm = 0;
      let pNorm = 0;
      for (let j = 0; j < n; j++) {
        stepNorm += (pTrial[j] - p[j]) ** 2;
        pNorm += p[j] ** 2;
      }
      const relDrop = (cost - trialCost) / Math.max(cost, 1e-300);
      p.set(pTrial);
      r.set(rTrial);
      cost = trialCost;
      mu *= Math.max(1 / 3, 1 - (2 * Math.max(rho, 0) - 1) ** 3);
      nu = 2;
      if (relDrop < tolF || Math.sqrt(stepNorm) < tolX * (Math.sqrt(pNorm) + tolX)) {
        reason = "converged";
        it++;
        opts.onIter?.(it, cost, p);
        break;
      }
      reweight();
      jacobian();
      normal();
    } else {
      mu *= nu;
      nu *= 2;
      if (mu > 1e16) {
        reason = "stalled";
        break;
      }
    }
    if (opts.onIter?.(it + 1, cost, p) === false) {
      reason = "cancelled";
      it++;
      break;
    }
    if (yieldEvery) await tick();
  }

  // Standard errors from (JᵀJ)⁻¹·s² at the solution.
  const stdErr = new Float64Array(n).fill(NaN);
  if (m > n) {
    prob.residuals(p, r);
    jacobian();
    w.fill(1);
    normal();
    const s2 = (2 * loss(r)) / (m - n);
    const e = new Float64Array(n);
    const col = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      e.fill(0);
      e[j] = 1;
      if (solveDense(A, e, n, col)) stdErr[j] = Math.sqrt(Math.max(col[j] * s2, 0));
    }
  }
  const atBound = Array.from(p, (v, j) => v <= lo[j] + 1e-12 * Math.max(1, Math.abs(lo[j])) || v >= hi[j] - 1e-12 * Math.max(1, Math.abs(hi[j])));
  return { p, cost, initialCost, iterations: it, reason, stdErr, atBound };
}

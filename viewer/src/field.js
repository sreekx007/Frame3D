// field -- pure viewer module (spec 8.2, 8.7.3).
//
// OWNS: the internal forces at any station of a member, the stress at any
// point of its surface for the contour plot -- from the solver's internal
// forces at the two ends and the closed-form section properties (props.js)
// -- and the colour maps and colour-bar ticks.
// PURE: no three.js, no DOM.
//
// Beam-theory stress, not the D12 section-FE superposition (that comes
// with F2 / sectionproperties and replaces pointStress here):
//
//   sigma_x(s, y, z) = N/A + My(s) z / Iy - Mz(s) y / Iz   (with Iyz for L)
//
// with the forces at s from the end values and the loads on the member
// (forcesAt; linear when there are none). Torsional shear
// is taken uniform round the section, tau = |T| / Wt, and von Mises is
// sqrt(sigma_x^2 + 3 tau^2) -- the same simplifications as the solver's
// end stresses (props.js endStress), so the contour's peak equals the
// table's sigma_vm. Shear from Vy, Vz is not included.

import { bendingStress } from './props.js';

// Internal forces at distance x from end i, from the forces at end i and the
// loads up to x.
export function forcesAt(ends, loads, L, x) {
  const e = ends.i, out = { N: e.N, Vy: e.Vy, Vz: e.Vz, T: e.T, My: e.My + x * e.Vz, Mz: e.Mz - x * e.Vy };
  if (!loads) return out;
  const { q1, q2, points } = loads;
  const Q = q1.map((q, c) => q * x + (q2[c] - q) * x * x / (2 * L));
  const S = q1.map((q, c) => q * x * x / 2 + (q2[c] - q) * x ** 3 / (6 * L));
  for (const [a, P] of points) if (a < x) for (let c = 0; c < 3; c++) { Q[c] += P[c]; S[c] += P[c] * (x - a); }
  out.N -= Q[0]; out.Vy -= Q[1]; out.Vz -= Q[2]; out.My -= S[2]; out.Mz += S[1];
  return out;
}

export const CONTOURS = {
  vm: { label: 'Von Mises σvm', diverging: false },
  sx: { label: 'Normal stress σx (tension +)', diverging: true },
};

// Value at fraction t (0 at end i, 1 at end j) and section point (y, z).
// span = { L, loads } when the member has loads along it.
export function pointStress(p, ends, t, y, z, kind, span = null) {
  const a = ends.i, b = ends.j, v = span?.loads ? forcesAt(ends, span.loads, span.L, t * span.L) : null;
  const lerp = k => (v ? v[k] : (1 - t) * a[k] + t * b[k]);
  const sx = lerp('N') / p.A + bendingStress(p, lerp('My'), lerp('Mz'), y, z);
  if (kind === 'sx') return sx;
  const tau = Math.abs(lerp('T')) / p.Wt;
  return Math.sqrt(sx * sx + 3 * tau * tau);
}

// Range for the colour bar over sample points: [lo, hi]. Diverging maps
// are centred on zero so white means zero stress.
export function contourRange(values, diverging) {
  let lo = Infinity, hi = -Infinity;
  for (const v of values) { if (v < lo) lo = v; if (v > hi) hi = v; }
  if (!Number.isFinite(lo)) return [0, 1];
  if (diverging) { const m = Math.max(Math.abs(lo), Math.abs(hi)) || 1; return [-m, m]; }
  return [Math.min(0, lo), hi > 0 ? hi : 1];
}

// Colour ramps, value in [0, 1] -> [r, g, b] in [0, 1].
// Sequential: blue - cyan - green - yellow - red, the FEA convention.
// Diverging: blue (compression) - white (0) - red (tension).
const SEQ = [[0.19, 0.25, 0.80], [0.10, 0.65, 0.90], [0.20, 0.75, 0.35], [0.98, 0.85, 0.15], [0.85, 0.15, 0.12]];
const DIV = [[0.17, 0.32, 0.75], [0.55, 0.69, 0.92], [0.96, 0.96, 0.96], [0.95, 0.62, 0.52], [0.75, 0.13, 0.12]];
export function ramp(diverging) {
  const stops = diverging ? DIV : SEQ;
  return u => {
    const x = Math.min(1, Math.max(0, u)) * (stops.length - 1);
    const k = Math.min(stops.length - 2, Math.floor(x)), f = x - k;
    return [0, 1, 2].map(c => stops[k][c] + f * (stops[k + 1][c] - stops[k][c]));
  };
}

// CSS gradient for the colour bar, low to high.
export function rampCSS(diverging, n = 9) {
  const r = ramp(diverging);
  return `linear-gradient(to right, ${Array.from({ length: n }, (_, k) => {
    const [a, b, c] = r(k / (n - 1)).map(v => Math.round(v * 255));
    return `rgb(${a},${b},${c}) ${(100 * k / (n - 1)).toFixed(0)}%`;
  }).join(', ')})`;
}

// Five evenly spaced tick values across [lo, hi].
export function ticks([lo, hi], n = 5) {
  return Array.from({ length: n }, (_, k) => lo + (hi - lo) * k / (n - 1));
}

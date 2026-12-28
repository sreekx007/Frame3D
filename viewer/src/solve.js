// solve -- pure viewer module (spec 6, 7; D18).
//
// OWNS: linear elastic static analysis of a 3D frame model (the editor's
// model shape, spec 4.5): 12-DOF Timoshenko beam elements, assembly,
// supports by partition (D10), nodal loads, reactions, member end forces,
// end stresses, and the deflected shape for drawing. Port of the Python
// solver (frame3d/element/beam.py, assemble/system.py, solve/static.py,
// post/forces.py); the two are compared case by case in
// frame3d/tests/test_solver_parity.py, and both against closed forms.
// PURE: no three.js, no DOM -- it runs on a phone in the browser and under
// `node --test`.
//
// DOF order per node: ux uy uz rx ry rz (global). Element order: node i
// then node j, each in that order, in LOCAL axes (spec 4.4).
//
// Not yet: member loads, self-weight, releases, offsets, springs,
// prescribed displacements, roll or reference vectors (refused if
// present), C and L sections (props.js).

import { localAxes } from './axes.js';
import { sectionProps, endStress } from './props.js';

export const DOFS = ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'];

// Local 12x12 Timoshenko stiffness (spec 6.1). Bending in x-y uses Iz and
// shear area Asy; bending in x-z uses Iy and Asz. phi = 12 E I / (G As L^2);
// phi = 0 is Euler-Bernoulli.
export function localStiffness(L, E, G, p) {
  const k = Array.from({ length: 12 }, () => new Array(12).fill(0));
  const put = (dofs, m) => dofs.forEach((a, r) => dofs.forEach((b, c) => { k[a][b] += m[r][c]; }));
  const ea = E * p.A / L, gj = G * p.J / L;
  put([0, 6], [[ea, -ea], [-ea, ea]]);
  put([3, 9], [[gj, -gj], [-gj, gj]]);
  const bend = (I, As, s) => {
    const phi = 12 * E * I / (G * As * L * L);
    const c = E * I / ((1 + phi) * L ** 3);
    const a = 6 * L * s;            // s = +1 for (v, rz), -1 for (w, ry)
    return [
      [12 * c, a * c, -12 * c, a * c],
      [a * c, (4 + phi) * L * L * c, -a * c, (2 - phi) * L * L * c],
      [-12 * c, -a * c, 12 * c, -a * c],
      [a * c, (2 - phi) * L * L * c, -a * c, (4 + phi) * L * L * c],
    ];
  };
  put([1, 5, 7, 11], bend(p.Iz, p.Asy, 1));
  put([2, 4, 8, 10], bend(p.Iy, p.Asz, -1));
  return k;
}

const matVec = (A, x) => A.map(row => row.reduce((s, v, j) => s + v * x[j], 0));

// Global = T^T k T with T = diag(R, R, R, R), R rows = local x, y, z.
function toGlobal(k, R) {
  const T = (a, b) => (Math.floor(a / 3) === Math.floor(b / 3) ? R[a % 3][b % 3] : 0);
  const kt = k.map(row => Array.from({ length: 12 }, (_, b) => {
    let s = 0; for (let c = 0; c < 12; c++) { const t = T(c, b); if (t) s += row[c] * t; } return s;
  }));
  return Array.from({ length: 12 }, (_, a) => Array.from({ length: 12 }, (_, b) => {
    let s = 0; for (let c = 0; c < 12; c++) { const t = T(c, a); if (t) s += t * kt[c][b]; } return s;
  }));
}
const rotate = (R, u) => [0, 3, 6, 9].flatMap(o => R.map(r => r[0] * u[o] + r[1] * u[o + 1] + r[2] * u[o + 2]));

export class AnalysisError extends Error {}

// The material a member uses: its own, or the model's only one.
function materialOf(model, e, id) {
  const mats = model.materials ?? {};
  const key = e.material ?? (Object.keys(mats).length === 1 ? Object.keys(mats)[0] : null);
  if (key == null) throw new AnalysisError(Object.keys(mats).length ? `member ${id}: name its material (the model has several)` : 'the model has no material');
  const m = mats[key];
  if (!m) throw new AnalysisError(`member ${id}: unknown material ${key}`);
  if (!(m.E > 0) || !(m.nu > -1 && m.nu < 0.5)) throw new AnalysisError(`material ${key}: needs E > 0 and -1 < nu < 0.5`);
  return { key, E: m.E, G: m.E / (2 * (1 + m.nu)) };
}

// Solve A x = b in place by Gaussian elimination with partial pivoting.
// A pivot below tol x the largest diagonal means a mechanism; the DOF is
// named so the user can see what is unrestrained.
function solveDense(A, b, names) {
  const n = b.length;
  const scale = Math.max(...A.map((r, i) => Math.abs(r[i])), 0);
  const tol = 1e-10 * scale;
  const order = [...Array(n).keys()];
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (!(Math.abs(A[p][c]) > tol)) {
      throw new AnalysisError(`the model can move without resisting (a mechanism): ${names[order[c]]} is not restrained. Add supports or members.`);
    }
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]]; [order[c], order[p]] = [order[p], order[c]];
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / A[c][c];
      if (!f) continue;
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k];
    x[r] = s / A[r][r];
  }
  return x;
}

// Linear static analysis of one load case. Returns displacements (per node,
// 6 values, m and rad), reactions (per supported node, N and N m, global),
// member results (local end forces, internal forces at each end, stresses),
// and checks (largest displacement, equilibrium residual).
export function analyse(model, caseName) {
  const nodeIds = Object.keys(model.nodes);
  if (!nodeIds.length) throw new AnalysisError('the model has no nodes');
  const index = new Map(nodeIds.map((n, k) => [n, k]));
  const nd = 6 * nodeIds.length;
  const K = Array.from({ length: nd }, () => new Array(nd).fill(0));

  const elems = [];
  for (const [id, e] of Object.entries(model.members)) {
    for (const key of ['ref', 'roll_deg', 'release_i', 'release_j', 'offset_i', 'offset_j']) {
      if (e[key] != null) throw new AnalysisError(`member ${id}: ${key} is not in the solver yet`);
    }
    const a = model.nodes[e.i], b = model.nodes[e.j];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const sec = model.sections[e.section];
    if (!sec) throw new AnalysisError(`member ${id}: unknown section ${e.section}`);
    let p;
    try { p = sectionProps(sec); } catch (err) { throw new AnalysisError(`member ${id}: ${err.message}`); }
    const mat = materialOf(model, e, id);
    const R = localAxes(a, b);
    const k = localStiffness(L, mat.E, mat.G, p);
    const kg = toGlobal(k, R);
    const map = [...DOFS.map((_, d) => 6 * index.get(e.i) + d), ...DOFS.map((_, d) => 6 * index.get(e.j) + d)];
    for (let r = 0; r < 12; r++) for (let c = 0; c < 12; c++) K[map[r]][map[c]] += kg[r][c];
    elems.push({ id, e, L, R, k, p, map, material: mat.key });
  }

  // Loads.
  const F = new Array(nd).fill(0);
  const lc = model.load_cases?.[caseName];
  if (!lc) throw new AnalysisError(`no load case "${caseName}"`);
  for (const key of Object.keys(lc)) if (key !== 'nodal') throw new AnalysisError(`load case "${caseName}": ${key} loads are not in the solver yet`);
  for (const l of lc.nodal ?? []) {
    if (!index.has(l.node)) throw new AnalysisError(`load at unknown node ${l.node}`);
    const o = 6 * index.get(l.node);
    (l.F ?? [0, 0, 0]).forEach((v, d) => { F[o + d] += v; });
    (l.M ?? [0, 0, 0]).forEach((v, d) => { F[o + 3 + d] += v; });
  }

  // Supports: partition into free and fixed (D10), fixed displacements 0.
  const fixed = new Array(nd).fill(false);
  for (const [n, s] of Object.entries(model.supports ?? {})) {
    if (!index.has(n)) throw new AnalysisError(`support at unknown node ${n}`);
    if (s.spring || s.prescribed) throw new AnalysisError(`support ${n}: springs and prescribed displacements are not in the solver yet`);
    for (const d of s.fix) fixed[6 * index.get(n) + DOFS.indexOf(d)] = true;
  }
  const free = [...Array(nd).keys()].filter(i => !fixed[i]);
  const names = free.map(i => `${nodeIds[Math.floor(i / 6)]} ${DOFS[i % 6]}`);
  // A node no member reaches: every DOF is a mechanism; say so plainly.
  const used = new Set(elems.flatMap(x => [x.e.i, x.e.j]));
  const lone = nodeIds.filter(n => !used.has(n) && !DOFS.every((_, d) => fixed[6 * index.get(n) + d]));
  if (lone.length) throw new AnalysisError(`node${lone.length > 1 ? 's' : ''} ${lone.join(', ')} ${lone.length > 1 ? 'are' : 'is'} not on any member; delete or connect`);

  const Kff = free.map(r => free.map(c => K[r][c]));
  const uf = solveDense(Kff, free.map(i => F[i]), names);
  const u = new Array(nd).fill(0);
  free.forEach((i, k) => { u[i] = uf[k]; });
  const KU = matVec(K, u);

  const disp = Object.fromEntries(nodeIds.map((n, k) => [n, u.slice(6 * k, 6 * k + 6)]));
  const reactions = {};
  for (const n of Object.keys(model.supports ?? {})) {
    const o = 6 * index.get(n);
    reactions[n] = DOFS.map((_, d) => (fixed[o + d] ? KU[o + d] - F[o + d] : 0));
  }

  const members = elems.map(x => {
    const f = matVec(x.k, rotate(x.R, x.map.map(i => u[i])));
    // Internal forces, tension and the usual right-hand senses positive:
    // end i = minus the end force on the member, end j = plus it.
    const at = (s, o) => ({ N: s * f[o], Vy: s * f[o + 1], Vz: s * f[o + 2], T: s * f[o + 3], My: s * f[o + 4], Mz: s * f[o + 5] });
    const fi = at(-1, 0), fj = at(1, 6);
    const si = endStress(x.p, fi), sj = endStress(x.p, fj);
    const worst = si.vm >= sj.vm ? { end: 'i', ...si } : { end: 'j', ...sj };
    return { id: x.id, i: x.e.i, j: x.e.j, L: x.L, section: x.e.section, entity: x.e.entity,
             material: x.material, local: f, ends: { i: fi, j: fj }, stress: { i: si, j: sj }, worst };
  });

  // Checks: largest translation; equilibrium of applied loads and
  // reactions, forces and moments about the origin.
  let maxDisp = { node: null, value: 0 };
  for (const [n, d] of Object.entries(disp)) {
    const v = Math.hypot(d[0], d[1], d[2]);
    if (v > maxDisp.value) maxDisp = { node: n, value: v };
  }
  const sum = new Array(6).fill(0);
  const addAt = (n, w) => {
    const [x, y, z] = model.nodes[n];
    for (let d = 0; d < 3; d++) sum[d] += w[d];
    sum[3] += w[3] + y * w[2] - z * w[1];
    sum[4] += w[4] + z * w[0] - x * w[2];
    sum[5] += w[5] + x * w[1] - y * w[0];
  };
  nodeIds.forEach((n, k) => addAt(n, F.slice(6 * k, 6 * k + 6)));
  for (const [n, r] of Object.entries(reactions)) addAt(n, r);
  const loadSize = Math.max(1, ...F.map(Math.abs));
  return { case: caseName, dofs: free.length, displacements: disp, reactions, members,
           checks: { maxDisp, equilibrium: sum, equilibriumRelative: Math.max(...sum.map(Math.abs)) / loadSize } };
}

// Deflected centrelines for drawing: per member, cubic (Hermite) lateral
// shape from the end displacements and rotations in local axes, linear
// axial. Display only -- shear deformation is in the end values but not
// in the shape between them. Returns polylines of global points.
export function deflectedLines(model, result, scale, nSeg = 10) {
  return Object.entries(model.members).map(([, e]) => {
    const a = model.nodes[e.i], b = model.nodes[e.j];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const R = localAxes(a, b);
    const d = rotate(R, [...result.displacements[e.i], ...result.displacements[e.j]]);
    const pts = [];
    for (let s = 0; s <= nSeg; s++) {
      const t = s / nSeg;
      const h1 = 1 - 3 * t * t + 2 * t ** 3, h2 = t - 2 * t * t + t ** 3;
      const h3 = 3 * t * t - 2 * t ** 3, h4 = -t * t + t ** 3;
      const ux = (1 - t) * d[0] + t * d[6];
      const v = h1 * d[1] + h2 * L * d[5] + h3 * d[7] + h4 * L * d[11];
      const w = h1 * d[2] - h2 * L * d[4] + h3 * d[8] - h4 * L * d[10];
      pts.push([0, 1, 2].map(c => a[c] + t * (b[c] - a[c]) + scale * (ux * R[0][c] + v * R[1][c] + w * R[2][c])));
    }
    return pts;
  });
}

// A drawing scale that makes the largest displacement a set share of the
// model's largest dimension (default 5 %).
export function autoScale(model, result, share = 0.05) {
  const pts = Object.values(model.nodes);
  const span = Math.max(1e-9, ...[0, 1, 2].map(c => Math.max(...pts.map(p => p[c])) - Math.min(...pts.map(p => p[c]))));
  const m = result.checks.maxDisp.value;
  return m > 0 ? share * span / m : 1;
}

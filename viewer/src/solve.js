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
// Loads along members (uniform, linear, point) and self-weight enter
// through their work-equivalent nodal forces (spec 6.5, 6.6), rigid offsets
// through spec 6.4.
//
// An angle bends in its principal axes (D11): the element is built in a
// frame turned by alpha about x, and its forces are turned back. roll_deg
// turns the section about the member's axis.
//
// Not yet: releases, springs, prescribed displacements, reference vectors
// (refused if present).

import { forcesAt } from './field.js';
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
// Exact Timoshenko shape functions for (v1, theta1, v2, theta2) at t = x / L.
export function shape(t, L, phi) {
  const m = 1 / (1 + phi), b = phi / 2 * (t - t * t);
  return [m * (1 - 3 * t * t + 2 * t ** 3 + phi * (1 - t)), L * m * (t - 2 * t * t + t ** 3 + b),
          m * (3 * t * t - 2 * t ** 3 + phi * t), L * m * (-t * t + t ** 3 - b)];
}

// Four-point Gauss-Legendre on [0, 1]: exact for a linear load on these shapes.
const GAUSS = [[-0.8611363115940526, 0.34785484513745385], [-0.33998104358485626, 0.6521451548625461],
               [0.33998104358485626, 0.6521451548625461], [0.8611363115940526, 0.34785484513745385]].map(([x, w]) => [(1 + x) / 2, w / 2]);

// Work-equivalent nodal forces, local axes, of the loads on a member:
// { q1, q2, points: [[a, P], ...] }, q in N/m at ends i and j and linear
// between, P in N at distance a from i. Minus the fixed-end forces.
export function loadVector(L, E, G, p, { q1, q2, points }) {
  const f = new Array(12).fill(0);
  const py = 12 * E * p.Iz / (G * p.Asy * L * L), pz = 12 * E * p.Iy / (G * p.Asz * L * L);
  const add = (t, P) => {
    f[0] += (1 - t) * P[0]; f[6] += t * P[0];
    const a = shape(t, L, py), b = shape(t, L, pz);
    [1, 5, 7, 11].forEach((d, k) => { f[d] += a[k] * P[1]; });
    [2, 4, 8, 10].forEach((d, k) => { f[d] += (k % 2 ? -1 : 1) * b[k] * P[2]; });
  };
  for (const [t, w] of GAUSS) add(t, [0, 1, 2].map(c => (q1[c] + (q2[c] - q1[c]) * t) * w * L));
  for (const [a, P] of points) add(a / L, P);
  return f;
}

// Steps in which a loaded member is searched for its worst stress.
export const STATIONS = 20;

const rotate = (R, u) => [0, 3, 6, 9].flatMap(o => R.map(r => r[0] * u[o] + r[1] * u[o + 1] + r[2] * u[o + 2]));

// Displacements at the flexible ends (global axes) from those of the nodes,
// for rigid offsets ei, ej from node to flexible end; and the transpose, for
// forces.
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const toEnds = (ei, ej, u) => [[0, ei], [6, ej]].flatMap(([o, e]) => {
  const r = u.slice(o + 3, o + 6), c = cross(r, e); return [...c.map((v, d) => u[o + d] + v), ...r];
});
const toNodes = (ei, ej, f) => [[0, ei], [6, ej]].flatMap(([o, e]) => {
  const F = f.slice(o, o + 3), c = cross(e, F); return [...F, ...c.map((v, d) => f[o + 3 + d] + v)];
});
// The rows y, z of a frame turned by a about x, and local forces turned back.
const turnFrame = (R, a) => { const c = Math.cos(a), s = Math.sin(a); return [R[0], R[1].map((v, d) => c * v + s * R[2][d]), R[2].map((v, d) => -s * R[1][d] + c * v)]; };
const turnIn = (a, [x, y, z]) => { const c = Math.cos(a), s = Math.sin(a); return [x, c * y + s * z, -s * y + c * z]; };
const back = (R, f) => [0, 3, 6, 9].flatMap(o => [0, 1, 2].map(c => R[0][c] * f[o] + R[1][c] * f[o + 1] + R[2][c] * f[o + 2]));

export class AnalysisError extends Error {}

// Loads on each member in its local axes, for loadVector().
function memberLoads(model, lc, elems) {
  const out = new Map(), byId = new Map(elems.map(x => [x.id, x]));
  const entry = id => { if (!out.has(id)) out.set(id, { q1: [0, 0, 0], q2: [0, 0, 0], points: [] }); return out.get(id); };
  const plus = (a, k, n) => { for (let c = 0; c < 3; c++) a[c] += k * n[c]; };
  const local = (R, v) => R.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
  if (lc.self_weight) for (const x of elems) {
    const rho = model.materials[x.material].rho;
    if (!rho) throw new AnalysisError(`self-weight: material ${x.material} needs rho`);
    const q = local(x.R, lc.self_weight.g), e = entry(x.id); plus(e.q1, rho * x.p.A, q); plus(e.q2, rho * x.p.A, q);
  }
  for (const l of lc.member ?? []) {
    const x = byId.get(l.member);
    if (!x) throw new AnalysisError(`load on unknown member ${l.member}`);
    const [frame, axis] = String(l.dir).split('_'), c = 'xyz'.indexOf((axis ?? '-').toLowerCase());
    if (!['global', 'local'].includes(frame) || c < 0) throw new AnalysisError(`member load: dir ${l.dir} is not global_X..Z or local_x..z`);
    const unit = [0, 1, 2].map(d => (d === c ? 1 : 0)), n = frame === 'global' ? local(x.R, unit) : unit, e = entry(l.member);
    if (l.type === 'udl') { plus(e.q1, l.w, n); plus(e.q2, l.w, n); }
    else if (l.type === 'linear') { plus(e.q1, l.w1, n); plus(e.q2, l.w2, n); }
    else if (l.type === 'point') {
      if (!(l.a >= 0 && l.a <= x.L * (1 + 1e-9))) throw new AnalysisError(`point load on ${l.member}: a = ${l.a} is outside its length`);
      e.points.push([l.a, n.map(v => v * l.P)]);
    } else throw new AnalysisError(`member load type ${l.type} is not in the solver yet`);
  }
  return out;
}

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

// Node order that keeps the band of the stiffness matrix narrow (reverse
// Cuthill-McKee): breadth first from a node at the rim, then turned round.
function nodeOrder(n, pairs) {
  const near = Array.from({ length: n }, () => new Set());
  for (const [a, b] of pairs) if (a !== b) { near[a].add(b); near[b].add(a); }
  const walk = (from, seen) => {
    const out = [from]; seen[from] = 1;
    for (let q = 0; q < out.length; q++) {
      for (const v of [...near[out[q]]].filter(v => !seen[v]).sort((a, b) => near[a].size - near[b].size)) { seen[v] = 1; out.push(v); }
    }
    return out;
  };
  const seen = new Uint8Array(n), order = [];
  for (let s = 0; s < n; s++) {
    if (seen[s]) continue;
    let from = s;
    for (let k = 0; k < 2; k++) from = walk(from, Uint8Array.from(seen)).at(-1);
    order.push(...walk(from, seen));
  }
  return order.reverse();
}

// Factor a symmetric matrix kept as a skyline: rows[i] holds columns
// first[i] .. i. L D L^T in place, no pivoting, which is stable for the
// positive definite matrix of a structure that is held. Returns D.
// A pivot below tol x the largest diagonal means a mechanism; the DOF is
// named so the user can see what is unrestrained.
function factorSkyline(rows, first, names) {
  const n = rows.length, D = new Float64Array(n);
  let scale = 0;
  for (let i = 0; i < n; i++) scale = Math.max(scale, Math.abs(rows[i][i - first[i]]));
  const tol = 1e-10 * scale;
  for (let i = 0; i < n; i++) {
    const row = rows[i], fi = first[i];
    for (let j = fi; j < i; j++) {
      const other = rows[j], fj = first[j];
      let s = row[j - fi];
      for (let k = Math.max(fi, fj); k < j; k++) s -= row[k - fi] * other[k - fj];
      row[j - fi] = s;
    }
    let d = row[i - fi];
    for (let j = fi; j < i; j++) { const g = row[j - fi], l = g / D[j]; d -= g * l; row[j - fi] = l; }
    if (!(d > tol)) {
      throw new AnalysisError(`the model can move without resisting (a mechanism): ${names[i]} is not restrained. Add supports or members.`);
    }
    D[i] = d;
  }
  return D;
}

function solveSkyline(rows, first, D, b) {
  const n = b.length, x = Float64Array.from(b);
  for (let i = 0; i < n; i++) for (let j = first[i]; j < i; j++) x[i] -= rows[i][j - first[i]] * x[j];
  for (let i = 0; i < n; i++) x[i] /= D[i];
  for (let i = n - 1; i >= 0; i--) for (let j = first[i]; j < i; j++) x[j] -= rows[i][j - first[i]] * x[i];
  return x;
}

// Linear static analysis of one load case. Returns displacements (per node,
// 6 values, m and rad), reactions (per supported node, N and N m, global),
// member results (local end forces, internal forces at each end, stresses),
// and checks (largest displacement, equilibrium residual).
// prep: from prepare(model), to use one stiffness for several load cases.
export function analyse(model, caseName, prep = null) {
  if (!Object.keys(model.nodes).length) throw new AnalysisError('the model has no nodes');
  const lc = model.load_cases?.[caseName];
  if (!lc) throw new AnalysisError(`no load case "${caseName}"`);
  const P = prep ?? prepare(model), { nodeIds, index, nd, fixed, free, rows, first, D } = P, elems = P.elems.map(x => ({ ...x }));
  // Loads.
  const F = new Array(nd).fill(0);
  for (const key of Object.keys(lc)) if (!['nodal', 'member', 'self_weight'].includes(key)) throw new AnalysisError(`load case "${caseName}": ${key} loads are not in the solver yet`);
  for (const l of lc.nodal ?? []) {
    if (!index.has(l.node)) throw new AnalysisError(`load at unknown node ${l.node}`);
    const o = 6 * index.get(l.node);
    (l.F ?? [0, 0, 0]).forEach((v, d) => { F[o + d] += v; });
    (l.M ?? [0, 0, 0]).forEach((v, d) => { F[o + 3 + d] += v; });
  }

  const loads = memberLoads(model, lc, elems);
  for (const x of elems) {
    if (!loads.has(x.id)) continue;
    const w = loads.get(x.id), inw = v => (x.al ? turnIn(x.al, v) : v);
    x.f0 = loadVector(x.L, x.E, x.G, x.pe, { q1: inw(w.q1), q2: inw(w.q2), points: w.points.map(([a, P]) => [a, inw(P)]) });
    toNodes(x.ei, x.ej, back(x.Re, x.f0)).forEach((v, d) => { F[x.map[d]] += v; });
  }

  const uf = solveSkyline(rows, first, D, free.map(i => F[i]));
  const u = new Array(nd).fill(0);
  free.forEach((i, k) => { u[i] = uf[k]; });
  const KU = new Array(nd).fill(0);
  for (const x of elems) matVec(x.kg, x.map.map(i => u[i])).forEach((v, d) => { KU[x.map[d]] += v; });

  const disp = Object.fromEntries(nodeIds.map((n, k) => [n, u.slice(6 * k, 6 * k + 6)]));
  const reactions = {};
  for (const n of Object.keys(model.supports ?? {})) {
    const o = 6 * index.get(n);
    reactions[n] = DOFS.map((_, d) => (fixed[o + d] ? KU[o + d] - F[o + d] : 0));
  }

  const members = elems.map(x => {
    const fe = matVec(x.k, rotate(x.Re, toEnds(x.ei, x.ej, x.map.map(i => u[i])))).map((v, d) => v - (x.f0?.[d] ?? 0));
    const f = x.al ? [0, 3, 6, 9].flatMap(o => turnIn(-x.al, fe.slice(o, o + 3))) : fe;
    // Internal forces, tension and the usual right-hand senses positive:
    // end i = minus the end force on the member, end j = plus it.
    const at = (s, o) => ({ N: s * f[o], Vy: s * f[o + 1], Vz: s * f[o + 2], T: s * f[o + 3], My: s * f[o + 4], Mz: s * f[o + 5] });
    const fi = at(-1, 0), fj = at(1, 6);
    const si = endStress(x.p, fi), sj = endStress(x.p, fj);
    // Without loads on it the worst section is an end; with loads it can be between.
    const ends = { i: fi, j: fj }, ml = loads.get(x.id) ?? null;
    let worst = si.vm >= sj.vm ? { end: 'i', x: 0, forces: fi, ...si } : { end: 'j', x: x.L, forces: fj, ...sj };
    if (ml) {
      const at_ = new Set([...Array.from({ length: STATIONS - 1 }, (_, n) => x.L * (n + 1) / STATIONS), ...ml.points.map(q => q[0])]);
      for (const s of [...at_].sort((p, q) => p - q)) {
        const v = forcesAt(ends, ml, x.L, s), c = endStress(x.p, v);
        if (c.vm > worst.vm) worst = { end: `${s.toFixed(2)} m`, x: s, forces: v, ...c };
      }
    }
    return { id: x.id, i: x.e.i, j: x.e.j, L: x.L, section: x.e.section, entity: x.e.entity,
             material: x.material, local: f, ends, loads: ml, stress: { i: si, j: sj }, worst };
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

// The stiffness of a model with its supports, factored. The loads come later.
export function prepare(model) {
  const nodeIds = Object.keys(model.nodes);
  const index = new Map(nodeIds.map((n, k) => [n, k]));
  const nd = 6 * nodeIds.length;

  const elems = [];
  for (const [id, e] of Object.entries(model.members)) {
    for (const key of ['ref', 'release_i', 'release_j']) {
      if (e[key] != null) throw new AnalysisError(`member ${id}: ${key} is not in the solver yet`);
    }
    const ei = e.offset_i ?? [0, 0, 0], ej = e.offset_j ?? [0, 0, 0];
    const a = model.nodes[e.i].map((v, d) => v + ei[d]), b = model.nodes[e.j].map((v, d) => v + ej[d]);
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const sec = model.sections[e.section];
    if (!sec) throw new AnalysisError(`member ${id}: unknown section ${e.section}`);
    let p;
    try { p = sectionProps(sec); } catch (err) { throw new AnalysisError(`member ${id}: ${err.message}`); }
    const mat = materialOf(model, e, id);
    const R = localAxes(a, b, null, (e.roll_deg ?? 0) * Math.PI / 180);
    const al = p.alpha ?? 0, pe = al ? { ...p, Iy: p.I1, Iz: p.I2 } : p, Re = al ? turnFrame(R, al) : R;   // the element's own axes
    const k = localStiffness(L, mat.E, mat.G, pe);
    let kg = toGlobal(k, Re);
    if (e.offset_i || e.offset_j) {          // k_node = M^T k M, one side at a time (k is symmetric)
      const half = kg.map(row => toNodes(ei, ej, row));
      kg = Array.from({ length: 12 }, (_, c) => toNodes(ei, ej, half.map(row => row[c])));
    }
    const map = [...DOFS.map((_, d) => 6 * index.get(e.i) + d), ...DOFS.map((_, d) => 6 * index.get(e.j) + d)];
    elems.push({ id, e, L, R, Re, al, k, kg, p, pe, map, ei, ej, E: mat.E, G: mat.G, material: mat.key });
  }

  // Supports: partition into free and fixed (D10), fixed displacements 0.
  const fixed = new Array(nd).fill(false);
  for (const [n, s] of Object.entries(model.supports ?? {})) {
    if (!index.has(n)) throw new AnalysisError(`support at unknown node ${n}`);
    if (s.spring || s.prescribed) throw new AnalysisError(`support ${n}: springs and prescribed displacements are not in the solver yet`);
    for (const d of s.fix) fixed[6 * index.get(n) + DOFS.indexOf(d)] = true;
  }
  const free = nodeOrder(nodeIds.length, elems.map(x => [index.get(x.e.i), index.get(x.e.j)]))
    .flatMap(k => DOFS.map((_, d) => 6 * k + d)).filter(i => !fixed[i]);
  const names = free.map(i => `${nodeIds[Math.floor(i / 6)]} ${DOFS[i % 6]}`);
  // A node no member reaches: every DOF is a mechanism; say so plainly.
  const used = new Set(elems.flatMap(x => [x.e.i, x.e.j]));
  const lone = nodeIds.filter(n => !used.has(n) && !DOFS.every((_, d) => fixed[6 * index.get(n) + d]));
  if (lone.length) throw new AnalysisError(`node${lone.length > 1 ? 's' : ''} ${lone.join(', ')} ${lone.length > 1 ? 'are' : 'is'} not on any member; delete or connect`);

  const place = new Int32Array(nd).fill(-1);
  free.forEach((i, k) => { place[i] = k; });
  const first = free.map((_, k) => k);
  for (const x of elems) {
    const at = x.map.map(i => place[i]).filter(k => k >= 0), low = Math.min(...at);
    for (const k of at) first[k] = Math.min(first[k], low);
  }
  const rows = first.map((f, k) => new Float64Array(k - f + 1));
  for (const x of elems) {
    for (let r = 0; r < 12; r++) {
      const i = place[x.map[r]];
      if (i < 0) continue;
      for (let c = 0; c < 12; c++) { const j = place[x.map[c]]; if (j >= 0 && j <= i) rows[i][j - first[i]] += x.kg[r][c]; }
    }
  }
  return { nodeIds, index, nd, elems, fixed, free, place, rows, first, D: factorSkyline(rows, first, names) };
}

// Contacts that can only push. held: [{ node, way }], points that are held along
// Z in prep. way 1: the support pushes the model up. R: their Z reactions with
// all of them closed. Returns the nodes that open.
// Condensed to the contacts: N = way R + M g with N, g >= 0 and N g = 0, where
// g is the opening and M the stiffness between the contacts. Solved by Murty's
// principal pivoting, which ends for a positive definite M; a small share of
// its diagonal is added because a body that only rests is free to lift.
export function openContacts(prep, held, R) {
  const { index, nd, elems, free, place, rows, first, D } = prep, n = held.length, at = held.map(h => 6 * index.get(h.node) + 2);
  const near = at.map(a => elems.filter(x => x.map.includes(a))), M = held.map(() => new Float64Array(n));
  held.forEach((h, c) => {
    const f = new Float64Array(free.length);
    for (const x of near[c]) { const k = x.map.flatMap((v, i) => (v === at[c] ? [i] : [])); x.map.forEach((v, i) => { if (place[v] >= 0) for (const q of k) f[place[v]] -= x.kg[i][q]; }); }
    const uf = solveSkyline(rows, first, D, f), u = new Float64Array(nd);
    free.forEach((i, k) => { u[i] = uf[k]; }); u[at[c]] = 1;
    held.forEach((g, r) => { let v = 0; for (const x of near[r]) x.map.forEach((d, i) => { if (d === at[r]) for (let q = 0; q < 12; q++) v += x.kg[i][q] * u[x.map[q]]; }); M[r][c] = v * g.way * h.way; });
  });
  const top = Math.max(...M.map((row, i) => row[i])), q = held.map((h, i) => h.way * R[i]), size = Math.max(...q.map(Math.abs), 1), open = new Uint8Array(n);
  for (let i = 0; i < n; i++) M[i][i] += 1e-9 * top;
  for (let round = 0; round < 60 * n + 100; round++) {
    const on = [...open.keys()].filter(i => open[i]), g = new Float64Array(n);
    if (on.length) { const x = solveSmall(on.map(i => on.map(j => M[i][j])), on.map(i => -q[i])); on.forEach((i, k) => { g[i] = x[k]; }); }
    let bad = -1;
    for (let i = 0; i < n && bad < 0; i++) { if (open[i]) { if (g[i] < 0) bad = i; } else { let N = q[i]; for (const j of on) N += M[i][j] * g[j]; if (N < -1e-9 * size) bad = i; } }
    if (bad < 0) { if (Math.max(0, ...g) > 1) throw new AnalysisError('the contacts cannot hold this load: the model would lift off'); return on.map(i => held[i].node); }
    open[bad] ^= 1;
  }
  throw new AnalysisError('the contacts cannot hold this load: the model would lift off, or they do not settle');
}

function solveSmall(A, b) {
  const n = b.length;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = c + 1; r < n; r++) { const f = A[r][c] / A[c][c]; if (f) { for (let k = c; k < n; k++) A[r][k] -= f * A[c][k]; b[r] -= f * b[c]; } }
  }
  for (let r = n - 1; r >= 0; r--) { for (let k = r + 1; k < n; k++) b[r] -= A[r][k] * b[k]; b[r] /= A[r][r]; }
  return b;
}

// Deflected centrelines for drawing: per member, cubic (Hermite) lateral
// shape from the end displacements and rotations in local axes, linear
// axial. Display only -- shear deformation, and the sag between the ends
// from loads on the member itself, are not in the shape between them: split
// a loaded member to see its sag. Returns polylines of global points.
export function deflectedLines(model, result, scale, nSeg = 10) {
  return Object.entries(model.members).map(([, e]) => {
    const ei = e.offset_i ?? [0, 0, 0], ej = e.offset_j ?? [0, 0, 0];
    const a = model.nodes[e.i].map((v, c) => v + ei[c]), b = model.nodes[e.j].map((v, c) => v + ej[c]);
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const R = localAxes(a, b);
    const d = rotate(R, toEnds(ei, ej, [...result.displacements[e.i], ...result.displacements[e.j]]));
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

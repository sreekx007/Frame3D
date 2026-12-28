// model -- pure viewer module (spec 8.6): the editor's model and every
// operation on it. No three.js, no DOM; runs under `node --test`.
//
// The model is a plain JSON object in the shape of the YAML model file
// (spec 4.5), plus `grid`:
//
//   { title, grid: {x: [..], y: [..], z: [..]},            metres
//     sections: {id: {shape, ...dims in m}},
//     nodes:    {id: [X, Y, Z]},
//     members:  {id: {i, j, section}},
//     supports: {nodeId: {fix: [dof, ...]}} }
//
// Everything here is a pure function of a model: it returns a NEW model
// and never mutates its argument, so undo is a stack of old models and
// nothing can change one behind the editor's back.
//
// Coordinates are rounded to 1e-9 m on the way in (`snap`), so that grid
// sums like 0.1 + 0.2 land on one node instead of two a femtometre apart,
// and the YAML shows 0.3 rather than 0.30000000000000004.

import { fromParams, area, bounds } from './outline.js';
import { localAxes } from './axes.js';

export const DOFS = ['ux', 'uy', 'uz', 'rx', 'ry', 'rz'];
export const SUPPORT_PRESETS = {
  fixed:  DOFS,
  pinned: ['ux', 'uy', 'uz'],
  roller: ['uz'],
};

// Round to 9 decimals through the decimal string, not as round(v/q)*q:
// 300000000 * 1e-9 is itself 0.30000000000000004 in binary floating point.
export const snap = v => +(+v).toFixed(9);
const snapP = p => p.map(c => snap(c) + 0);       // + 0 turns -0 into 0
const clone = m => JSON.parse(JSON.stringify(m));
const samePoint = (a, b) => a.every((c, i) => Math.abs(c - b[i]) < 1e-6);

export const DEFAULT_SECTION = { id: 'RHS600x300x20', shape: 'RHS', d: 0.6, b: 0.3, t: 0.02 };

export function emptyModel(title = 'Untitled frame', section = DEFAULT_SECTION) {
  const { id, ...sec } = section;
  return { title, grid: { x: [0], y: [0], z: [0] }, sections: { [id]: sec },
           nodes: {}, members: {}, supports: {} };
}

// --------------------------------------------------------------------------
// Spacing strings: "6, 6, 4" or "3@6, 4" (repeat @ spacing), as frame
// programs write grid spacings. Returns coordinates from `start`.
// --------------------------------------------------------------------------

export function parseSpacing(text, start = 0) {
  const out = [snap(start)];
  const parts = String(text).split(/[,\s]+/).filter(Boolean);
  for (const part of parts) {
    const m = /^(\d+)\s*@\s*([\d.]+)$/.exec(part) ?? /^()([\d.]+)$/.exec(part);
    if (!m) throw new Error(`cannot read spacing "${part}" (use e.g. 6, 6 or 3@6)`);
    const n = m[1] ? Number(m[1]) : 1, s = Number(m[2]);
    if (!(n >= 1 && s > 0)) throw new Error(`spacing "${part}" must be positive`);
    for (let k = 0; k < n; k++) out.push(snap(out[out.length - 1] + s));
  }
  return out;
}

// The reverse, for showing a grid back in its spacing field.
export function formatSpacing(coords) {
  const d = coords.slice(1).map((c, k) => snap(c - coords[k]));
  const parts = [];
  for (let k = 0; k < d.length;) {
    let n = 1;
    while (k + n < d.length && d[k + n] === d[k]) n++;
    parts.push(n > 1 ? `${n}@${fmt(d[k])}` : fmt(d[k]));
    k += n;
  }
  return parts.join(', ');
}

const uniqSorted = a => [...new Set(a.map(snap))].sort((p, q) => p - q);

export function setGrid(model, { x, y, z }) {
  const m = clone(model);
  m.grid = { x: uniqSorted(x ?? m.grid.x), y: uniqSorted(y ?? m.grid.y), z: uniqSorted(z ?? m.grid.z) };
  return m;
}

// Grid points on one working plane (spec 8.6): plan at level z, front on
// grid line y, side on grid line x.
export function planePoints(grid, plane) {
  const pts = [];
  if (plane.view === 'plan') for (const y of grid.y) for (const x of grid.x) pts.push([x, y, plane.at]);
  if (plane.view === 'front') for (const z of grid.z) for (const x of grid.x) pts.push([x, plane.at, z]);
  if (plane.view === 'side') for (const z of grid.z) for (const y of grid.y) pts.push([plane.at, y, z]);
  return pts;
}

// --------------------------------------------------------------------------
// Labels: N1, N2, ... and M1, M2, ... -- the next free number, never reused
// while the model is open, so a label you have read stays meaning the
// same thing until you renumber.
// --------------------------------------------------------------------------

function nextId(obj, prefix) {
  let n = 0;
  for (const id of Object.keys(obj)) {
    const k = id.startsWith(prefix) ? Number(id.slice(prefix.length)) : NaN;
    if (Number.isInteger(k)) n = Math.max(n, k);
  }
  return `${prefix}${n + 1}`;
}

export function findNode(model, p) {
  return Object.keys(model.nodes).find(id => samePoint(model.nodes[id], p)) ?? null;
}

function nodeAt(m, p) {
  const found = findNode(m, p);
  if (found) return found;
  const id = nextId(m.nodes, 'N');
  m.nodes[id] = snapP(p);
  return id;
}

export function findMember(model, i, j) {
  return Object.keys(model.members).find(id => {
    const e = model.members[id];
    return (e.i === i && e.j === j) || (e.i === j && e.j === i);
  }) ?? null;
}

// Add a member between two points. Nodes are found or made; a zero-length
// member or a duplicate of an existing one (either direction) is refused,
// returning the model unchanged plus a reason the UI can show.
export function addMember(model, pa, pb, section) {
  if (samePoint(pa, pb)) return { model, error: 'both ends are the same point' };
  if (!(section in model.sections)) return { model, error: `section ${section} is not defined` };
  const m = clone(model);
  const i = nodeAt(m, pa), j = nodeAt(m, pb);
  if (findMember(m, i, j)) return { model, error: `a member ${i}-${j} already exists` };
  const id = nextId(m.members, 'M');
  m.members[id] = { i, j, section };
  return { model: m, id };
}

// Remove members, then any node no member uses any more (with its support).
export function removeMembers(model, ids) {
  const m = clone(model);
  for (const id of ids) delete m.members[id];
  const used = new Set(Object.values(m.members).flatMap(e => [e.i, e.j]));
  for (const n of Object.keys(m.nodes)) {
    if (!used.has(n)) { delete m.nodes[n]; delete m.supports[n]; }
  }
  return m;
}

// --------------------------------------------------------------------------
// Fill commands (spec 8.6, approach C)
// --------------------------------------------------------------------------

function addMany(model, pairs, section) {
  let m = model, added = 0;
  for (const [a, b] of pairs) {
    const r = addMember(m, a, b, section);
    if (!r.error) { m = r.model; added++; }
  }
  return { model: m, added };
}

// Columns between consecutive levels at every plan grid point.
export function fillColumns(model, section) {
  const { x, y, z } = model.grid, pairs = [];
  for (const yy of y) for (const xx of x) for (let k = 0; k + 1 < z.length; k++) {
    pairs.push([[xx, yy, z[k]], [xx, yy, z[k + 1]]]);
  }
  return addMany(model, pairs, section);
}

// Beams between consecutive grid lines on one level, along X, Y or both.
export function fillBeams(model, level, dir, section) {
  const { x, y } = model.grid, pairs = [];
  if (dir !== 'y') for (const yy of y) for (let k = 0; k + 1 < x.length; k++) {
    pairs.push([[x[k], yy, level], [x[k + 1], yy, level]]);
  }
  if (dir !== 'x') for (const xx of x) for (let k = 0; k + 1 < y.length; k++) {
    pairs.push([[xx, y[k], level], [xx, y[k + 1], level]]);
  }
  return addMany(model, pairs, section);
}

// --------------------------------------------------------------------------
// Supports
// --------------------------------------------------------------------------

export function setSupport(model, nodeIds, fix) {
  const m = clone(model);
  const bad = fix.filter(d => !DOFS.includes(d));
  if (bad.length) throw new Error(`unknown DOF ${bad}`);
  for (const n of nodeIds) {
    if (!(n in m.nodes)) continue;
    if (fix.length) m.supports[n] = { fix: DOFS.filter(d => fix.includes(d)) };
    else delete m.supports[n];
  }
  return m;
}

export function supportLevel(model, level, fix) {
  const ids = Object.keys(model.nodes).filter(n => Math.abs(model.nodes[n][2] - level) < 1e-6);
  return setSupport(model, ids, fix);
}

// --------------------------------------------------------------------------
// Templates (spec 8.6, approach B). Each returns a complete model. Generic
// shapes now; the PLET and ILT templates are added when their definitions
// arrive.
// --------------------------------------------------------------------------

export const TEMPLATES = {
  rectangle: {
    label: 'Rectangle / grillage',
    fields: [['x', 'Spacing X (m)', '8'], ['y', 'Spacing Y (m)', '4'], ['z', 'Level Z (m)', '0']],
    build(p, section = DEFAULT_SECTION) {
      let m = emptyModel(p.title ?? 'Rectangle', section);
      m = setGrid(m, { x: parseSpacing(p.x), y: parseSpacing(p.y), z: [Number(p.z)] });
      return fillBeams(m, m.grid.z[0], 'both', section.id).model;
    },
  },
  portal: {
    label: 'Portal frame (2D)',
    fields: [['x', 'Bay spacing X (m)', '6'], ['h', 'Storey heights (m)', '4']],
    build(p, section = DEFAULT_SECTION) {
      let m = emptyModel(p.title ?? 'Portal frame', section);
      m = setGrid(m, { x: parseSpacing(p.x), y: [0], z: parseSpacing(p.h) });
      m = fillColumns(m, section.id).model;
      for (const lv of m.grid.z.slice(1)) m = fillBeams(m, lv, 'x', section.id).model;
      return supportLevel(m, m.grid.z[0], SUPPORT_PRESETS.fixed);
    },
  },
  space: {
    label: 'Space frame (bays × storeys)',
    fields: [['x', 'Bay spacing X (m)', '2@6'], ['y', 'Bay spacing Y (m)', '5'],
             ['h', 'Storey heights (m)', '4, 3.5']],
    build(p, section = DEFAULT_SECTION) {
      let m = emptyModel(p.title ?? 'Space frame', section);
      m = setGrid(m, { x: parseSpacing(p.x), y: parseSpacing(p.y), z: parseSpacing(p.h) });
      m = fillColumns(m, section.id).model;
      for (const lv of m.grid.z.slice(1)) m = fillBeams(m, lv, 'both', section.id).model;
      return supportLevel(m, m.grid.z[0], SUPPORT_PRESETS.fixed);
    },
  },
  plet: { label: 'PLET (definition to come)', fields: [], pending: true },
  ilt:  { label: 'ILT (definition to come)', fields: [], pending: true },
};

export function withSection(model, { id, ...dims }) {
  fromParams(dims.shape, Object.fromEntries(Object.entries(dims).filter(([k]) => k !== 'shape')));
  const m = clone(model);
  m.sections[id] = dims;
  return m;
}

// --------------------------------------------------------------------------
// Renumber: nodes by Z, then Y, then X; members by their lower node, then
// upper node. Run on request, never silently, since it changes labels.
// --------------------------------------------------------------------------

export function renumber(model) {
  const m = clone(model);
  const key = p => [p[2], p[1], p[0]];
  const cmp = (a, b) => { for (let k = 0; k < 3; k++) if (a[k] !== b[k]) return a[k] - b[k]; return 0; };
  const order = Object.keys(m.nodes).sort((a, b) => cmp(key(m.nodes[a]), key(m.nodes[b])));
  const map = Object.fromEntries(order.map((id, k) => [id, `N${k + 1}`]));
  const rank = Object.fromEntries(order.map((id, k) => [id, k]));
  const mem = Object.values(m.members).map(e => ({ ...e, i: map[e.i], j: map[e.j],
    lo: Math.min(rank[e.i], rank[e.j]), hi: Math.max(rank[e.i], rank[e.j]) }));
  mem.sort((a, b) => a.lo - b.lo || a.hi - b.hi);
  return {
    ...m,
    nodes: Object.fromEntries(order.map(id => [map[id], m.nodes[id]])),
    members: Object.fromEntries(mem.map(({ lo, hi, ...e }, k) => [`M${k + 1}`, e])),
    supports: Object.fromEntries(Object.entries(m.supports).map(([n, s]) => [map[n], s])),
  };
}

// --------------------------------------------------------------------------
// Output: YAML model file (spec 4.5) and geometry-preview bundle (8.5).
// --------------------------------------------------------------------------

// Numbers as short decimals: 1e-9 grid, trailing zeros dropped.
export function fmt(v) {
  const s = snap(v).toFixed(9).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
}

const PLAIN = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const key = k => (PLAIN.test(k) ? k : JSON.stringify(k));
const scalar = v => (typeof v === 'number' ? fmt(v)
  : (PLAIN.test(v) && !/^(true|false|null|yes|no|on|off|y|n)$/i.test(v) ? v : JSON.stringify(v)));
const flowMap = o => `{${Object.entries(o).map(([k, v]) =>
  `${key(k)}: ${Array.isArray(v) ? `[${v.map(scalar).join(', ')}]` : scalar(v)}`).join(', ')}}`;

export function toYAML(model) {
  const L = [
    '# Frame3D model file (spec 4.5), written by the web editor.',
    'frame3d: 1', 'units: SI', `title: ${JSON.stringify(model.title)}`, '',
    '# Editor grid, metres. Read by the editor only; the analysis ignores it.',
    `grid: ${flowMap(model.grid)}`, '', 'sections:',
  ];
  for (const [id, s] of Object.entries(model.sections)) L.push(`  ${key(id)}: ${flowMap(s)}`);
  L.push('', 'nodes:');
  for (const [id, p] of Object.entries(model.nodes)) L.push(`  ${key(id)}: [${p.map(fmt).join(', ')}]`);
  L.push('', 'members:');
  for (const [id, e] of Object.entries(model.members)) L.push(`  ${key(id)}: ${flowMap(e)}`);
  if (Object.keys(model.supports).length) {
    L.push('', 'supports:');
    for (const [id, s] of Object.entries(model.supports)) L.push(`  ${key(id)}: ${flowMap(s)}`);
  }
  return L.join('\n') + '\n';
}

export function supportKind(fix) {
  const f = new Set(fix);
  if (f.size === 6) return 'fixed';
  if (f.size === 3 && ['ux', 'uy', 'uz'].every(d => f.has(d))) return 'pinned';
  if (f.size === 1 && f.has('uz')) return 'roller';
  return 'partial';
}

// The same bundle frame3d/viz/preview.py builds from the same model --
// pinned by frame3d/tests/test_editor_parity.py.
export function toBundle(model) {
  const secIds = Object.keys(model.sections);
  const sections = secIds.map(id => {
    const { shape, ...params } = model.sections[id];
    const o = fromParams(shape, params);
    return { id, shape: o.shape, params, area: area(o), bounds: bounds(o),
             loops: [o.exterior, ...o.holes] };
  });
  const ids = Object.keys(model.nodes);
  const members = Object.entries(model.members).map(([id, e]) => {
    const a = model.nodes[e.i], b = model.nodes[e.j];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    return { id, i: e.i, j: e.j, section: secIds.indexOf(e.section), length: L,
             frame: localAxes(a, b), stations: [0, L] };
  });
  const supports = Object.entries(model.supports).map(([node, s]) =>
    ({ node, fix: [...s.fix], kind: supportKind(s.fix) }));
  return {
    frame3d_bundle: 1, kind: 'geometry-preview',
    model: { title: model.title, units: 'SI' },
    nodes: { ids, xyz: ids.map(n => model.nodes[n]) },
    members, sections, supports,
  };
}

// Back from a bundle, to edit a model that came from a file. The grid is
// rebuilt from the node coordinates. Members keep their section; roll and
// reference vectors are not editable yet, so a member whose frame is not
// the default is reported rather than silently straightened.
export function fromBundle(raw) {
  const m = emptyModel(raw.model?.title || 'Imported frame');
  m.sections = Object.fromEntries(raw.sections.map(s => [s.id, { shape: s.shape, ...s.params }]));
  raw.nodes.ids.forEach((id, k) => { m.nodes[id] = snapP(raw.nodes.xyz[k]); });
  const warnings = [];
  for (const e of raw.members) {
    m.members[e.id] = { i: e.i, j: e.j, section: raw.sections[e.section].id };
    const def = localAxes(m.nodes[e.i], m.nodes[e.j]);
    if (!def.every((r, a) => r.every((c, b) => Math.abs(c - e.frame[a][b]) < 1e-9))) {
      warnings.push(`${e.id}: has a roll or reference vector, which the editor does not keep yet`);
    }
  }
  for (const s of raw.supports ?? []) m.supports[s.node] = { fix: [...s.fix] };
  const coords = c => Object.values(m.nodes).map(p => p[c]);
  const g = [0, 1, 2].map(c => (coords(c).length ? uniqSorted(coords(c)) : [0]));
  m.grid = { x: g[0], y: g[1], z: g[2] };
  return { model: m, warnings };
}

// --------------------------------------------------------------------------
// Undo / redo: a bounded stack of whole models. Models are small; copying
// them is simpler and safer than inverse operations.
// --------------------------------------------------------------------------

export class History {
  constructor(model, limit = 200) { this.past = []; this.future = []; this.now = model; this.limit = limit; }
  push(model) {
    if (model === this.now) return false;
    this.past.push(this.now);
    if (this.past.length > this.limit) this.past.shift();
    this.now = model; this.future = [];
    return true;
  }
  undo() { if (!this.past.length) return false; this.future.push(this.now); this.now = this.past.pop(); return true; }
  redo() { if (!this.future.length) return false; this.past.push(this.now); this.now = this.future.pop(); return true; }
}

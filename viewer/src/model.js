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

// Profiles offered for PLET base-frame members (user's list: rectangular,
// I beam, pipe).
export const FRAME_SHAPES = ['RHS', 'I', 'CHS'];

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
           nodes: {}, members: {}, supports: {},
           materials: { [DEFAULT_MATERIAL.id]: { E: DEFAULT_MATERIAL.E, nu: DEFAULT_MATERIAL.nu } },
           load_cases: {} };
}

// One material for every member unless a member names its own (solve.js).
// Placeholder steel, not a design value.
export const DEFAULT_MATERIAL = { id: 'Steel', E: 210e9, nu: 0.3 };

export function setMaterial(model, id, E, nu) {
  if (!(E > 0)) return { error: 'E must be a positive number' };
  if (!(nu > -1 && nu < 0.5)) return { error: 'Poisson ratio must be between -1 and 0.5' };
  return { model: { ...model, materials: { ...(model.materials ?? {}), [id]: { E, nu } } } };
}

// --------------------------------------------------------------------------
// Load cases (spec 4.5): nodal loads in global axes, N and N m.
// --------------------------------------------------------------------------

export const PIPELINE_CASE = 'Installation-PipelineLoading Check';

// The bulkhead pipe's outer (pipeline-side) end: the free end of a
// BulkheadPipe member, the one furthest towards -X. Null if none.
export function bulkheadPipeEnd(model) {
  const uses = new Map();
  for (const e of Object.values(model.members)) for (const n of [e.i, e.j]) uses.set(n, (uses.get(n) ?? 0) + 1);
  const ends = Object.values(model.members).filter(e => e.entity === 'BulkheadPipe')
    .flatMap(e => [e.i, e.j]).filter(n => uses.get(n) === 1);
  ends.sort((a, b) => model.nodes[a][0] - model.nodes[b][0]);
  return ends[0] ?? null;
}

// Set the load at one node in a case, replacing any earlier load there;
// loads at other nodes in the case stay. F and M are [x, y, z].
export function setNodalLoad(model, name, node, F, M) {
  if (!String(name ?? '').trim()) return { error: 'the load case needs a name' };
  if (!(node in model.nodes)) return { error: `no node ${node}` };
  if (![...F, ...M].every(Number.isFinite)) return { error: 'forces and moments must be numbers' };
  const cases = { ...(model.load_cases ?? {}) };
  const nodal = (cases[name]?.nodal ?? []).filter(l => l.node !== node);
  nodal.push({ node, F: F.map(snap), M: M.map(snap) });
  cases[name] = { ...(cases[name] ?? {}), nodal };
  return { model: { ...model, load_cases: cases } };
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
// opts.prefix: label prefix (default M; templates use BHB, SB, ...).
// opts.entity: the SSKM entity class the member belongs to (spec 8.6.1).
export function addMember(model, pa, pb, section, opts = {}) {
  if (samePoint(pa, pb)) return { model, error: 'both ends are the same point' };
  if (!(section in model.sections)) return { model, error: `section ${section} is not defined` };
  const m = clone(model);
  const i = nodeAt(m, pa), j = nodeAt(m, pb);
  if (findMember(m, i, j)) return { model, error: `a member ${i}-${j} already exists` };
  const id = nextId(m.members, opts.prefix ?? 'M');
  m.members[id] = { i, j, section, ...(opts.entity ? { entity: opts.entity } : {}) };
  return { model: m, id };
}

// Split a member at `at` metres from its i end. The first part keeps the
// id; the second takes the next free label with the same prefix (SB2 ->
// SB5 if SB1-SB4 exist). Both parts keep the section and entity, so a
// split alone changes nothing structural -- it only adds a node where a
// profile can change, a member can join, or a support can go.
// A split closer than 1 mm to either end is refused: the node would be a
// near-duplicate of the end node.
export function splitMember(model, id, at) {
  const e = model.members[id];
  if (!e) return { model, error: `no member ${id}` };
  const a = model.nodes[e.i], b = model.nodes[e.j];
  const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  if (!(at > 1e-3 && at < L - 1e-3)) {
    return { model, error: `${id}: split point must be between 0 and ${fmt(L)} m from ${e.i}` };
  }
  const t = at / L, p = a.map((c, k) => c + t * (b[k] - c));
  const m = clone(model);
  const n = nodeAt(m, p);
  const prefix = /^[A-Za-z_]*/.exec(id)[0] || 'M';
  const id2 = nextId(m.members, prefix);
  m.members[id] = { ...e, j: n };
  m.members[id2] = { ...e, i: n };
  return { model: m, id2, node: n };
}

// Split into n equal parts: n - 1 splits, each at the first remaining
// part's 1/k point so the parts come out equal.
export function splitEqual(model, id, n) {
  if (!(Number.isInteger(n) && n >= 2 && n <= 50)) return { model, error: 'parts must be a whole number from 2 to 50' };
  let m = model, cur = id;
  const made = [];
  for (let k = n; k > 1; k--) {
    const e = m.members[cur], a = m.nodes[e.i], b = m.nodes[e.j];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const r = splitMember(m, cur, L / k);
    if (r.error) return r;
    m = r.model; made.push(r.node);
    cur = r.id2;
  }
  return { model: m, nodes: made };
}

// Nodes joined to `id` by a member and to nothing else: the free ends of
// stubs such as a yoke hinge or a bulkhead pipe.
export function freeEnds(model, id) {
  const deg = {};
  for (const e of Object.values(model.members)) for (const n of [e.i, e.j]) deg[n] = (deg[n] ?? 0) + 1;
  const out = [];
  for (const e of Object.values(model.members)) {
    const other = e.i === id ? e.j : e.j === id ? e.i : null;
    if (other && deg[other] === 1) out.push(other);
  }
  return out;
}

// Move node `id` to point p. Members and the support follow, since they
// refer to the node by label. With opts.freeEndsFollow, the node's free
// ends (freeEnds above) move by the same offset, so a stub keeps its
// length and direction: moving a yoke hinge's root moves the whole hinge.
// Refused if any moved node would land on another node (that is a merge,
// not a move) -- which also rules out a zero-length member.
export function moveNode(model, id, p, opts = {}) {
  if (!(id in model.nodes)) return { model, error: `no node ${id}` };
  if (!(p.length === 3 && p.every(Number.isFinite))) return { model, error: 'X, Y and Z must be numbers' };
  const from = model.nodes[id], d = p.map((c, k) => c - from[k]);
  if (d.every(c => Math.abs(c) < 1e-9)) return { model, error: `${id} is already there` };
  const moving = [id, ...(opts.freeEndsFollow ? freeEnds(model, id) : [])];
  const target = Object.fromEntries(moving.map(n => [n, snapP(model.nodes[n].map((c, k) => c + d[k]))]));
  for (const [n, q] of Object.entries(target)) {
    const hit = Object.keys(model.nodes).find(o => !(o in target) && samePoint(model.nodes[o], q));
    if (hit) return { model, error: `${n} would land on ${hit}; delete or move ${hit} first` };
  }
  const m = clone(model);
  for (const [n, q] of Object.entries(target)) m.nodes[n] = q;
  return { model: m, moved: moving };
}

export function assignSection(model, ids, section) {
  if (!(section in model.sections)) throw new Error(`section ${section} is not defined`);
  const m = clone(model);
  for (const id of ids) if (m.members[id]) m.members[id].section = section;
  return m;
}

// Remove members, then any node no member uses any more (with its support).
// Only the removed members' own end nodes can go: a node added on its own
// (Add node) is kept until the user deletes it.
export function removeMembers(model, ids) {
  const m = clone(model);
  const ends = new Set();
  for (const id of ids) {
    if (m.members[id]) { ends.add(m.members[id].i); ends.add(m.members[id].j); }
    delete m.members[id];
  }
  const used = new Set(Object.values(m.members).flatMap(e => [e.i, e.j]));
  for (const n of ends) {
    if (!used.has(n)) { delete m.nodes[n]; delete m.supports[n]; }
  }
  return m;
}

// Add a node on its own, not yet joined to anything: a point to draw
// members to, or to put a support or load on later.
export function addNode(model, p) {
  if (!(p.length === 3 && p.every(Number.isFinite))) return { model, error: 'X, Y and Z must be numbers' };
  const have = findNode(model, p);
  if (have) return { model, error: `${have} is already at ${p.map(fmt).join(', ')}` };
  const m = clone(model);
  const id = nextId(m.nodes, 'N');
  m.nodes[id] = snapP(p);
  return { model: m, id };
}

// Add a node at an offset d = [dX, dY, dZ] from node `base`. With
// opts.member (a section id) a member joins base to the new point; if a
// node is already there, the member joins that node instead of refusing.
export function addNodeRelative(model, base, d, opts = {}) {
  if (!(base in model.nodes)) return { model, error: `no node ${base}` };
  if (!(d.length === 3 && d.every(Number.isFinite))) return { model, error: 'dX, dY and dZ must be numbers' };
  if (d.every(c => Math.abs(c) < 1e-9)) return { model, error: 'the offset is zero' };
  const p = model.nodes[base].map((c, k) => c + d[k]);
  if (opts.member) {
    const r = addMember(model, model.nodes[base], p, opts.member, { entity: opts.entity });
    if (r.error) return r;
    const e = r.model.members[r.id];
    return { model: r.model, id: e.i === base ? e.j : e.i, member: r.id };
  }
  return addNode(model, p);
}

// Delete a node that no member uses (with its support).
export function removeNode(model, id) {
  if (!(id in model.nodes)) return { model, error: `no node ${id}` };
  const users = Object.keys(model.members).filter(k => model.members[k].i === id || model.members[k].j === id);
  if (users.length) return { model, error: `${id} is used by ${users.join(', ')}; delete those members first` };
  const m = clone(model);
  delete m.nodes[id]; delete m.supports[id];
  return { model: m };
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

// Set the fixity at nodes; an empty fix removes the support. `name` names
// the support condition ("Yoke hinge pin"): undefined keeps a support's
// existing name, '' clears it.
export function setSupport(model, nodeIds, fix, name) {
  const m = clone(model);
  const bad = fix.filter(d => !DOFS.includes(d));
  if (bad.length) throw new Error(`unknown DOF ${bad}`);
  for (const n of nodeIds) {
    if (!(n in m.nodes)) continue;
    if (!fix.length) { delete m.supports[n]; continue; }
    const nm = name === undefined ? m.supports[n]?.name : String(name).trim();
    m.supports[n] = { fix: DOFS.filter(d => fix.includes(d)), ...(nm ? { name: nm } : {}) };
  }
  return m;
}

// Support conditions: supports grouped by name and fixity, in the order
// they first appear. [{name, fix, nodes}] -- what the Supports section
// lists and edits as one row each.
export function supportGroups(model) {
  const groups = new Map();
  for (const [n, s] of Object.entries(model.supports ?? {})) {
    const key = `${s.name ?? ''}|${s.fix.join(' ')}`;
    if (!groups.has(key)) groups.set(key, { name: s.name ?? '', fix: [...s.fix], nodes: [] });
    groups.get(key).nodes.push(n);
  }
  return [...groups.values()];
}

// Change a whole condition (all its nodes) to a new name and fixity.
export function editSupportGroup(model, nodes, { name, fix }) {
  if (!fix.length) return { error: 'a support must hold at least one DOF; remove it with ✕ instead' };
  return { model: setSupport(model, nodes, fix, name) };
}

// "N21, N24 N27" -> ['N21', 'N24', 'N27'], checked against the model.
export function parseNodeList(model, text) {
  const ids = String(text ?? '').split(/[\s,;]+/).filter(Boolean);
  if (!ids.length) return { error: 'give one or more node ids, e.g. N21, N24' };
  const bad = ids.filter(n => !(n in model.nodes));
  if (bad.length) return { error: `no node ${bad.join(', ')}` };
  return { nodes: [...new Set(ids)] };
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
  plet: {
    label: 'PLET base frame',
    // Bumped when the template's fields change meaning, so values a
    // browser saved for the old one are not offered (editor.js).
    // 2: slider beams (four, in halves) and supports.
    version: 2,
    // Section fields: {section: default in mm, shapes: allowed}. Example
    // sizes are placeholders, not a design.
    fields: [
      ['L', 'Frame length X (m)', '8'], ['W', 'Frame width Y (m)', '4'], ['z', 'Level Z (m)', '0'],
      ['out', 'Bulkhead pipe outboard (m)', '1'], ['in', 'Bulkhead pipe inboard (m)', '1.5'],
      ['yx', 'Yoke hinge position along frame, from bulkhead (m)', '4'],
      ['ye', 'Yoke hinge extension outside frame (m)', '0.4'],
      ['sl', 'Slider beam length (m)', '2'],
      ['sga', 'Slider gap to yoke hinge, bulkhead side (m)', '1'],
      ['sgb', 'Slider gap to yoke hinge, end side (m)', '1'],
      ['sw', 'Slider beam width out from side beam (m)', '0.2'],
      ['secSide', 'Side beams', { section: { shape: 'RHS', d: 600, b: 300, t: 20 }, shapes: FRAME_SHAPES }],
      ['secEnd', 'End beam', { section: { shape: 'RHS', d: 600, b: 300, t: 20 }, shapes: FRAME_SHAPES }],
      ['secBhb', 'Bulkhead beam', { section: { shape: 'RHS', d: 600, b: 300, t: 20 }, shapes: FRAME_SHAPES }],
      ['secBhp', 'Bulkhead pipe', { section: { shape: 'CHS', D: 610, t: 25 }, shapes: FRAME_SHAPES }],
      ['secYh', 'Yoke hinge', { section: { shape: 'CHS', D: 324, t: 20 }, shapes: FRAME_SHAPES }],
      ['secPsc', 'Slider beams', { section: { shape: 'RHS', d: 200, b: 200, t: 12 }, shapes: FRAME_SHAPES }],
    ],
    build: buildPletBaseFrame,
  },
  ilt:  { label: 'ILT (definition to come)', fields: [], pending: true },
};

// A section from a shape and dimensions in mm: {id, shape, dims in m}.
// The id is the shape and the mm dimensions, e.g. RHS600x300x20, so two
// roles given the same profile share one section entry.
export function sectionFromMM(shape, mm0) {
  const mm = compactRHS(shape, mm0);
  const names = Object.keys(mm).filter(k => k !== 'shape');
  const dims = Object.fromEntries(names.map(k => [k, snap(Number(mm[k]) / 1000)]));
  fromParams(shape, dims);                         // validates keys and sizes
  return { id: `${shape}${names.map(k => fmt(Number(mm[k]))).join('x')}`, shape, ...dims };
}

// PLET base frame (spec 8.6.1). Plan rectangle L x W at level z, with the
// pipeline along X arriving from -X. Origin: the bulkhead pipe's crossing
// of the bulkhead beam, so X = 0 is the bulkhead and the frame runs to
// X = L, Y = -W/2 .. W/2.
//
//   Bulkhead beam  BHB1, BHB2   X = 0, split at Y = 0      entity Bulkhead
//   Bulkhead pipe  BHP1, BHP2   Y = 0, -out .. 0 .. in      entity BulkheadPipe
//   Side beams     SB1-SB4      Y = -/+W/2, split at yx     entity BaseFrame
//   End beam       EB1          X = L                       entity BaseFrame
//   Yoke hinges    YH1, YH2     at X = yx, outward in Y     entity YokeHinge
//   Slider beams   PSC1-PSC8    one each side of each hinge, entity SlideConnector
//                               in halves (mid node for its support)
//   Slider links   PSL1-PSL8    slider ends to side beam    entity SlideConnector
//
// Slider beams follow the SSKM foundation tool's PSC (slide connector on
// the piping module: a box welded to the module side, 0.2 m out, two per
// side): a beam along X, its centreline sw/2 outside the side beam's outer
// face, joined to the side beam by a link at each end. The side beams are
// split at every slider end and at the hinge.
//
// The entity names are the SSKM classes (BaseFrame has parts Bulkhead and
// YokeHinge; BulkheadPipe is the connector piece built into the bulkhead).
// No supports: how the frame is held is the user's choice.
function buildPletBaseFrame(p) {
  const n = (k, what) => {
    const v = Number(String(p[k] ?? TEMPLATES.plet.fields.find(f => f[0] === k)[2]).trim());
    if (!Number.isFinite(v)) throw new Error(`${what}: not a number`);
    return v;
  };
  const L = n('L', 'Frame length'), W = n('W', 'Frame width'), z = n('z', 'Level');
  const out = n('out', 'Bulkhead pipe outboard'), inn = n('in', 'Bulkhead pipe inboard');
  const yx = n('yx', 'Yoke hinge position'), ye = n('ye', 'Yoke hinge extension');
  if (!(L > 0 && W > 0)) throw new Error('frame length and width must be positive');
  if (!(yx > 0 && yx < L)) throw new Error(`yoke hinge must be between the bulkhead and the end beam (0 < x < ${fmt(L)})`);
  if (!(ye > 0)) throw new Error('yoke hinge extension outside the frame must be positive');
  if (out < 0 || inn < 0) throw new Error('bulkhead pipe lengths cannot be negative');
  if (inn >= L) throw new Error('bulkhead pipe inboard length reaches the end beam');
  const sl = n('sl', 'Slider beam length'), sga = n('sga', 'Slider gap, bulkhead side');
  const sgb = n('sgb', 'Slider gap, end side'), sw = n('sw', 'Slider beam width out');
  if (!(sl > 0 && sw > 0)) throw new Error('slider beam length and width must be positive');
  if (!(sga > 0 && sgb > 0)) throw new Error('slider gaps to the yoke hinge must be positive');
  // Slider ends along X: A on the bulkhead side of the hinge, B on the end side.
  const xa = [yx - sga - sl, yx - sga], xb = [yx + sgb, yx + sgb + sl];
  if (!(xa[0] > 0)) throw new Error(`the bulkhead-side slider runs past the bulkhead (starts at x = ${fmt(xa[0])} m); move the hinge or shorten the slider or gap`);
  if (!(xb[1] < L)) throw new Error(`the end-side slider runs past the end beam (ends at x = ${fmt(xb[1])} m); move the hinge or shorten the slider or gap`);

  const sec = k => {
    const f = TEMPLATES.plet.fields.find(x => x[0] === k)[2];
    const v = p[k] ?? f.section;
    if (v.id) return v;                                    // already {id, shape, dims in m}
    const { shape, ...mm } = v;
    if (!f.shapes.includes(shape)) throw new Error(`${shape} is not offered for this member`);
    return sectionFromMM(shape, mm);
  };
  const S = { side: sec('secSide'), end: sec('secEnd'), bhb: sec('secBhb'), bhp: sec('secBhp'), yh: sec('secYh'),
              psc: sec('secPsc') };

  // The yoke hinge is measured from the side beam's OUTER face: its member
  // runs from the side beam centreline (where it joins the frame) to
  // half the side beam's plan width plus the extension. A side beam along
  // X has local y = global Y (spec 4.2), so its plan half-width is the
  // larger |y| of its outline -- b/2 for RHS and I, D/2 for CHS.
  const { shape: sShape, id: _sid, ...sDims } = S.side;
  const [ylo, yhi] = bounds(fromParams(sShape, sDims));
  const hw = Math.max(-ylo, yhi), yh = hw + ye;

  let m = emptyModel(p.title ?? 'PLET base frame', S.side);
  for (const s of Object.values(S)) m = withSection(m, s);
  const w = W / 2;
  const add = (a, b, s, prefix, entity) => {
    const r = addMember(m, a, b, s.id, { prefix, entity });
    if (r.error) throw new Error(r.error);
    m = r.model;
  };
  // Bulkhead beam, from -Y to +Y through the pipe crossing.
  add([0, -w, z], [0, 0, z], S.bhb, 'BHB', 'Bulkhead');
  add([0, 0, z], [0, w, z], S.bhb, 'BHB', 'Bulkhead');
  // Side beams, bulkhead end to end beam, split at the slider ends and the
  // hinge: SB1-SB6 on -Y, SB7-SB12 on +Y.
  const stations = [0, xa[0], xa[1], yx, xb[0], xb[1], L];
  for (const sy of [-1, 1]) {
    for (let k = 0; k + 1 < stations.length; k++) {
      add([stations[k], sy * w, z], [stations[k + 1], sy * w, z], S.side, 'SB', 'BaseFrame');
    }
  }
  add([L, -w, z], [L, w, z], S.end, 'EB', 'BaseFrame');
  // Bulkhead pipe, outboard (pipeline side) to inboard, through the bulkhead.
  if (out > 0) add([-out, 0, z], [0, 0, z], S.bhp, 'BHP', 'BulkheadPipe');
  if (inn > 0) add([0, 0, z], [inn, 0, z], S.bhp, 'BHP', 'BulkheadPipe');
  // Yoke hinges, outward from each side beam.
  add([yx, -w, z], [yx, -w - yh, z], S.yh, 'YH', 'YokeHinge');
  add([yx, w, z], [yx, w + yh, z], S.yh, 'YH', 'YokeHinge');
  // Slider beams, one each side of each hinge, in two halves so each has a
  // mid node for its vertical support; a link at each end.
  const yo = hw + sw / 2, mids = [];
  for (const sy of [-1, 1]) {
    for (const [x0, x1] of [xa, xb]) {
      const xm = (x0 + x1) / 2, y = sy * (w + yo);
      add([x0, y, z], [xm, y, z], S.psc, 'PSC', 'SlideConnector');
      add([xm, y, z], [x1, y, z], S.psc, 'PSC', 'SlideConnector');
      mids.push([xm, y, z]);
    }
  }
  for (const sy of [-1, 1]) {
    for (const [x0, x1] of [xa, xb]) for (const x of [x0, x1]) {
      add([x, sy * w, z], [x, sy * (w + yo), z], S.psc, 'PSL', 'SlideConnector');
    }
  }

  // Supports: yoke hinge outer ends held in X, Y, Z; slider mid nodes in Z.
  m = setSupport(m, [findNode(m, [yx, -w - yh, z]), findNode(m, [yx, w + yh, z])], SUPPORT_PRESETS.pinned, 'Yoke hinge pin');
  m = setSupport(m, mids.map(p => findNode(m, p)), SUPPORT_PRESETS.roller, 'Slider bearing');
  const yo2 = w + hw + sw / 2;
  return setGrid(m, { x: [-out, 0, inn, ...stations], y: [-w - yh, -yo2, -w, 0, w, yo2, w + yh], z: [z] });
}

// The name a section gets when the user gives none: shape + mm dims.
// RHS with equal flange and web plates is written {d, b, t}, so such
// sections keep the names and files they have always had (RHS600x300x20);
// unequal ones are {d, b, tf, tw} (RHS600x300x25x16).
export function compactRHS(shape, dims) {
  if (shape !== 'RHS') return dims;
  const { tf, tw, t, ...rest } = dims;
  if (t != null) return dims;
  return Number(tf) === Number(tw) ? { ...rest, t: tf } : dims;
}

export function autoSectionId(shape, dims0) {
  const dims = compactRHS(shape, dims0);
  return `${shape}${Object.values(dims).map(v => fmt(Math.round(v * 1e6) / 1e3)).join('x')}`;
}

export function sectionUsage(model) {
  const n = Object.fromEntries(Object.keys(model.sections).map(id => [id, 0]));
  for (const e of Object.values(model.members)) n[e.section] = (n[e.section] ?? 0) + 1;
  return n;
}

// Change a section's shape and dimensions, and optionally its name, for
// every member using it. A new name must not belong to another section.
export function updateSection(model, oldId, { id, ...dims }) {
  if (!(oldId in model.sections)) throw new Error(`no section ${oldId}`);
  const newId = id || oldId;
  if (newId !== oldId && newId in model.sections) throw new Error(`a section named ${newId} already exists`);
  const { shape, ...params } = dims;
  fromParams(shape, params);
  const m = clone(model);
  const sections = {};
  for (const [k, v] of Object.entries(m.sections)) sections[k === oldId ? newId : k] = k === oldId ? dims : v;
  m.sections = sections;                                 // keeps list order
  for (const e of Object.values(m.members)) if (e.section === oldId) e.section = newId;
  return m;
}

export function removeSection(model, id) {
  const used = sectionUsage(model)[id];
  if (used) throw new Error(`${id} is used by ${used} member${used > 1 ? 's' : ''}; assign them another section first`);
  if (Object.keys(model.sections).length === 1) throw new Error('a model keeps at least one section');
  const m = clone(model);
  delete m.sections[id];
  return m;
}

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
  if (Object.keys(model.materials ?? {}).length) {
    L.push('', '# E in Pa. Members without a material use the only one here.', 'materials:');
    for (const [id, m] of Object.entries(model.materials)) L.push(`  ${key(id)}: ${flowMap(m)}`);
  }
  if (Object.keys(model.load_cases ?? {}).length) {
    L.push('', '# Nodal loads, global axes: F in N, M in N m.', 'load_cases:');
    for (const [id, c] of Object.entries(model.load_cases)) {
      L.push(`  ${key(id)}:`, '    nodal:');
      for (const l of c.nodal ?? []) L.push(`      - ${flowMap(l)}`);
    }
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

// What a member may carry besides its nodes and section: the part it stands
// for, a display colour, rigid offsets (spec 6.4), and a turn about its own
// axis in degrees.
const rollOf = e => (e.roll_deg ?? 0) * Math.PI / 180;
const extras = e => Object.fromEntries(['entity', 'color', 'offset_i', 'offset_j', 'roll_deg'].filter(k => e[k]).map(k => [k, e[k]]));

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
    const from = (n, o) => (o ? model.nodes[n].map((v, c) => v + o[c]) : model.nodes[n]);
    const a = from(e.i, e.offset_i), b = from(e.j, e.offset_j);
    const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    return { id, i: e.i, j: e.j, section: secIds.indexOf(e.section), length: L,
             frame: localAxes(a, b, null, rollOf(e)), stations: [0, L], ...extras(e) };
  });
  const supports = Object.entries(model.supports).map(([node, s]) =>
    ({ node, fix: [...s.fix], kind: supportKind(s.fix), ...(s.name ? { name: s.name } : {}) }));
  return {
    frame3d_bundle: 1, kind: 'geometry-preview',
    model: { title: model.title, units: 'SI' },
    nodes: { ids, xyz: ids.map(n => model.nodes[n]) },
    members, sections, supports,
    ...(Object.keys(model.materials ?? {}).length ? { materials: model.materials } : {}),
    ...(Object.keys(model.load_cases ?? {}).length ? { load_cases: model.load_cases } : {}),
  };
}

// Back from a bundle, to edit a model that came from a file. The grid is
// rebuilt from the node coordinates. Members keep their section and roll_deg;
// reference vectors are not editable yet, so a member whose frame is not
// the expected one is reported rather than silently straightened.
export function fromBundle(raw) {
  const m = emptyModel(raw.model?.title || 'Imported frame');
  m.sections = Object.fromEntries(raw.sections.map(s => [s.id, { shape: s.shape, ...s.params }]));
  raw.nodes.ids.forEach((id, k) => { m.nodes[id] = snapP(raw.nodes.xyz[k]); });
  const warnings = [];
  for (const e of raw.members) {
    m.members[e.id] = { i: e.i, j: e.j, section: raw.sections[e.section].id,
                        ...extras(e) };
    const from = (n, o) => (o ? m.nodes[n].map((v, c) => v + o[c]) : m.nodes[n]);
    const def = localAxes(from(e.i, e.offset_i), from(e.j, e.offset_j), null, rollOf(e));
    if (!def.every((r, a) => r.every((c, b) => Math.abs(c - e.frame[a][b]) < 1e-9))) {
      warnings.push(`${e.id}: has a roll or reference vector, which the editor does not keep yet`);
    }
  }
  for (const s of raw.supports ?? []) m.supports[s.node] = { fix: [...s.fix], ...(s.name ? { name: s.name } : {}) };
  if (raw.materials) m.materials = structuredClone(raw.materials);
  if (raw.load_cases) m.load_cases = structuredClone(raw.load_cases);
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

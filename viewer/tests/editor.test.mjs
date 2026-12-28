// Editor model (viewer/src/model.js) and the outline/axes ports.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as M from '../src/model.js';
import * as O from '../src/outline.js';
import { localAxes } from '../src/axes.js';

const committed = JSON.parse(await readFile(new URL('../examples/rect_frame_8x4.json', import.meta.url)));
const near = (a, e, tol = 1e-12) => assert.ok(Math.abs(a - e) <= tol, `${a} != ${e}`);
const deepNear = (a, e, tol = 1e-12) => {
  if (Array.isArray(e)) { assert.equal(a.length, e.length); e.forEach((x, k) => deepNear(a[k], x, tol)); }
  else if (typeof e === 'number') near(a, e, tol);
  else if (e && typeof e === 'object') { assert.deepEqual(Object.keys(a).sort(), Object.keys(e).sort()); for (const k in e) deepNear(a[k], e[k], tol); }
  else assert.equal(a, e);
};

test('spacing strings', () => {
  assert.deepEqual(M.parseSpacing('6, 6, 4'), [0, 6, 12, 16]);
  assert.deepEqual(M.parseSpacing('3@6, 4'), [0, 6, 12, 18, 22]);
  assert.deepEqual(M.parseSpacing('0.1 0.2'), [0, 0.1, 0.3]);   // 0.1 + 0.2 snaps to 0.3
  assert.deepEqual(M.parseSpacing(''), [0]);
  assert.equal(M.formatSpacing([0, 6, 12, 18, 22]), '3@6, 4');
  assert.throws(() => M.parseSpacing('six'), /cannot read/);
  assert.throws(() => M.parseSpacing('0@6'), /positive/);
});

test('the 8 x 4 example, drawn member by member, equals the Python bundle', () => {
  // The four members in the order and direction examples/rect_frame_8x4.yaml
  // lists them. The bundle must equal the one the Python generator
  // committed, which pins outline.js and axes.js to their Python originals.
  let m = M.emptyModel('Rectangular frame 8 m x 4 m, RHS 600x300x20');
  const s = M.DEFAULT_SECTION.id;
  for (const [a, b] of [[[0, 0, 0], [8, 0, 0]], [[8, 0, 0], [8, 4, 0]],
                        [[8, 4, 0], [0, 4, 0]], [[0, 4, 0], [0, 0, 0]]]) {
    m = M.addMember(m, a, b, s).model;
  }
  deepNear(M.toBundle(m), committed);
});

test('JS outlines equal Python closed forms for every library shape', () => {
  near(O.area(O.rhs({ d: 0.6, b: 0.3, t: 0.02 })), 0.0344);
  near(O.area(O.iSection({ d: 0.4026, b: 0.1778, tf: 0.0109, tw: 0.0078 })),
       2 * 0.1778 * 0.0109 + (0.4026 - 2 * 0.0109) * 0.0078);
  near(O.area(O.angle({ d: 0.15, b: 0.09, t: 0.01 })), 0.09 * 0.01 + 0.14 * 0.01);
  for (const [shape, p] of [['RHS', { d: 0.6, b: 0.3, t: 0.02 }], ['SHS', { b: 0.2, t: 0.01 }],
                            ['CHS', { D: 0.3239, t: 0.0125 }], ['C', { d: 0.3, b: 0.1, tf: 0.0115, tw: 0.009 }]]) {
    const o = O.fromParams(shape, p);
    assert.ok(O.signedArea(o.exterior) > 0 && o.holes.every(h => O.signedArea(h) < 0), shape);
  }
  assert.throws(() => O.fromParams('RHS', { d: 0.6, b: 0.3 }), /missing/);
});

test('local axes: spec 4.2 cases', () => {
  deepNear(localAxes([0, 0, 0], [8, 0, 0]), [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
  deepNear(localAxes([0, 0, 0], [0, 0, 4]), [[0, 0, 1], [0, -1, 0], [1, 0, 0]]);
  deepNear(localAxes([0, 0, 0], [8, 0, 0], null, Math.PI / 2), [[1, 0, 0], [0, 0, 1], [0, -1, 0]], 1e-15);
  assert.throws(() => localAxes([0, 0, 0], [5, 0, 0], [2, 0, 0]), /parallel/);
});

test('add member: nodes made and reused, labels, refusals', () => {
  let m = M.emptyModel();
  const s = M.DEFAULT_SECTION.id;
  let r = M.addMember(m, [0, 0, 0], [6, 0, 0], s); m = r.model;
  assert.equal(r.id, 'M1');
  r = M.addMember(m, [6, 0, 0], [6, 0, 4], s); m = r.model;
  assert.deepEqual(Object.keys(m.nodes), ['N1', 'N2', 'N3']);       // N2 reused
  assert.match(M.addMember(m, [6, 0, 4], [6, 0, 0], s).error, /already exists/);
  assert.match(M.addMember(m, [1, 1, 1], [1, 1, 1], s).error, /same point/);
  assert.match(M.addMember(m, [0, 0, 0], [1, 0, 0], 'X').error, /not defined/);
});

test('remove member drops orphan nodes and their supports', () => {
  let m = M.TEMPLATES.portal.build({ x: '6', h: '4' });
  assert.equal(Object.keys(m.members).length, 3);                   // 2 columns + 1 beam
  assert.equal(Object.keys(m.supports).length, 2);
  const col = Object.keys(m.members).find(id => m.nodes[m.members[id].i][0] === 0);
  m = M.removeMembers(m, [col]);
  assert.equal(Object.keys(m.nodes).length, 3);
  assert.equal(Object.keys(m.supports).length, 1);
});

test('templates: counts worked by hand', () => {
  // Space frame 2 bays X (3 lines) x 1 bay Y (2 lines) x 2 storeys (3 levels):
  //   columns: 6 plan points x 2 storeys = 12
  //   beams per level: X 2 bays x 2 lines = 4, Y 1 bay x 3 lines = 3 -> 7, x 2 levels = 14
  //   nodes: 6 x 3 = 18; supports: the 6 base nodes, fixed
  const m = M.TEMPLATES.space.build({ x: '2@6', y: '5', h: '4, 3.5' });
  assert.equal(Object.keys(m.members).length, 26);
  assert.equal(Object.keys(m.nodes).length, 18);
  assert.equal(Object.values(m.supports).filter(s => s.fix.length === 6).length, 6);
  // Rectangle 2 x 1 bays at one level: X 2x2 = 4, Y 1x3 = 3 -> 7 members, 6 nodes, no supports.
  const r = M.TEMPLATES.rectangle.build({ x: '2@4', y: '4', z: '0' });
  assert.deepEqual([Object.keys(r.members).length, Object.keys(r.nodes).length,
                    Object.keys(r.supports).length], [7, 6, 0]);
  assert.ok(M.TEMPLATES.plet.pending && M.TEMPLATES.ilt.pending);
});

test('renumber: nodes by Z, Y, X; members by node rank; supports follow', () => {
  let m = M.emptyModel(); const s = M.DEFAULT_SECTION.id;
  m = M.addMember(m, [0, 0, 4], [6, 0, 4], s).model;      // N1, N2 at the top
  m = M.addMember(m, [0, 0, 0], [0, 0, 4], s).model;      // N3 at the base
  m = M.setSupport(m, ['N3'], M.SUPPORT_PRESETS.pinned);
  const r = M.renumber(m);
  assert.deepEqual(r.nodes.N1, [0, 0, 0]);
  assert.deepEqual(Object.keys(r.supports), ['N1']);
  assert.deepEqual(r.members.M1, { i: 'N1', j: 'N2', section: s });   // column first
});

test('YAML: plain where safe, quoted where not, numbers short', () => {
  let m = M.TEMPLATES.portal.build({ x: '6', h: '4' });
  m = { ...m, title: 'Portal: test "A"' };
  const y = M.toYAML(m);
  assert.match(y, /^title: "Portal: test \\"A\\""$/m);
  assert.match(y, /^grid: \{x: \[0, 6\], y: \[0\], z: \[0, 4\]\}$/m);
  assert.match(y, /^  RHS600x300x20: \{shape: RHS, d: 0.6, b: 0.3, t: 0.02\}$/m);
  assert.match(y, /^  N1: \{fix: \[ux, uy, uz, rx, ry, rz\]\}$/m);
  assert.equal(M.fmt(0.1 + 0.2), '0.3');
  assert.equal(M.fmt(-0), '0');
});

test('fromBundle round trip of the committed example', () => {
  const { model, warnings } = M.fromBundle(committed);
  assert.deepEqual(warnings, []);
  assert.deepEqual(model.grid, { x: [0, 8], y: [0, 4], z: [0] });
  deepNear(M.toBundle(model), committed);
});

test('history: undo, redo, a new action clears redo', () => {
  const h = new M.History(1);
  h.push(2); h.push(3);
  assert.ok(h.undo()); assert.equal(h.now, 2);
  assert.ok(h.redo()); assert.equal(h.now, 3);
  h.undo(); h.push(9);
  assert.equal(h.redo(), false); assert.equal(h.now, 9);
});

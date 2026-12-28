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
  near(O.area(O.fromParams('RHS', { d: 0.6, b: 0.3, t: 0.02 })), 0.0344);
  near(O.area(O.fromParams('RHS', { d: 0.6, b: 0.3, tf: 0.025, tw: 0.016 })), 0.0326);
  assert.throws(() => O.fromParams('RHS', { d: 0.6, b: 0.3, t: 0.02, tw: 0.02 }), /not both/);
  assert.equal(M.sectionFromMM('RHS', { d: 600, b: 300, tf: 20, tw: 20 }).id, 'RHS600x300x20');
  assert.deepEqual(M.sectionFromMM('RHS', { d: 600, b: 300, tf: 25, tw: 16 }),
    { id: 'RHS600x300x25x16', shape: 'RHS', d: 0.6, b: 0.3, tf: 0.025, tw: 0.016 });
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
  assert.ok(M.TEMPLATES.ilt.pending && !M.TEMPLATES.plet.pending);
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

test('PLET base frame: members, entities, connectivity worked by hand', () => {
  const m = M.TEMPLATES.plet.build({});   // defaults: 8 x 4, hinge at 4, sliders 2 m long, 1 m gaps
  // 2 bulkhead beam + 12 side-beam parts + 1 end + 2 pipe + 2 hinges
  // + 4 sliders in halves (8) + 8 links = 35
  const ids = Object.keys(m.members);
  assert.equal(ids.length, 35);
  const count = pre => ids.filter(k => new RegExp(`^${pre}\\d+$`).test(k)).length;
  assert.deepEqual(['BHB', 'SB', 'EB', 'BHP', 'YH', 'PSC', 'PSL'].map(count), [2, 12, 1, 2, 2, 8, 8]);
  const ent = id => m.members[id].entity;
  assert.deepEqual(['BHB1', 'BHP1', 'SB1', 'EB1', 'YH1', 'PSC1', 'PSL1'].map(ent),
    ['Bulkhead', 'BulkheadPipe', 'BaseFrame', 'BaseFrame', 'YokeHinge', 'SlideConnector', 'SlideConnector']);
  // Side beam stations 0, 1, 3, 4, 5, 7, 8 on each side (14) + bulkhead mid + 2 pipe ends
  // + 2 hinge tips + 8 slider ends + 4 slider mids = 31
  assert.equal(Object.keys(m.nodes).length, 31);
  const at = p => M.findNode(m, p);
  const mid = at([0, 0, 0]);
  assert.equal(Object.values(m.members).filter(e => e.i === mid || e.j === mid).length, 4);
  // Hinge on the side beam at x = 4, tip 0.15 + 0.4 outside: 2.55.
  assert.equal(m.members.YH1.i, at([4, -2, 0])); assert.deepEqual(m.nodes[m.members.YH1.j], [4, -2.55, 0]);
  // Sliders: one each side of each hinge, centreline 0.15 + 0.2/2 = 0.25 outside the side beam axis.
  const span = id => [m.nodes[m.members[id].i], m.nodes[m.members[id].j]];
  assert.deepEqual(span('PSC1'), [[1, -2.25, 0], [2, -2.25, 0]]);
  assert.deepEqual(span('PSC2'), [[2, -2.25, 0], [3, -2.25, 0]]);
  assert.deepEqual(span('PSC3'), [[5, -2.25, 0], [6, -2.25, 0]]);
  assert.deepEqual(span('PSC8'), [[6, 2.25, 0], [7, 2.25, 0]]);
  // Each slider end is linked to a side beam node.
  assert.deepEqual(span('PSL1'), [[1, -2, 0], [1, -2.25, 0]]);
  for (let k = 1; k <= 8; k++) assert.ok(Object.values(m.members).some(e => e.entity === 'BaseFrame' &&
    (e.i === m.members[`PSL${k}`].i || e.j === m.members[`PSL${k}`].i)), `PSL${k} joins a side beam`);
  assert.deepEqual(Object.keys(m.sections), ['RHS600x300x20', 'CHS610x25', 'CHS324x20', 'RHS200x200x12']);
  // Supports: hinge outer ends pinned (X, Y, Z), slider mid nodes in Z.
  const sup = Object.fromEntries(Object.entries(m.supports).map(([n, s]) => [m.nodes[n].join(','), s.fix.join(' ')]));
  assert.deepEqual(sup, { '4,-2.55,0': 'ux uy uz', '4,2.55,0': 'ux uy uz',
    '2,-2.25,0': 'uz', '6,-2.25,0': 'uz', '2,2.25,0': 'uz', '6,2.25,0': 'uz' });
  assert.equal(M.bulkheadPipeEnd(m), M.findNode(m, [-1, 0, 0]));
  // Saved defaults from before the slider beams carry no version (1) and
  // are not offered for this one (editor.js).
  assert.equal(M.TEMPLATES.plet.version, 2);
});

test('load case: set a nodal load, replace it, keep others; YAML and bundle carry it', () => {
  let m = M.TEMPLATES.plet.build({});
  const end = M.bulkheadPipeEnd(m);
  m = M.setNodalLoad(m, M.PIPELINE_CASE, end, [1e5, 0, -5e4], [0, 2e4, 0]).model;
  m = M.setNodalLoad(m, M.PIPELINE_CASE, 'N9', [0, 0, -1e3], [0, 0, 0]).model;
  m = M.setNodalLoad(m, M.PIPELINE_CASE, end, [2e5, 0, 0], [0, 0, 0]).model;
  assert.deepEqual(m.load_cases[M.PIPELINE_CASE].nodal.map(l => [l.node, l.F[0]]), [['N9', 0], [end, 2e5]]);
  assert.match(M.setNodalLoad(m, ' ', end, [0, 0, 0], [0, 0, 0]).error, /name/);
  assert.match(M.setNodalLoad(m, 'x', 'N99', [0, 0, 0], [0, 0, 0]).error, /no node/);
  const y = M.toYAML(m);
  assert.match(y, /load_cases:\n  "Installation-PipelineLoading Check":\n    nodal:\n      - \{node: N9, F: \[0, 0, -1000\]/);
  assert.match(y, /materials:\n  Steel: \{E: 210000000000, nu: 0.3\}/);
  const back = M.fromBundle(M.toBundle(m)).model;
  assert.deepEqual(back.load_cases, m.load_cases); assert.deepEqual(back.materials, m.materials);
  assert.match(M.setMaterial(m, 'Steel', -1, 0.3).error, /E must/);
  assert.equal(M.setMaterial(m, 'Steel', 200e9, 0.3).model.materials.Steel.E, 200e9);
});
test('PLET base frame: profiles per role, zero-length pipe side omitted, bad input refused', () => {
  const m = M.TEMPLATES.plet.build({
    in: '0',
    secBhb: { shape: 'I', d: 610, b: 230, tf: 20, tw: 12 },
    secSide: { shape: 'CHS', D: 508, t: 16 },
  });
  assert.equal(m.members.BHB1.section, 'I610x230x20x12');
  assert.equal(m.members.SB1.section, 'CHS508x16');
  assert.equal(m.members.EB1.section, 'RHS600x300x20');
  assert.deepEqual(Object.keys(m.members).filter(k => k.startsWith('BHP')), ['BHP1']);
  assert.deepEqual(m.sections['I610x230x20x12'], { shape: 'I', d: 0.61, b: 0.23, tf: 0.02, tw: 0.012 });
  // CHS side beams: half-width D/2 = 0.254: hinge tip 2 + 0.254 + 0.4, slider at 2 + 0.254 + 0.1.
  assert.deepEqual(m.nodes[m.members.YH2.j], [4, 2.654, 0]);
  assert.equal(m.nodes[m.members.PSC5.i][1], 2.354);
  // Position, extension and slider settings all move things.
  const q = M.TEMPLATES.plet.build({ yx: '5', ye: '0.6', sl: '1.5', sga: '0.5', sgb: '0.8', sw: '0.3' });
  assert.deepEqual(q.nodes[q.members.YH1.j], [5, -2.75, 0]);
  assert.deepEqual([q.nodes[q.members.PSC1.i], q.nodes[q.members.PSC2.j]], [[3, -2.3, 0], [4.5, -2.3, 0]]);
  assert.deepEqual([q.nodes[q.members.PSC3.i], q.nodes[q.members.PSC4.j]], [[5.8, -2.3, 0], [7.3, -2.3, 0]]);
  assert.throws(() => M.TEMPLATES.plet.build({ ye: '0' }), /extension outside the frame/);
  assert.throws(() => M.TEMPLATES.plet.build({ yx: '8' }), /yoke hinge must be between/);
  assert.throws(() => M.TEMPLATES.plet.build({ yx: '2' }), /bulkhead-side slider runs past the bulkhead/);
  assert.throws(() => M.TEMPLATES.plet.build({ yx: '6' }), /end-side slider runs past the end beam/);
  assert.throws(() => M.TEMPLATES.plet.build({ sga: '0' }), /gaps to the yoke hinge must be positive/);
  assert.throws(() => M.TEMPLATES.plet.build({ in: '9' }), /reaches the end beam/);
  assert.throws(() => M.TEMPLATES.plet.build({ secYh: { shape: 'L', d: 100, b: 100, t: 10 } }), /not offered/);
  assert.throws(() => M.TEMPLATES.plet.build({ secYh: { shape: 'CHS', D: 300 } }), /missing/);
});
test('split: at a distance, at the midpoint, into equal parts; labels keep the prefix', () => {
  let m = M.TEMPLATES.plet.build({});
  let r = M.splitMember(m, 'SB3', 0.4);             // SB3 runs (3,-2) -> (4,-2)
  assert.equal(r.id2, 'SB13');
  assert.deepEqual(r.model.nodes[r.node], [3.4, -2, 0]);
  assert.equal(r.model.members.SB3.j, r.node); assert.equal(r.model.members.SB13.i, r.node);
  assert.equal(r.model.members.SB13.entity, 'BaseFrame');
  assert.equal(r.model.members.SB13.section, 'RHS600x300x20');
  assert.match(M.splitMember(m, 'SB3', 0).error, /between 0 and 1 m/);
  assert.match(M.splitMember(m, 'SB3', 1).error, /between/);
  r = M.splitEqual(m, 'EB1', 4);                    // 4 m end beam -> four 1 m parts
  assert.equal(r.nodes.length, 3);
  const ys = r.nodes.map(n => r.model.nodes[n][1]).sort((a, b) => a - b);
  assert.deepEqual(ys, [-1, 0, 1]);
  assert.deepEqual(Object.keys(r.model.members).filter(k => k.startsWith('EB')), ['EB1', 'EB2', 'EB3', 'EB4']);
  assert.match(M.splitEqual(m, 'EB1', 1).error, /whole number/);
  m = M.emptyModel(); m = M.addMember(m, [0, 0, 0], [5, 0, 0], M.DEFAULT_SECTION.id).model;
  assert.equal(M.splitMember(m, 'M1', 2.5).id2, 'M2');
});
test('assign section: only the members named', () => {
  let m = M.TEMPLATES.plet.build({});
  m = M.withSection(m, M.sectionFromMM('I', { d: 400, b: 180, tf: 11, tw: 8 }));
  m = M.assignSection(m, ['SB1', 'SB3'], 'I400x180x11x8');
  assert.equal(m.members.SB1.section, 'I400x180x11x8');
  assert.equal(m.members.SB2.section, 'RHS600x300x20');
  assert.throws(() => M.assignSection(m, ['SB1'], 'nope'), /not defined/);
});

test('move node: a yoke hinge root moves its hinge with it; refusals', () => {
  const m = M.TEMPLATES.plet.build({});            // YH1: N6 (4,-2) -> N18 (4,-2.55)
  assert.deepEqual(M.freeEnds(m, 'N6'), ['N18']);   // N6 joins SB3, SB4, YH1; only N18 is a free end
  let r = M.moveNode(m, 'N6', [4.5, -2, 0], { freeEndsFollow: true });
  assert.deepEqual(r.moved, ['N6', 'N18']);
  assert.deepEqual(r.model.nodes.N6, [4.5, -2, 0]);
  assert.deepEqual(r.model.nodes.N18, [4.5, -2.55, 0]);  // same length and direction
  assert.equal(r.model.members.SB3.j, 'N6'); assert.equal(r.model.members.SB4.i, 'N6');
  r = M.moveNode(m, 'N6', [4.5, -2, 0]);   // without: the tip stays
  assert.deepEqual(r.model.nodes.N18, [4, -2.55, 0]);
  assert.match(M.moveNode(m, 'N6', [5, -2, 0]).error, /would land on N7/);
  assert.match(M.moveNode(m, 'N6', [4, -2, 0]).error, /already there/);
  assert.match(M.moveNode(m, 'N6', [NaN, 0, 0]).error, /numbers/);
  assert.match(M.moveNode(m, 'N99', [0, 0, 0]).error, /no node/);
  assert.deepEqual(M.freeEnds(m, 'N2').sort(), ['N16', 'N17']);
  const s = M.setSupport(m, ['N6'], M.SUPPORT_PRESETS.pinned);
  assert.deepEqual(M.moveNode(s, 'N6', [3.5, -2, 0]).model.supports.N6.fix, ['ux', 'uy', 'uz']);
});
test('add node and delete it; a lone node survives member deletes', () => {
  let m = M.TEMPLATES.plet.build({});
  let r = M.addNode(m, [4, 0, 1.5]);
  assert.equal(r.id, 'N32'); m = r.model;
  assert.match(M.addNode(m, [4, 0, 1.5]).error, /N32 is already at 4, 0, 1.5/);
  assert.match(M.addNode(m, [4, NaN, 0]).error, /numbers/);
  m = M.removeMembers(m, ['EB1']);                   // EB1's ends stay (used by SB6, SB12)
  assert.ok('N32' in m.nodes && 'N9' in m.nodes);
  assert.match(M.removeNode(m, 'N6').error, /used by SB3, SB4, YH1/);
  assert.ok(!('N32' in M.removeNode(m, 'N32').model.nodes));
  m = M.addMember(m, [4, -2, 0], [4, 0, 1.5], M.DEFAULT_SECTION.id).model;
  assert.equal(Object.keys(m.nodes).filter(n => M.findNode(m, [4, 0, 1.5]) === n).length, 1);
});
test('sections: usage, update in place (rename follows), delete only when unused', () => {
  let m = M.TEMPLATES.plet.build({});
  const use = M.sectionUsage(m);
  assert.deepEqual(use, { RHS600x300x20: 15, CHS610x25: 2, CHS324x20: 2, RHS200x200x12: 16 });
  assert.equal(M.autoSectionId('CHS', { D: 0.61, t: 0.025 }), 'CHS610x25');
  m = M.updateSection(m, 'CHS324x20', { id: 'CHS406x16', shape: 'CHS', D: 0.406, t: 0.016 });
  assert.equal(m.members.YH1.section, 'CHS406x16');
  assert.deepEqual(Object.keys(m.sections), ['RHS600x300x20', 'CHS610x25', 'CHS406x16', 'RHS200x200x12']);   // order kept
  m = M.updateSection(m, 'RHS600x300x20', { shape: 'I', d: 0.6, b: 0.3, tf: 0.02, tw: 0.012 });
  assert.equal(m.sections.RHS600x300x20.shape, 'I');           // a kept name may lie; the UI renames size-based names
  assert.throws(() => M.updateSection(m, 'CHS610x25', { id: 'CHS406x16', shape: 'CHS', D: 0.4, t: 0.01 }), /already exists/);
  assert.throws(() => M.updateSection(m, 'CHS610x25', { shape: 'CHS', D: 0.4 }), /missing/);
  assert.throws(() => M.removeSection(m, 'CHS610x25'), /used by 2 members/);
  m = M.withSection(m, M.sectionFromMM('L', { d: 100, b: 100, t: 10 }));
  assert.ok(!('L100x100x10' in M.removeSection(m, 'L100x100x10').sections));
});

test('add node relative to a node, with or without a member', () => {
  let m = M.TEMPLATES.plet.build({});                 // N9 at (8, -2, 0), N15 at (8, 2, 0)
  let r = M.addNodeRelative(m, 'N9', [0, 0, 1.2]);
  assert.deepEqual(r.model.nodes[r.id], [8, -2, 1.2]);
  assert.equal(Object.keys(r.model.members).length, 35);
  r = M.addNodeRelative(m, 'N9', [0.5, 0, 0], { member: 'CHS324x20' });
  assert.deepEqual(r.model.nodes[r.id], [8.5, -2, 0]);
  assert.deepEqual(r.model.members[r.member], { i: 'N9', j: r.id, section: 'CHS324x20' });
  assert.match(M.addNodeRelative(m, 'N9', [0, 4, 0]).error, /N15 is already at/);
  r = M.addNodeRelative(m, 'N1', [8, 4, 0], { member: 'RHS600x300x20' });   // N1 -> N15 diagonal
  assert.equal(r.id, 'N15');
  assert.match(M.addNodeRelative(m, 'N9', [0, 0, 0]).error, /zero/);
  assert.match(M.addNodeRelative(m, 'N9', [0, 4, 0], { member: 'RHS600x300x20' }).error, /already exists/);  // EB1
  assert.match(M.addNodeRelative(m, 'N99', [1, 0, 0]).error, /no node/);
});

test('supports: named conditions, grouped, edited as a group, names kept', () => {
  let m = M.TEMPLATES.plet.build({});
  let g = M.supportGroups(m);
  assert.deepEqual(g.map(x => [x.name, x.fix.join(' '), x.nodes.length]),
    [['Yoke hinge pin', 'ux uy uz', 2], ['Slider bearing', 'uz', 4]]);
  // Edit the slider condition: rename and also hold uy.
  m = M.editSupportGroup(m, g[1].nodes, { name: 'Slide connector', fix: ['uy', 'uz'] }).model;
  g = M.supportGroups(m);
  assert.deepEqual(g[1], { name: 'Slide connector', fix: ['uy', 'uz'], nodes: ['N21', 'N24', 'N27', 'N30'] });
  assert.match(M.editSupportGroup(m, g[1].nodes, { name: 'x', fix: [] }).error, /at least one DOF/);
  // Changing fixity without a name keeps the name; '' clears it.
  m = M.setSupport(m, ['N21'], ['uz']);
  assert.equal(m.supports.N21.name, 'Slide connector');
  m = M.setSupport(m, ['N21'], ['uz'], '');
  assert.ok(!('name' in m.supports.N21));
  assert.equal(M.supportGroups(m).length, 3);       // N21 now its own unnamed condition
  // Node lists.
  assert.deepEqual(M.parseNodeList(m, 'N21, N24 N24;N27').nodes, ['N21', 'N24', 'N27']);
  assert.match(M.parseNodeList(m, 'N21, N99').error, /no node N99/);
  // YAML and bundle carry the name; round trip.
  assert.match(M.toYAML(m), /N18: \{fix: \[ux, uy, uz\], name: "Yoke hinge pin"\}/);
  assert.deepEqual(M.fromBundle(M.toBundle(m)).model.supports, m.supports);
});

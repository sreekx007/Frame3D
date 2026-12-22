// geom: extrusion of the committed example (viewer/examples/rect_frame_8x4.json).
// Expected numbers are worked by hand beside each assertion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseBundle } from '../src/bundle.js';
import { extrudeMember, memberCaps, modelBounds, pointAt } from '../src/geom.js';

const raw = JSON.parse(await readFile(new URL('../examples/rect_frame_8x4.json', import.meta.url)));
const b = parseBundle(raw);

const close = (a, e, tol = 1e-6) =>
  assert.ok(Math.abs(a - e) <= tol, `${a} != ${e}`);

test('vertex and triangle counts', () => {
  // RHS: two 4-point loops, two stations -> 8 quads -> 32 vertices, 16 triangles.
  const m = b.members[0];
  const g = extrudeMember(m, b.sections[m.section], b.nodes.get(m.i));
  assert.equal(g.positions.length / 3, 32);
  assert.equal(g.indices.length / 3, 16);
});

test('M1 corners: 8 m along X, depth 600 vertical, width 300 along Y', () => {
  const m = b.members[0];                // N1 (0,0,0) -> N2 (8,0,0)
  const o = b.nodes.get(m.i);
  const top = pointAt(o, m.frame, 8, 0.15, 0.30);
  [8, 0.15, 0.30].forEach((e, c) => close(top[c], e));
});

test('M2 runs along Y with depth still vertical', () => {
  const m = b.members[1];                // N2 (8,0,0) -> N3 (8,4,0); y_local = -X
  const p = pointAt(b.nodes.get(m.i), m.frame, 4, 0.15, 0.30);
  [8 - 0.15, 4, 0.30].forEach((e, c) => close(p[c], e));
});

test('every side-wall normal points out of the material', () => {
  // For each triangle, normal . (centroid - section axis) must be > 0 on the
  // exterior loop and < 0 on the hole (pointing into the void, away from
  // the wall material, which lies outside the hole).
  for (const m of b.members) {
    const sec = b.sections[m.section];
    const o = b.nodes.get(m.i);
    const g = extrudeMember(m, sec, o);
    const ex = m.frame[0];
    const P = k => [g.positions[3 * k], g.positions[3 * k + 1], g.positions[3 * k + 2]];
    const quadsOuter = sec.loops[0].length * (m.stations.length - 1);
    for (let t = 0; t < g.indices.length / 3; t++) {
      const [a, bb, c] = [0, 1, 2].map(q => P(g.indices[3 * t + q]));
      const u = [bb[0] - a[0], bb[1] - a[1], bb[2] - a[2]];
      const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const cen = [0, 1, 2].map(i => (a[i] + bb[i] + c[i]) / 3);
      // radial vector from the member axis
      const d = [0, 1, 2].map(i => cen[i] - o[i]);
      const along = d[0] * ex[0] + d[1] * ex[1] + d[2] * ex[2];
      const r = [0, 1, 2].map(i => d[i] - along * ex[i]);
      const dot = n[0] * r[0] + n[1] * r[1] + n[2] * r[2];
      const onOuter = Math.floor(t / 2) < quadsOuter;
      assert.ok(onOuter ? dot > 0 : dot < 0, `member ${m.id} triangle ${t}`);
    }
  }
});

test('caps sit at both ends and face outward', () => {
  const m = b.members[0];
  const caps = memberCaps(m, b.nodes.get(m.i));
  assert.deepEqual(caps.map(c => [c.s, c.outward]), [[0, -1], [8, 1]]);
});

test('bounds include the section', () => {
  const { lo, hi, pad } = modelBounds(b);
  close(pad, Math.hypot(0.15, 0.30));
  close(lo[2], -pad); close(hi[0], 8 + pad);
});

test('parseBundle refuses an unknown version or kind', () => {
  assert.throws(() => parseBundle({ ...raw, frame3d_bundle: 2 }), /version/);
  assert.throws(() => parseBundle({ ...raw, kind: 'results-v9' }), /kind/);
});

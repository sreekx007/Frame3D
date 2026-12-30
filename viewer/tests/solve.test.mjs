// Solver (viewer/src/solve.js, props.js) against closed forms. Each
// expected value is worked by hand in the comment beside it.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as S from '../src/solve.js';
import * as P from '../src/props.js';

const near = (a, b, rel = 1e-9, what = '') =>
  assert.ok(Math.abs(a - b) <= rel * Math.max(Math.abs(b), 1e-30), `${what} ${a} vs ${b}`);

const STEEL = { Steel: { E: 210e9, nu: 0.3 } };
const RHS = { shape: 'RHS', d: 0.6, b: 0.3, t: 0.02 };

function cantilever(dir, sec = RHS, load = {}) {
  const tip = dir.map(c => 4 * c);
  return {
    title: 'cantilever', materials: STEEL, sections: { S: sec },
    nodes: { A: [0, 0, 0], B: tip }, members: { M1: { i: 'A', j: 'B', section: 'S' } },
    supports: { A: { fix: S.DOFS } },
    load_cases: { LC: { nodal: [{ node: 'B', F: load.F ?? [0, 0, 0], M: load.M ?? [0, 0, 0] }] } },
  };
}

test('section properties: RHS 600x300x20 by hand', () => {
  const p = P.sectionProps(RHS);
  near(p.A, 0.0344);                                    // 0.18 - 0.56*0.26
  near(p.Iy, (0.3 * 0.6 ** 3 - 0.26 * 0.56 ** 3) / 12); // (0.0648 - 0.0456602) / 12
  near(p.Iy, 1.594987e-3, 1e-6);
  near(p.Iz, (0.6 * 0.3 ** 3 - 0.56 * 0.26 ** 3) / 12);
  // Bredt: Am = 0.28 * 0.58 = 0.1624; ds/t = 2*0.28/0.02 + 2*0.58/0.02 = 86
  near(p.J, 4 * 0.1624 ** 2 / 86);
  near(p.Asz, 2 * 0.02 * 0.58); near(p.Asy, 2 * 0.02 * 0.28);
  const u = P.sectionProps({ shape: 'RHS', d: 0.6, b: 0.3, tf: 0.025, tw: 0.016 });
  near(u.A, 0.0326);
  near(u.Iy, (0.3 * 0.216 - 0.268 * 0.55 ** 3) / 12);
  const c = P.sectionProps({ shape: 'CHS', D: 0.61, t: 0.025 });
  near(c.A, Math.PI / 4 * (0.61 ** 2 - 0.56 ** 2)); near(c.J, 2 * c.Iy);
  const i = P.sectionProps({ shape: 'I', d: 0.61, b: 0.23, tf: 0.02, tw: 0.012 });
  near(i.A, 2 * 0.23 * 0.02 + 0.57 * 0.012);
  assert.throws(() => P.sectionProps({ shape: 'Z', d: 0.1, b: 0.1, t: 0.01 }), /not in the solver yet/);
});

test('cantilever along X, tip load -Z: bending + shear deflection, reactions', () => {
  const P0 = 10e3, L = 4, E = 210e9, G = E / 2.6;
  const r = S.analyse(cantilever([1, 0, 0], RHS, { F: [0, 0, -P0] }), 'LC');
  const p = P.sectionProps(RHS);
  // Timoshenko tip deflection: P L^3 / 3EI + P L / (G As)
  near(r.displacements.B[2], -(P0 * L ** 3 / (3 * E * p.Iy) + P0 * L / (G * p.Asz)), 1e-9, 'tip uz');
  // Tip rotation about +Y: P L^2 / 2EI, positive (right hand: -Z load at +X tip turns about +Y)
  near(r.displacements.B[4], P0 * L * L / (2 * E * p.Iy), 1e-9, 'tip ry');
  near(r.reactions.A[2], P0); near(r.reactions.A[4], -P0 * L);   // Fz up, My = -P L about +Y
  // Root internal moment: magnitude P L; root stress = M (d/2)/Iy
  near(Math.abs(r.members[0].ends.i.My), P0 * L);
  near(r.members[0].stress.i.sigma, P0 * L * 0.3 / p.Iy);
  near(r.members[0].ends.j.My, 0, 1, 'tip moment ~ 0');
  assert.ok(Math.abs(r.members[0].ends.j.My) < 1e-6);
  assert.ok(r.checks.equilibriumRelative < 1e-9);
});

test('cantilevers in Y and Z, axial and torsion: every direction', () => {
  const E = 210e9, G = E / 2.6, L = 4, p = P.sectionProps(RHS);
  // Along Y: local x = +Y, y = -X, z = +Z. Tip load +X bends about local z (Iz).
  let r = S.analyse(cantilever([0, 1, 0], RHS, { F: [5e3, 0, 0] }), 'LC');
  near(r.displacements.B[0], 5e3 * L ** 3 / (3 * E * p.Iz) + 5e3 * L / (G * p.Asy), 1e-9, 'uy-cantilever ux');
  // Vertical: local x = +Z, y = -Y, z = +X. Tip load +X bends about local y (Iy).
  r = S.analyse(cantilever([0, 0, 1], RHS, { F: [5e3, 0, 0] }), 'LC');
  near(r.displacements.B[0], 5e3 * L ** 3 / (3 * E * p.Iy) + 5e3 * L / (G * p.Asz), 1e-9, 'vertical ux');
  // Axial: P L / EA, tension positive
  r = S.analyse(cantilever([1, 0, 0], RHS, { F: [100e3, 0, 0] }), 'LC');
  near(r.displacements.B[0], 100e3 * L / (E * p.A)); near(r.members[0].ends.i.N, 100e3);
  near(r.members[0].stress.i.sigma, 100e3 / p.A);
  // Torsion: T L / GJ, tau = T / Wt
  r = S.analyse(cantilever([1, 0, 0], RHS, { M: [20e3, 0, 0] }), 'LC');
  near(r.displacements.B[3], 20e3 * L / (G * p.J)); near(r.members[0].stress.j.tau, 20e3 / p.Wt);
});

test('propped two-member beam: statically indeterminate, by hand', () => {
  // Fixed at A, prop at C, point load P at mid node B, L = 6 (3 + 3).
  // Propped cantilever with central load (Euler-Bernoulli): prop reaction
  // 5P/16, fixed-end moment 3PL/16.
  const big = { shape: 'RHS', d: 0.6, b: 0.3, t: 0.02 };
  const m = {
    materials: STEEL, sections: { S: big },
    nodes: { A: [0, 0, 0], B: [3, 0, 0], C: [6, 0, 0] },
    members: { M1: { i: 'A', j: 'B', section: 'S' }, M2: { i: 'B', j: 'C', section: 'S' } },
    supports: { A: { fix: S.DOFS }, C: { fix: ['uy', 'uz', 'rx'] } },
    load_cases: { LC: { nodal: [{ node: 'B', F: [0, 0, -50e3] }] } },
  };
  // Shear deformation of a 0.6 m deep, 6 m beam moves the split by under
  // 1 %, so the classical values are checked to 1 % and 2 %.
  const r = S.analyse(m, 'LC');
  near(r.reactions.C[2] + r.reactions.A[2], 50e3, 1e-12, 'vertical equilibrium');
  // Within 1 % of 5P/16 (shear deformation of a 0.6 m deep 6 m beam).
  near(r.reactions.C[2], 5 * 50e3 / 16, 0.01, 'prop reaction');
  near(-r.reactions.A[4], 3 * 50e3 * 6 / 16, 0.02, 'fixed-end moment');
});

test('errors: mechanism named, missing material, unsupported items', () => {
  const m = cantilever([1, 0, 0], RHS, { F: [0, 0, -1] });
  assert.throws(() => S.analyse({ ...m, supports: { A: { fix: ['ux', 'uy', 'uz'] } } }, 'LC'), /mechanism.*not restrained/);
  assert.throws(() => S.analyse({ ...m, materials: {} }, 'LC'), /no material/);
  assert.throws(() => S.analyse(m, 'nope'), /no load case/);
  assert.throws(() => S.analyse({ ...m, members: { M1: { ...m.members.M1, release_j: ['ry'] } } }, 'LC'), /release_j/);
  assert.throws(() => S.analyse({ ...m, nodes: { ...m.nodes, Z: [9, 9, 9] } }, 'LC'), /Z is not on any member/);
});

test('deflected shape: ends land on the displaced nodes', () => {
  const m = cantilever([1, 0, 0], RHS, { F: [0, 0, -10e3] });
  const r = S.analyse(m, 'LC');
  const lines = S.deflectedLines(m, r, 100);
  const tip = lines[0].at(-1);
  near(tip[2], 100 * r.displacements.B[2]); near(tip[0], 4 + 100 * r.displacements.B[0], 1e-12);
  assert.deepEqual(lines[0][0], [0, 0, 0]);
  near(Math.abs(S.autoScale(m, r) * r.checks.maxDisp.value), 0.05 * 4);
});

test('contour field: point stress agrees with the end stresses, ramps and ranges', async () => {
  const Fd = await import('../src/field.js');
  const G = await import('../src/geom.js');
  const m = cantilever([1, 0, 0], RHS, { F: [20e3, 0, -10e3], M: [5e3, 0, 0] });
  const r = S.analyse(m, 'LC'), x = r.members[0], p = P.sectionProps(RHS);
  // At the root corners the largest sigma_x and von Mises equal endStress.
  const corners = [[-0.15, -0.3], [-0.15, 0.3], [0.15, -0.3], [0.15, 0.3]];
  near(Math.max(...corners.map(([y, z]) => Math.abs(Fd.pointStress(p, x.ends, 0, y, z, 'sx')))), x.stress.i.sigma);
  near(Math.max(...corners.map(([y, z]) => Fd.pointStress(p, x.ends, 0, y, z, 'vm'))), x.stress.i.vm);
  // Root top fibre in tension (hogging under a downward tip load) plus axial.
  near(Fd.pointStress(p, x.ends, 0, 0, 0.3, 'sx'), 20e3 / p.A + 10e3 * 4 * 0.3 / p.Iy);
  // Mid-length: moment halves.
  near(Fd.pointStress(p, x.ends, 0.5, 0, 0.3, 'sx'), 20e3 / p.A + 10e3 * 2 * 0.3 / p.Iy);
  assert.deepEqual(Fd.contourRange([-2, 5], true), [-5, 5]);
  assert.deepEqual(Fd.contourRange([1, 5], false), [0, 5]);
  assert.deepEqual(Fd.ramp(true)(0.5), [0.96, 0.96, 0.96]);   // white at zero
  assert.deepEqual(Fd.ticks([0, 4]), [0, 1, 2, 3, 4]);
  // One field value per extruded vertex, same count as extrudeMember.
  const mem = { stations: [0, 1, 2], frame: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] };
  const sec = { loops: [[[0, 0], [1, 0], [1, 1]]] };
  assert.equal(G.extrudeField(mem, sec, () => 1).length * 3, G.extrudeMember(mem, sec, [0, 0, 0]).positions.length);
});

test('member loads: worst stress and contour between the ends, by hand', async () => {
  const { pointStress } = await import('../src/field.js');
  // Simply supported tee, L = 8 m, w = 25 kN/m: M = w L^2 / 8 = 200 kNm at
  // mid-span, tension at the skirt tip, nothing at the ends.
  const sec = { shape: 'T', d: 0.525, b: 0.48, tf: 0.025, tw: 0.02 }, p = P.sectionProps(sec);
  const m = {
    materials: STEEL, sections: { S: sec }, nodes: { A: [0, 0, 0], B: [8, 0, 0] },
    members: { M1: { i: 'A', j: 'B', section: 'S' } },
    supports: { A: { fix: ['ux', 'uy', 'uz', 'rx'] }, B: { fix: ['uy', 'uz', 'rx'] } },
    load_cases: { LC: { member: [{ member: 'M1', type: 'udl', dir: 'global_Z', w: -25e3 }] } },
  };
  const x = S.analyse(m, 'LC').members[0], tip = Math.min(...p.pts.map(q => q[1]));
  near(tip, -0.39318181818, 1e-9, 'tip');
  near(x.worst.x, 4, 1e-9, 'station');
  near(x.worst.sigma, 200e3 * -tip / p.Iy, 1e-9, 'sigma');
  near(pointStress(p, x.ends, 0.5, 0.01, tip, 'sx', x), 200e3 * -tip / p.Iy, 1e-9, 'contour');
  near(pointStress(p, x.ends, 0.5, 0.01, tip, 'vm', x), x.worst.vm, 1e-9, 'contour peak');
});

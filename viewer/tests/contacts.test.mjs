import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyse, prepare, openContacts } from '../src/solve.js';

// A beam on point contacts that can only push up, with point loads down.
function beam(n, L, loads, extra = {}) {
  const nodes = {}, members = {}, supports = {};
  for (let i = 0; i <= n; i++) { nodes['N' + i] = [L * i / n, 0, 0]; if (i) members['M' + i] = { i: 'N' + (i - 1), j: 'N' + i, section: 'S', material: 'St' }; }
  return { materials: { St: { E: 207e9, nu: 0.3, rho: 7850 } }, sections: { S: { shape: 'RHS', d: 0.3, b: 0.3, t: 0.02 } }, nodes, members, supports, load_cases: { LC: { nodal: loads.map(([i, F]) => ({ node: 'N' + i, F: [0, 0, F] })) } }, ...extra };
}
function contact(m, at, way = 1) {
  m.supports = Object.fromEntries(at.map((n, k) => [n, { fix: k ? ['uy', 'uz'] : ['ux', 'uy', 'uz', 'rx'] }]));
  const prep = prepare(m), r = analyse(m, 'LC', prep), open = openContacts(prep, at.map(node => ({ node, way })), at.map(n => r.reactions[n][2]));
  for (const n of open) m.supports[n] = { fix: m.supports[n].fix.filter(d => d !== 'uz') };
  return { open, r: analyse(m, 'LC'), closed: r };
}

test('one stiffness serves several load cases', () => {
  const m = beam(6, 6, [[3, -10e3]]); m.supports = { N0: { fix: ['ux', 'uy', 'uz', 'rx'] }, N6: { fix: ['uy', 'uz'] } };
  assert.deepEqual(analyse(m, 'LC', prepare(m)).reactions, analyse(m, 'LC').reactions);
});

test('a beam that overhangs lifts off its far support', () => {
  // Supports at 0, 2 and 4 m, load at 6 m: by statics the first cannot push down, nor can the second.
  const { closed, open } = contact(beam(6, 6, [[5, -10e3], [3, -40e3]]), ['N0', 'N2', 'N4']);
  assert.ok(closed.reactions.N0[2] < 0); assert.deepEqual(open, ['N0']);
});

test('the answer obeys the contact conditions whatever the loads', () => {
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let k = 0; k < 60; k++) {
    const at = ['N1', 'N3', 'N4', 'N7', 'N9', 'N11'], m = beam(12, 12, Array.from({ length: 5 }, () => [Math.floor(rnd() * 13), (rnd() - 0.75) * 50e3]));
    let got; try { got = contact(m, at); } catch (e) { assert.match(e.message, /lift off/); continue; }
    for (const n of at) got.open.includes(n) ? assert.ok(got.r.displacements[n][2] > -1e-9, `${k} ${n} passes through`) : assert.ok(got.r.reactions[n][2] > -1e-3, `${k} ${n} pulls`);
  }
});

test('a load that no contact can carry is refused', () => {
  assert.throws(() => contact(beam(4, 4, [[2, 10e3]]), ['N0', 'N4']), /lift off/);
});

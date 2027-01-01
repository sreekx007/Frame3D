"""Plate-strip sections, member loads, self-weight and rigid offsets
(spec 5.2, 6.4 to 6.6, 8.7) against closed forms, and the browser solver
against this one. V4, V7 and V8 of the validation plan; the numbers found
are in docs/VALIDATION.md.
"""

from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import pytest

from frame3d.element.beam import forces_at
from frame3d.section.outline import from_params
from frame3d.section.props import end_stress, section_props
from frame3d.solve.static import DOFS, AnalysisError, analyse
from frame3d.tests.test_solver import SOLVE_JS, _js

E, G, RHO, GRAV = 207e9, 207e9 / 2.6, 7850.0, 9.80665
S355 = {'S355': {'E': E, 'nu': 0.3, 'rho': RHO}}
RHS = {'shape': 'RHS', 'd': 0.6, 'b': 0.3, 't': 0.02}
TEE = {'shape': 'T', 'd': 0.525, 'b': 0.48, 'tf': 0.025, 'tw': 0.02}
EDGE = {'shape': 'LP', 'd': 0.525, 'b': 0.26, 'tf': 0.025, 'tw': 0.02}

FLANGED = {'shape': 'TI', 'd': 0.345, 'b': 0.48, 'tf': 0.025, 'tw': 0.012, 'bf': 0.1, 'tb': 0.02}


def _beam(L, n=1, sec=RHS, fix_j=DOFS, **case):
    """Fixed at A; n members along +X."""
    ids = ['A', *(f'N{k}' for k in range(1, n)), 'B']
    return {'materials': S355, 'sections': {'S': sec},
            'nodes': {k: [L * i / n, 0, 0] for i, k in enumerate(ids)},
            'members': {f'M{k + 1}': {'i': ids[k], 'j': ids[k + 1], 'section': 'S'} for k in range(n)},
            'supports': {'A': {'fix': list(DOFS)}, **({'B': {'fix': list(fix_j)}} if fix_j else {})},
            'load_cases': {'LC': case}}


def _polygon(pts):
    """A, Iy, Iz, Iyz of a closed polygon about its own centroid (Green)."""
    y, z = np.array(pts).T
    y2, z2 = np.roll(y, -1), np.roll(z, -1)
    c = y * z2 - y2 * z
    A = c.sum() / 2
    yc, zc = ((y + y2) * c).sum() / (6 * A), ((z + z2) * c).sum() / (6 * A)
    Iy = ((z * z + z * z2 + z2 * z2) * c).sum() / 12 - A * zc**2
    Iz = ((y * y + y * y2 + y2 * y2) * c).sum() / 12 - A * yc**2
    Iyz = ((y * z2 + 2 * y * z + 2 * y2 * z2 + y2 * z) * c).sum() / 24 - A * yc * zc
    return A, Iy, Iz, Iyz


@pytest.mark.parametrize('sec', [TEE, EDGE, FLANGED], ids=['T', 'LP', 'TI'])
def test_strip_sections_equal_their_outline(sec):
    p = section_props(sec)
    par = {k: v for k, v in sec.items() if k != 'shape'}
    o = from_params(sec['shape'], par)
    A, Iy, Iz, Iyz = _polygon(o.exterior)
    assert (p.A, p.Iy, p.Iz) == pytest.approx((A, Iy, Iz), rel=1e-12)
    # T: y, z are principal. LP: they are not; Iyz is left out on purpose (D20).
    assert (abs(Iyz) < 1e-15) == (sec['shape'] != 'LP')
    # The stress points are the extreme corners of the outline drawn.
    ys, zs = np.array(o.exterior).T
    assert max(z for _, z in p.pts) == pytest.approx(zs.max())
    assert min(z for _, z in p.pts) == pytest.approx(zs.min())
    assert (min(y for y, _ in p.pts), max(y for y, _ in p.pts)) == pytest.approx((ys.min(), ys.max()))


def test_tee_by_hand():
    # Flange 480 x 25 = 12000 mm2 at 512.5; skirt 500 x 20 = 10000 mm2 at 250.
    # Centroid 8.65e6 / 22000 = 393.1818 mm above the skirt tip.
    p = section_props(TEE)
    assert p.A == pytest.approx(0.022)
    tip = min(z for _, z in p.pts)
    assert tip == pytest.approx(-0.3931818, abs=1e-7)
    # Hogging or sagging, the skirt tip governs: sigma = M z / I
    assert end_stress(p, 0, 0, 100e3, 0)['sigma'] == pytest.approx(100e3 * -tip / p.Iy)


@pytest.mark.parametrize('n', [1, 2, 8])
@pytest.mark.parametrize('dir,P,I,As', [('global_Z', -1, 'Iy', 'Asz'), ('local_y', 1, 'Iz', 'Asy')])
def test_v4_fixed_fixed_udl(n, dir, P, I, As):
    L, w, p = 6.0, 40e3, section_props(RHS)
    r = analyse(_beam(L, n, member=[{'member': f'M{k + 1}', 'type': 'udl', 'dir': dir, 'w': P * w}
                                    for k in range(n)]), 'LC')
    m, c = ('My', 2) if dir == 'global_Z' else ('Mz', 1)
    ends = r['members'][0]['ends']['i'], r['members'][-1]['ends']['j']
    assert [abs(e[m]) for e in ends] == pytest.approx([w * L**2 / 12] * 2, rel=1e-9)
    assert r['reactions']['A'][c] == pytest.approx(-P * w * L / 2, rel=1e-9)
    if n > 1:
        d = r['displacements'][f'N{n // 2}'][c]
        assert d == pytest.approx(P * (w * L**4 / (384 * E * getattr(p, I))
                                       + w * L**2 / (8 * G * getattr(p, As))), rel=1e-9)
    # Between the ends: wL2/24 of the other sign at mid-span, no shear there.
    if n == 1:
        x = r['members'][0]
        mid = forces_at(x['ends'], x['loads'], L, L / 2)
        assert mid[m] == pytest.approx(-ends[0][m] / 2, rel=1e-9)
        assert abs(mid['Vz' if c == 2 else 'Vy']) < 1e-6 * w * L


def test_linear_and_point_loads():
    L, w, P, a, p = 5.0, 30e3, 80e3, 1.5, section_props(RHS)
    # Fixed-fixed, slender limit w L2/30 and w L2/20 for a load from 0 to w; the
    # shear correction moves them, so check against 20 members instead.
    tri = lambda n: _beam(L, n, member=[{'member': f'M{k + 1}', 'type': 'linear', 'dir': 'global_Z',
                                         'w1': -w * k / n, 'w2': -w * (k + 1) / n} for k in range(n)])
    one, many = analyse(tri(1), 'LC'), analyse(tri(20), 'LC')
    for s in 'AB':
        assert one['reactions'][s] == pytest.approx(many['reactions'][s], abs=1e-8 * w * L**2)
    assert sum(one['reactions'][s][2] for s in 'AB') == pytest.approx(w * L / 2)
    # Moment along the one member equals the end moments of the 20.
    x = one['members'][0]
    for k, y in enumerate(many['members']):
        v = forces_at(x['ends'], x['loads'], L, L * k / 20)
        assert v['My'] == pytest.approx(y['ends']['i']['My'], abs=1e-7 * w * L**2)
        assert v['Vz'] == pytest.approx(y['ends']['i']['Vz'], abs=1e-7 * w * L)
    # Point load on the member = the same load on a node placed there.
    on = analyse(_beam(L, member=[{'member': 'M1', 'type': 'point', 'dir': 'global_Z', 'P': -P, 'a': a}]), 'LC')
    m = _beam(L, 2, nodal=[{'node': 'N1', 'F': [0, 0, -P]}])
    m['nodes']['N1'] = [a, 0, 0]
    at = analyse(m, 'LC')
    for s in 'AB':
        assert on['reactions'][s] == pytest.approx(at['reactions'][s], abs=1e-8 * P * L)
    # The worst stress sits at a support here, and both models find it.
    assert on['members'][0]['worst']['vm'] == pytest.approx(max(z['worst']['vm'] for z in at['members']))


def test_worst_stress_between_the_ends():
    # Simply supported: nothing at the ends, wL2/8 at mid-span.
    L, w, p = 8.0, 25e3, section_props(TEE)
    m = _beam(L, sec=TEE, fix_j=['uy', 'uz', 'rx'],
              member=[{'member': 'M1', 'type': 'udl', 'dir': 'global_Z', 'w': -w}])
    m['supports']['A']['fix'] = ['ux', 'uy', 'uz', 'rx']
    x = analyse(m, 'LC')['members'][0]
    tip = -min(z for _, z in p.pts)
    assert x['worst']['x'] == pytest.approx(L / 2)
    assert x['worst']['sigma'] == pytest.approx(w * L**2 / 8 * tip / p.Iy, rel=1e-9)
    assert x['stress']['i']['vm'] < 1e-6 * x['worst']['vm']


def test_self_weight():
    L, p = 4.0, section_props(RHS)
    for tip in ([L, 0, 0], [0, 0, L], [L / math.sqrt(2), 0, L / math.sqrt(2)]):
        m = _beam(L, fix_j=None, self_weight={'g': [0, 0, -GRAV]})
        m['nodes']['B'] = tip
        r = analyse(m, 'LC')
        W = RHO * p.A * L * GRAV
        assert r['reactions']['A'][2] == pytest.approx(W)
        assert r['reactions']['A'][4] == pytest.approx(-W * tip[0] / 2, abs=1e-9 * W)
    m['materials'] = {'S': {'E': E, 'nu': 0.3}}
    with pytest.raises(AnalysisError, match='rho'):
        analyse(m, 'LC')


def _offset_model(stub):
    """Bracket: a member whose flexible part starts 0.15 off a column node and
    ends 0.2 above its far node, with a load on it. stub: the same with
    explicit members of a very stiff material instead of offsets."""
    ei, ej = [0.15, 0.05, 0.0], [0.0, -0.1, 0.2]
    m = {'materials': dict(S355), 'sections': {'S': RHS},
         'nodes': {'A': [0, 0, 0], 'C': [0, 0, 3], 'B': [4, 1, 3]},
         'members': {'Col': {'i': 'A', 'j': 'C', 'section': 'S', 'material': 'S355'},
                     'Arm': {'i': 'C', 'j': 'B', 'section': 'S', 'material': 'S355'}},
         'supports': {'A': {'fix': list(DOFS)}, 'B': {'fix': ['uz']}},
         'load_cases': {'LC': {'nodal': [{'node': 'B', 'F': [10e3, 5e3, 0], 'M': [0, 0, 4e3]}],
                               'member': [{'member': 'Arm', 'type': 'udl', 'dir': 'global_Z', 'w': -20e3}]}}}
    if not stub:
        m['members']['Arm'].update(offset_i=ei, offset_j=ej)
        return m
    m['materials']['Rigid'] = {'E': E * 1e5, 'nu': 0.3}   # error falls as 1 / this: docs/VALIDATION.md
    m['nodes']['C1'] = [0 + ei[0], 0 + ei[1], 3 + ei[2]]
    m['nodes']['B1'] = [4 + ej[0], 1 + ej[1], 3 + ej[2]]
    m['members']['Arm'].update(i='C1', j='B1')
    m['members']['S1'] = {'i': 'C', 'j': 'C1', 'section': 'S', 'material': 'Rigid'}
    m['members']['S2'] = {'i': 'B1', 'j': 'B', 'section': 'S', 'material': 'Rigid'}
    return m


def test_v7_rigid_offset_equals_stiff_stub():
    a, b = analyse(_offset_model(False), 'LC'), analyse(_offset_model(True), 'LC')
    scale = max(abs(v) for v in b['displacements']['B'])
    for n in 'ABC':
        assert a['displacements'][n] == pytest.approx(b['displacements'][n], abs=1e-6 * scale), n
    arm = [next(x for x in r['members'] if x['id'] == 'Arm') for r in (a, b)]
    assert arm[0]['local'] == pytest.approx(arm[1]['local'], abs=1e-4 * max(map(abs, arm[1]['local'])))


def _everything():
    """Tee and plate-edge members, all load types, offsets, self-weight."""
    m = _offset_model(False)
    m['sections'].update(T=TEE, P=EDGE)
    m['nodes'].update(D=[0.5, -3, 2.5], F=[4, -2, 3])
    m['members']['Tee'] = {'i': 'C', 'j': 'D', 'section': 'T', 'material': 'S355', 'offset_j': [0, 0, -0.1]}
    m['members']['Edge'] = {'i': 'D', 'j': 'F', 'section': 'P', 'material': 'S355'}
    m['members']['Tie'] = {'i': 'F', 'j': 'B', 'section': 'S', 'material': 'S355'}
    m['load_cases']['LC']['self_weight'] = {'g': [1.0, 0, -GRAV]}
    m['load_cases']['LC']['member'] += [
        {'member': 'Tee', 'type': 'linear', 'dir': 'local_z', 'w1': 5e3, 'w2': 30e3},
        {'member': 'Edge', 'type': 'point', 'dir': 'local_y', 'P': 12e3, 'a': 1.1},
        {'member': 'Edge', 'type': 'point', 'dir': 'global_X', 'P': -9e3, 'a': 2.0},
        {'member': 'Tie', 'type': 'udl', 'dir': 'local_x', 'w': 3e3}]
    return m


def _open_sections():
    """The same frame with an angle, a channel and members turned about their axis."""
    m = _everything()
    m['sections'].update(T={'shape': 'C', 'd': 0.3, 'b': 0.1, 'tf': 0.016, 'tw': 0.01},
                         P={'shape': 'L', 'd': 0.2, 'b': 0.1, 't': 0.012})
    m['members']['Tee']['roll_deg'] = 180
    m['members']['Edge']['roll_deg'] = 90
    m['members']['Arm']['roll_deg'] = 35
    return m


def _plate_strips():
    """The same frame with strips of plate."""
    m = _everything()
    m['sections']['P'] = {'shape': 'PL', 'b': 0.4, 't': 0.025}
    return m


def _plate(n, a=4.0, t=0.025, q=10e3):
    """Square plate held up along its four edges, as n strips each way."""
    d, ids = a / n, [f'{i}-{j}' for i in range(n + 1) for j in range(n + 1)]
    at = lambda i, j: f'{i}-{j}'
    m = {'materials': S355, 'sections': {'S': {'shape': 'PL', 'b': d, 't': t}, 'E': {'shape': 'PL', 'b': d / 2, 't': t}},
         'nodes': {at(i, j): [i * d, j * d, 0] for i in range(n + 1) for j in range(n + 1)}, 'members': {}, 'supports': {},
         'load_cases': {'LC': {'nodal': [{'node': at(i, j), 'F': [0, 0, -q * d * d * (0.5 if i in (0, n) else 1) * (0.5 if j in (0, n) else 1)]}
                                         for i in range(n + 1) for j in range(n + 1)]}}}
    for i in range(n):
        for j in range(n + 1):
            sec = 'E' if j in (0, n) else 'S'
            m['members'][f'X{i}-{j}'] = {'i': at(i, j), 'j': at(i + 1, j), 'section': sec}
            m['members'][f'Y{j}-{i}'] = {'i': at(j, i), 'j': at(j, i + 1), 'section': sec}
    for n_ in ids:
        i, j = map(int, n_.split('-'))
        if i in (0, n) or j in (0, n):
            m['supports'][n_] = {'fix': ['ux', 'uy', 'uz', 'rz'] if (i, j) == (0, 0) else ['uz']}
    return m


def _navier(nu, a=4.0, t=0.025, q=10e3):
    """Thin plate, four edges simply supported: deflection and moment per unit width at the middle."""
    D, w, M = E * t**3 / 12 / (1 - nu**2), 0.0, 0.0
    for m in range(1, 60, 2):
        for n in range(1, 60, 2):
            k = 16 * q / (np.pi**6 * D * m * n * ((m / a)**2 + (n / a)**2)**2) * np.sin(m * np.pi / 2) * np.sin(n * np.pi / 2)
            w += k
            M += D * k * np.pi**2 * ((m / a)**2 + nu * (n / a)**2)
    return w, M


def _middle(n):
    r = analyse(_plate(n), 'LC')
    My = max(abs(x['ends'][e]['My']) for x in r['members'] if x['id'] == f'X{n // 2 - 1}-{n // 2}' for e in 'ij')
    return -r['displacements'][f'{n // 2}-{n // 2}'][2], My / (4.0 / n)


def test_strips_converge_to_plate_theory_without_poisson(monkeypatch):
    # With G J = E I the grid is the finite form of a plate with nu = 0.
    import frame3d.solve.static as S
    from dataclasses import replace
    real = S.section_props
    monkeypatch.setattr(S, 'section_props', lambda s: replace(real(s), J=real(s).J * 1.3, Wt=real(s).Wt * 1.3))
    w, M = _navier(0.0)
    assert _middle(16) == pytest.approx((w, M), rel=0.03)


def test_strips_against_a_steel_plate():
    # The J of PL, against nu = 0.3. Square panel, the worst case: the moment
    # is 11 % low and the deflection 26 % high. Long panels are close to exact.
    w, M = _navier(0.3)
    got = _middle(16)
    assert 1.20 < got[0] / w < 1.30
    assert 0.87 < got[1] / M < 0.92


def _flanged_stiffeners():
    """The same frame with a flanged stiffener under a strip of plate."""
    m = _everything()
    m['sections']['T'] = FLANGED
    return m


@pytest.mark.parametrize('build', [_everything, _open_sections, _flanged_stiffeners, _plate_strips])
def test_python_equals_browser_solver_and_equilibrium(build):
    m = build()
    py = analyse(m, 'LC')
    js = _js(f'import * as S from "{SOLVE_JS}";'
             f'process.stdout.write(JSON.stringify(S.analyse({json.dumps(m)}, "LC")));')
    for key in ('displacements', 'reactions'):
        scale = max(abs(v) for d in py[key].values() for v in d)
        for n, d in py[key].items():
            assert d == pytest.approx(js[key][n], abs=1e-9 * scale), (key, n)
    scale = max(abs(v) for x in py['members'] for v in x['local'])
    for x, y in zip(py['members'], js['members']):
        assert x['id'] == y['id']
        assert x['local'] == pytest.approx(y['local'], abs=1e-9 * scale)
        assert x['worst'] == pytest.approx({k: y['worst'][k] for k in x['worst']}, rel=1e-9)
        # Forces carried from end i to end j over the loads close on end j.
        end = forces_at(x['ends'], x['loads'], x['L'], x['L'])
        for k, v in x['ends']['j'].items():
            assert end[k] == pytest.approx(v, abs=1e-9 * scale), (x['id'], k)
    assert js['checks']['equilibriumRelative'] < 1e-9          # V8, forces and moments
    # Loads summed by hand from the model, not from the solver's load vector.
    W = sum(RHO * section_props(m['sections'][m['members'][x['id']]['section']]).A * x['L'] for x in py['members'])
    arm = next(x for x in py['members'] if x['id'] == 'Arm')['L']
    tee = next(x for x in py['members'] if x['id'] == 'Tee')
    from frame3d.model.axes import local_axes
    a, b = np.array(m['nodes']['C'], float), np.array(m['nodes']['D']) + [0, 0, -0.1]
    roll = lambda k: np.radians(m['members'][k].get('roll_deg', 0))
    lz = local_axes(a, b, roll=roll('Tee'))[2][2]
    ly = local_axes(np.array(m['nodes']['D'], float), np.array(m['nodes']['F'], float), roll=roll('Edge'))[1][2]
    applied = -W * GRAV - 20e3 * arm + 17.5e3 * tee['L'] * lz + 12e3 * ly
    assert sum(r[2] for r in py['reactions'].values()) == pytest.approx(-applied, rel=1e-9)


@pytest.mark.parametrize('load,msg', [
    ({'member': 'M9', 'type': 'udl', 'dir': 'global_Z', 'w': 1}, 'unknown member'),
    ({'member': 'M1', 'type': 'udl', 'dir': 'down', 'w': 1}, 'dir'),
    ({'member': 'M1', 'type': 'patch', 'dir': 'global_Z', 'w': 1}, 'not in the solver yet'),
    ({'member': 'M1', 'type': 'point', 'dir': 'global_Z', 'P': 1, 'a': 9}, 'outside')])
def test_refusals(load, msg):
    with pytest.raises(AnalysisError, match=msg):
        analyse(_beam(4.0, member=[load]), 'LC')


def test_flat_bar_properties():
    """Free rectangle against the exact torsion series of Saint-Venant."""
    import math
    from frame3d.section.props import section_props
    for d, b in ((0.35, 0.10), (0.2, 0.2), (0.1, 0.35)):
        p = section_props({'shape': 'FB', 'd': d, 'b': b})
        big, t = max(d, b), min(d, b)
        exact = big * t**3 / 3 * (1 - 192 * t / (math.pi**5 * big) * sum(math.tanh(n * math.pi * big / (2 * t)) / n**5 for n in range(1, 40, 2)))
        assert abs(p.J / exact - 1) < 0.005
        assert abs(p.Iy / (b * d**3 / 12) - 1) < 1e-12 and abs(p.Iz / (d * b**3 / 12) - 1) < 1e-12

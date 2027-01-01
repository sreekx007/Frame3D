"""Frame solver: Python (frame3d/solve/static.py) against closed forms, and
against the browser solver (viewer/src/solve.js) on the same models (D18).

The browser solver is what a phone runs; this one is the reference the
later layers build on. Agreement to 1e-9 relative on displacements,
reactions and member end forces means the two implement the same
element, transformation, supports and recovery -- a sign error in either
shows up here.
"""

from __future__ import annotations

import json
import math
import shutil
import subprocess
from pathlib import Path

import pytest

from frame3d.section.props import bending_stress, section_props
from frame3d.solve.static import DOFS, AnalysisError, analyse

REPO = Path(__file__).resolve().parents[2]
MODEL_JS = (REPO / 'viewer' / 'src' / 'model.js').as_uri()
SOLVE_JS = (REPO / 'viewer' / 'src' / 'solve.js').as_uri()
STEEL = {'Steel': {'E': 210e9, 'nu': 0.3}}
RHS = {'shape': 'RHS', 'd': 0.6, 'b': 0.3, 't': 0.02}


def _cantilever(tip, F=(0, 0, 0), M=(0, 0, 0), sec=RHS):
    return {'materials': STEEL, 'sections': {'S': sec},
            'nodes': {'A': [0, 0, 0], 'B': list(tip)},
            'members': {'M1': {'i': 'A', 'j': 'B', 'section': 'S'}},
            'supports': {'A': {'fix': list(DOFS)}},
            'load_cases': {'LC': {'nodal': [{'node': 'B', 'F': list(F), 'M': list(M)}]}}}


def test_cantilever_closed_forms():
    E, G, L, P = 210e9, 210e9 / 2.6, 4.0, 10e3
    p = section_props(RHS)
    r = analyse(_cantilever([L, 0, 0], F=(0, 0, -P)), 'LC')
    # Timoshenko tip deflection P L^3 / 3EI + P L / G As; rotation P L^2 / 2EI
    assert r['displacements']['B'][2] == pytest.approx(
        -(P * L**3 / (3 * E * p.Iy) + P * L / (G * p.Asz)), rel=1e-10)
    assert r['displacements']['B'][4] == pytest.approx(P * L**2 / (2 * E * p.Iy), rel=1e-10)
    assert r['reactions']['A'][2] == pytest.approx(P)
    assert r['reactions']['A'][4] == pytest.approx(-P * L)
    assert r['members'][0]['stress']['i']['sigma'] == pytest.approx(P * L * 0.3 / p.Iy)
    # Torsion T L / GJ, axial N L / EA
    r = analyse(_cantilever([L, 0, 0], M=(20e3, 0, 0)), 'LC')
    assert r['displacements']['B'][3] == pytest.approx(20e3 * L / (G * p.J), rel=1e-10)
    r = analyse(_cantilever([0, 0, L], F=(0, 0, 1e5)), 'LC')
    assert r['displacements']['B'][2] == pytest.approx(1e5 * L / (E * p.A), rel=1e-10)
    assert r['members'][0]['ends']['i']['N'] == pytest.approx(1e5)


def test_refusals():
    m = _cantilever([4, 0, 0], F=(0, 0, -1))
    with pytest.raises(AnalysisError, match='mechanism'):
        analyse({**m, 'supports': {'A': {'fix': ['ux', 'uy', 'uz']}}}, 'LC')
    with pytest.raises(AnalysisError, match='no load case'):
        analyse(m, 'nope')
    with pytest.raises(ValueError, match='not in the solver yet'):
        analyse({**m, 'sections': {'S': {'shape': 'Z', 'd': .1, 'b': .1, 't': .01}}}, 'LC')


def _grid(sec, n=400):
    """Area, second moments and centroid by adding up small squares of the outline's parts."""
    if sec['shape'] == 'L':
        rects = [(0, sec['b'], 0, sec['t']), (0, sec['t'], sec['t'], sec['d'])]
    else:
        d, b, tf, tw = sec['d'], sec['b'], sec['tf'], sec['tw']
        rects = [(0, b, 0, tf), (0, b, d - tf, d), (0, tw, tf, d - tf)]
    A = Sy = Sz = Iy = Iz = Iyz = 0.0
    for y0, y1, z0, z1 in rects:
        y = [y0 + (k + .5) * (y1 - y0) / n for k in range(n)]
        z = [z0 + (k + .5) * (z1 - z0) / n for k in range(n)]
        a = (y1 - y0) * (z1 - z0) / n
        A += a * n
        Sy += a * sum(y); Sz += a * sum(z)
        Iz += a * sum(v * v for v in y); Iy += a * sum(v * v for v in z)
        Iyz += a / n * sum(y) * sum(z)
    yc, zc = Sy / A, Sz / A
    return A, Iy - A * zc**2, Iz - A * yc**2, Iyz - A * yc * zc


@pytest.mark.parametrize('sec', [
    {'shape': 'L', 'd': .2, 'b': .1, 't': .012}, {'shape': 'L', 'd': .15, 'b': .15, 't': .015},
    {'shape': 'C', 'd': .3, 'b': .1, 'tf': .016, 'tw': .01}])
def test_angle_and_channel_properties(sec):
    p, (A, Iy, Iz, Iyz) = section_props(sec), _grid(sec)
    assert (p.A, p.Iy, p.Iz) == pytest.approx((A, Iy, Iz), rel=1e-4)
    assert p.Iyz == pytest.approx(Iyz, rel=1e-4, abs=1e-12)
    if sec['shape'] == 'L':
        assert p.I1 + p.I2 == pytest.approx(p.Iy + p.Iz)
        assert p.I1 * p.I2 == pytest.approx(p.Iy * p.Iz - p.Iyz**2)


def test_angle_cantilever_bends_both_ways():
    """An angle under a load along z also moves along y: u = P L^3 / 3E times the inverse of the inertia tensor."""
    sec, E, L, P = {'shape': 'L', 'd': .2, 'b': .1, 't': .012}, 210e9, 20.0, 1e3
    p = section_props(sec)
    r = analyse(_cantilever([L, 0, 0], F=(0, 0, -P), sec=sec), 'LC')
    D = p.Iy * p.Iz - p.Iyz**2
    # Curvatures from My = P x, Mz = 0: w'' ~ Iz / D, v'' ~ -Iyz / D
    assert r['displacements']['B'][2] == pytest.approx(-P * L**3 / (3 * E) * p.Iz / D, rel=2e-3)
    assert r['displacements']['B'][1] == pytest.approx(P * L**3 / (3 * E) * p.Iyz / D, rel=2e-3)
    ends = r['members'][0]['ends']['i']
    assert (abs(ends['My']), ends['Mz']) == pytest.approx((P * L, 0), abs=1e-6)
    s = [((ends['My'] * p.Iz) * z - (ends['My'] * p.Iyz) * y) / D for y, z in p.pts]
    assert r['members'][0]['stress']['i']['sigma'] == pytest.approx(max(map(abs, s)))
    # The stress of the outer points gives the moments back: no net force at the centroid.
    assert bending_stress(p, P * L, 0, 0, 0) == 0


def test_roll_turns_the_section():
    I = {'shape': 'I', 'd': .3, 'b': .15, 'tf': .01, 'tw': .007}
    p, L, P, E = section_props(I), 30.0, 1e3, 210e9
    m = _cantilever([L, 0, 0], F=(0, 0, -P), sec=I)
    m['members']['M1']['roll_deg'] = 90
    assert analyse(m, 'LC')['displacements']['B'][2] == pytest.approx(-P * L**3 / (3 * E * p.Iz), rel=1e-3)


def _js(script: str):
    if shutil.which('node') is None:
        pytest.skip('node not installed')
    out = subprocess.run(['node', '--input-type=module', '-e', script],
                         capture_output=True, text=True, check=True).stdout
    return json.loads(out)


CASES = {
    # The PLET base frame with its supports and a pipeline load on the
    # bulkhead pipe's outer end, three ways of building its profiles.
    'plet-default': '{}',
    'plet-mixed': json.dumps({
        'secBhb': {'shape': 'I', 'd': 610, 'b': 230, 'tf': 20, 'tw': 12},
        'secSide': {'shape': 'RHS', 'd': 600, 'b': 300, 'tf': 25, 'tw': 16},
        'secEnd': {'shape': 'CHS', 'D': 508, 't': 16}}),
}


@pytest.mark.parametrize('case', list(CASES))
def test_python_equals_browser_solver(case):
    got = _js(f"""
      import * as M from "{MODEL_JS}";
      import * as S from "{SOLVE_JS}";
      let m = M.TEMPLATES.plet.build({CASES[case]});
      m = M.setNodalLoad(m, M.PIPELINE_CASE, M.bulkheadPipeEnd(m),
                         [150e3, -40e3, -80e3], [25e3, 60e3, -15e3]).model;
      process.stdout.write(JSON.stringify({{ model: m, result: S.analyse(m, M.PIPELINE_CASE) }}));
    """)
    model, js = got['model'], got['result']
    py = analyse(model, 'Installation-PipelineLoading Check')
    assert py['dofs'] == js['dofs']
    scale_u = max(abs(v) for d in py['displacements'].values() for v in d)
    for n, d in py['displacements'].items():
        assert d == pytest.approx(js['displacements'][n], abs=1e-9 * scale_u), n
    scale_r = max(abs(v) for d in py['reactions'].values() for v in d)
    for n, d in py['reactions'].items():
        assert d == pytest.approx(js['reactions'][n], abs=1e-9 * scale_r), n
    jm = {m['id']: m for m in js['members']}
    scale_f = max(abs(v) for m in py['members'] for v in m['local'])
    for m in py['members']:
        assert m['local'] == pytest.approx(jm[m['id']]['local'], abs=1e-9 * scale_f), m['id']
        for end in 'ij':
            for k in ('sigma', 'tau', 'vm'):
                assert m['stress'][end][k] == pytest.approx(
                    jm[m['id']]['stress'][end][k], rel=1e-9, abs=1e-3), (m['id'], end, k)
    # Equilibrium: reactions balance the applied load.
    total = [sum(r[d] for r in py['reactions'].values()) for d in range(3)]
    assert total == pytest.approx([-150e3, 40e3, 80e3], rel=1e-9)

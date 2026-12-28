"""Linear static analysis of one load case (spec 7; D10, D18).

Twin of analyse() in viewer/src/solve.js: same model dict (the YAML model
file, spec 4.5), same results. Assembly is dense and inline for now --
models from the editor are a few hundred DOFs; the sparse `assemble`
layer of spec 6.3 replaces it when models grow.

Supports by partition (D10): fixed DOFs are removed, reactions are
K u - F at them, so they are exact. Not yet: member loads, self-weight,
releases, offsets, springs, prescribed displacements, roll / reference
vectors (refused).
"""

from __future__ import annotations

import math

import numpy as np

from frame3d.element.beam import local_stiffness, transform
from frame3d.model.axes import local_axes
from frame3d.section.props import end_stress, section_props

DOFS = ('ux', 'uy', 'uz', 'rx', 'ry', 'rz')
_NOT_YET = ('ref', 'roll_deg', 'release_i', 'release_j', 'offset_i', 'offset_j')


class AnalysisError(ValueError):
    pass


def _material(model, e, mid):
    mats = model.get('materials') or {}
    key = e.get('material') or (next(iter(mats)) if len(mats) == 1 else None)
    if key is None:
        raise AnalysisError(f'member {mid}: name its material (the model has several)'
                            if mats else 'the model has no material')
    if key not in mats:
        raise AnalysisError(f'member {mid}: unknown material {key}')
    E, nu = mats[key]['E'], mats[key]['nu']
    return key, E, E / (2 * (1 + nu))


def analyse(model: dict, case: str) -> dict:
    node_ids = list(model['nodes'])
    index = {n: k for k, n in enumerate(node_ids)}
    nd = 6 * len(node_ids)
    K = np.zeros((nd, nd))
    elems = []
    for mid, e in model['members'].items():
        for key in _NOT_YET:
            if e.get(key) is not None:
                raise AnalysisError(f'member {mid}: {key} is not in the solver yet')
        a = np.asarray(model['nodes'][e['i']], float)
        b = np.asarray(model['nodes'][e['j']], float)
        L = float(np.linalg.norm(b - a))
        p = section_props(model['sections'][e['section']])
        mkey, E, G = _material(model, e, mid)
        R = local_axes(a, b)
        k = local_stiffness(L, E, G, p)
        T = transform(R)
        dofs = [6 * index[e['i']] + d for d in range(6)] + \
               [6 * index[e['j']] + d for d in range(6)]
        K[np.ix_(dofs, dofs)] += T.T @ k @ T
        elems.append((mid, e, L, T, k, p, dofs, mkey))

    lc = (model.get('load_cases') or {}).get(case)
    if lc is None:
        raise AnalysisError(f'no load case "{case}"')
    F = np.zeros(nd)
    for key in lc:
        if key != 'nodal':
            raise AnalysisError(f'load case "{case}": {key} loads are not in the solver yet')
    for l in lc.get('nodal', []):
        o = 6 * index[l['node']]
        F[o:o + 3] += l.get('F', [0, 0, 0])
        F[o + 3:o + 6] += l.get('M', [0, 0, 0])

    fixed = np.zeros(nd, bool)
    for n, s in (model.get('supports') or {}).items():
        if s.get('spring') or s.get('prescribed'):
            raise AnalysisError(f'support {n}: springs and prescribed displacements '
                                'are not in the solver yet')
        for d in s['fix']:
            fixed[6 * index[n] + DOFS.index(d)] = True
    free = np.flatnonzero(~fixed)
    Kff = K[np.ix_(free, free)]
    if np.linalg.matrix_rank(Kff, tol=1e-10 * np.abs(np.diag(Kff)).max()) < len(free):
        raise AnalysisError('the model can move without resisting (a mechanism)')
    u = np.zeros(nd)
    u[free] = np.linalg.solve(Kff, F[free])
    KU = K @ u

    disp = {n: u[6 * k:6 * k + 6].tolist() for k, n in enumerate(node_ids)}
    reactions = {}
    for n in (model.get('supports') or {}):
        o = 6 * index[n]
        reactions[n] = [float(KU[o + d] - F[o + d]) if fixed[o + d] else 0.0
                        for d in range(6)]

    members = []
    for mid, e, L, T, k, p, dofs, mkey in elems:
        f = k @ (T @ u[dofs])
        ends = {}
        for end, s, o in (('i', -1, 0), ('j', 1, 6)):
            ends[end] = dict(zip(('N', 'Vy', 'Vz', 'T', 'My', 'Mz'),
                                 (s * f[o:o + 6]).tolist()))
        stress = {end: end_stress(p, v['N'], v['T'], v['My'], v['Mz'])
                  for end, v in ends.items()}
        members.append({'id': mid, 'L': L, 'local': f.tolist(), 'ends': ends,
                        'stress': stress, 'material': mkey})

    mx = max(((math.hypot(*d[:3]), n) for n, d in disp.items()), default=(0.0, None))
    return {'case': case, 'dofs': int(len(free)), 'displacements': disp,
            'reactions': reactions, 'members': members,
            'checks': {'maxDisp': {'node': mx[1], 'value': mx[0]}}}

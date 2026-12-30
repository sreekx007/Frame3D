"""Linear static analysis of one load case (spec 7; D10, D18).

Twin of analyse() in viewer/src/solve.js: same model dict (the YAML model
file, spec 4.5), same results. Assembly is dense and inline for now --
models from the editor are a few hundred DOFs; the sparse `assemble`
layer of spec 6.3 replaces it when models grow.

Supports by partition (D10): fixed DOFs are removed, reactions are
K u - F at them, so they are exact. Member loads (uniform, linear, point)
and self-weight enter through their work-equivalent nodal forces (spec 6.5,
6.6); rigid offsets through spec 6.4. Not yet: releases, springs,
prescribed displacements, roll / reference vectors (refused).
"""

from __future__ import annotations

import math

import numpy as np

from frame3d.element.beam import (forces_at, load_vector, local_stiffness,
                                 offset_matrix, transform)
from frame3d.model.axes import local_axes
from frame3d.section.props import end_stress, section_props

DOFS = ('ux', 'uy', 'uz', 'rx', 'ry', 'rz')
_NOT_YET = ('ref', 'roll_deg', 'release_i', 'release_j')
STATIONS = 20        # a loaded member is searched for its worst stress at L/20 steps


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


def _member_loads(model, case, lc, elems) -> dict:
    """Loads on each member in its local axes, for load_vector()."""
    out = {}

    def entry(mid):
        return out.setdefault(mid, {'q1': np.zeros(3), 'q2': np.zeros(3), 'points': []})

    by_id = {x['id']: x for x in elems}
    if lc.get('self_weight'):
        g = np.asarray(lc['self_weight']['g'], float)
        for x in elems:
            rho = model['materials'][x['material']].get('rho')
            if not rho:
                raise AnalysisError(f'self-weight: material {x["material"]} needs rho')
            q = x['R'] @ (rho * x['p'].A * g)
            entry(x['id'])['q1'] += q
            entry(x['id'])['q2'] += q
    for l in lc.get('member', []):
        x = by_id.get(l['member'])
        if x is None:
            raise AnalysisError(f'load on unknown member {l["member"]}')
        frame, _, axis = str(l.get('dir')).partition('_')
        if frame not in ('global', 'local') or axis.lower() not in ('x', 'y', 'z'):
            raise AnalysisError(f'member load: dir {l.get("dir")} is not global_X..Z or local_x..z')
        unit = np.eye(3)['xyz'.index(axis.lower())]
        n = x['R'] @ unit if frame == 'global' else unit
        kind, e = l.get('type'), entry(l['member'])
        if kind == 'udl':
            e['q1'] += l['w'] * n
            e['q2'] += l['w'] * n
        elif kind == 'linear':
            e['q1'] += l['w1'] * n
            e['q2'] += l['w2'] * n
        elif kind == 'point':
            if not 0 <= l['a'] <= x['L'] * (1 + 1e-9):
                raise AnalysisError(f'point load on {l["member"]}: a = {l["a"]} is outside its length')
            e['points'].append((l['a'], (l['P'] * n).tolist()))
        else:
            raise AnalysisError(f'member load type {kind} is not in the solver yet')
    for e in out.values():
        e['q1'], e['q2'] = e['q1'].tolist(), e['q2'].tolist()
    return out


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
        ei = np.asarray(e.get('offset_i') or (0, 0, 0), float)
        ej = np.asarray(e.get('offset_j') or (0, 0, 0), float)
        a = np.asarray(model['nodes'][e['i']], float) + ei
        b = np.asarray(model['nodes'][e['j']], float) + ej
        L = float(np.linalg.norm(b - a))
        p = section_props(model['sections'][e['section']])
        mkey, E, G = _material(model, e, mid)
        R = local_axes(a, b)
        k = local_stiffness(L, E, G, p)
        T = transform(R) @ offset_matrix(ei, ej)
        dofs = [6 * index[e['i']] + d for d in range(6)] + \
               [6 * index[e['j']] + d for d in range(6)]
        K[np.ix_(dofs, dofs)] += T.T @ k @ T
        elems.append({'id': mid, 'L': L, 'R': R, 'T': T, 'k': k, 'p': p, 'dofs': dofs,
                      'material': mkey, 'E': E, 'G': G})

    lc = (model.get('load_cases') or {}).get(case)
    if lc is None:
        raise AnalysisError(f'no load case "{case}"')
    F = np.zeros(nd)
    for key in lc:
        if key not in ('nodal', 'member', 'self_weight'):
            raise AnalysisError(f'load case "{case}": {key} loads are not in the solver yet')
    for l in lc.get('nodal', []):
        o = 6 * index[l['node']]
        F[o:o + 3] += l.get('F', [0, 0, 0])
        F[o + 3:o + 6] += l.get('M', [0, 0, 0])

    loads = _member_loads(model, case, lc, elems)
    for x in elems:
        if x['id'] in loads:
            x['f0'] = load_vector(x['L'], x['E'], x['G'], x['p'], loads[x['id']])
            F[x['dofs']] += x['T'].T @ x['f0']

    fixed = np.zeros(nd, bool)
    for n, s in (model.get('supports') or {}).items():
        if s.get('spring') or s.get('prescribed'):
            raise AnalysisError(f'support {n}: springs and prescribed displacements '
                                'are not in the solver yet')
        for d in s['fix']:
            fixed[6 * index[n] + DOFS.index(d)] = True
    free = np.flatnonzero(~fixed)
    Kff = K[np.ix_(free, free)]
    if len(free) and np.linalg.matrix_rank(Kff, tol=1e-10 * np.abs(np.diag(Kff)).max()) < len(free):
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
    for x in elems:
        L, p, ml = x['L'], x['p'], loads.get(x['id'])
        f = x['k'] @ (x['T'] @ u[x['dofs']]) - x.get('f0', 0)
        ends = {}
        for end, s, o in (('i', -1, 0), ('j', 1, 6)):
            ends[end] = dict(zip(('N', 'Vy', 'Vz', 'T', 'My', 'Mz'),
                                 (s * f[o:o + 6]).tolist()))
        stress = {end: end_stress(p, v['N'], v['T'], v['My'], v['Mz'])
                  for end, v in ends.items()}
        # Without loads on it the worst section is an end; with loads it can be between.
        worst = {'x': 0.0 if stress['i']['vm'] >= stress['j']['vm'] else L}
        worst.update(stress['i'] if worst['x'] == 0 else stress['j'])
        if ml:
            for s in sorted({L * n / STATIONS for n in range(1, STATIONS)} | {a for a, _ in ml['points']}):
                v = forces_at(ends, ml, L, s)
                c = end_stress(p, v['N'], v['T'], v['My'], v['Mz'])
                if c['vm'] > worst['vm']:
                    worst = {'x': s, **c}
        members.append({'id': x['id'], 'L': L, 'local': f.tolist(), 'ends': ends,
                        'stress': stress, 'worst': worst, 'loads': ml, 'material': x['material']})

    mx = max(((math.hypot(*d[:3]), n) for n, d in disp.items()), default=(0.0, None))
    return {'case': case, 'dofs': int(len(free)), 'displacements': disp,
            'reactions': reactions, 'members': members,
            'checks': {'maxDisp': {'node': mx[1], 'value': mx[0]}}}

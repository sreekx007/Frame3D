"""12-DOF Timoshenko 3D frame element (spec 6.1; D18).

Twin of localStiffness in viewer/src/solve.js. Local DOF order: node i
then j, each ux uy uz rx ry rz (spec 4.4). Bending in x-y uses Iz and Asy;
in x-z uses Iy and Asz; phi = 12 E I / (G As L^2), phi = 0 is
Euler-Bernoulli.
"""

from __future__ import annotations

import numpy as np

from frame3d.section.props import Props


def _bend(E, G, I, As, L, s):
    phi = 12 * E * I / (G * As * L * L)
    c = E * I / ((1 + phi) * L**3)
    a = 6 * L * s                     # s = +1 for (v, rz), -1 for (w, ry)
    return c * np.array([
        [12, a, -12, a],
        [a, (4 + phi) * L * L, -a, (2 - phi) * L * L],
        [-12, -a, 12, -a],
        [a, (2 - phi) * L * L, -a, (4 + phi) * L * L],
    ])


def local_stiffness(L: float, E: float, G: float, p: Props) -> np.ndarray:
    k = np.zeros((12, 12))
    ea, gj = E * p.A / L, G * p.J / L
    for dofs, m in (([0, 6], np.array([[ea, -ea], [-ea, ea]])),
                    ([3, 9], np.array([[gj, -gj], [-gj, gj]])),
                    ([1, 5, 7, 11], _bend(E, G, p.Iz, p.Asy, L, 1)),
                    ([2, 4, 8, 10], _bend(E, G, p.Iy, p.Asz, L, -1))):
        k[np.ix_(dofs, dofs)] += m
    return k


def transform(R: np.ndarray) -> np.ndarray:
    """T = diag(R, R, R, R); R rows = local x, y, z in global axes."""
    T = np.zeros((12, 12))
    for o in range(0, 12, 3):
        T[o:o + 3, o:o + 3] = R
    return T


def shape(t: float, L: float, phi: float) -> list[float]:
    """Exact Timoshenko shape functions for (v1, theta1, v2, theta2) at
    t = x / L (the interdependent set, spec 6.5)."""
    m = 1 / (1 + phi)
    b = phi / 2 * (t - t * t)
    return [m * (1 - 3 * t**2 + 2 * t**3 + phi * (1 - t)),
            L * m * (t - 2 * t**2 + t**3 + b),
            m * (3 * t**2 - 2 * t**3 + phi * t),
            L * m * (-t**2 + t**3 - b)]


_GAUSS = tuple((0.5 + 0.5 * x, 0.5 * w) for x, w in zip(*np.polynomial.legendre.leggauss(4)))


def load_vector(L: float, E: float, G: float, p: Props, loads: dict) -> np.ndarray:
    """Work-equivalent nodal forces, local axes, of the loads on a member:
    {'q1': [x, y, z], 'q2': [x, y, z], 'points': [(a, [x, y, z]), ...]} with
    q in N/m at ends i and j, linear between, and P in N at distance a from
    i. These are minus the fixed-end forces, exactly (spec 6.5)."""
    f = np.zeros(12)
    phi_y = 12 * E * p.Iz / (G * p.Asy * L * L)
    phi_z = 12 * E * p.Iy / (G * p.Asz * L * L)

    def add(t, P):
        f[0] += (1 - t) * P[0]
        f[6] += t * P[0]
        f[[1, 5, 7, 11]] += np.array(shape(t, L, phi_y)) * P[1]
        f[[2, 4, 8, 10]] += np.array(shape(t, L, phi_z)) * [1, -1, 1, -1] * P[2]

    q1, q2 = np.asarray(loads['q1'], float), np.asarray(loads['q2'], float)
    for t, w in _GAUSS:
        add(t, (q1 + (q2 - q1) * t) * w * L)
    for a, P in loads['points']:
        add(a / L, np.asarray(P, float))
    return f


def forces_at(ends: dict, loads: dict | None, L: float, x: float) -> dict:
    """Internal forces at distance x from end i (spec 4.4), from the forces
    at end i and the loads up to x."""
    e = ends['i']
    out = {'N': e['N'], 'Vy': e['Vy'], 'Vz': e['Vz'], 'T': e['T'],
           'My': e['My'] + x * e['Vz'], 'Mz': e['Mz'] - x * e['Vy']}
    if loads is None:
        return out
    q1, q2 = loads['q1'], loads['q2']
    Q = [q1[c] * x + (q2[c] - q1[c]) * x * x / (2 * L) for c in range(3)]
    S = [q1[c] * x * x / 2 + (q2[c] - q1[c]) * x**3 / (6 * L) for c in range(3)]
    for a, P in loads['points']:
        if a < x:
            Q = [Q[c] + P[c] for c in range(3)]
            S = [S[c] + P[c] * (x - a) for c in range(3)]
    out['N'] -= Q[0]
    out['Vy'] -= Q[1]
    out['Vz'] -= Q[2]
    out['My'] -= S[2]
    out['Mz'] += S[1]
    return out


def offset_matrix(ei, ej) -> np.ndarray:
    """Displacements of the flexible ends from those of the nodes, global
    axes, for rigid offsets ei and ej (node to flexible end, spec 6.4)."""
    M = np.eye(12)
    for o, (x, y, z) in ((0, ei), (6, ej)):
        M[o:o + 3, o + 3:o + 6] = [[0, z, -y], [-z, 0, x], [y, -x, 0]]
    return M

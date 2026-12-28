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

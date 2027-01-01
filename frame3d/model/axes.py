"""model/axes.py -- member local axes (spec 4.2).

    x = (X_j - X_i) / L
    v = reference vector in the local x-z plane
        default: global Z; global X if the member is within VERTICAL_TOL
        rad of vertical
    y = normalise(v x x),   z = x x y
    then roll beta about x, right-hand positive:
        y <- cos(b) y + sin(b) z
        z <- -sin(b) y + cos(b) z

This is the OpenSees `vecxz` convention, chosen so the V12 cross-check
needs no axis translation.

Returned as a 3x3 array whose ROWS are x, y, z in global coordinates --
the Lambda of spec 6.2, so `Lambda @ v_global` is `v_local`.

These are the GEOMETRIC local axes the user sees and results are reported
in. The principal-axis rotation of D11 is applied by the element, not here.
"""

from __future__ import annotations

import math

import numpy as np

VERTICAL_TOL = 1.0e-6     # rad; spec 4.2
PARALLEL_TOL = 1.0e-6     # |x cross v| below this -> reference parallel


def local_axes(xi, xj, ref=None, roll: float = 0.0) -> np.ndarray:
    """Lambda (3x3, rows x, y, z) for a member from xi to xj.

    ref  : reference vector, global; None for the default rule
    roll : radians about local x
    """
    xi = np.asarray(xi, dtype=float)
    xj = np.asarray(xj, dtype=float)
    d = xj - xi
    L = float(np.linalg.norm(d))
    if not L > 0.0:
        raise ValueError('zero-length member: the two nodes coincide')
    ex = d / L

    if ref is None:
        # Angle from vertical: |ex . Z| = cos(angle). Within VERTICAL_TOL
        # rad means sin(angle) = |ex x Z| < sin(VERTICAL_TOL).
        horiz = math.hypot(ex[0], ex[1])
        v = (np.array([1.0, 0.0, 0.0]) if horiz < math.sin(VERTICAL_TOL)
             else np.array([0.0, 0.0, 1.0]))
    else:
        v = np.asarray(ref, dtype=float)
        nv = float(np.linalg.norm(v))
        if not nv > 0.0:
            raise ValueError('reference vector has zero length')
        v = v / nv

    y = np.cross(v, ex)
    ny = float(np.linalg.norm(y))
    if ny < PARALLEL_TOL:
        raise ValueError('reference vector is parallel to the member')
    ey = y / ny
    ez = np.cross(ex, ey)

    if roll:
        c, s = math.cos(roll), math.sin(roll)
        ey, ez = c * ey + s * ez, -s * ey + c * ez

    return np.vstack([ex, ey, ez])

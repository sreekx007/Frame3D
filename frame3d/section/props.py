"""Closed-form section properties for the frame solver (spec 5.4; D18).

Twin of viewer/src/props.js -- same formulas, same names -- so the browser
solver a phone runs and this one can be compared case by case
(frame3d/tests/test_solver_parity.py).

Axes (spec 4.3): width b along local y, depth d along local z. Iy is about
local y (bending in x-z, uses d); Iz about local z (uses b). Asy, Asz are
shear areas for shear along y and z.

A, Iy, Iz are exact for the sharp-cornered outlines of
frame3d/section/outline.py. J and the shear areas are the usual
engineering formulas -- Bredt for closed boxes, sum of b t^3 / 3 for the
open I, plate shear areas -- not exact; sectionproperties (F2) replaces
them and V9 compares. C and L are refused: shear centre off the centroid,
and L's principal axes are not y, z (D11).

T and LP are strips of plate with a skirt under them (D20). LP is an angle,
but one leg is part of a wide plate that stops it from bending sideways, so
it bends about the axis parallel to the plate: Iyz is left out on purpose.
A free angle is a different thing, and stays refused.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

SOLVER_SHAPES = ('RHS', 'SHS', 'CHS', 'I', 'T', 'LP')


@dataclass(frozen=True)
class Props:
    shape: str
    A: float
    Iy: float
    Iz: float
    J: float
    Asy: float
    Asz: float
    Wt: float            # torsion: tau = T / Wt
    fibre: str           # 'corners' (box, I), 'round' (pipe) or 'points' (T, LP)
    ymax: float = 0.0
    zmax: float = 0.0
    r: float = 0.0
    pts: tuple = ()      # (y, z) of the extreme corners, for 'points'


def _strip(shape, d, b, tf, tw) -> Props:
    """T or LP: flange b x tf on top, web tw x (d - tf) under its middle or
    under its -y edge."""
    h = d - tf
    A1, A2 = b * tf, h * tw
    A = A1 + A2
    z1, z2 = d - tf / 2, h / 2
    y1, y2 = 0.0, 0.0 if shape == 'T' else -(b - tw) / 2
    yc, zc = (A1 * y1 + A2 * y2) / A, (A1 * z1 + A2 * z2) / A
    Iy = b * tf**3 / 12 + A1 * (z1 - zc)**2 + tw * h**3 / 12 + A2 * (z2 - zc)**2
    Iz = tf * b**3 / 12 + A1 * (y1 - yc)**2 + h * tw**3 / 12 + A2 * (y2 - yc)**2
    J = (b * tf**3 + (d - tf / 2) * tw**3) / 3
    pts = tuple((y - yc, z - zc) for y, z in (
        (-b / 2, d), (b / 2, d), (y2 - tw / 2, 0.0), (y2 + tw / 2, 0.0)))
    return Props(shape, A=A, Iy=Iy, Iz=Iz, J=J,
                 Asy=5 / 6 * b * tf, Asz=(d - tf / 2) * tw,
                 Wt=J / max(tf, tw), fibre='points', pts=pts)


def _rhs(shape, d, b, tf, tw) -> Props:
    hi, bi = d - 2 * tf, b - 2 * tw
    bm, dm = b - tw, d - tf
    Am = bm * dm
    return Props(shape,
                 A=b * d - bi * hi,
                 Iy=(b * d**3 - bi * hi**3) / 12,
                 Iz=(d * b**3 - hi * bi**3) / 12,
                 J=4 * Am**2 / (2 * bm / tf + 2 * dm / tw),
                 Asy=2 * tf * bm, Asz=2 * tw * dm,
                 Wt=2 * Am * min(tf, tw),
                 fibre='corners', ymax=b / 2, zmax=d / 2)


def section_props(sec: dict) -> Props:
    """Properties from a model-file section entry (shape + metres)."""
    shape = sec['shape']
    if shape == 'RHS':
        return _rhs(shape, sec['d'], sec['b'], sec.get('tf', sec.get('t')),
                    sec.get('tw', sec.get('t')))
    if shape == 'SHS':
        return _rhs(shape, sec['b'], sec['b'], sec['t'], sec['t'])
    if shape == 'CHS':
        D, t = sec['D'], sec['t']
        Di = D - 2 * t
        A = math.pi / 4 * (D**2 - Di**2)
        I = math.pi / 64 * (D**4 - Di**4)
        return Props(shape, A=A, Iy=I, Iz=I, J=2 * I, Asy=A / 2, Asz=A / 2,
                     Wt=2 * I / (D / 2), fibre='round', r=D / 2)
    if shape == 'I':
        d, b, tf, tw = sec['d'], sec['b'], sec['tf'], sec['tw']
        hw = d - 2 * tf
        J = (2 * b * tf**3 + (d - tf) * tw**3) / 3
        return Props(shape, A=2 * b * tf + hw * tw,
                     Iy=(b * d**3 - (b - tw) * hw**3) / 12,
                     Iz=(2 * tf * b**3 + hw * tw**3) / 12,
                     J=J, Asy=5 / 6 * 2 * b * tf, Asz=(d - tf) * tw,
                     Wt=J / max(tf, tw), fibre='corners', ymax=b / 2, zmax=d / 2)
    if shape in ('T', 'LP'):
        return _strip(shape, sec['d'], sec['b'], sec['tf'], sec['tw'])
    raise ValueError(f'{shape} sections are not in the solver yet (shear centre / '
                     f'principal axes); use {", ".join(SOLVER_SHAPES)}')


def end_stress(p: Props, N: float, T: float, My: float, Mz: float) -> dict:
    """Largest |sigma| = |N/A + My z/Iy - Mz y/Iz| over the corners (box, I)
    or round the outside (pipe); tau = T / Wt; von Mises of the two
    together (conservative: the largest of each need not coincide; shear
    from Vy, Vz not included)."""
    if p.fibre == 'round':
        s = abs(N) / p.A + math.hypot(My, Mz) * p.r / p.Iy
    else:
        pts = p.pts or [(y, z) for y in (-p.ymax, p.ymax) for z in (-p.zmax, p.zmax)]
        s = max(abs(N / p.A + My * z / p.Iy - Mz * y / p.Iz) for y, z in pts)
    tau = abs(T) / p.Wt
    return {'sigma': s, 'tau': tau, 'vm': math.sqrt(s * s + 3 * tau * tau)}

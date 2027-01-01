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
them and V9 compares.

C and L: loads are taken to act through the shear centre (spec 5.5), and
warping is left out. L has Iyz != 0: alpha is the angle from y, z to its
principal axes and I1, I2 are the second moments about them (D11). The
element bends in those axes; forces and stresses stay in y, z.

T and LP are strips of plate with a skirt under them (D20). LP is an angle,
but one leg is part of a wide plate that stops it from bending sideways, so
it bends about the axis parallel to the plate: Iyz is left out on purpose.
A free angle is L. TI is T with a lower flange: a strip of plate with a
flanged stiffener under it. An angle stiffener is taken as TI too, because
the plate stops it from bending sideways.

PL is a strip of a plate that is modelled as a grid of strips both ways. Its
J is b t^3 / 6, half of a free flat bar: the twist of the plate is shared by
the two sets of strips (Hambly, Bridge Deck Behaviour, slab grillage).
Poisson coupling is left out: in a square simply supported panel the moment
is 11 % low, in a long panel it is close to exact.

FB is one free solid rectangle, a flat bar or a thick plate on edge. J is the
series of Saint-Venant cut after its fifth-power term (within 0.5 %, Roark), and Wt = J / thickness.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

SOLVER_SHAPES = ('RHS', 'SHS', 'CHS', 'I', 'C', 'L', 'T', 'LP', 'TI', 'PL', 'FB')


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
    fibre: str           # 'corners' (box, I), 'round' (pipe) or 'points' (C, L, T, LP, TI)
    ymax: float = 0.0
    zmax: float = 0.0
    r: float = 0.0
    pts: tuple = ()      # (y, z) of the extreme corners, for 'points'
    Iyz: float = 0.0     # L only, with its principal axes
    alpha: float = 0.0
    I1: float = 0.0
    I2: float = 0.0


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


def _flanged(d, b, tf, tw, bf, tb) -> Props:
    """TI: plate strip b x tf on top, web tw, lower flange bf x tb."""
    h = d - tf - tb
    parts = ((b * tf, d - tf / 2, tf, b), (h * tw, tb + h / 2, h, tw), (bf * tb, tb / 2, tb, bf))
    A = sum(a for a, *_ in parts)
    zc = sum(a * z for a, z, *_ in parts) / A
    dw = d - (tf + tb) / 2
    J = (b * tf**3 + bf * tb**3 + dw * tw**3) / 3
    return Props('TI', A=A, Iy=sum(a * v**2 / 12 + a * (z - zc)**2 for a, z, v, _ in parts),
                 Iz=sum(a * w**2 / 12 for a, _, _, w in parts), J=J,
                 Asy=5 / 6 * (b * tf + bf * tb), Asz=dw * tw, Wt=J / max(tf, tw, tb), fibre='points',
                 pts=tuple((y, z - zc) for y, z in ((-b / 2, d), (b / 2, d), (-bf / 2, 0.0), (bf / 2, 0.0))))


def _channel(d, b, tf, tw) -> Props:
    """Web tw at the -y side, flanges b x tf towards +y."""
    h = d - 2 * tf
    A1, A2 = 2 * b * tf, h * tw
    A = A1 + A2
    yc = (A1 * b / 2 + A2 * tw / 2) / A
    J = (2 * b * tf**3 + (d - tf) * tw**3) / 3
    return Props('C', A=A, Iy=(b * d**3 - (b - tw) * h**3) / 12,
                 Iz=(2 * tf * b**3 / 12 + A1 * (b / 2 - yc)**2
                     + h * tw**3 / 12 + A2 * (tw / 2 - yc)**2),
                 J=J, Asy=5 / 6 * A1, Asz=(d - tf) * tw, Wt=J / max(tf, tw), fibre='points',
                 pts=((-yc, -d / 2), (b - yc, -d / 2), (b - yc, d / 2), (-yc, d / 2)))


def _angle(d, b, t) -> Props:
    """Legs b along +y and d along +z from the outer corner."""
    h = d - t
    A1, A2 = b * t, h * t
    A = A1 + A2
    y1, z1, y2, z2 = b / 2, t / 2, t / 2, t + h / 2
    yc, zc = (A1 * y1 + A2 * y2) / A, (A1 * z1 + A2 * z2) / A
    Iy = b * t**3 / 12 + A1 * (z1 - zc)**2 + t * h**3 / 12 + A2 * (z2 - zc)**2
    Iz = t * b**3 / 12 + A1 * (y1 - yc)**2 + h * t**3 / 12 + A2 * (y2 - yc)**2
    Iyz = A1 * (y1 - yc) * (z1 - zc) + A2 * (y2 - yc) * (z2 - zc)
    alpha = 0.5 * math.atan2(2 * Iyz, Iz - Iy)
    c, s = math.cos(alpha), math.sin(alpha)
    J, As = (b + d - t) * t**3 / 3, 5 / 12 * A      # half of the area each way
    return Props('L', A=A, Iy=Iy, Iz=Iz, Iyz=Iyz, alpha=alpha,
                 I1=c * c * Iy - 2 * c * s * Iyz + s * s * Iz,
                 I2=s * s * Iy + 2 * c * s * Iyz + c * c * Iz,
                 J=J, Asy=As, Asz=As, Wt=J / t, fibre='points',
                 pts=tuple((y - yc, z - zc) for y, z in ((0, 0), (b, 0), (b, t), (t, d), (0, d))))


def bending_stress(p: Props, My: float, Mz: float, y: float, z: float) -> float:
    """Normal stress from My, Mz at (y, z); My z / Iy - Mz y / Iz when Iyz = 0."""
    if not p.Iyz:
        return My * z / p.Iy - Mz * y / p.Iz
    D = p.Iy * p.Iz - p.Iyz**2
    return ((My * p.Iz + Mz * p.Iyz) * z - (Mz * p.Iy + My * p.Iyz) * y) / D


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
    if shape == 'C':
        return _channel(sec['d'], sec['b'], sec['tf'], sec['tw'])
    if shape == 'L':
        return _angle(sec['d'], sec['b'], sec['t'])
    if shape in ('T', 'LP'):
        return _strip(shape, sec['d'], sec['b'], sec['tf'], sec['tw'])
    if shape == 'PL':
        b, t = sec['b'], sec['t']
        return Props(shape, A=b * t, Iy=b * t**3 / 12, Iz=t * b**3 / 12, J=b * t**3 / 6,
                     Asy=5 / 6 * b * t, Asz=5 / 6 * b * t, Wt=b * t**2 / 6,
                     fibre='corners', ymax=b / 2, zmax=t / 2)
    if shape == 'FB':
        d, b = sec['d'], sec['b']
        big, t = max(d, b), min(d, b)
        J = big * t**3 * (1 / 3 - 0.21 * t / big * (1 - (t / big)**4 / 12))
        return Props(shape, A=b * d, Iy=b * d**3 / 12, Iz=d * b**3 / 12, J=J,
                     Asy=5 / 6 * b * d, Asz=5 / 6 * b * d, Wt=J / t,
                     fibre='corners', ymax=b / 2, zmax=d / 2)
    if shape == 'TI':
        return _flanged(*(sec[k] for k in ('d', 'b', 'tf', 'tw', 'bf', 'tb')))
    raise ValueError(f'{shape} sections are not in the solver yet; use {", ".join(SOLVER_SHAPES)}')


def end_stress(p: Props, N: float, T: float, My: float, Mz: float) -> dict:
    """Largest |sigma| = |N/A + My z/Iy - Mz y/Iz| over the corners (box, I)
    or round the outside (pipe); tau = T / Wt; von Mises of the two
    together (conservative: the largest of each need not coincide; shear
    from Vy, Vz not included)."""
    if p.fibre == 'round':
        s = abs(N) / p.A + math.hypot(My, Mz) * p.r / p.Iy
    else:
        pts = p.pts or [(y, z) for y in (-p.ymax, p.ymax) for z in (-p.zmax, p.zmax)]
        s = max(abs(N / p.A + bending_stress(p, My, Mz, y, z)) for y, z in pts)
    tau = abs(T) / p.Wt
    return {'sigma': s, 'tau': tau, 'vm': math.sqrt(s * s + 3 * tau * tau)}

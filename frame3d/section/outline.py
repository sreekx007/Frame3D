"""section/outline.py -- parametric section outlines (spec 5.2, 4.3).

An Outline is the closed boundary of a cross section in its own plane
coordinates (ys, zs), which map to member local (y, z) (spec 4.3):

    exterior : one loop, counter-clockwise seen from +x
    holes    : zero or more loops, clockwise seen from +x

all shifted so that the CENTROID is at the origin -- the element axis is the
centroid (spec 5.5), so the outline must be drawn about it.

The winding is a contract, not a convenience: the viewer builds side walls
from consecutive loop points, and outward-facing normals follow from the
winding (spec 8.3, viewer/src/geom.js). `Outline` enforces it on
construction rather than trusting each shape function to get it right.

SCOPE AT THIS STAGE (viewer slice 1, 22 Dec 2026). Corners are SHARP: no
root radii (I, C, L) and no corner radii (RHS/SHS). The library table in
spec 5.2 lists radii; they arrive with F2, where they matter for J and the
shear areas. For display at frame scale the difference is invisible, and a
radius that is accepted but silently ignored would be worse than one not
accepted at all -- so the parameters are not offered yet.

All dimensions are metres (spec 4.1). Conversion from the mm that section
tables use is the caller's job, at the edge (`entry`).

Orientation conventions, so that "depth" is always along local z (which is
global up for a horizontal member with the default reference vector, 4.2):

    RHS / SHS   d along z, b along y
    I           d along z, flanges of width b along y
    C           d along z, flanges point +y, web on the -y side
    L           leg d along z, leg b along y, heel at (-y, -z)
    T           d along z over all, flange of width b on top, web below
    LP          plate edge: as T, but the web is under the -y edge of the flange
    TI          as T, with a lower flange bf x tb at the bottom of the web
    PL          strip of a plate: width b along y, thickness t along z
    FB          flat bar or thick plate on edge: depth d along z, thickness b along y
    CHS         circle; n_seg straight segments
"""

from __future__ import annotations

import math
from dataclasses import dataclass

Loop = tuple[tuple[float, float], ...]


def _signed_area(loop) -> float:
    """Shoelace area; positive for counter-clockwise."""
    a = 0.0
    n = len(loop)
    for k in range(n):
        y0, z0 = loop[k]
        y1, z1 = loop[(k + 1) % n]
        a += y0 * z1 - y1 * z0
    return 0.5 * a


def _first_moments(loop) -> tuple[float, float, float]:
    """(A, Sy, Sz) of a simple polygon: signed area and first moments
    about the axes, so centroid = (Sy / A, Sz / A)."""
    a = sy = sz = 0.0
    n = len(loop)
    for k in range(n):
        y0, z0 = loop[k]
        y1, z1 = loop[(k + 1) % n]
        c = y0 * z1 - y1 * z0
        a += c
        sy += (y0 + y1) * c
        sz += (z0 + z1) * c
    return 0.5 * a, sy / 6.0, sz / 6.0


def _wind(loop, ccw: bool) -> Loop:
    loop = tuple((float(y), float(z)) for y, z in loop)
    if (_signed_area(loop) > 0) != ccw:
        loop = loop[::-1]
    return loop


@dataclass(frozen=True)
class Outline:
    shape: str
    exterior: Loop
    holes: tuple[Loop, ...] = ()

    def __post_init__(self):
        if len(self.exterior) < 3:
            raise ValueError(f'{self.shape}: exterior needs >= 3 points')
        if _signed_area(self.exterior) <= 0:
            raise ValueError(f'{self.shape}: exterior must be CCW')
        for h in self.holes:
            if _signed_area(h) >= 0:
                raise ValueError(f'{self.shape}: holes must be CW')

    @property
    def area(self) -> float:
        """Net area: exterior minus holes (hole areas are negative)."""
        return _signed_area(self.exterior) + sum(
            _signed_area(h) for h in self.holes)

    @property
    def centroid(self) -> tuple[float, float]:
        a = sy = sz = 0.0
        for loop in (self.exterior, *self.holes):
            da, dsy, dsz = _first_moments(loop)
            a += da
            sy += dsy
            sz += dsz
        return sy / a, sz / a

    def bounds(self) -> tuple[float, float, float, float]:
        ys = [p[0] for p in self.exterior]
        zs = [p[1] for p in self.exterior]
        return min(ys), max(ys), min(zs), max(zs)


def _centred(shape: str, exterior, holes=()) -> Outline:
    """Wind the loops, then shift everything so the centroid is at 0."""
    raw = Outline(shape, _wind(exterior, True),
                  tuple(_wind(h, False) for h in holes))
    cy, cz = raw.centroid

    def shift(loop):
        return tuple((y - cy, z - cz) for y, z in loop)

    return Outline(shape, shift(raw.exterior),
                   tuple(shift(h) for h in raw.holes))


def _positive(shape: str, **dims: float) -> None:
    for name, v in dims.items():
        if not (isinstance(v, (int, float)) and math.isfinite(v) and v > 0):
            raise ValueError(f'{shape}: {name} must be a positive number, '
                             f'got {v!r}')


def _rect_loop(b: float, d: float) -> Loop:
    return ((-b / 2, -d / 2), (b / 2, -d / 2), (b / 2, d / 2), (-b / 2, d / 2))


# ---------------------------------------------------------------------------
# Library
# ---------------------------------------------------------------------------

def rhs(d: float, b: float, tf: float, tw: float) -> Outline:
    """Rectangular hollow section, depth d (along z), width b, flange
    plates tf thick (top and bottom, horizontal) and web plates tw thick
    (the two sides, vertical). A model file may give one wall t for both;
    from_params turns it into tf = tw = t."""
    _positive('RHS', d=d, b=b, tf=tf, tw=tw)
    if 2 * tf >= d or 2 * tw >= b:
        raise ValueError(f'RHS: walls tf={tf}, tw={tw} leave no hole in {b} x {d}')
    return _centred('RHS', _rect_loop(b, d), [_rect_loop(b - 2 * tw, d - 2 * tf)])


def shs(b: float, t: float) -> Outline:
    """Square hollow section: RHS with d = b."""
    o = rhs(b, b, t, t)
    return Outline('SHS', o.exterior, o.holes)


def chs(D: float, t: float, n_seg: int = 48) -> Outline:
    """Circular hollow section (pipe), outside diameter D, wall t."""
    _positive('CHS', D=D, t=t)
    if 2 * t >= D:
        raise ValueError(f'CHS: wall t={t} leaves no bore in D={D}')
    if n_seg < 8:
        raise ValueError('CHS: n_seg must be >= 8')
    ro, ri = D / 2, D / 2 - t
    ang = [2 * math.pi * k / n_seg for k in range(n_seg)]
    outer = [(ro * math.cos(a), ro * math.sin(a)) for a in ang]
    inner = [(ri * math.cos(a), ri * math.sin(a)) for a in ang]
    return _centred('CHS', outer, [inner])


def i_section(d: float, b: float, tf: float, tw: float) -> Outline:
    """Doubly symmetric I / H: depth d, flange width b, flange tf, web tw."""
    _positive('I', d=d, b=b, tf=tf, tw=tw)
    if 2 * tf >= d or tw >= b:
        raise ValueError('I: flanges or web do not fit the overall size')
    y, z, w = b / 2, d / 2, tw / 2
    ext = [(-y, -z), (y, -z), (y, -z + tf), (w, -z + tf), (w, z - tf),
           (y, z - tf), (y, z), (-y, z), (-y, z - tf), (-w, z - tf),
           (-w, -z + tf), (-y, -z + tf)]
    return _centred('I', ext)


def channel(d: float, b: float, tf: float, tw: float) -> Outline:
    """Channel: depth d, flange width b (flanges point +y), flange tf,
    web tw on the -y side."""
    _positive('C', d=d, b=b, tf=tf, tw=tw)
    if 2 * tf >= d or tw >= b:
        raise ValueError('C: flanges or web do not fit the overall size')
    z = d / 2
    ext = [(0, -z), (b, -z), (b, -z + tf), (tw, -z + tf), (tw, z - tf),
           (b, z - tf), (b, z), (0, z)]
    return _centred('C', ext)


def angle(d: float, b: float, t: float) -> Outline:
    """Angle: leg d along z, leg b along y, thickness t, heel at (-y, -z)."""
    _positive('L', d=d, b=b, t=t)
    if t >= min(b, d):
        raise ValueError('L: thickness does not fit the legs')
    ext = [(0, 0), (b, 0), (b, t), (t, t), (t, d), (0, d)]
    return _centred('L', ext)


def tee(d: float, b: float, tf: float, tw: float) -> Outline:
    """Tee: flange b x tf on top, web tw below it, overall depth d. A strip
    of plate with a skirt or stiffener welded under it."""
    _positive('T', d=d, b=b, tf=tf, tw=tw)
    if tf >= d or tw > b:
        raise ValueError('T: flange or web does not fit the overall size')
    y, w, z = b / 2, tw / 2, d - tf
    ext = [(-w, 0), (w, 0), (w, z), (y, z), (y, d), (-y, d), (-y, z), (-w, z)]
    return _centred('T', ext)


def plate_edge(d: float, b: float, tf: float, tw: float) -> Outline:
    """Edge strip of a plate, b x tf, with a skirt tw under its -y edge,
    overall depth d."""
    _positive('LP', d=d, b=b, tf=tf, tw=tw)
    if tf >= d or tw >= b:
        raise ValueError('LP: flange or web does not fit the overall size')
    z = d - tf
    ext = [(0, 0), (tw, 0), (tw, z), (b, z), (b, d), (0, d)]
    return _centred('LP', ext)


def flanged_tee(d: float, b: float, tf: float, tw: float, bf: float, tb: float) -> Outline:
    """Strip of plate b x tf on top, web tw, lower flange bf x tb, overall
    depth d. A strip of plate with a T-bar stiffener welded under it."""
    _positive('TI', d=d, b=b, tf=tf, tw=tw, bf=bf, tb=tb)
    if tf + tb >= d or tw > b or tw > bf:
        raise ValueError('TI: flanges or web do not fit the overall size')
    y, w, f, z = b / 2, tw / 2, bf / 2, d - tf
    ext = [(-f, 0), (f, 0), (f, tb), (w, tb), (w, z), (y, z), (y, d), (-y, d),
           (-y, z), (-w, z), (-w, tb), (-f, tb)]
    return _centred('TI', ext)


def plate_strip(b: float, t: float) -> Outline:
    """Strip of a plate, b wide and t thick, one of a two-way grid."""
    _positive('PL', b=b, t=t)
    y, z = b / 2, t / 2
    return _centred('PL', [(-y, -z), (y, -z), (y, z), (-y, z)])


def flat_bar(d: float, b: float) -> Outline:
    """Solid rectangle, d deep and b thick: a flat bar or a thick plate on edge."""
    _positive('FB', d=d, b=b)
    y, z = b / 2, d / 2
    return _centred('FB', [(-y, -z), (y, -z), (y, z), (-y, z)])


# Shape keys as they appear in a model file (spec 4.5), to builder and the
# parameter names it takes. One table so the reader and the tests cannot
# drift from the functions.
LIBRARY = {
    'RHS': (rhs,       ('d', 'b', 'tf', 'tw')),
    'SHS': (shs,       ('b', 't')),
    'CHS': (chs,       ('D', 't')),
    'I':   (i_section, ('d', 'b', 'tf', 'tw')),
    'C':   (channel,   ('d', 'b', 'tf', 'tw')),
    'L':   (angle,     ('d', 'b', 't')),
    'T':   (tee,       ('d', 'b', 'tf', 'tw')),
    'LP':  (plate_edge, ('d', 'b', 'tf', 'tw')),
    'PL':  (plate_strip, ('b', 't')),
    'FB':  (flat_bar,  ('d', 'b')),
    'TI':  (flanged_tee, ('d', 'b', 'tf', 'tw', 'bf', 'tb')),
}


def from_params(shape: str, params: dict) -> Outline:
    """Build an outline from a shape key and a dict of metre dimensions.
    Unknown or missing parameters are errors, not defaults."""
    if shape not in LIBRARY:
        raise ValueError(f'unknown section shape {shape!r}; '
                         f'known: {", ".join(LIBRARY)}')
    fn, names = LIBRARY[shape]
    if shape == 'RHS' and 't' in params:
        # One wall for both plates, as RHS files have always been written.
        if 'tf' in params or 'tw' in params:
            raise ValueError('RHS: give t, or tf and tw, not both')
        params = {**{k: v for k, v in params.items() if k != 't'},
                  'tf': params['t'], 'tw': params['t']}
    extra = set(params) - set(names)
    missing = set(names) - set(params)
    if extra or missing:
        raise ValueError(f'{shape}: expected {names}, '
                         f'missing {sorted(missing)}, unknown {sorted(extra)}')
    return fn(**{k: params[k] for k in names})

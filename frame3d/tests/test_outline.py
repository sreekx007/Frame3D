"""Section outlines (frame3d/section/outline.py) -- area, centroid, winding.

Every expected value is a closed form worked by hand in the comment beside
it, so a failure says which number moved rather than only that one did.
"""

from __future__ import annotations

import math

import pytest

from frame3d.section import outline as so


def _centroid_is_origin(o, tol=1e-12):
    cy, cz = o.centroid
    assert abs(cy) < tol and abs(cz) < tol


def test_rhs_600x300x20():
    # The section of the first viewer example (examples/rect_frame_8x4).
    # A = 0.6*0.3 - 0.56*0.26 = 0.18 - 0.1456 = 0.0344 m^2
    o = so.from_params('RHS', {'d': 0.600, 'b': 0.300, 't': 0.020})
    assert o.area == pytest.approx(0.0344, rel=1e-12)
    _centroid_is_origin(o)
    # Depth along z, width along y (module docstring).
    assert o.bounds() == pytest.approx((-0.15, 0.15, -0.30, 0.30))
    assert len(o.holes) == 1
    # One wall t is the same section as tf = tw = t.
    assert so.rhs(0.6, 0.3, 0.02, 0.02).area == pytest.approx(o.area)


def test_rhs_unequal_flange_and_web():
    # Flanges 25, webs 16: hole (0.3 - 2*0.016) x (0.6 - 2*0.025) = 0.268 x 0.55
    # A = 0.18 - 0.1474 = 0.0326 m^2
    o = so.from_params('RHS', {'d': 0.6, 'b': 0.3, 'tf': 0.025, 'tw': 0.016})
    assert o.area == pytest.approx(0.0326, rel=1e-12)
    assert so._signed_area(o.holes[0]) == pytest.approx(-0.268 * 0.55)
    with pytest.raises(ValueError, match='not both'):
        so.from_params('RHS', {'d': 0.6, 'b': 0.3, 't': 0.02, 'tf': 0.02})


def test_shs_is_rhs_with_equal_sides():
    s, r = so.shs(0.2, 0.01), so.rhs(0.2, 0.2, 0.01, 0.01)
    assert s.shape == 'SHS'
    assert s.area == pytest.approx(r.area)
    assert s.area == pytest.approx(0.2**2 - 0.18**2)


def test_i_section():
    # A = 2*b*tf + (d - 2tf)*tw = 2*0.1778*0.0109 + 0.3808*0.0078
    d, b, tf, tw = 0.4026, 0.1778, 0.0109, 0.0078
    o = so.i_section(d, b, tf, tw)
    assert o.area == pytest.approx(2 * b * tf + (d - 2 * tf) * tw, rel=1e-12)
    _centroid_is_origin(o)
    assert o.holes == ()


def test_channel_centroid_offset():
    # Before centring, web on y in [0, tw], flanges to y = b. Centroid y:
    #   cy = [2*b*tf*(b/2) + (d-2tf)*tw*(tw/2)] / A
    # After centring the web's outer face sits at y = -cy.
    d, b, tf, tw = 0.300, 0.100, 0.0115, 0.009
    A = 2 * b * tf + (d - 2 * tf) * tw
    cy = (2 * b * tf * b / 2 + (d - 2 * tf) * tw * tw / 2) / A
    o = so.channel(d, b, tf, tw)
    assert o.area == pytest.approx(A, rel=1e-12)
    _centroid_is_origin(o)
    ymin, ymax, zmin, zmax = o.bounds()
    assert ymin == pytest.approx(-cy, rel=1e-12)
    assert ymax == pytest.approx(b - cy, rel=1e-12)
    assert (zmin, zmax) == pytest.approx((-d / 2, d / 2))


def test_angle_centroid():
    # L 150 x 90 x 10, leg d along z. As two rectangles:
    #   A = b*t + (d - t)*t
    #   cy = [b*t*b/2 + (d-t)*t*t/2] / A
    #   cz = [b*t*t/2 + (d-t)*t*(t + (d-t)/2)] / A
    d, b, t = 0.150, 0.090, 0.010
    A = b * t + (d - t) * t
    cy = (b * t * b / 2 + (d - t) * t * t / 2) / A
    cz = (b * t * t / 2 + (d - t) * t * (t + (d - t) / 2)) / A
    o = so.angle(d, b, t)
    assert o.area == pytest.approx(A, rel=1e-12)
    _centroid_is_origin(o)
    ymin, _, zmin, _ = o.bounds()
    assert (ymin, zmin) == pytest.approx((-cy, -cz), rel=1e-12)


def test_chs_area_converges_to_annulus():
    # A polygon inscribed in a circle under-estimates the area by the factor
    # sin(2pi/n) / (2pi/n). Same factor for both rings, so it carries over.
    D, t, n = 0.3239, 0.0125, 48
    o = so.chs(D, t, n)
    exact = math.pi / 4 * (D**2 - (D - 2 * t)**2)
    k = math.sin(2 * math.pi / n) / (2 * math.pi / n)
    assert o.area == pytest.approx(exact * k, rel=1e-12)
    _centroid_is_origin(o)


@pytest.mark.parametrize('shape, params', [
    ('RHS', {'d': 0.6, 'b': 0.3, 't': 0.02}),
    ('SHS', {'b': 0.2, 't': 0.01}),
    ('CHS', {'D': 0.3239, 't': 0.0125}),
    ('I',   {'d': 0.4026, 'b': 0.1778, 'tf': 0.0109, 'tw': 0.0078}),
    ('C',   {'d': 0.3, 'b': 0.1, 'tf': 0.0115, 'tw': 0.009}),
    ('L',   {'d': 0.15, 'b': 0.09, 't': 0.01}),
])
def test_winding_contract(shape, params):
    # Exterior CCW, holes CW -- the viewer's outward normals depend on it.
    o = so.from_params(shape, params)
    assert so._signed_area(o.exterior) > 0
    assert all(so._signed_area(h) < 0 for h in o.holes)
    assert o.area > 0


@pytest.mark.parametrize('shape, params, msg', [
    ('RHS', {'d': 0.6, 'b': 0.3, 't': 0.2}, 'leave no hole'),
    ('RHS', {'d': 0.6, 'b': 0.3}, 'missing'),
    ('RHS', {'d': 0.6, 'b': 0.3, 't': 0.02, 'r_out': 0.03}, 'unknown'),
    ('RHS', {'d': -0.6, 'b': 0.3, 't': 0.02}, 'positive'),
    ('HEX', {}, 'unknown section shape'),
])
def test_bad_parameters_are_errors(shape, params, msg):
    with pytest.raises(ValueError, match=msg):
        so.from_params(shape, params)

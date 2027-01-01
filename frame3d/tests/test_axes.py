"""Member local axes (frame3d/model/axes.py) -- the cases of spec 4.2."""

from __future__ import annotations

import math

import numpy as np
import pytest

from frame3d.model.axes import local_axes

X, Y, Z = np.eye(3)


def _orthonormal_right_handed(lam):
    assert lam @ lam.T == pytest.approx(np.eye(3), abs=1e-14)
    assert np.cross(lam[0], lam[1]) == pytest.approx(lam[2], abs=1e-14)


def test_horizontal_along_x():
    # Spec 4.2 check: x = X, default v = Z -> y = Z x X = +Y, z = +Z.
    lam = local_axes([0, 0, 0], [8, 0, 0])
    assert lam == pytest.approx(np.vstack([X, Y, Z]))


def test_horizontal_along_y():
    # x = Y; y = Z x Y = -X; z = Y x (-X) = +Z. Depth still vertical.
    lam = local_axes([8, 0, 0], [8, 4, 0])
    assert lam == pytest.approx(np.vstack([Y, -X, Z]))


def test_vertical_uses_global_x_reference():
    # x = Z; v = X; y = X x Z = -Y; z = Z x (-Y) = +X.
    lam = local_axes([0, 0, 0], [0, 0, 4])
    assert lam == pytest.approx(np.vstack([Z, -Y, X]))
    lam = local_axes([0, 0, 4], [0, 0, 0])
    _orthonormal_right_handed(lam)
    assert lam[0] == pytest.approx(-Z)


def test_roll_90_turns_depth_horizontal():
    # Roll +90 about x = X: y <- z = +Z, z <- -y = -Y.
    lam = local_axes([0, 0, 0], [8, 0, 0], roll=math.pi / 2)
    assert lam == pytest.approx(np.vstack([X, Z, -Y]), abs=1e-15)


def test_inclined_member_is_orthonormal_and_z_points_up():
    lam = local_axes([0, 0, 0], [3, 4, 5])
    _orthonormal_right_handed(lam)
    assert lam[2][2] > 0          # local z leans up for a default reference


def test_explicit_reference():
    lam = local_axes([0, 0, 0], [8, 0, 0], ref=[0, 1, 0])
    # v = Y in the x-z plane -> z along +Y, y = Y x X = -Z.
    assert lam == pytest.approx(np.vstack([X, -Z, Y]))


@pytest.mark.parametrize('xi, xj, ref, msg', [
    ([0, 0, 0], [0, 0, 0], None, 'zero-length'),
    ([0, 0, 0], [5, 0, 0], [2, 0, 0], 'parallel'),
    ([0, 0, 0], [5, 0, 0], [0, 0, 0], 'zero length'),
])
def test_errors(xi, xj, ref, msg):
    with pytest.raises(ValueError, match=msg):
        local_axes(xi, xj, ref)

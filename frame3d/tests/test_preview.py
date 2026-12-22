"""Geometry-preview bundle (frame3d/viz/preview.py)."""

from __future__ import annotations

import copy
from pathlib import Path

import pytest
import yaml

from frame3d.viz.preview import build

REPO = Path(__file__).resolve().parents[2]
RECT = yaml.safe_load((REPO / 'examples' / 'rect_frame_8x4.yaml').read_text())


def test_rect_frame_bundle():
    b = build(RECT)
    assert b['frame3d_bundle'] == 1 and b['kind'] == 'geometry-preview'
    assert b['nodes']['ids'] == ['N1', 'N2', 'N3', 'N4']
    assert [m['length'] for m in b['members']] == pytest.approx([8, 4, 8, 4])
    # Every member horizontal -> local z is global +Z: depth stands up.
    for m in b['members']:
        assert m['frame'][2] == pytest.approx([0, 0, 1])
    s = b['sections'][0]
    assert s['shape'] == 'RHS' and s['area'] == pytest.approx(0.0344)
    assert len(s['loops']) == 2


def test_committed_example_bundle_is_current():
    """viewer/examples/rect_frame_8x4.json is generated; it must match what
    the generator produces now, or the viewer is showing a stale model."""
    import json
    on_disk = json.loads(
        (REPO / 'viewer' / 'examples' / 'rect_frame_8x4.json').read_text())
    assert on_disk == json.loads(json.dumps(build(RECT)))


@pytest.mark.parametrize('mutate, msg', [
    (lambda m: m['members']['M1'].update(rol_deg=90), 'unknown key'),
    (lambda m: m['members']['M1'].update(j='N9'), 'not defined'),
    (lambda m: m['members']['M1'].update(section='X'), 'not defined'),
    (lambda m: m.update(units='mm'), 'must be SI'),
    (lambda m: m.update(supports={'N1': {'fix': ['ux', 'uq']}}), 'unknown DOF'),
])
def test_rejections(mutate, msg):
    m = copy.deepcopy(RECT)
    mutate(m)
    with pytest.raises(ValueError, match=msg):
        build(m)


def test_support_kinds():
    m = copy.deepcopy(RECT)
    m['supports'] = {
        'N1': {'fix': ['ux', 'uy', 'uz', 'rx', 'ry', 'rz']},
        'N2': {'fix': ['ux', 'uy', 'uz']},
        'N3': {'fix': ['uz']},
        'N4': {'fix': ['uy', 'uz']},
    }
    kinds = [s['kind'] for s in build(m)['supports']]
    assert kinds == ['fixed', 'pinned', 'roller', 'partial']

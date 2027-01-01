"""The web editor and the Python side agree (spec 8.6, V14 in miniature).

The editor (viewer/src/model.js) writes a YAML model file AND builds the
viewer bundle itself in the browser. Both must be right:

  * the YAML it writes must be a model file the Python side accepts, and
  * the bundle it builds must equal the bundle Python builds from that YAML,

or the editor would show one structure and save another. Each case runs
the JavaScript under Node, reads its YAML with PyYAML, builds the bundle
with frame3d.viz.preview, and compares the two to round-off.

Skipped, not failed, when Node is not installed: the Node test suite in
tools/run_checks.sh fails loudly in that case anyway.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml

from frame3d.viz.preview import build

REPO = Path(__file__).resolve().parents[2]
MODEL_JS = (REPO / 'viewer' / 'src' / 'model.js').as_uri()

pytestmark = pytest.mark.skipif(shutil.which('node') is None,
                                reason='node not installed')

CASES = {
    'rectangle': {'x': '2@4', 'y': '4', 'z': '0'},
    'portal':    {'x': '6, 8', 'h': '4.5'},
    'space':     {'x': '2@6', 'y': '5', 'h': '4, 3.5'},
    # PLET base frame with every profile type in play, and its members
    # split afterwards (see test_plet_split_parity) -- entity labels must
    # survive the trip through YAML into the Python bundle.
    'plet':      {'L': '9', 'W': '4.5', 'yx': '4.5',
                  'secBhb': {'shape': 'I', 'd': 610, 'b': 230, 'tf': 20,
                             'tw': 12},
                  'secSide': {'shape': 'RHS', 'd': 500, 'b': 300, 't': 16}},
}


def _run_js(template: str, params: dict, section: dict | None) -> dict:
    code = f"""
      import * as M from {json.dumps(MODEL_JS)};
      const sec = {json.dumps(section)} ?? M.DEFAULT_SECTION;
      const m = M.TEMPLATES[{json.dumps(template)}].build({json.dumps(params)}, sec);
      process.stdout.write(JSON.stringify({{ yaml: M.toYAML(m), bundle: M.toBundle(m) }}));
    """
    r = subprocess.run(['node', '--input-type=module', '-e', code],
                       capture_output=True, text=True, check=True)
    return json.loads(r.stdout)


def _near(a, e, path='bundle'):
    if isinstance(e, dict):
        assert set(a) == set(e), f'{path}: keys {sorted(a)} vs {sorted(e)}'
        for k in e:
            _near(a[k], e[k], f'{path}.{k}')
    elif isinstance(e, (list, tuple)):
        assert len(a) == len(e), f'{path}: length {len(a)} vs {len(e)}'
        for k, (x, y) in enumerate(zip(a, e)):
            _near(x, y, f'{path}[{k}]')
    elif isinstance(e, float) or isinstance(a, float):
        assert a == pytest.approx(e, abs=1e-12), path
    else:
        assert a == e, path


@pytest.mark.parametrize('template', CASES)
def test_js_bundle_equals_python_bundle_from_js_yaml(template):
    out = _run_js(template, CASES[template], None)
    model = yaml.safe_load(out['yaml'])
    _near(out['bundle'], json.loads(json.dumps(build(model))))


@pytest.mark.parametrize('section', [
    {'id': 'CHS323', 'shape': 'CHS', 'D': 0.3239, 't': 0.0125},
    {'id': 'UB406', 'shape': 'I', 'd': 0.4026, 'b': 0.1778, 'tf': 0.0109,
     'tw': 0.0078},
    {'id': 'L150x90', 'shape': 'L', 'd': 0.15, 'b': 0.09, 't': 0.01},
    {'id': 'C300', 'shape': 'C', 'd': 0.3, 'b': 0.1, 'tf': 0.0115,
     'tw': 0.009},
])
def test_every_section_shape_agrees(section):
    # Vertical columns too (portal), which exercise the vertical-member
    # branch of the local-axis rule in both languages.
    out = _run_js('portal', {'x': '6', 'h': '4'}, section)
    model = yaml.safe_load(out['yaml'])
    assert list(model['sections']) == [section['id']]
    _near(out['bundle'], json.loads(json.dumps(build(model))))


def test_plet_split_parity():
    # Split and reassign in JavaScript, then compare as above.
    code = f"""
      import * as M from {json.dumps(MODEL_JS)};
      let m = M.TEMPLATES.plet.build({{}});
      m = M.splitEqual(m, 'SB4', 3).model;
      m = M.splitMember(m, 'EB1', 1.25).model;
      m = M.withSection(m, M.sectionFromMM('CHS', {{ D: 406, t: 12 }}));
      m = M.assignSection(m, ['SB13'], 'CHS406x12');
      m = M.moveNode(m, 'N6', [4.2, -2, 0], {{ freeEndsFollow: true }}).model;
      process.stdout.write(JSON.stringify({{ yaml: M.toYAML(m), bundle: M.toBundle(m) }}));
    """
    r = subprocess.run(['node', '--input-type=module', '-e', code],
                       capture_output=True, text=True, check=True)
    out = json.loads(r.stdout)
    model = yaml.safe_load(out['yaml'])
    assert model['members']['SB13']['section'] == 'CHS406x12'
    assert model['members']['PSC4']['entity'] == 'SlideConnector'
    assert model['members']['YH1']['entity'] == 'YokeHinge'
    _near(out['bundle'], json.loads(json.dumps(build(model))))

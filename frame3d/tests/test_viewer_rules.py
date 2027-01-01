"""The web viewer's module rule is live (spec 8.3; tools/check_viewer.py).

The viewer is JavaScript and outside the Python package, but its rule is
checked by a Python tool, so it is tested here alongside the Python linter:
passes clean, FAILS on each planted violation kind, and passes legal
imports. Same reasoning as test_skeleton.py -- a checker never seen failing
cannot be told apart from one that does nothing.
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
SRC = REPO / 'viewer' / 'src'
CHECK = REPO / 'tools' / 'check_viewer.py'


def _run():
    return subprocess.run([sys.executable, str(CHECK)],
                          capture_output=True, text=True)


def _with_line(module: str, line: str):
    """Append `line` to viewer/src/<module>.js, run the checker, restore."""
    path = SRC / f'{module}.js'
    original = path.read_text()
    path.write_text(original + '\n' + line + '\n')
    try:
        return _run()
    finally:
        path.write_text(original)


def test_viewer_checker_passes_clean():
    r = _run()
    assert r.returncode == 0, r.stdout + r.stderr


@pytest.mark.parametrize('module, line, expect', [
    ('geom',   "import * as THREE from 'three';",          'must stay pure'),
    ('field',  "import { OrbitControls } from 'three/addons/controls/OrbitControls.js';",
     'must stay pure'),
    ('bundle', "const T = await import('three');",          'must stay pure'),
    ('geom',   "import { createScene } from './scene.js';", 'is an OUTER module'),
    ('model',  "import * as THREE from 'three';",          'must stay pure'),
    ('ui',     "import { createEditor } from './editor.js';", 'is an OUTER module'),
    ('scene',  "export { x } from './ui.js';",              'is an OUTER module'),
])
def test_viewer_checker_catches_violation(module, line, expect):
    r = _with_line(module, line)
    assert r.returncode == 1, r.stdout + r.stderr
    assert expect in r.stdout


@pytest.mark.parametrize('module, line', [
    ('scene', "import { OrbitControls } from 'three/addons/controls/OrbitControls.js';"),
    ('field', "import { BUNDLE_VERSION } from './bundle.js';"),
    ('ui',    "import { createScene } from './scene.js';"),
    ('editor', "import * as M from './model.js';"),
    ('model', "import { localAxes } from './axes.js';"),
    ('geom',  "// import * as THREE from 'three';   (a comment, not an import)"),
])
def test_viewer_checker_allows_legal_import(module, line):
    r = _with_line(module, line)
    assert r.returncode == 0, r.stdout + r.stderr

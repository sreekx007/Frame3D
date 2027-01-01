#!/usr/bin/env python3
"""check_viewer.py -- enforce the web viewer's module rule (spec 8.3).

    outline -> props -> axes -> bundle -> geom -> field -> solve -> model
            -> scene -> ui -> editor -> loads

  1. order: a module may import only itself or modules to its left;
  2. purity: outline, props, axes, bundle, geom, field, solve and model
     may not import
     three.js at all, so they run under `node --test` and can be compared
     with Python (V14; frame3d/tests/test_editor_parity.py).

The JavaScript counterpart of tools/check_layers.py, and static in the same
way: it reads import statements with a regular expression and never runs
the code. `main.js` is the entry point and may import anything.

Exit code 0 = clean, 1 = violations (listed), 2 = viewer/src not found.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SRC = REPO / 'viewer' / 'src'

ORDER = ('outline', 'props', 'axes', 'bundle', 'geom', 'field', 'solve',
         'model', 'scene', 'ui', 'editor', 'loads')
INDEX = {m: i for i, m in enumerate(ORDER)}
PURE = {'outline', 'props', 'axes', 'bundle', 'geom', 'field', 'solve', 'model'}

# `import x from '...'`, `import '...'`, `export ... from '...'`, and
# dynamic `import('...')`. Comments are stripped first so a commented-out
# import is not reported.
IMPORT_RE = re.compile(
    r"""(?:\bimport\s*(?:[\w*{}\s,]+\s*from\s*)?|\bexport\s+[\w*{}\s,]+\s*from\s*|\bimport\s*\(\s*)['"]([^'"]+)['"]""")
COMMENT_RE = re.compile(r'//[^\n]*|/\*.*?\*/', re.S)


def imports_of(path: Path):
    text = COMMENT_RE.sub('', path.read_text())
    for m in IMPORT_RE.finditer(text):
        line = text.count('\n', 0, m.start()) + 1
        yield m.group(1), line


def main() -> int:
    if not SRC.is_dir():
        print(f'check_viewer: {SRC} not found', file=sys.stderr)
        return 2
    violations, checked = [], 0
    for path in sorted(SRC.glob('*.js')):
        mod = path.stem
        if mod not in INDEX:
            continue                                  # main.js
        checked += 1
        where = path.relative_to(REPO)
        for spec, line in imports_of(path):
            if spec == 'three' or spec.startswith('three/'):
                if mod in PURE:
                    violations.append(
                        f'{where}:{line}: {mod!r} imports {spec!r} -- '
                        f'{mod!r} must stay pure (no three.js)')
                continue
            if spec.startswith('.'):
                target = Path(spec).stem
                if target in INDEX and INDEX[target] > INDEX[mod]:
                    violations.append(
                        f'{where}:{line}: {mod!r} imports {spec!r} -- '
                        f'{target!r} is an OUTER module')
    if violations:
        print(f'VIEWER VIOLATIONS ({len(violations)}):\n')
        for v in violations:
            print('  ' + v)
        print('\nSee docs/FRAME3D_SPEC.md section 8.3.')
        return 1
    print(f'check_viewer: OK -- {checked} modules, no violations')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())

#!/usr/bin/env python3
"""check_layers.py -- enforce frame3d's two import rules.

    1. layer order: a module in layer n may import from layer m only
       where m <= n
    2. third-party confinement: each package in THIRD_PARTY_MIN_LAYER may
       be imported only at or above its named layer

Both are declared in `frame3d/_layers.py`. Layer membership is not visible
in a path, so nothing about a wrong import LOOKS wrong; this script turns
the declaration into a test that fails, rather than a convention a reviewer
has to hold in mind. (Ported from the slay rebuild's linter, where the same
argument was made and paid off.)

It reads imports statically with `ast` -- it never imports the modules it
checks, so a module whose third-party dependency is not installed (pyvista
on a headless box, say) still gets linted.

Imports it cannot place -- stdlib, numpy, pytest -- are ignored rather than
guessed at. A guess would either wave through a real violation or block a
legitimate import, and both are worse than declaring the package in
THIRD_PARTY_MIN_LAYER when it genuinely needs confining.

The registry is loaded by file path rather than by `import frame3d`, so the
linter never executes package code.

Exit code 0 = clean, 1 = violations found (listed), 2 = the tree could not
be read at all.
"""

from __future__ import annotations

import ast
import importlib.util
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
PKG = REPO / 'frame3d'


def load_registry():
    spec = importlib.util.spec_from_file_location(
        '_check_layers_registry', PKG / '_layers.py')
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def module_name_of(path: Path) -> str:
    """Dotted name for a file inside the package, e.g. frame3d.post.stress."""
    rel = path.relative_to(REPO).with_suffix('')
    parts = list(rel.parts)
    if parts[-1] == '__init__':
        parts.pop()
    return '.'.join(parts)


def resolve_relative(importer: str, node: ast.ImportFrom) -> str | None:
    """Absolute module name for a relative import, or None if it escapes.

    `from . import x` inside frame3d.post.stress resolves against
    frame3d.post; `from ..solve import y` against frame3d. Level counting
    matches Python's own: level 1 is the containing package.
    """
    parts = importer.split('.')[:-1] if importer.count('.') else [importer]
    base = parts[:len(parts) - (node.level - 1)] if node.level > 1 else parts
    if not base:
        return None
    return '.'.join(base + ([node.module] if node.module else []))


def imports_of(path: Path, importer: str):
    """(imported_module_name, lineno) for every import in the file."""
    tree = ast.parse(path.read_text(), filename=str(path))
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                yield alias.name, node.lineno
        elif isinstance(node, ast.ImportFrom):
            name = (resolve_relative(importer, node) if node.level
                    else node.module)
            if name:
                yield name, node.lineno


def main() -> int:
    if not PKG.is_dir():
        print(f'check_layers: package not found at {PKG}', file=sys.stderr)
        return 2

    reg = load_registry()
    layer_index = reg.LAYER_INDEX
    min_layer = reg.THIRD_PARTY_MIN_LAYER

    violations = []
    checked = 0

    for path in sorted(PKG.rglob('*.py')):
        rel_parts = path.relative_to(PKG).parts
        layer = rel_parts[0] if rel_parts[0] in layer_index else None
        if layer is None:
            continue                      # __init__.py, _layers.py, tests/
        checked += 1
        importer = module_name_of(path)
        here = layer_index[layer]
        where = path.relative_to(REPO)

        for name, lineno in imports_of(path, importer):
            root = name.split('.')[0]

            if root in min_layer and here < layer_index[min_layer[root]]:
                violations.append(
                    f'{where}:{lineno}: {layer!r} imports {name!r} '
                    f'-- {root!r} is confined to {min_layer[root]!r} '
                    f'and above')
                continue

            target = reg.layer_of_module(name)
            if target is None:
                continue                  # stdlib / unrestricted third-party
            if layer_index[target] > here:
                violations.append(
                    f'{where}:{lineno}: '
                    f'{layer!r} imports {name!r} from {target!r} '
                    f'-- {target!r} is an OUTER layer')

    if violations:
        print(f'LAYER VIOLATIONS in frame3d ({len(violations)}):\n')
        for v in violations:
            print('  ' + v)
        print('\nA module may import only from its own layer or an inner one.')
        print('If the import is genuinely needed, the design is wrong, not '
              'the rule -- see docs/FRAME3D_SPEC.md section 3.')
        return 1

    print(f'check_layers: frame3d OK -- {checked} modules, no violations')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())

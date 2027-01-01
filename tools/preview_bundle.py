#!/usr/bin/env python3
"""preview_bundle.py -- model YAML -> geometry-preview viewer bundle.

    python3 tools/preview_bundle.py examples/rect_frame_8x4.yaml
    python3 tools/preview_bundle.py MODEL.yaml -o viewer/examples/NAME.json

Default output: viewer/examples/<model stem>.json, and the entry is added to
(or refreshed in) viewer/examples/index.json, which is the list the viewer's
example picker shows.

A tool, not the `entry` layer: the real YAML reader is F3. This exists so
the viewer can be tested on real models now (viewer slice 1).

REMINDER: anything in viewer/examples/ is published on GitHub Pages and is
PUBLIC (spec D14). Private models go to the artifact route only.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import yaml

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO))

from frame3d.viz.preview import build, write  # noqa: E402

EXAMPLES = REPO / 'viewer' / 'examples'


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('model')
    ap.add_argument('-o', '--out')
    a = ap.parse_args()

    src = Path(a.model)
    model = yaml.safe_load(src.read_text())
    out = Path(a.out) if a.out else EXAMPLES / f'{src.stem}.json'
    size = write(model, out)
    b = build(model)
    print(f'{out.relative_to(REPO) if out.is_relative_to(REPO) else out}: '
          f'{len(b["nodes"]["ids"])} nodes, {len(b["members"])} members, '
          f'{len(b["sections"])} sections, {size} bytes')

    if out.parent.resolve() == EXAMPLES.resolve():
        idx_path = EXAMPLES / 'index.json'
        idx = json.loads(idx_path.read_text()) if idx_path.exists() else []
        idx = [e for e in idx if e['file'] != out.name]
        idx.append({'file': out.name, 'title': b['model']['title']})
        idx.sort(key=lambda e: e['file'])
        idx_path.write_text(json.dumps(idx, indent=1) + '\n')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())

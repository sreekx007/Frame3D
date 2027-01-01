"""viz/preview.py -- geometry-preview viewer bundle (viewer slice 1).

Builds the bundle the web viewer reads, from a model description, BEFORE any
analysis exists: nodes, members with their local frames, section outlines
and supports. No results. It lets the viewer be tested on real geometry
while F1-F6 are built (decision 22 Dec 2026).

    build(model: dict) -> dict      # JSON-ready
    write(model: dict, path)        # writes it, returns the size in bytes

FORMAT. `frame3d_bundle: 1, kind: "geometry-preview"`. The full format of
spec 8.5 (JSON header + binary blob, unit stress fields, station results)
arrives with F7. The preview keeps the arrays inline as plain JSON lists: a
preview model is small, and a header the viewer can read by eye is worth
more at this stage than the bytes a blob would save. The viewer checks
`kind`, so a preview bundle can never be mistaken for a results bundle.

INPUT is the subset of the spec 4.5 model file that geometry needs:
`title`, `sections`, `nodes`, `members`, `supports`. Sections are in metres.
Keys this preview does not use but the full file allows (`materials`,
`load_cases`, ...) are accepted and ignored -- they are not misspellings.
Unknown keys INSIDE a member, section or support are errors: a misspelt
`rol_deg` must not silently draw an unrolled member.
"""

from __future__ import annotations

import json
import math
from pathlib import Path

from frame3d.model.axes import local_axes
from frame3d.section.outline import from_params

BUNDLE_VERSION = 1
KIND = 'geometry-preview'

# `grid` is the web editor's grid (spec 8.6): kept in the file so a model
# reopens on its grid, ignored by everything else.
TOP_LEVEL = {'frame3d', 'units', 'title', 'grid', 'materials', 'sections',
             'nodes', 'members', 'supports', 'load_cases', 'combinations',
             'output'}
# `entity`: the SSKM entity class a member belongs to (Bulkhead,
# BulkheadPipe, YokeHinge, BaseFrame, ...; spec 8.6.1). A label for people
# and for grouping results; the analysis does not read it.
MEMBER_KEYS = {'i', 'j', 'section', 'material', 'ref', 'roll_deg',
               'release_i', 'release_j', 'offset_i', 'offset_j', 'entity'}
# `name`: the support condition's name ("Yoke hinge pin"); the analysis
# ignores it.
SUPPORT_KEYS = {'fix', 'spring', 'prescribed', 'name'}
DOFS = ('ux', 'uy', 'uz', 'rx', 'ry', 'rz')


def _check_keys(where: str, got, allowed) -> None:
    extra = set(got) - set(allowed)
    if extra:
        raise ValueError(f'{where}: unknown key(s) {sorted(extra)}')


def _support_kind(fix) -> str:
    """Symbol class for the viewer: fixed, pinned, roller or partial."""
    f = set(fix)
    bad = f - set(DOFS)
    if bad:
        raise ValueError(f'support: unknown DOF(s) {sorted(bad)}')
    if f == set(DOFS):
        return 'fixed'
    if f == {'ux', 'uy', 'uz'}:
        return 'pinned'
    if f == {'uz'}:
        return 'roller'
    return 'partial'


def build(model: dict) -> dict:
    _check_keys('model', model, TOP_LEVEL)
    units = model.get('units', 'SI')
    if units != 'SI':
        raise ValueError(f'units must be SI (spec 4.1), got {units!r}')

    # Sections -- one outline per definition, not per member (spec 5.4).
    sec_ids = list(model.get('sections', {}))
    sec_index = {s: k for k, s in enumerate(sec_ids)}
    sections = []
    for sid in sec_ids:
        spec = dict(model['sections'][sid])
        shape = spec.pop('shape', None)
        o = from_params(shape, spec)
        sections.append({
            'id': sid,
            'shape': o.shape,
            'params': spec,
            'area': o.area,
            'bounds': o.bounds(),
            'loops': [list(map(list, o.exterior))]
                     + [list(map(list, h)) for h in o.holes],
        })

    node_ids = list(model.get('nodes', {}))
    xyz = {n: [float(c) for c in model['nodes'][n]] for n in node_ids}
    for n, p in xyz.items():
        if len(p) != 3 or not all(math.isfinite(c) for c in p):
            raise ValueError(f'node {n}: need three finite coordinates')

    members = []
    for mid, m in model.get('members', {}).items():
        _check_keys(f'member {mid}', m, MEMBER_KEYS)
        for end in ('i', 'j'):
            if m.get(end) not in xyz:
                raise ValueError(f'member {mid}: node {m.get(end)!r} '
                                 f'is not defined')
        if m.get('section') not in sec_index:
            raise ValueError(f'member {mid}: section {m.get("section")!r} '
                             f'is not defined')
        lam = local_axes(xyz[m['i']], xyz[m['j']], m.get('ref'),
                         math.radians(m.get('roll_deg', 0.0)))
        L = math.dist(xyz[m['i']], xyz[m['j']])
        members.append({
            'id': mid,
            'i': m['i'],
            'j': m['j'],
            'section': sec_index[m['section']],
            'length': L,
            'frame': lam.tolist(),
            # Two stations are enough to draw a prismatic straight member.
            # Results bundles (F7) carry the analysis stations instead.
            'stations': [0.0, L],
            **({'entity': str(m['entity'])} if 'entity' in m else {}),
        })

    supports = []
    for nid, s in (model.get('supports') or {}).items():
        if nid not in xyz:
            raise ValueError(f'support at undefined node {nid!r}')
        _check_keys(f'support {nid}', s, SUPPORT_KEYS)
        fix = list(s.get('fix', []))
        supports.append({'node': nid, 'fix': fix,
                         'kind': _support_kind(fix),
                         **({'name': str(s['name'])} if s.get('name') else {})})

    return {
        'frame3d_bundle': BUNDLE_VERSION,
        'kind': KIND,
        'model': {'title': model.get('title', ''), 'units': 'SI'},
        'nodes': {'ids': node_ids, 'xyz': [xyz[n] for n in node_ids]},
        'members': members,
        'sections': sections,
        'supports': supports,
        # Analysis input, carried verbatim so the viewer's editor and its
        # browser solver (viewer/src/solve.js) get the whole model back.
        **({'materials': model['materials']} if model.get('materials') else {}),
        **({'load_cases': model['load_cases']} if model.get('load_cases') else {}),
    }


def write(model: dict, path) -> int:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(build(model), indent=1)
    path.write_text(text + '\n')
    return len(text) + 1

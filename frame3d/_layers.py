"""frame3d/_layers.py -- the layer registry that `tools/check_layers.py` reads.

Two rules, both enforced by the linter (spec docs/FRAME3D_SPEC.md section
3.2):

1. LAYER ORDER.

       a module in layer n may import from layer m only where m <= n

   Layer membership is declared here, not encoded in directory names, and
   the linter is what makes the declaration binding. Nothing at runtime
   reads this file. The pattern comes from the slay rebuild
   (sreekx007/Slay-Overbend-analysis-program.-Version-1.5, `rebuild/slay/
   _layers.py`), where boundaries that were "obvious" still eroded until a
   test stopped them.

2. THIRD-PARTY CONFINEMENT. Heavy optional libraries are confined to the
   layers that need them, so that everything up to and including `post` runs
   headless with numpy + scipy + sectionproperties only. A solver run on a
   server, in CI, or inside a batch study must never pull in VTK or Qt just
   because some module near the bottom imported a plotting helper.

To add a layer: insert it in LAYERS at the right depth. Order IS the rule;
the index is derived, never written down twice.
"""

from __future__ import annotations

LAYERS = (
    'data',       # units, materials, input schema -- plain values, no maths
    'section',    # section library; properties; section mesh for stress
    'model',      # nodes, members, local axes, releases, supports, loads
    'element',    # 12x12 Timoshenko frame element; transforms; FEFs
    'assemble',   # DOF numbering, sparse global K and F, BC partition
    'solve',      # linear static solve; load cases and combinations
    'post',       # end forces, station diagrams, section stress recovery
    'viz',        # 3D viewer, 2x2 orthographic viewer, report sheets
    'entry',      # CLI, results file IO
)

LAYER_INDEX = {name: i for i, name in enumerate(LAYERS)}

PACKAGE = 'frame3d'



# Rule 2 -- third-party top-level packages and the LOWEST layer allowed to
# import each. A package absent from this table is unrestricted (numpy,
# scipy, yaml, stdlib).
#
# sectionproperties sits at `section` because the section layer is the only
# place that builds a section mesh; `post` uses it again for stress
# recovery, which the "lowest layer" form permits.
THIRD_PARTY_MIN_LAYER = {
    'sectionproperties': 'section',
    'shapely':           'section',
    'matplotlib':        'viz',
    'pyvista':           'viz',
    'pyvistaqt':         'viz',
    'vtk':               'viz',
    'vtkmodules':        'viz',
    'qtpy':              'viz',
    'PyQt5':             'viz',
    'PyQt6':             'viz',
    'PySide6':           'viz',
    'trame':             'viz',
}


def layer_of_module(name: str) -> str | None:
    """Layer for a fully-qualified module name, or None if it is not ours.

    Only `frame3d.<layer>.<mod>` is ours. Anything else -- stdlib, numpy,
    a third-party package -- returns None and is left to rule 2.
    """
    parts = name.split('.')
    if parts[0] == PACKAGE and len(parts) > 1 and parts[1] in LAYER_INDEX:
        return parts[1]
    return None

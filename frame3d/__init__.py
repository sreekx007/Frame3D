"""frame3d -- linear elastic 3D frame analysis with beam elements.

Spec: docs/FRAME3D_SPEC.md. Task cards: section 9 of that spec.

Nine layers, inner to outer (registry: `frame3d/_layers.py`):

    data -> section -> model -> element -> assemble -> solve -> post
         -> viz -> entry

`tools/check_layers.py` enforces the layer order and confines heavy
third-party packages (VTK, Qt, matplotlib) to the layers that draw.

Status: F0 skeleton. No layer contains an implementation yet.
"""

__version__ = '0.0.0'

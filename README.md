# Frame3D

Linear elastic analysis of 3D frames with beam elements.

* Two-node Timoshenko frame element (Euler-Bernoulli as the Φ = 0 case)
* Sections analysed by 2D finite elements (sectionproperties): A, I, J, shear areas
* Web viewer (JavaScript, three.js) with members extruded to their true cross
  section; runs in a desktop or phone browser
* Stress contours over the section, on the 3D model and in a section panel
* Orthographic views (plan, front, side, isometric) and matplotlib report sheets

**Status:** F0, the skeleton. No analysis code yet.

| | |
|---|---|
| Specification | `docs/FRAME3D_SPEC.md` |
| Layer registry | `frame3d/_layers.py` |
| Web viewer | `viewer/` |
| Check gate | `tools/run_checks.sh` |

```
pip install -r requirements.txt
bash tools/run_checks.sh
```

"""viz -- layer 7. Everything the viewer and the report sheets are fed from.

OWNS (spec sections 8.3-8.5)
  * The viewer bundle writer: results + model + sections -> one JSON header
    and one binary blob that the web viewer in `viewer/` reads (D15).
    Refuses to write an artifact bundle over 16 MB.
  * The Python REFERENCE implementation of the viewer's extrusion and
    stress superposition. It is what V14 compares the JavaScript against,
    and what the report sheets use; the viewer is not trusted on its own.
  * Report sheets: matplotlib, plan / front / side on one sheet, PNG and
    PDF.

DOES NOT OWN
  * Any rendering on screen. The 3D and orthographic views are the web
    viewer, in JavaScript, outside the Python package (D3).
  * Any number that is not already in a `post` result, other than the
    D12 superposition the reference implementation repeats for V14.

THIRD-PARTY: matplotlib is first allowed here. No layer below may import
it (linter rule 2), so the solver stays headless.
WORKFLOW: permitted.
"""

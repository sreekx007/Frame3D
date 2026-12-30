# Validation record

Numbers found for the cases of the validation plan (FRAME3D_SPEC.md,
section 10). Each entry says where the check lives, so it can be rerun.

## Member loads, rigid offsets, plate-strip sections (30 Dec 2026)

`frame3d/tests/test_member_loads.py`, `viewer/tests/solve.test.mjs`.
E = 207 GPa, ν = 0.3.

| # | Case | Found | Reference | Difference |
|---|---|---|---|---|
| V4 | Fixed-fixed RHS 600x300x20, 6 m, 40 kN/m: end moment, 1 / 2 / 8 members | 120.000 kNm in all three | wL²/12 = 120 kNm | ≤ 3e-15 |
| V4 | Same: mid-span deflection, 2 / 8 members | 0.506341 mm | wL⁴/384EI + wL²/8GAs = 0.506341 mm | ≤ 3e-15 |
| V7 | Arm with offsets at both ends and a load on it, against explicit stiff stubs | see below | the stub model | 3.8e-7 at stub E × 1e5 |
| V8 | Tee, plate edge and RHS members; every load type, self-weight, offsets | forces and moments balance | zero | 1.1e-13 of the largest load |
| D18 | Same model, Python against browser | displacements; end forces | each other | 3.3e-13; 1.9e-13 |
| — | T 525x480x25x20: A, Iy, Iz; skirt tip below centroid | 22 000 mm², 5.8481e-4 m⁴, 2.3073e-4 m⁴; 393.18 mm | polygon integrals of the drawn outline | ≤ 1e-12 |
| — | LP 525x260x25x20: A, Iy, Iz | 16 500 mm², 4.8012e-4 m⁴, 9.3677e-5 m⁴ | same | ≤ 1e-12 |

**V7, convergence.** The difference falls in proportion to the stub's
flexibility, as it should if the offset is the exact rigid limit:

| Stub E / E | 1e2 | 1e3 | 1e4 | 1e5 |
|---|---|---|---|---|
| Largest difference / largest displacement | 2.9e-4 | 2.9e-5 | 2.9e-6 | 3.8e-7 |

At 1e6 the stub model is refused as a mechanism: the spread of stiffness
passes the solver's 1e-10 pivot test. A very stiff member is therefore not
a substitute for an offset.

**LP, what is left out.** I_yz of the edge section above is 1.241e-4 m⁴,
larger than Iz. The model neglects it because the plate restrains the
strip sideways (D20). Used as a free-standing angle the result would be
wrong.

# frame3d — linear elastic 3D frame analysis · specification

**Status:** v1 specification · F0 skeleton built · 10 Dec 2026 · viewer revised to own web viewer (three.js) 22 Dec 2026
**Repository:** `sreekx007/Frame3D` · **Package:** `frame3d/` · **Registry:** `frame3d/_layers.py`
**Gate:** `tools/run_checks.sh`

---

## 1. Purpose and scope

frame3d analyses 3D frames built from beam elements: linear elastic, small
displacement, static. Its output is what a structural engineer reads:
displacements, reactions, member force diagrams, and the stress field over
the **real cross section** of any member at any station. Those stresses are
shown as contours on a 3D model whose members are extruded with their true
section shape.

It is a **separate program** from the slay overbend analysis
(`sreekx007/Slay-Overbend-analysis-program.-Version-1.5`). It started there
as a `frame3d/` package (F0, 10 Dec 2026) and moved to its own repository
on 22 Dec 2026 (D2). From slay it keeps the pinned numpy/scipy versions, the
layered package structure with its linter, and the check-gate discipline. It
shares no code.

### 1.1 In scope for v1

| Area | v1 |
|---|---|
| Element | Two-node Timoshenko frame element, 12 DOF; Euler-Bernoulli as the Φ = 0 case |
| Analysis | Linear static; any number of load cases; linear combinations |
| Sections | Library shapes plus custom polygon with holes; properties by 2D section FE (sectionproperties) |
| Model features | Member end releases, rigid end offsets, roll angle / reference vector, supports with fixity, springs and prescribed displacement |
| Loads | Nodal forces and moments; member point loads; uniform and linearly varying full-span distributed loads (local or global direction); self-weight |
| Post | End forces; N, Vy, Vz, T, My, Mz diagrams; deflected shape; section σx, τ and von Mises at any station; equilibrium check |
| 3D viewer | Own web viewer (HTML + JavaScript, three.js for rendering): extruded true sections, deformed shape, force diagrams, stress contours, section stress panel; runs in a desktop or phone browser |
| 2D viewer | Four orthographic cameras in the same viewer — plan, front elevation, side elevation, isometric |
| Hosting | GitHub Pages (public) and claude.ai artifact (private) |
| Report sheets | Option B: matplotlib — three projected views per sheet, PNG and PDF |
| IO | YAML model file in; `.npz` + `.json` results out; CLI |

### 1.2 Out of scope for v1, reserved for v2 or later

| Item | Where it would go | Consequence of deferring it (section 5.5) |
|---|---|---|
| Warping torsion (7th DOF, bimoment) | `element`, `post` | Open sections under torsion: stiffness too low, warping normal stress missing |
| Shear-centre eccentricity | `element` | Channels and angles: torsion caused by transverse load not shown |
| Linear buckling (K_g), modal (M) | `solve` | none for static results |
| Geometric or material nonlinearity | — | not planned; frame3d is elastic by definition |
| Running the analysis from the browser | `viewer/` + a server | The viewer only displays results; the analysis runs in Python, locally or in a cloud session |
| Partial-span distributed loads, thermal loads | `element` | Must be modelled with extra nodes or equivalent nodal loads |

---

## 2. Decisions register

D1–D9 were agreed in the planning discussion that produced this spec.
D10–D13 are **proposed here** and are open for review before the card that
first implements each one starts.

| # | Decision | Status | Reason |
|---|---|---|---|
| D1 | Python; numpy and scipy at the versions pinned in the root `requirements.txt` | agreed | Same interpreter as the rest of the repo; one numpy version for both programs |
| D2 | Own repository, `sreekx007/Frame3D` (revised 22 Dec 2026; was a `frame3d/` package inside the slay repo) | agreed | No shared code with slay, so nothing gained by sharing its repository |
| D3 | **Own web viewer**: HTML + JavaScript, rendering by three.js 0.187.0 (revised 22 Dec 2026; was PyVista + Qt) | agreed | One viewer for desktop and phone; full control of the interface; the frame-specific part (extrusion, stress colouring) is ours in every option, so a heavy viewer library bought little (section 8.3) |
| D4 | Timoshenko 12-DOF element; EB = Φ → 0; warping deferred | agreed | One element covers both theories (section 6.1) |
| D5 | v1 is linear static; buckling and modal in v2 | agreed | Validates the stiffness path before anything is built on it |
| D6 | Own solver; sectionproperties for sections; OpenSeesPy for validation only | agreed | The element must be fully understood; the section FE is a separate, well-tested problem |
| D7 | 2D viewer: four orthographic cameras over one scene in the web viewer (revised 22 Dec 2026; was a PyVista 2×2) | agreed | Same scene, no second renderer |
| D8 | Report sheets option B: matplotlib | agreed | Already pinned; vector PDF output |
| D9 | Phone viewing is native: the viewer is a web page (revised 22 Dec 2026; was static HTML export) | agreed | Follows from D3 |
| D10 | Boundary conditions by partition, not penalty | proposed | Reactions exact; no penalty-size tuning; prescribed displacements exact |
| D11 | The element works in the section's **principal** axes; user-facing local axes are the section's geometric axes | proposed | Uncoupled bending for angles and other asymmetric sections, with the user's orientation untouched (section 4.3) |
| D12 | Section stress by superposing six precomputed unit-resultant fields | proposed | One section FE solve per section, not per station per case (section 8.2) |
| D13 | Results as `.npz` arrays + `.json` manifest | proposed | No new dependency (h5py); diffable manifest |
| D14 | Hosting both ways: GitHub Pages from `sreekx007/Frame3D` for the viewer and any results cleared for public view; claude.ai artifact for private results | agreed 22 Dec 2026 | The repository is public, so Pages is free but **everything on it is public**; an artifact is private by default |
| D16 | Model input through a **web editor** in the viewer page (8.6): grid lines and levels with tap-to-add members on a working plane (C), parametric templates (B), free drawing for extras (A). Templates for **PLET and ILT** structures to be added from definitions the user will supply | agreed 28 Dec 2026 | Typing coordinates for every node does not scale; a grid plus templates makes most nodes without typing, and drawing on grid points keeps the rest exact |
| D17 | The editor saves by **Copy YAML / Download YAML** of the 4.5 model file; a browser-local draft guards against a reload; storage in the artifact later | agreed 28 Dec 2026 | The YAML file is the one source of truth the solver reads; a draft in one browser is a convenience, never the saved copy |
| D18 | **The linear elastic solver runs in the browser** (`viewer/src/props.js`, `solve.js`), so an analysis can be set up and run on a phone; a **Python twin** (`frame3d/section/props.py`, `element/beam.py`, `solve/static.py`) implements the same element, supports and recovery and the two are compared case by case (`frame3d/tests/test_solver.py`, 1e-9 relative). Section properties for the solver are closed forms (8.7.2) until F2 brings sectionproperties | decided 28 Dec 2026 on the user's request for an elastic solver usable from the phone | A solver only in Python would need a server the phone can reach; one only in JavaScript would leave the reference implementation untested. Two implementations that must agree catch each other's sign errors; the cost is keeping them in step, which the parity test enforces |
| D19 | The viewer is published as the **Frame analysis** tool of SSKM-Tools, pushed to its `main` (live on its GitHub Pages), as a copy made by `tools/export_sskm.sh`; Frame3D stays the source (8.8) | agreed 28 Dec 2026 | One codebase, two places to open it; the SSKM copy vendors three.js because SSKM tools load nothing from other sites |
| D20 | **Plates with skirts are modelled as beams**: shapes `T` (a strip of plate with a skirt or stiffener under it) and `LP` (a plate's edge strip with its skirt). `LP` bends about the axis parallel to the plate, with I_yz left out, because the rest of the plate stops the strip from bending sideways; a free angle (`L`) is still refused (D11). Members carry uniform, linear and point loads, self-weight and rigid offsets in both solvers | decided 30 Dec 2026 on the user's modelling rules for preliminary structure design (separate models for each part; no contact or links between bodies) | Quick assembly and parametric change with one element type. How wide a strip to take is the model's choice, not the solver's: it is an input `b` |
| D15 | The viewer reads a **viewer bundle** (section 8.5), not the `.npz` results, and does the extrusion and the D12 stress superposition itself, in JavaScript | proposed | A bundle of per-vertex stresses for every case would be tens of MB, too large for a phone; frames, section loops, unit fields and station resultants are a few MB. The cost is that two pieces of arithmetic exist in two languages, which V14 pins against each other |

---

## 3. Architecture

### 3.1 Layers

    data → section → model → element → assemble → solve → post → viz → entry

| # | Layer | Owns | Third-party first allowed |
|---|---|---|---|
| 0 | `data` | Units, materials, input schema | — |
| 1 | `section` | Section library, properties, section mesh | sectionproperties, shapely |
| 2 | `model` | Nodes, members, local axes, releases, offsets, supports, loads, cases, combinations | — |
| 3 | `element` | 12×12 stiffness, transformation, condensation, rigid links, FEFs | — |
| 4 | `assemble` | DOF numbering, sparse K and F, springs, BC partition | — |
| 5 | `solve` | Factorise, back-substitute, reactions, combinations, mechanism detection | — |
| 6 | `post` | End forces, station diagrams, deflected shape, section stress, equilibrium check | — |
| 7 | `viz` | Viewer bundle writer (8.5), report sheets (matplotlib) | matplotlib |
| 8 | `entry` | YAML reader, results file, CLI | — |

Each layer's `__init__.py` states its contract: what it owns, what it does
not own, its frame, and whether it may run a workflow.

The web viewer is **not** a Python layer. It lives in `viewer/` at the repo
root, in JavaScript, and its only input is the viewer bundle that `viz`
writes. Its own module structure and rule are in section 8.3.

### 3.2 The two linter rules

`tools/check_layers.py` reads imports statically (it never imports the code
it checks) and enforces:

1. **Layer order.** A module in layer *n* may import from layer *m* only
   where *m* ≤ *n*. Same rule as the slay rebuild.
2. **Third-party confinement.** Each heavy package is allowed only at or
   above a named layer (`THIRD_PARTY_MIN_LAYER`). Consequence: everything up
   to and including `post` runs headless with numpy, scipy and
   sectionproperties only. A batch study or a CI run never pulls in a
   plotting library because a low-level module imported a helper.

`frame3d/tests/test_skeleton.py` shows each rule failing on a planted
violation, and the rules passing legal imports. A linter that has only ever
seen a clean tree cannot be told apart from one that does nothing.

### 3.3 Data flow

    model.yaml ─entry→ data schema ─→ model.Model
    Model + section.Section ─element→ k_e, T_e, f_FEF per member
    ─assemble→ K_ff, K_fr, K_rf, K_rr, F_f, F_r per case
    ─solve→ U, R per case (and per combination by superposition)
    ─post→ end forces, station resultants, deflected shape, section stress
    ─viz→ viewer bundle, report sheets        ─entry→ results/ on disk
    viewer bundle ─viewer/ (JavaScript, browser)→ 3D and orthographic views

`post` returns arrays only. If `viz` needs a number, `post` computes it;
`viz` never does arithmetic on structural quantities beyond scaling for
display.

---

## 4. Conventions

### 4.1 Units

SI throughout the core: N, m, Pa, kg, rad. Nothing below `viz` converts
units. Display units (kN, kN·m, MPa, mm) are a `viz` and `entry` setting and
are recorded in the results manifest. A model file states its units
explicitly in its header (section 4.5); v1 accepts `SI` only and refuses
anything else rather than guessing.

### 4.2 Global axes and member local axes

Global axes (X, Y, Z) are right-handed with **Z up**. Gravity is −Z.

Member local axes, for a member from node *i* to node *j*:

1. **x** = (X_j − X_i) / L, with L the length between the two nodes
   (between the offset points if rigid offsets are present, section 6.4).
2. A **reference vector** **v** lies in the local x–z plane. Default:
   global Z; global X if the member is within 1×10⁻⁶ rad of vertical. The
   user may give **v** per member. If |**x** × **v**| < 1×10⁻⁶ the model is
   rejected (the reference vector is parallel to the member).
3. **y** = normalise(**v** × **x**); **z** = **x** × **y**.
4. Optional **roll angle** β about **x**, positive by the right-hand rule:
   **y** ← cos β **y** + sin β **z**; **z** ← −sin β **y** + cos β **z**.

Check: horizontal member along +X, default **v** = Z → **y** = Z × X = +Y,
**z** = X × Y = +Z. A beam's section "up" is global up, and an I-section
drawn web-vertical bends about local y under gravity (strong axis).

This is the OpenSees `vecxz` convention. That is intended: the OpenSeesPy
cross-check (V12) then needs no axis translation.

### 4.3 Section axes, principal axes (D11)

A section is defined in its own plane coordinates (x_s, y_s). These map to
member local axes as

    x_s → y      y_s → z      (x_s × y_s) → x

so the mapping is right-handed and moments map one-to-one:
M_xx,s = M_y, M_yy,s = M_z, M_zz,s = T.

For a section whose geometric axes are not principal (angles, Z sections,
custom shapes), I_yz ≠ 0. **D11:** the element always works in principal
axes. The section layer reports the principal angle α_p. The element rotates
its local frame by α_p about x, builds an uncoupled stiffness there, and
transforms back. End forces, diagrams and stresses are **reported in the
user's geometric local axes**, so the orientation the user gave is the one
the results are expressed in. For doubly symmetric sections α_p = 0 and
nothing happens. Built for `L` in both solvers (31 December 2026).

### 4.4 DOF order and signs

**DOF order** per node: (u_x, u_y, u_z, θ_x, θ_y, θ_z). Per element, node
*i* then node *j*, giving indices 0–11.

**End forces** f (element frame) act **on the element** at its ends, positive
along positive local axes. This is the vector k·u produces.

**Internal forces** at a station x are the resultants that the part of the
member beyond x exerts on the part before x, acting on the cut face whose
outward normal is +x:

    S(x) = −( f_i + ∫₀ˣ q dξ )                       (N, Vy, Vz)
    M(x) = −( m_i + r_i × f_i + ∫₀ˣ r(ξ) × q(ξ) dξ )  (T, My, Mz)

with r measured from the cut point. Under this convention:

* N > 0 is **tension**.
* Normal stress from bending is σ_x = N/A − M_z·y/I_z + M_y·z/I_y (principal
  axes). Check for M_y > 0 on the +x face: a +x force at +z gives a moment
  of z·F about +y, so +z fibres are in tension. Check for M_z > 0: a +x
  force at +y gives −y·F about z, so +M_z needs compression at +y.

V9 pins sectionproperties' sign conventions against these two formulas
before any stress is plotted (open item O1).

### 4.5 Model file

YAML, read by `entry`, parsed into `data` schema objects, then built into a
`model.Model`. Ids are strings, so `"B12"` and `"12"` are both valid and
never confused with list indices.

```yaml
frame3d: 1                    # schema version
units: SI                     # v1 accepts SI only
title: Two-bay portal, 3D

materials:
  S355: {E: 210.0e9, nu: 0.3, rho: 7850.0}

sections:
  UB406:  {shape: I, d: 0.4026, b: 0.1778, tf: 0.0109, tw: 0.0078, r: 0.0102}
  SHS200: {shape: RHS, d: 0.200, b: 0.200, t: 0.010, r_out: 0.015}

nodes:                        # id: [X, Y, Z]
  N1: [0.0, 0.0, 0.0]
  N2: [0.0, 0.0, 4.0]
  N3: [6.0, 0.0, 4.0]
  N4: [6.0, 0.0, 0.0]

members:
  C1: {i: N1, j: N2, section: SHS200, material: S355}
  B1: {i: N2, j: N3, section: UB406,  material: S355,
       ref: [0, 0, 1], roll_deg: 0.0,
       release_j: [ry, rz],              # pin at j about local y and z
       offset_i: [0.1, 0, 0]}            # rigid offset, global, m
  C2: {i: N4, j: N3, section: SHS200, material: S355}

supports:
  N1: {fix: [ux, uy, uz, rx, ry, rz]}
  N4: {fix: [ux, uy, uz], spring: {rz: 5.0e6}, prescribed: {uz: -0.005}}

load_cases:
  DL:
    self_weight: {g: [0, 0, -9.80665]}
  LL:
    member:
      - {member: B1, type: udl, dir: global_Z, w: -15.0e3}
      - {member: B1, type: point, dir: local_y, P: 10.0e3, a: 2.0}
    nodal:
      - {node: N2, F: [5.0e3, 0, 0], M: [0, 0, 0]}

combinations:
  ULS1: {DL: 1.35, LL: 1.5}

output:
  stations_per_member: 11     # plus every point-load position
```

The schema validates on load: unknown keys are errors (a misspelt
`relase_j` must not be silently ignored), references must resolve, and
lengths and stiffnesses must be positive.

---

## 5. Sections

### 5.1 Properties the element and post need

| Property | Symbol | Used by |
|---|---|---|
| Area | A | axial stiffness, self-weight |
| Second moments, principal | I_y, I_z | bending stiffness |
| Product moment, geometric | I_yz | principal angle α_p |
| St Venant torsion constant | J | torsional stiffness |
| Shear areas, principal | A_sy, A_sz | Φ_y, Φ_z |
| Warping constant | I_w | reported in v1; used in v2 |
| Centroid, shear centre | — | placement; eccentricity warning (5.5) |

All of these come from sectionproperties' 2D finite-element analysis of the
section. J and the shear areas are **never** taken from closed-form
approximations: the error in those depends on the shape, and the section FE
removes the question.

### 5.2 Library

| Shape key | Parameters | Notes |
|---|---|---|
| `I` | d, b, tf, tw, r | rolled I/H with root radius |
| `I_welded` | d, b_top, tf_top, b_bot, tf_bot, tw | plate-built, monosymmetric allowed |
| `C` | d, b, tf, tw, r | channel; shear centre offset (5.5) |
| `L` | d, b, t, r | angle; non-principal (D11) |
| `T` | d, b, tf, tw | plate strip b × tf on top, skirt tw below, d overall (D20) |
| `LP` | d, b, tf, tw | plate edge: as `T` with the skirt under the −y edge; for the other hand, run the member the other way (D20) |
| `TI` | d, b, tf, tw, bf, tb | as `T` with a lower flange bf × tb: plate strip with a T-bar or angle stiffener (D20) |
| `PL` | b, t | strip of a plate that is modelled as strips both ways (D20) |
| `RHS` | d, b, tf, tw, r_out | includes SHS. Flange plates tf (top and bottom) and web plates tw (sides) may differ; one wall `t` is the same as tf = tw = t, and equal walls are written as `t` so existing files and names (RHS600x300x20) are unchanged. Unequal walls are named RHS600x300x25x16 (d × b × tf × tw) |
| `CHS` | D, t | includes pipe |
| `rect` | d, b | solid |
| `circle` | D | solid |
| `polygon` | outer: [[y, z], ...], holes: [[[y, z], ...], ...] | custom |

The section mesh size is a section-level setting with a default chosen at
F2 by convergence of J and A_s (VERIFY F2).

### 5.3 The section mesh is kept

The mesh built for the property analysis is stored with the section and
reused twice:

* by `post`, for stress recovery (section 8.2);
* by the viewer (via the bundle, 8.5), whose extrusion outline is the
  **boundary node loop of that mesh**, so that the 3D stress contour sits exactly on nodes where stress
  was computed, with no interpolation from a different outline.

### 5.4 One `Section` object per section definition

Sections are analysed once per definition, not once per member. A model
with 400 members of 6 section types runs 6 section analyses.

### 5.5 What v1 does not represent, and when that matters

* **Warping (D4).** Torsion is St Venant only (GJ). For a closed section or
  a solid this is accurate. For an **open thin-walled section** (I, C, L)
  under significant torsion, warping restraint at supports adds torsional
  stiffness and a warping normal stress (from the bimoment) that v1 does not
  compute. The torsional rotation is then over-estimated and the normal
  stress **under**-estimated, the unconservative direction. v1 reports, per
  member, the ratio T/(M_y + M_z) at its worst station for open sections, so
  the user can see where this matters.
* **Shear-centre eccentricity.** The element axis is the centroid, and
  transverse loads are assumed to act through the shear centre. For a
  channel or an angle these points differ, and a real transverse load also
  twists the member. v1 flags members whose section has a shear-centre
  offset greater than 1% of its depth.

---

## 6. Element

### 6.1 Local stiffness (Timoshenko, D4)

DOF order (u₁ v₁ w₁ θx₁ θy₁ θz₁ u₂ v₂ w₂ θx₂ θy₂ θz₂), indices 0–11, in
principal local axes (section 4.3). Shear parameters:

    Φ_y = 12 E I_z / (G A_sy L²)      (bending in x–y, shear along y)
    Φ_z = 12 E I_y / (G A_sz L²)      (bending in x–z, shear along z)

Axial and torsion:

    K[0,0] = K[6,6] =  EA/L         K[0,6] = −EA/L
    K[3,3] = K[9,9] =  GJ/L         K[3,9] = −GJ/L

Bending in x–y (v, θz), with a = E I_z / (L³ (1 + Φ_y)):

    K[1,1]  =  12 a         K[1,5]  =  6L a       K[1,7]  = −12 a
    K[1,11] =  6L a         K[5,5]  = (4+Φ_y) L² a
    K[5,7]  = −6L a         K[5,11] = (2−Φ_y) L² a
    K[7,7]  =  12 a         K[7,11] = −6L a       K[11,11] = (4+Φ_y) L² a

Bending in x–z (w, θy), with b = E I_y / (L³ (1 + Φ_z)). The coupling
terms change sign, because a positive θ_y is a rotation **from z towards
x**, so dw/dx = −θ_y:

    K[2,2]  =  12 b         K[2,4]  = −6L b       K[2,8]  = −12 b
    K[2,10] = −6L b         K[4,4]  = (4+Φ_z) L² b
    K[4,8]  =  6L b         K[4,10] = (2−Φ_z) L² b
    K[8,8]  =  12 b         K[8,10] =  6L b       K[10,10] = (4+Φ_z) L² b

with K symmetric. At Φ = 0 this is the Euler-Bernoulli element **exactly**;
the EB option is this element with A_s → ∞, not a second element.

This element is exact for end-loaded prismatic members: it reproduces the
exact Timoshenko solution at the nodes for any number of elements, including
one. V2–V4 use that, so their tolerances are machine precision, not
discretisation error.

### 6.2 Transformation

Λ is the 3×3 matrix whose **rows** are the local unit vectors x, y, z
expressed in global coordinates (section 4.2, then rotated by α_p for D11).
T = blockdiag(Λ, Λ, Λ, Λ), u_local = T u_global and
k_global = Tᵀ k_local T.

### 6.3 End releases (static condensation)

The released DOFs c of one member are condensed out; r are the retained
DOFs:

    k*  = k_rr − k_rc k_cc⁻¹ k_cr
    f*  = f_r  − k_rc k_cc⁻¹ f_c          (fixed-end forces, 6.5)

and k* is put back into a 12×12 with zero rows and columns at c. A release
pattern that makes k_cc singular is a **mechanism** (for example, axial
release at both ends, or torsion release at both ends) and is rejected at
model validation with the member id. Released rotations are recovered after
the solve from u_c = −k_cc⁻¹ (k_cr u_r + f_c) so the deflected shape is
drawn correctly across a pin.

### 6.4 Rigid end offsets

An offset e (global vector, from the node to the flexible end) is a rigid
link. Displacement at the flexible end, from the node's displacement:

    [u_e]   [ I   −S(e) ] [u_n]
    [θ_e] = [ 0     I   ] [θ_n]        S(e) = skew matrix of e

so k_node = Rᵀ k_flex R with R = blockdiag(R_i, R_j). Implemented in both
solvers (30 Dec 2026); the viewer still draws the member node to node. The flexible length L
and local axes are those of the segment between the two offset points.

### 6.5 Member loads and fixed-end forces

Loads in a global direction are resolved into local components before the
fixed-end forces are found. In v1, a distributed load is per unit
**member length** (not per unit projected length). A projected-load option
is an open item (O8).

Fixed-end forces are found by **work equivalence with the element's exact
shape functions**: f_FEF = −∫ Nᵀ q dx for a distributed load, and
−N(a)ᵀ P for a point load at a. For the Timoshenko element the shape
functions are the interdependent-interpolation (IIE) set, which are the
exact homogeneous solutions. By Betti's theorem the work-equivalent nodal
forces are therefore the **exact** fixed-end forces, including the shear
correction for point loads, and no separate table of FEF formulas is needed.
Distributed loads are integrated by Gauss-Legendre with enough points to be
exact for linearly varying q against cubic N (4 points).

Implemented in both solvers (30 Dec 2026). Load types in a case's
`member` list: `udl` (w), `linear` (w1 at end i, w2 at end j, over the
whole member), `point` (P at distance a from end i); `dir` is `global_X/Y/Z`
or `local_x/y/z`. Distributed moments, part-length loads and projected
loads are refused.

### 6.6 Self-weight

A uniformly distributed load ρ A g per unit length in the direction of the
load case's gravity vector, resolved to local axes, through 6.5.

---

## 7. Assembly and solution

### 7.1 DOF numbering

Six DOFs per node, numbered node by node after optional reverse
Cuthill-McKee renumbering of the nodes (`scipy.sparse.csgraph`). The
renumbering is internal; every result is reported by node id.

### 7.2 Boundary conditions by partition (D10)

DOFs are split into free *f* and restrained *r*. Supports with spring
stiffness add to the diagonal of K and stay free. Prescribed displacements
U_r are known values (zero for a fixed DOF).

    K_ff U_f = F_f − K_fr U_r
    R       = K_rf U_f + K_rr U_r − F_r

Reactions are therefore exact to round-off. The 2D kernel adds a penalty to
the diagonal instead; frame3d deliberately does not, because the penalty
reaction is a product of a large number and a small one, and because the
choice of penalty size is a tuning parameter with no right answer.

### 7.3 Solve

K_ff is factorised once with `scipy.sparse.linalg.splu`, and every load case
is a back-substitution. A singular or near-singular K_ff (a mechanism, a
missing support, an unconnected node) is **detected and reported with the
DOFs involved**. The reported DOFs are the eigenvectors of K_ff's smallest
eigenvalues, mapped back to node ids and DOF names. A result is never
returned from a singular system.

### 7.4 Combinations

By linear superposition of the load-case displacement vectors:
U_comb = Σ γ_k U_k. Every post-processed quantity is linear in U and in the
loads, except von Mises. So end forces, diagrams and stress **components**
are superposed, and von Mises is computed from the superposed components.
It is never superposed itself.

---

## 8. Post-processing, viewers, results

### 8.1 Station diagrams

Stations are spaced evenly at `stations_per_member` (default 11), plus every
point-load position (taken on both sides, so the jump in V and the kink in M
are drawn). Resultants at each station come from the equilibrium of section
4.4, starting at the *i*-end forces and integrating the member loads. They
are **not** interpolated between end values, which is wrong under any
distributed load.

Deflected shape at stations: element shape functions in local axes, from the
end displacements and rotations, plus the particular solution for member
loads, so that a single-element beam under a UDL draws its true mid-span
deflection.

### 8.2 Section stress recovery (D12)

For each section, six unit-resultant stress fields are computed once with
sectionproperties, one each for N, V_y, V_z, T, M_y and M_z at unit value.
Each field holds σ_zz,s and the two in-plane shear components at every
section mesh node. Because the section analysis is linear, the stress at a
station is

    σ(node) = Σ_k R_k · σ̂_k(node)          k ∈ {N, Vy, Vz, T, My, Mz}

which is a 6-vector dot product per node instead of a section FE solve per
station per case. Then

    τ = sqrt(τ_zx² + τ_zy²)        σ_vm = sqrt(σ_x² + 3 τ²)

V10 checks the superposition against direct sectionproperties calls to
round-off.

### 8.3 Viewer (D3, D7, D15)

**What it is.** A static web page: `viewer/index.html` plus ES-module
JavaScript in `viewer/src/`. three.js 0.187.0 does the rendering only —
WebGL context, cameras, lighting, depth, anti-aliasing. Everything that
makes it a frame viewer is ours: the extrusion, the colour mapping, the
colour bar, picking, labels, the orthographic layout and the section panel.
three.js is loaded from a pinned CDN URL through an import map
(`https://cdn.jsdelivr.net/npm/three@0.187.0/...`), so there is no build
step and no `node_modules` to ship. The same page runs from GitHub Pages, as
a claude.ai artifact, or from a local `python3 -m http.server`.

**Module structure and rule.** Same idea as the Python layers, smaller:

    bundle → geom → field → scene → ui

| Module | Owns | May import three.js |
|---|---|---|
| `bundle` | Fetch and parse the viewer bundle (8.5); validate its version | no |
| `geom` | Extrusion: section boundary loop × member frame × stations → positions, triangle indices, per-vertex (member, station, loop-node) ids; centrelines; deformed positions at a scale factor | no |
| `field` | D12 superposition and von Mises per vertex for the chosen case and quantity; colour maps; colour-bar ticks | no |
| `scene` | three.js objects: meshes, lines, labels, cameras, the four viewports | **yes** |
| `ui` | Controls, picking, section panel, touch and mouse handling | **yes** |

`bundle`, `geom` and `field` are pure JavaScript with no browser or three.js
dependency, so they run under `node --test` in the check gate. That is where
V14 checks them against Python. A `three` import in any of those three
modules is rejected by a check in `tools/run_checks.sh` (the JavaScript
counterpart of linter rule 2).

**Colour maps.** A perceptually uniform sequential map for magnitudes
(von Mises, |τ|), and a diverging map centred on zero for signed quantities
(σ_x, N, M). Colour-bar units come from the display-unit setting in the
bundle.

**3D view.**

* Modes: wireframe (centrelines); extruded (true section, built from the
  boundary loop of 5.3 at every station); deformed (auto scale so that the
  largest displacement is 5% of the model's bounding diagonal, editable).
* Overlays: node and member labels, supports, loads, force diagrams drawn in
  the member's local plane.
* Stress contour on the extruded surface: the chosen quantity at boundary
  nodes, at each station, linear along the member between stations.
* Tap or click a member, then a station, to open the **section panel**: a 2D
  contour over the full section mesh at that station, with the six
  resultants listed.
* Touch: one finger orbits, two fingers pinch-zoom and pan. Zoom goes to
  the pointer. Double-tap a member to centre it, come nearer, and turn round
  it from then on; **Fit** brings the whole model back. While a model is
  edited, a double tap is two taps.
* **Pan**: one finger or the left button moves the view instead of turning it.
* **Ortho**: the 3D view without perspective. Direction and scale stay when
  it is switched.
* A view that was turned, moved or zoomed by hand stays as it is when the
  drawing area changes size.

**Orthographic views (D7).** A layout switch splits the canvas into four
viewports over the **same** scene, each with its own camera. In the
orthographic panes the cameras are `OrthographicCamera` objects.

| Pane | View | Looking | Screen right | Screen up |
|---|---|---|---|---|
| top-left | Plan | −Z (from above) | +X | +Y |
| bottom-left | Front elevation | +Y (from −Y side) | +X | +Z |
| bottom-right | Side elevation | −X (from +X side) | +Y | +Z |
| top-right | Isometric | free (perspective) | — | — |

Arranged so that plan sits above front and side sits beside front (a
third-angle layout). The three orthographic panes keep their orientation
locked. **Zoom** is shared across all three. **Pan** is shared along the
common global axis: X between plan and front, Z between front and side, and
Y between plan (vertical on screen) and side (horizontal on screen). The
isometric pane is free. Because we own the cameras, this is a few lines in
the pan and zoom handlers rather than an observer on someone else's camera
— the risk that was open item O4 under PyVista goes away. On a phone the
layout defaults to one pane at a time with a view selector, since four
panes on a phone screen are too small to read.

**Slab filter**, per orthographic pane: a plane position and a half-thickness
(for example "elevation on grid A, Y = 0 ± 0.5 m"). Members that intersect
the slab are drawn normally; the rest are hidden or ghosted (a setting).
Without it, a 3D frame in elevation is members stacked on top of each other.

**Hosting (D14).**

| Route | What is published | Who can see it | How |
|---|---|---|---|
| GitHub Pages | `viewer/` and any bundle placed in `viewer/examples/` | **Anyone** with the URL — the repository is public | Pages serves `viewer/` from `main`; a push updates it. The viewer opens `?bundle=examples/<name>.json` |
| claude.ai artifact | The viewer page plus one bundle as a supporting file | Private unless shared | Published from a Claude session. Per-file limit 16 MB, which caps the bundle (8.5) |
| Local | The repo checkout | You | `python3 -m http.server -d viewer`, then open `localhost:8000` |

Results go to GitHub Pages only when they are cleared for public view; the
default route for project results is the artifact.

**Report sheets, option B (matplotlib).** A3 landscape. Plan, front and side
in the same layout as the 2×2 viewer, at one common scale, equal aspect,
with a title block (model title, case or combination, quantity, units,
scale, date, results hash). Members are drawn as centrelines or as projected
section outlines. Colour along each member comes from a `LineCollection` of
station-to-station segments, coloured by the chosen quantity (for example
the maximum von Mises over the section at that station). The slab filter
applies here too. Output is PNG (200 dpi) and vector PDF.

### 8.4 Results file (D13)

    results/<run>/manifest.json
    results/<run>/arrays.npz

The manifest holds: schema version, frame3d version, numpy, scipy and
sectionproperties versions, a SHA-256 of the model file, the model file
itself (embedded), units, load-case and combination names, node and member
id order, station positions, and an index of the arrays. The arrays are U
(case, node, 6), R (case, node, 6), end forces (case, member, 12) and
station resultants (case, member, station, 6). Section stresses are **not**
stored. They are recomputed on demand from the unit fields (8.2), which
costs milliseconds and keeps a large model's results file small.

### 8.5 Viewer bundle (D15)

**Geometry preview (viewer slice 1, 22 Dec 2026).** Before any analysis
exists, `frame3d/viz/preview.py` writes a reduced bundle with
`kind: "geometry-preview"`: nodes, members with their local frames,
section outlines (sharp-cornered, `frame3d/section/outline.py`) and
supports, with arrays as plain JSON lists and no results. The viewer checks
`kind`, so a preview is never read as results. `tools/preview_bundle.py
MODEL.yaml` writes one into `viewer/examples/` and lists it in
`viewer/examples/index.json`, which drives the viewer's example picker.
Everything in that folder is public on GitHub Pages (D14).

Written by `viz` from a results directory, read by `viewer/src/bundle`.
One JSON header plus one little-endian binary blob of Float32 and Uint32
arrays (the glTF pattern: the header describes, the blob holds numbers).
For an artifact the two are combined into one file with the blob
base64-encoded.

| Header item | Content |
|---|---|
| `frame3d_bundle` | Bundle format version; the viewer refuses a version it does not know |
| `model` | Title, results hash, units, display units, load case and combination names |
| `nodes` | Ids; positions → blob |
| `members` | Ids, node ids, section index, 3×3 local frame (geometric axes, 4.3), station positions → blob |
| `sections` | Per section: boundary loop (5.3) and full section mesh (nodes, triangles) → blob; six unit-resultant fields (σ_zz, τ_zx, τ_zy) at mesh nodes → blob |
| `cases` | Per case and combination: station displacements (member, station, 6) and station resultants (member, station, 6) → blob |
| `supports`, `loads` | For the overlay symbols |

The bundle holds no per-vertex stress. The viewer builds it from the station
resultants and the unit fields (8.2), which is what keeps the file small.
Size estimate for 400 members, 21 stations, 6 section types with about 500
mesh nodes each, and 10 cases: station data about 4 MB, section data under
1 MB. That fits the 16 MB artifact limit with room for about 30 cases. The
writer reports the size and refuses to write an artifact bundle over 16 MB.

### 8.6 Model editor (D16, D17)

An **Edit** mode in the viewer page. It writes the model file of 4.5 and
shows the model through the same scene that shows files, so what the
editor shows is what the file will show.

**Modules.** `viewer/src/model.js` holds the editor model and every
operation on it, as pure functions returning a new model (no three.js, no
DOM; tested under Node). `viewer/src/editor.js` turns taps and form fields
into those calls, keeps the history and redraws. `outline.js` and `axes.js`
are ports of `frame3d/section/outline.py` and `frame3d/model/axes.py`, so
the editor can build the 8.5 bundle in the browser.

**Editor model.** The 4.5 model plus `grid: {x, y, z}` (metres): grid line
positions in X and Y, levels in Z. The grid is written to the YAML so a
model reopens on its grid; the analysis ignores it. Coordinates are rounded
to 1e-9 m on entry, so grid sums such as 0.1 + 0.2 make one node, not two.

**Working plane.** Plan at a level Z, Front on a grid line Y, Side on a
grid line X. Its grid points are drawn as dots, its grid lines as thin
lines. Editing happens in single views; the four-pane view is read-only.

| Tool | Action |
|---|---|
| Add member | Tap a grid point, then another: one member. The end starts the next member (chain); tap the start point or empty space to stop. Snap radius 28 px |
| Delete | Tap a member. Nodes no member uses any more go with it, with their supports |
| Support | Fixed (6 DOF), Pinned (ux uy uz), Roller (uz), Free (remove); tap nodes, or apply to all nodes on the lowest level |
| Columns at all grid points | A column between each pair of consecutive levels at every plan grid point |
| Beams on this level | Beams between consecutive grid lines on the working level, both directions |

Nodes are found by coordinate (1e-6 m) or made; a zero-length member or a
duplicate of an existing member, either direction, is refused with a
message. Labels N1, N2, ... and M1, M2, ... take the next free number;
**Renumber** reorders nodes by Z, Y, X and members by their lower then
upper node, on request only.

**Spacing fields** accept `6, 6, 4` and repeats `3@6, 4`, from a start
coordinate.

**Templates.** Each builds a complete model with the chosen section.
Generate replaces the current model; Undo brings it back.

| Template | Inputs | Builds |
|---|---|---|
| Rectangle / grillage | X spacing, Y spacing, level | Beams both ways on one level, no supports |
| Portal frame (2D) | Bay spacing X, storey heights | Columns and beams in the plane Y = 0, base fixed |
| Space frame | Bay spacing X and Y, storey heights | Columns and beams both ways on every level above the base, base fixed |
| PLET base frame | Frame L × W, level; bulkhead pipe outboard and inboard lengths; yoke hinge position along the frame and extension outside it; slider beam length, width out, and gap to the hinge on each side; a profile (RHS, I or CHS, mm) for each of side beams, end beam, bulkhead beam, bulkhead pipe, yoke hinge, slider beams | 8.6.1 |
| ILT | — | Placeholder until the definition arrives (D16) |

**Split and Assign section.** Split: tap a member to split it at its
midpoint, at a distance from its first node (i end), or into n equal parts
(2–50). The first part keeps the label; each new part takes the next free
label with the same prefix (SB2 → SB5). Parts keep the section and entity,
so a split alone changes nothing structural: it adds a node where a profile
can change, a member can join or a support can go. Splits within 1 mm of an
end are refused. Assign section: tap a member to give it the selected
section. Add member snaps to grid points **and** to existing nodes on the
working plane, so new members can join split nodes off the grid.

**Move node.** Tap a node to pick it (it is marked), then tap a grid point
or node of the working plane to move it there, or type X, Y, Z and tap
Move. Members and the support follow, since they refer to the node by
label. With **Free ends move with it** (on by default), the node's free
ends -- nodes joined only to it, such as a yoke hinge tip or bulkhead pipe
end -- move by the same offset, so a stub keeps its length and direction:
moving a yoke hinge root along the side beam moves the whole hinge and
keeps every later edit, where regenerating the template would not. A
move that would put any moved node on another node is refused (that is a
merge). Grid lines stay drawing guides: changing the grid moves no node.

**Add node.** Tap grid points of the working plane, or type X, Y, Z and
tap Add. The node stands alone until a member is drawn to it (Add member
snaps to it). **Relative to a node**: tap a base node, type dX, dY, dZ
(global axes, m) and tap Add; optionally join base and new node with a
member of the selected section (if a node is already at that point the
member joins it), and optionally make the new node the next base, so a
path can be laid out offset by offset. Deleting a member removes only that member's own end nodes
when nothing else uses them, so a node added on its own stays; Delete on a
node no member uses removes it.

**Section editor.** The Sections list shows the model's sections, each
with the number of members using it, then sections remembered in this
browser that the model does not have. Picking one fills shape, dimensions
(mm) and name. **Save changes** updates it for every member using it; a
size-based name (`RHS600x300x20`) follows the new size, a name the user
typed stays. **Add as new** adds the form as another section. **Delete**
removes a section no member uses (a model keeps at least one), or a
remembered section from the browser.

**Remembered in this browser** (local storage, key
`frame3d.editor.prefs.v1`): each template's field values from its last
successful Generate, which become the form's defaults next time
(**Built-in defaults** clears them); and every section added or changed in
the section editor, offered in later models. Per browser and device; for
defaults on every device they must be written into the template in code.

**Sections.** RHS, SHS, CHS, I, C, L from the 5.x library, dimensions in
mm, stored in m. New members use the selected section.

**Supports section.** A panel section of its own. Supports are listed
as **support conditions**: supports grouped by name and fixity, one card
each, with the name, the six DOF boxes (global axes) and the nodes as
chips. Renaming a card or ticking a box changes every node in that
condition; ✕ on a chip removes one node's support, ✕ on the card all of
them; Edit loads the condition into the form. The form below takes node
ids ("N21, N24"), an optional name (suggestions: Yoke hinge pin, Slider
bearing, Mudmat bearing, Fixed base, and the names in use), DOF boxes
with Fixed / Pinned / Vertical only shortcuts, and Apply to nodes. The
Support tool's type list gains **As set in Supports**, its default,
which applies the form's name and DOFs to each tapped node. A name is
stored on the support (`supports: N18: {fix: [ux, uy, uz], name: "Yoke
hinge pin"}`), carried in the bundle, shown on the load case page and in
the reactions table; the analysis ignores it. Changing a support's
fixity without giving a name keeps its name.

**History.** Undo and redo over whole models, 200 deep; both buttons sit
in the panel's top bar beside the message line, which stays in view while
the panel scrolls. A draft of the
current model is kept in the browser's local storage and restored on
re-entry; it is not the saved copy (D17). The draft records the open
file's title and a fingerprint of its contents, and is restored only
for that exact file: a draft made from an older copy of a file with the
same title (the PLET example before its slider beams) is not restored
over the new one. Remembered template values carry the template's
version and are not offered for a newer one.

**Output.** The YAML pane always shows the current model file. Copy YAML
uses the clipboard and falls back to selecting the text; Download YAML
saves `<title>.yaml` where the browser allows downloads (the artifact
sandbox does not).

**Pinned by tests.** `viewer/tests/editor.test.mjs` (spacing, add,
delete, templates with hand-counted members, renumber, YAML, history, and
the 8 × 4 example drawn member by member equal to the committed Python
bundle); `frame3d/tests/test_editor_parity.py` (for every template and
section shape, the JavaScript YAML read by PyYAML and built by
`frame3d.viz.preview` gives the bundle the JavaScript built, to 1e-12).

#### 8.6.1 PLET base frame template

Entity names are the SSKM classes (`SubseaStructuresKnowledgeModel`,
`entity_definition_schema/`): BaseFrame has parts Bulkhead
(`base-frame-bulkhead`), YokeHinge (`base-frame-yoke-hinge`) and framing
Sections (`base-frame-framing`); BulkheadPipe is the connector piece built
into the bulkhead that joins the pipeline side to the structure
(`connector_entity_tree.yaml`). Each member carries its class in an
`entity` key, which the model file, the bundle and the viewer's info box
keep; the analysis does not read it.

Axes follow the SSKM PLET convention: X along the pipeline, which arrives
from −X; Z up. Origin: where the bulkhead pipe crosses the bulkhead beam.

| Part | Labels | Geometry | Entity |
|---|---|---|---|
| Bulkhead beam | BHB1, BHB2 | X = 0, Y −W/2 → 0 → W/2, split at the pipe | Bulkhead |
| Bulkhead pipe | BHP1, BHP2 | Y = 0, X −out → 0 → in, through the bulkhead beam's mid node; a zero length side is left out | BulkheadPipe |
| Side beams | SB1–SB12 | Y = ∓W/2, X 0 → L, split at every slider end and at the yoke hinge (stations 0, xa₀, xa₁, yx, xb₀, xb₁, L), SB1–SB6 on −Y | BaseFrame |
| End beam | EB1 | X = L | BaseFrame |
| Slider beams | PSC1–PSC8 | One on each side of each yoke hinge: A from yx − sga − sl to yx − sga, B from yx + sgb to yx + sgb + sl; centreline sw/2 outside the side beam's outer face. Each slider is two members split at its mid node (PSC1+2, PSC3+4 on −Y; PSC5+6, PSC7+8 on +Y) | SlideConnector |
| Slider links | PSL1–PSL8 | From the side beam node to the slider at each slider end | SlideConnector |
| Yoke hinges | YH1, YH2 | At X = yx on each side beam, outward in ∓Y from the side beam centreline to `ye` beyond its outer face (default 0.4 m), i.e. length = side beam plan half-width + ye | YokeHinge |

Slider beams are the beam model of the SSKM foundation tool's PSC
(`SSKM-Tools/foundation-loads/layout.js`: slide connector on the piping
module, a box welded to the module side, 0.2 m out, 0.2 m high, 2 m long,
two per side), here one each side of the yoke hinge, four in all. This is
the default way of modelling the slider beams of the piping module. The
mudmat-side MSC, the PS and PB pads and the module positions are not
modelled here. Defaults: sl 2 m, sga = sgb 1 m, sw 0.2 m, RHS 200 × 200 × 12;
with them the hinge default moves to yx = 4 m so both sliders fit on the
8 m frame.

Checks: L, W > 0; 0 < yx < L; ye > 0; sl, sw, sga, sgb > 0; the
bulkhead-side slider starts after X = 0 and the end-side slider ends
before X = L; out, in ≥ 0; in < L; each profile
one of RHS, I, CHS with all its dimensions. Default sizes are placeholders,
not a design.

Supports (default, editable afterwards with Edit → Support):

| Node | Fixity | Represents |
|---|---|---|
| Yoke hinge outer ends (2) | ux, uy, uz, named **Yoke hinge pin** | the yoke holding the frame at its hinges |
| Slider mid nodes (4) | uz, named **Slider bearing** | the slide connector bearing vertically on the mudmat side |

With these, the frame is stable: the two hinge pins leave only rotation
about the line joining them, which the four vertical slider supports
resist. A slider support is a linear two-way restraint; a negative
vertical reaction there (shown as "pulls down (uplift)" on the results
page) means a real sliding bearing would lift off, and the linear result
does not hold for that case. The grid is set to
the template's lines so further members can be drawn on them.

Not yet modelled from the SSKM PLET tree: bearing surfaces,
top frame, padeyes, mudmat, yoke arms beyond the hinge.

### 8.7 Load case page and browser analysis (D18)

The **Load case** button (header) opens a full-screen page over the
model; **← Back to model** returns. It works on the editor's model
(the draft, or the file open), so what it saves is one undo step, kept
in the draft and written in the YAML.

| Item | What |
|---|---|
| Load case name | Default **Installation-PipelineLoading Check** |
| Model and loads viewer | A 3D viewer of its own (3D, Plan, Front, Side, Fit, Labels) showing the model, its supports and the loads in the form as arrows, redrawn as you type: forces red, pointing at the node; moments purple, double-headed along the moment vector (right-hand rule). Arrow length fixed (22 % of the model size); labels give the values |
| Bulkhead pipe end loading | Node: default the bulkhead pipe's outer end (the free end of a BulkheadPipe member furthest towards −X); any node can be picked. Forces Fx, Fy, Fz in kN and moments Mx, My, Mz in kNm, global axes, right-hand rule |
| Material | E (GPa) and ν for all members; default 210 GPa, 0.3 (placeholder) |
| Supports | Listed; edited in Edit → Support |
| Save to model | Writes `load_cases` and `materials` into the model (4.5) |
| Run analysis | Saves, then runs `solve.js` in the browser |
| Results | Summary (largest displacement, displacement at the loaded node, largest von Mises stress, equilibrium residual, unknowns, time); reactions per support; members sorted by von Mises stress with internal forces at their worse end; deflected shape drawn over the model at an adjustable scale (default: largest displacement = 8 % of the model's largest dimension). **View on model** turns Solid off so the deflected centrelines show |

Below the summary, a **results viewer** shows the **stress contour** on
the true section surfaces (8.7.3), with a colour bar in MPa, a choice of
von Mises σvm or normal stress σx, and the deflected shape on request.
**Show only stresses above … MPa** greys every point whose |value| is
under the threshold (on the model) and leaves members whose peak is
under it out of the member table; the note under the colour bar says how
many members reach it. The colour bar keeps the full range.
Both page viewers are separate scenes on their own canvases, made from
the same scene.js and ui.js as the main viewer.

Results belong to the model as it was at Run; any later edit removes
them and the deflected shape, and the page asks for a new run.

### 8.8 Copy in SSKM-Tools (D19)

The viewer is also a tool of SSKM-Tools (`sreekx007/SSKM-Tools`, live at
`sreekx007.github.io/SSKM-Tools/frame-analysis/`). `tools/export_sskm.sh
<sskm-tools-dir> [<three-package-dir>]` makes the copy: it replaces
`frame-analysis/` with `viewer/index.html`, `src/` and `examples/`;
vendors the pinned three.js (three.module.js, three.core.js,
OrbitControls, CSS2DRenderer, LICENSE) into `vendor/three/` and points
the import map at it, so that copy loads nothing from other sites; and
adds a link back to the SSKM tools page and the SSKM accent colour.
Frame3D stays the source: change it here, run the script, commit there.

#### 8.7.1 Solver (`solve.js`, `frame3d/solve/static.py`)

12-DOF Timoshenko element of 6.1 (φ from the shear areas below),
transformation of 6.2 with the default local axes of 4.2, dense
assembly, supports by partition (D10), Gaussian elimination with
partial pivoting in Python. The viewer keeps a skyline (nodes in reverse
Cuthill-McKee order, L D L^T, no pivoting), so that plates with many
stiffeners solve in the browser; the parity tests compare the two. The
viewer solver can also find which one-way contacts open (openContacts:
condensed to the contacts, linear complementarity, principal pivoting); the
Python solver has no contacts and checks the result with the final supports. A pivot below 1e-10 of the largest diagonal stops the
run and names the DOF that is free to move ("a mechanism"); a node on no
member is named too. Reactions are K u − F at the fixed DOFs. Member end
forces f = k T u; internal forces at end i are −f_i, at end j +f_j
(tension, and the right-hand senses of 4.4, positive). The equilibrium
check sums applied loads and reactions, forces and moments about the
origin, relative to the largest load.

With loads on the member (6.5, 6.6) the end forces are f = k T u − f₀, f₀
the work-equivalent nodal forces, and the forces at a station x follow from
end i and the loads up to x (`forcesAt` in `field.js`, `forces_at` in
`beam.py`). Its worst stress is searched at 21 equally spaced stations and
at every point load; the result names the station. The maximum of a
moment curve that falls between two stations is missed by at most
w (L/40)² / 2, under 0.3 % of wL²/8.

Refused with a message, not ignored: releases, roll and reference
vectors, springs, prescribed displacements.

#### 8.7.2 Section properties for the solver (`props.js`, `frame3d/section/props.py`)

Axes as 4.3: b along local y, d along local z; Iy about y (uses d), Iz
about z (uses b).

| Shape | A, Iy, Iz | J | Asy / Asz | Torsion τ = T / Wt |
|---|---|---|---|---|
| RHS (d, b, tf, tw) | exact, sharp corners | Bredt: 4 Am² / ∮ds/t, mid-line box (b − tw) × (d − tf) | 2 tf (b − tw) / 2 tw (d − tf) | Wt = 2 Am min(tf, tw) |
| SHS | RHS with d = b, tf = tw = t | | | |
| CHS (D, t) | exact | 2 I | A/2 / A/2 | Wt = 2 I / (D/2) |
| I (d, b, tf, tw) | exact, no root radius | (2 b tf³ + (d − tf) tw³) / 3 | 5/6 · 2 b tf / (d − tf) tw | Wt = J / max(tf, tw) |
| T, LP (d, b, tf, tw) | exact; LP about axes parallel to its legs, I_yz left out (D20) | (b tf³ + (d − tf/2) tw³) / 3 | 5/6 · b tf / (d − tf/2) tw | Wt = J / max(tf, tw) |
| TI (d, b, tf, tw, bf, tb) | exact | (b tf³ + bf tb³ + (d − (tf + tb)/2) tw³) / 3 | 5/6 · (b tf + bf tb) / (d − (tf + tb)/2) tw | Wt = J / max(tf, tw, tb) |
| PL (b, t) | exact | b t³ / 6: the twist is shared by the strips of both directions | 5/6 · b t both ways | Wt = b t² / 6 |

Stress at each member end: σ = N/A + My z / Iy − Mz y / Iz, largest |σ|
over the four outline corners (box, I), the flange corners and the skirt
tip (T, LP) or round the outside (pipe,
|N|/A + √(My² + Mz²) r / I); τ = T / Wt; σvm = √(σ² + 3τ²). Conservative
(the largest σ and τ need not coincide) and without shear stress from
Vy, Vz. Without loads on the member, forces vary linearly along it and the
ends hold the extremes; with loads, see 8.7.1. For T and LP this is the
stress of the strip as a beam: bending of the plate itself between skirts
is a separate check.

#### 8.7.3 Stress contour (`field.js`)

Each member is drawn with 12 stations along it (a loaded one with those of
its worst-stress search) and coloured per vertex
by beam theory at that point of the outline:
σx(s, y, z) = N/A + My(s) z / Iy − Mz(s) y / Iz, with N, T constant and
My, Mz linear between the internal end values, or from the loads on the
member when it has any;
τ = |T| / Wt taken uniform; σvm = √(σx² + 3τ²). The contour's peak
therefore equals the member table's σvm. Colours are unlit, so a colour
on the model is the colour on the bar. Sequential map (blue → red, FEA
convention) for σvm from 0; diverging map for σx centred on zero (blue
compression, white zero, red tension). Drawn on the undeformed shape.
This is beam theory, not the D12 section-FE field, which replaces
pointStress when F2 brings sectionproperties.

**Not in E1.** Box select (E2), springs and prescribed displacements (E2), copy/repeat, mirror,
subdivide, auto-split at crossing nodes (E3), text commands and table
paste (E4), member roll and reference vectors.

---

## 9. Task cards

Each card ends DONE only when `tools/run_checks.sh` is green **and** its
VERIFY clause has produced recorded numbers in `docs/VALIDATION.md`
(the slay project's G8 rule, carried over).

| Card | Layer(s) | Builds | VERIFY |
|---|---|---|---|
| **F0** | all | Skeleton, registry, linter rules 1–2, gate | Linter passes clean and fails on each planted violation kind — **DONE 10 Dec 2026** |
| F1 | data | Material, units guard, schema dataclasses | Schema rejects unknown keys, bad refs, non-SI units |
| F2 | section | Library, property analysis, mesh, principal angle, boundary loop | A, I, J, A_s against closed form where one is exact (rect, CHS); mesh-convergence of J and A_s fixes the default mesh size; pin sectionproperties version |
| F3 | model, entry (reader) | Model objects, local axes, validation, YAML reader | Local-axis cases of 4.2 including vertical and rolled members |
| F4 | element | k_local, T, condensation, rigid links, FEFs (IIE) | V1, plus FEF at Φ = 0 equal to the EB closed forms |
| F5 | assemble, solve | Numbering, partition, springs, prescribed, splu, mechanism report, combinations | V2–V8 |
| F6 | post | End forces, stations, deflected shape, unit-field stress, equilibrium check | V9, V10 |
| F7 | viz, `viewer/` | Bundle writer; viewer `bundle`, `geom`, `field`; 3D view; section panel | V13, V14 |
| F8 | `viewer/`, viz | Orthographic four-pane layout, shared pan and zoom, slab filter, touch handling; matplotlib sheets | V13 |
| E1 | `viewer/` | Editor: grid and levels, working plane, tap-to-add, fills, supports, sections, templates, labels, undo, YAML out (8.6) | Node and parity tests; driven in headless Chromium at desktop and phone size — **DONE 28 Dec 2026** |
| E2 | `viewer/` | Box select; custom DOF supports, springs, prescribed displacements | — |
| E3 | `viewer/` | Copy/repeat, mirror, auto-split at crossing nodes | — |
| E4 | `viewer/` | Text commands, table paste | — |
| E5a | `viewer/`, viz | PLET base frame template (8.6.1); Split and Assign section tools; `entity` member key | Node tests (hand-counted members, nodes, connectivity, profiles, refusals, split, assign); parity test of a split and reassigned PLET through YAML into Python — **DONE 28 Dec 2026** |
| E5b | `viewer/` | ILT template from the user's definition | — |
| S5 | tools | `tools/export_sskm.sh`; Frame analysis added to SSKM-Tools `main` (2bbe30d) with vendored three.js, landing page entry and README row | SSKM copy served from its root with all other sites blocked: landing page → tool, PLET loads, analysis runs, contour drawn, link back, no console errors — **DONE 28 Dec 2026** |
| S4 | `viewer/`, viz | Supports section: named support conditions, editable in place (name, DOFs, nodes); form for node lists; Support tool applies the form; names in YAML, bundle (JS and Python), load case page and reactions; PLET supports named | Node test (grouping, group edit, name kept and cleared, empty fixity refused, node lists, YAML, round trip); parity through the regenerated example; driven in Chromium (rename, DOF change, new condition at two nodes, undo, names on the load case page) — **DONE 28 Dec 2026** |
| S3 | `viewer/` | Stress threshold filter (contour and member table); drafts matched to the open file by content, not title; template defaults versioned (PLET v2) | Driven in Chromium: threshold 25 MPa leaves 12 of 35 members, unticking restores all — **DONE 28 Dec 2026** |
| S2 | `viewer/` | Load case page: model-and-loads viewer with load arrows; results viewer with stress contour (σvm, σx), colour bar, deflected shape (8.7, 8.7.3) | Node: contour point stress = end stresses at the corners and by hand at root and mid-length; ranges, ramps, ticks; one value per extruded vertex. Driven in Chromium at 1200x900 and 390x844 with element screenshots; contour peak = table peak — **DONE 28 Dec 2026** |
| S1 | `viewer/`, section, element, solve | Browser linear elastic solver and Python twin (8.7.1, 8.7.2); load case page (8.7); PLET supports at hinge ends and slider mid nodes; RHS with separate flange and web thickness | Closed forms in Node and Python (Timoshenko cantilever in three directions, axial, torsion, propped beam 5P/16 and 3PL/16 to the shear-deformation margin, section properties by hand, unequal RHS); Python = browser on the PLET in two profile sets to 1e-9 (displacements, reactions, end forces, stresses); mechanism, missing material, unknown case, unsupported items refused; page driven in Chromium at desktop and phone size — **DONE 28 Dec 2026** |
| E8 | `viewer/` | PLET: four slider beams (PSC), one each side of each yoke hinge, linked to split side beams | Node tests (31 members, 27 nodes, slider and link geometry by hand, every link on a side beam node, parameters move them, sliders past either end refused); parity of a split, reassigned and moved PLET — **DONE 28 Dec 2026** |
| E7 | `viewer/` | Add node (at a point, or relative to a node with optional member); section editor (view, edit in place, rename, delete unused); remembered template values and sections | Node tests (add/delete lone nodes, lone node survives member delete, usage counts, update with rename and order kept, clash and missing dims refused, delete only unused); driven in Chromium — **DONE 28 Dec 2026** |
| E6 | `viewer/` | Move node tool with free ends following; Undo/Redo in the panel's top bar | Node tests (hinge root moves its tip; tip stays when unticked; merge, no-op and bad input refused; supports follow); parity after a move; driven at desktop and phone size — **DONE 28 Dec 2026** |
| F11 | `viewer/`, tools | GitHub Pages set-up; artifact publish route; one public example bundle | The example opens on a phone from both routes; recorded with screenshots |
| F9 | entry | Results file, CLI | Round-trip: write, read, identical arrays |
| F10 | — | Validation report | V11, V12 recorded |

---

## 10. Validation plan

| # | Case | Quantity | Reference | Tolerance |
|---|---|---|---|---|
| V1 | Single element, random geometry and orientation | Symmetry; exactly 6 zero eigenvalues (rigid-body modes); rest positive | Theory | zero eigenvalues ≤ 1e-12·λ_max |
| V2 | Cantilever, tip loads along y and z, EB and Timoshenko | Tip deflection and rotation | PL³/3EI + PL/(GA_s), PL²/2EI | 1e-10 relative |
| V3 | Cantilever, tip torque | Twist | TL/GJ | 1e-10 relative |
| V4 | Fixed-fixed, UDL; 1 element and 8 elements | End moments; mid-span deflection | wL²/12; wL⁴/384EI + wL²/(8GA_s) | 1e-10 relative |
| V5 | Any model under a random rigid rotation of the whole model | Local end forces, reactions in rotated frame | The unrotated run | 1e-9 relative |
| V6 | Propped cantilever by release; double-release mechanism | Reactions; rejection | Closed form; error raised | 1e-10 relative |
| V7 | Rigid offset vs explicit very stiff stub element | Displacements | The stub model | 1e-6 relative |
| V8 | Every case of every validation model | ΣR + ΣF_applied | Zero | 1e-9 of ΣF |
| V9 | Rectangle and I-section under each resultant alone | σ_x, τ at extreme fibres; sign of each | Formulas of 4.4; 1.5V/A (rect); Tr/J (CHS) | 1e-6 for σ_x; 2% for τ |
| V10 | Random resultants on each library section | Superposed unit fields vs direct sectionproperties call | Direct call | 1e-9 relative |
| V11 | McGuire, Gallagher & Ziemian, *Matrix Structural Analysis* 2nd ed., space-frame examples (selected at F10) | Displacements, end forces | Published values | to published precision |
| V12 | Three frames: 3D portal; multi-storey with skew and rolled members; frame with releases and offsets | Displacements, reactions, end forces | OpenSeesPy `elasticTimoshenkoBeam` | 1e-6 relative |
| V13 | Viewer scenes for the V12 frames | `geom` vertex and triangle counts; a headless-browser (Playwright, Chromium) render completes with no console error, plus a screenshot recorded | Expected counts | exact |
| V14 | Cross-language agreement: the same bundle through Python and through `viewer/src` under `node --test` | Extruded vertex positions; σ_x, τ, von Mises at every vertex for each case | The Python reference implementation in `viz` | 1e-5 relative (Float32 in the bundle) |

OpenSeesPy is a **validation dependency only** (D6). It is never imported by
frame3d. The V12 script lives in `tools/`, outside the linter's package
scope.

---

## 11. Open items and risks

| # | Item | Resolve at |
|---|---|---|
| O1 | sectionproperties sign conventions for M_xx, M_yy, V_x, V_y against 4.4: pinned by V9, not assumed | F2 / F6 |
| O2 | Shear-centre eccentricity not represented (5.5): flagged, not modelled | v2 |
| O3 | Warping not represented (5.5): torsion/bending ratio reported for open sections | v2 |
| O4 | Closed (22 Dec 2026): camera sync risk was specific to PyVista; with our own cameras it is ordinary pan and zoom code | — |
| O5 | Phone GPU limits: confirm a 400-member extruded model (about 1 M triangles) stays interactive on a mid-range phone; fallback is fewer outline points per ring on mobile | F7 |
| O6 | Headless render for V13: **resolved for start-up** (22 Dec 2026). `tools/smoke_viewer.mjs` starts the viewer in headless Chromium with SwiftShader WebGL, three.js r187, no console errors. The cloud container blocks the CDN host, so the script can serve the same pinned npm package locally (`THREE_LOCAL`). Still open: render of a full model | F7 |
| O7 | Bundle size against the 16 MB artifact limit for models with many cases; fallback is one bundle per case group | F7 |
| O8 | Projected (per horizontal length) distributed loads: needed for snow and roof loads | F4 or v2 |
| O9 | Section mesh size default: set by the F2 convergence study, not chosen now | F2 |

---

## 12. Reference material

| Source | Used for |
|---|---|
| W. McGuire, R. H. Gallagher, R. D. Ziemian, *Matrix Structural Analysis*, 2nd ed. (2000; free PDF from the authors) | Element, transformation, condensation, worked space-frame examples (V11) |
| J. S. Przemieniecki, *Theory of Matrix Structural Analysis* (1968) | Timoshenko frame stiffness (6.1) |
| R. D. Cook *et al.*, *Concepts and Applications of Finite Element Analysis*, 4th ed. | Work-equivalent loads, condensation |
| N. S. Trahair, *Flexural-Torsional Buckling of Structures* | Warping torsion (v2) |
| sectionproperties documentation | Section FE, stress output conventions (O1) |
| OpenSeesPy documentation, `geomTransf` and `elasticTimoshenkoBeam` | V12 cross-check, `vecxz` convention (4.2) |
| three.js documentation (threejs.org/docs), r187: `WebGLRenderer` viewports and scissor, `OrthographicCamera`, `BufferGeometry`, `Raycaster` | 8.3 |
| glTF 2.0 specification, buffer and accessor layout | 8.5 (pattern only) |
| GitHub Pages documentation | 8.3 hosting |

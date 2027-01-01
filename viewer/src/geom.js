// geom -- viewer module 2 of 5 (spec 8.3).
//
// OWNS: extrusion of each section's loops along its member, in the
// member's local frame -> flat-shaded triangle soup (positions + indices +
// per-vertex member index); end-cap loops for the scene to triangulate;
// centrelines; model bounds.
// PURE: no three.js, no DOM.
//
// Geometry of one point: P(s, y, z) = X_i + s ex + y ey + z ez, where
// (ex, ey, ez) are the rows of the member frame (spec 4.2, 6.2) and (y, z)
// a section loop point (spec 4.3).
//
// Normals: loops arrive exterior-CCW / holes-CW (frame3d/section/outline.py
// enforces it). For consecutive loop points a -> b and the member axis ex,
// the triangle (a0, b0, b1) has normal (b - a) x ex, which points OUT of the
// material for both: away from the section on the exterior, into the void
// on a hole. So the winding alone gives correct front faces; no normal is
// guessed.

function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function scale(a, k) { return [a[0] * k, a[1] * k, a[2] * k]; }

export function pointAt(origin, frame, s, y, z) {
  const [ex, ey, ez] = frame;
  return add(add(add(origin, scale(ex, s)), scale(ey, y)), scale(ez, z));
}

// Side walls of one member. Each quad gets its own four vertices so the
// scene can shade flat (crisp box edges); vertex sharing would smooth the
// corners of an RHS into a pillow.
export function extrudeMember(member, section, origin) {
  const st = member.stations;
  let nQuads = 0;
  for (const loop of section.loops) nQuads += loop.length * (st.length - 1);

  const positions = new Float32Array(nQuads * 4 * 3);
  const indices = new Uint32Array(nQuads * 6);
  let v = 0, t = 0;

  for (const loop of section.loops) {
    const n = loop.length;
    for (let k = 0; k < st.length - 1; k++) {
      for (let p = 0; p < n; p++) {
        const a = loop[p], b = loop[(p + 1) % n];
        const quad = [
          pointAt(origin, member.frame, st[k], a[0], a[1]),       // a0
          pointAt(origin, member.frame, st[k], b[0], b[1]),       // b0
          pointAt(origin, member.frame, st[k + 1], b[0], b[1]),   // b1
          pointAt(origin, member.frame, st[k + 1], a[0], a[1]),   // a1
        ];
        for (const q of quad) { positions.set(q, v * 3); v++; }
        const base = v - 4;
        indices.set([base, base + 1, base + 2, base, base + 2, base + 3], t);
        t += 6;
      }
    }
  }
  return { positions, indices };
}

// One value per vertex of extrudeMember's output, in the same order:
// f(s, y, z) at each quad corner. For vertex colours (stress contours).
export function extrudeField(member, section, f) {
  const st = member.stations, out = [];
  for (const loop of section.loops) {
    const n = loop.length;
    for (let k = 0; k < st.length - 1; k++) {
      for (let p = 0; p < n; p++) {
        const a = loop[p], b = loop[(p + 1) % n];
        out.push(f(st[k], a[0], a[1]), f(st[k], b[0], b[1]), f(st[k + 1], b[0], b[1]), f(st[k + 1], a[0], a[1]));
      }
    }
  }
  return out;
}

// End caps: the 2D loops plus where they sit. The scene triangulates the 2D
// polygon-with-holes and maps it through toWorld.
export function memberCaps(member, origin) {
  const st = member.stations;
  return [st[0], st[st.length - 1]].map((s, k) => ({
    s,
    outward: k === 0 ? -1 : +1,      // along ex
    toWorld: (y, z) => pointAt(origin, member.frame, s, y, z),
  }));
}

export function memberEnds(bundle, member) {
  const at = (n, o) => { const p = bundle.nodes.get(n); return o ? p.map((v, c) => v + o[c]) : p; };
  return [at(member.i, member.offset_i), at(member.j, member.offset_j)];
}

// Axis-aligned bounds of everything drawn: node positions widened by the
// largest section half-diagonal, so a fit-to-view never clips a flange.
export function modelBounds(bundle) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of bundle.nodes.values()) {
    for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], p[c]); hi[c] = Math.max(hi[c], p[c]); }
  }
  let r = 0;
  for (const s of bundle.sections) {
    for (const [y, z] of s.loops[0]) r = Math.max(r, Math.hypot(y, z));
  }
  if (!Number.isFinite(lo[0])) return { lo: [-1, -1, -1], hi: [1, 1, 1], pad: r };
  return { lo: lo.map(x => x - r), hi: hi.map(x => x + r), pad: r };
}

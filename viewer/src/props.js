// props -- pure viewer module (spec 5.4, 6; D18).
//
// OWNS: closed-form section properties for the frame solver, from a
// section's shape and dimensions in metres. Port of
// frame3d/section/props.py; the two are compared in
// frame3d/tests/test_solver_parity.py.
// PURE: no three.js, no DOM.
//
// Axes as everywhere else (spec 4.3): width b along local y, depth d along
// local z. Iy is the second moment about local y (bending in the x-z plane,
// uses d); Iz about local z (uses b). Asy, Asz are shear areas for shear
// along y and z.
//
// These are the closed forms of the shapes the editor offers to the solver
// (RHS, SHS, CHS, I, C, L). Exact for A, Iy, Iz of the sharp-cornered outlines
// the viewer draws. J and the shear areas are the usual engineering
// formulas -- Bredt for closed boxes, sum of b t^3 / 3 for the open I,
// plate shear areas -- and are not exact. sectionproperties (F2) replaces
// them later; V9 will compare.
//
// C and L: loads are taken to act through the shear centre (spec 5.5), so
// the twist a load through the centroid would add is not in the result, and
// neither is warping. L has Iyz != 0: alpha is the angle from y, z to its
// principal axes and I1, I2 are the second moments about them (D11). The
// element bends in those axes; forces and stresses stay in y, z.
//
// T and LP are strips of plate with a skirt under them (D20). LP is an
// angle, but one leg is part of a wide plate that stops it from bending
// sideways, so it bends about the axis parallel to the plate: Iyz is left
// out on purpose. A free angle is L. TI is T with a lower flange: a strip of
// plate with a flanged stiffener under it. An angle stiffener is taken as TI
// too, because the plate stops it from bending sideways.
//
// PL is a strip of a plate that is modelled as a grid of strips both ways. Its
// J is b t^3 / 6, half of a free flat bar: the twist of the plate is shared by
// the two sets of strips (Hambly, Bridge Deck Behaviour, slab grillage).
// Poisson coupling is left out: in a square simply supported panel the moment
// is 11 % low, in a long panel it is close to exact.
//
// FB is one free solid rectangle, a flat bar or a thick plate on edge. J is
// the series of Saint-Venant cut after its fifth-power term (Roark), and
// Wt = J / thickness.

export const SOLVER_SHAPES = ['RHS', 'SHS', 'CHS', 'I', 'C', 'L', 'T', 'LP', 'TI', 'PL', 'FB'];

function rhsProps(d, b, tf, tw) {
  const hi = d - 2 * tf, bi = b - 2 * tw;
  const A = b * d - bi * hi;
  const Iy = (b * d ** 3 - bi * hi ** 3) / 12;
  const Iz = (d * b ** 3 - hi * bi ** 3) / 12;
  // Bredt: mid-line box (b - tw) x (d - tf), flanges tf, webs tw.
  const bm = b - tw, dm = d - tf, Am = bm * dm;
  const J = 4 * Am ** 2 / (2 * bm / tf + 2 * dm / tw);
  return {
    A, Iy, Iz, J,
    Asy: 2 * tf * bm,              // flanges carry shear along y
    Asz: 2 * tw * dm,              // webs carry shear along z
    Wt: 2 * Am * Math.min(tf, tw), // tau = T / Wt (Bredt, thinnest plate)
    fibre: 'corners', ymax: b / 2, zmax: d / 2,
  };
}

// T or LP: flange b x tf on top, web tw x (d - tf) under its middle or
// under its -y edge.
function stripProps(shape, { d, b, tf, tw }) {
  const h = d - tf, A1 = b * tf, A2 = h * tw, A = A1 + A2;
  const z1 = d - tf / 2, z2 = h / 2, y2 = shape === 'T' ? 0 : -(b - tw) / 2;
  const yc = A2 * y2 / A, zc = (A1 * z1 + A2 * z2) / A;
  const Iy = b * tf ** 3 / 12 + A1 * (z1 - zc) ** 2 + tw * h ** 3 / 12 + A2 * (z2 - zc) ** 2;
  const Iz = tf * b ** 3 / 12 + A1 * yc ** 2 + h * tw ** 3 / 12 + A2 * (y2 - yc) ** 2;
  const J = (b * tf ** 3 + (d - tf / 2) * tw ** 3) / 3;
  return { shape, A, Iy, Iz, J, Asy: 5 / 6 * b * tf, Asz: (d - tf / 2) * tw,
           Wt: J / Math.max(tf, tw), fibre: 'points',
           pts: [[-b / 2, d], [b / 2, d], [y2 - tw / 2, 0], [y2 + tw / 2, 0]].map(([y, z]) => [y - yc, z - zc]) };
}

// TI: plate strip b x tf on top, web tw, lower flange bf x tb.
function flangedProps({ d, b, tf, tw, bf, tb }) {
  const h = d - tf - tb, dw = d - (tf + tb) / 2;
  const parts = [[b * tf, d - tf / 2, tf, b], [h * tw, tb + h / 2, h, tw], [bf * tb, tb / 2, tb, bf]];
  const A = parts.reduce((s, [a]) => s + a, 0), zc = parts.reduce((s, [a, z]) => s + a * z, 0) / A;
  const Iy = parts.reduce((s, [a, z, v]) => s + a * v ** 2 / 12 + a * (z - zc) ** 2, 0);
  const Iz = parts.reduce((s, [a, , , w]) => s + a * w ** 2 / 12, 0);
  const J = (b * tf ** 3 + bf * tb ** 3 + dw * tw ** 3) / 3;
  return { shape: 'TI', A, Iy, Iz, J, Asy: 5 / 6 * (b * tf + bf * tb), Asz: dw * tw,
           Wt: J / Math.max(tf, tw, tb), fibre: 'points',
           pts: [[-b / 2, d], [b / 2, d], [-bf / 2, 0], [bf / 2, 0]].map(([y, z]) => [y, z - zc]) };
}

// Channel: web tw at the -y side, flanges b x tf towards +y.
function channelProps({ d, b, tf, tw }) {
  const h = d - 2 * tf, A1 = 2 * b * tf, A2 = h * tw, A = A1 + A2;
  const yc = (A1 * b / 2 + A2 * tw / 2) / A;
  const Iy = (b * d ** 3 - (b - tw) * h ** 3) / 12;
  const Iz = 2 * tf * b ** 3 / 12 + A1 * (b / 2 - yc) ** 2 + h * tw ** 3 / 12 + A2 * (tw / 2 - yc) ** 2;
  const J = (2 * b * tf ** 3 + (d - tf) * tw ** 3) / 3;
  return { shape: 'C', A, Iy, Iz, J, Asy: 5 / 6 * A1, Asz: (d - tf) * tw, Wt: J / Math.max(tf, tw),
           fibre: 'points', pts: [[-yc, -d / 2], [b - yc, -d / 2], [b - yc, d / 2], [-yc, d / 2]] };
}

// Angle: legs b along +y and d along +z from the outer corner.
function angleProps({ d, b, t }) {
  const h = d - t, A1 = b * t, A2 = h * t, A = A1 + A2;
  const y1 = b / 2, z1 = t / 2, y2 = t / 2, z2 = t + h / 2;
  const yc = (A1 * y1 + A2 * y2) / A, zc = (A1 * z1 + A2 * z2) / A;
  const Iy = b * t ** 3 / 12 + A1 * (z1 - zc) ** 2 + t * h ** 3 / 12 + A2 * (z2 - zc) ** 2;
  const Iz = t * b ** 3 / 12 + A1 * (y1 - yc) ** 2 + h * t ** 3 / 12 + A2 * (y2 - yc) ** 2;
  const Iyz = A1 * (y1 - yc) * (z1 - zc) + A2 * (y2 - yc) * (z2 - zc);
  const alpha = 0.5 * Math.atan2(2 * Iyz, Iz - Iy), c = Math.cos(alpha), s = Math.sin(alpha);
  const J = (b + d - t) * t ** 3 / 3, As = 5 / 12 * A;     // half of the area each way
  return { shape: 'L', A, Iy, Iz, Iyz, alpha,
           I1: c * c * Iy - 2 * c * s * Iyz + s * s * Iz, I2: s * s * Iy + 2 * c * s * Iyz + c * c * Iz,
           J, Asy: As, Asz: As, Wt: J / t, fibre: 'points',
           pts: [[0, 0], [b, 0], [b, t], [t, d], [0, d]].map(([y, z]) => [y - yc, z - zc]) };
}

// Normal stress from My, Mz at (y, z), for any section: the plane of stress
// a + by y + bz z whose moments are My and Mz. My z / Iy - Mz y / Iz when
// Iyz = 0.
export function bendingStress(p, My, Mz, y, z) {
  const Iyz = p.Iyz ?? 0;
  if (!Iyz) return My * z / p.Iy - Mz * y / p.Iz;
  const D = p.Iy * p.Iz - Iyz * Iyz;
  return ((My * p.Iz + Mz * Iyz) * z - (Mz * p.Iy + My * Iyz) * y) / D;
}

export function sectionProps(sec) {
  const { shape } = sec;
  if (shape === 'RHS') {
    const tf = sec.tf ?? sec.t, tw = sec.tw ?? sec.t;
    return { shape, ...rhsProps(sec.d, sec.b, tf, tw) };
  }
  if (shape === 'SHS') return { shape, ...rhsProps(sec.b, sec.b, sec.t, sec.t) };
  if (shape === 'CHS') {
    const { D, t } = sec, Di = D - 2 * t;
    const A = Math.PI / 4 * (D ** 2 - Di ** 2);
    const I = Math.PI / 64 * (D ** 4 - Di ** 4);
    return { shape, A, Iy: I, Iz: I, J: 2 * I, Asy: A / 2, Asz: A / 2,
             Wt: 2 * I / (D / 2), fibre: 'round', r: D / 2 };
  }
  if (shape === 'I') {
    const { d, b, tf, tw } = sec, hw = d - 2 * tf;
    const A = 2 * b * tf + hw * tw;
    const Iy = (b * d ** 3 - (b - tw) * hw ** 3) / 12;
    const Iz = (2 * tf * b ** 3 + hw * tw ** 3) / 12;
    const J = (2 * b * tf ** 3 + (d - tf) * tw ** 3) / 3;
    return { shape, A, Iy, Iz, J,
             Asy: 5 / 6 * 2 * b * tf, Asz: (d - tf) * tw,
             Wt: J / Math.max(tf, tw), fibre: 'corners', ymax: b / 2, zmax: d / 2 };
  }
  if (shape === 'C') return channelProps(sec);
  if (shape === 'L') return angleProps(sec);
  if (shape === 'T' || shape === 'LP') return stripProps(shape, sec);
  if (shape === 'PL') {
    const { b, t } = sec;
    return { shape, A: b * t, Iy: b * t ** 3 / 12, Iz: t * b ** 3 / 12, J: b * t ** 3 / 6,
             Asy: 5 / 6 * b * t, Asz: 5 / 6 * b * t, Wt: b * t ** 2 / 6, fibre: 'corners', ymax: b / 2, zmax: t / 2 };
  }
  if (shape === 'FB') {
    const { d, b } = sec, big = Math.max(d, b), t = Math.min(d, b);
    const J = big * t ** 3 * (1 / 3 - 0.21 * t / big * (1 - (t / big) ** 4 / 12));
    return { shape, A: b * d, Iy: b * d ** 3 / 12, Iz: d * b ** 3 / 12, J,
             Asy: 5 / 6 * b * d, Asz: 5 / 6 * b * d, Wt: J / t, fibre: 'corners', ymax: b / 2, zmax: d / 2 };
  }
  if (shape === 'TI') return flangedProps(sec);
  throw new Error(`${shape} sections are not in the solver yet; use ${SOLVER_SHAPES.join(', ')}`);
}

// Largest |normal stress| over the section for internal forces N, My, Mz:
// sigma = N/A + bendingStress, at the four outline corners of a
// box or I (the outer points of C, L, T, LP), or round the outside of a pipe. Torsional shear tau = T / Wt.
// Von Mises of the two together, sqrt(s^2 + 3 t^2) -- conservative, as the
// largest sigma and tau need not be at the same point; shear from Vy, Vz
// is not included.
export function endStress(p, { N, T, My, Mz }) {
  let s;
  if (p.fibre === 'round') {
    s = Math.abs(N) / p.A + Math.hypot(My, Mz) * p.r / p.Iy;
  } else {
    s = 0;
    for (const [y, z] of p.pts ?? [-p.ymax, p.ymax].flatMap(a => [-p.zmax, p.zmax].map(b => [a, b]))) {
      s = Math.max(s, Math.abs(N / p.A + bendingStress(p, My, Mz, y, z)));
    }
  }
  const tau = Math.abs(T) / p.Wt;
  return { sigma: s, tau, vm: Math.sqrt(s * s + 3 * tau * tau) };
}

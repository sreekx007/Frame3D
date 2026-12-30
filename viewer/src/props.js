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
// (RHS, SHS, CHS, I). Exact for A, Iy, Iz of the sharp-cornered outlines
// the viewer draws. J and the shear areas are the usual engineering
// formulas -- Bredt for closed boxes, sum of b t^3 / 3 for the open I,
// plate shear areas -- and are not exact. sectionproperties (F2) replaces
// them later; V9 will compare. C and L are refused: their shear centre is
// off the centroid and L's principal axes are not y, z (D11), which the
// element does not yet represent.
//
// T and LP are strips of plate with a skirt under them (D20). LP is an
// angle, but one leg is part of a wide plate that stops it from bending
// sideways, so it bends about the axis parallel to the plate: Iyz is left
// out on purpose. A free angle is a different thing, and stays refused.

export const SOLVER_SHAPES = ['RHS', 'SHS', 'CHS', 'I', 'T', 'LP'];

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
  if (shape === 'T' || shape === 'LP') return stripProps(shape, sec);
  throw new Error(`${shape} sections are not in the solver yet (shear centre / principal axes); use ${SOLVER_SHAPES.join(', ')}`);
}

// Largest |normal stress| over the section for internal forces N, My, Mz:
// sigma = N/A + My z / Iy - Mz y / Iz, at the four outline corners of a
// box or I, or round the outside of a pipe. Torsional shear tau = T / Wt.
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
      s = Math.max(s, Math.abs(N / p.A + My * z / p.Iy - Mz * y / p.Iz));
    }
  }
  const tau = Math.abs(T) / p.Wt;
  return { sigma: s, tau, vm: Math.sqrt(s * s + 3 * tau * tau) };
}

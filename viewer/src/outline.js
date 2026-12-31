// outline -- pure viewer module (spec 8.3, 8.6).
//
// A line-for-line port of frame3d/section/outline.py, so that the editor
// can build a viewer bundle in the browser without a Python round trip.
// Same shapes, same parameter names (metres), same point order, same
// winding (exterior CCW, holes CW) and the same centring on the centroid.
//
// Two copies of one algorithm can drift, so viewer/tests/editor.test.mjs
// compares this module against the bundle the Python generator committed
// (viewer/examples/rect_frame_8x4.json) and against Python's closed forms.
// The Python module is the reference; if they disagree, this one is wrong.

export function signedArea(loop) {
  let a = 0;
  for (let k = 0; k < loop.length; k++) {
    const [y0, z0] = loop[k], [y1, z1] = loop[(k + 1) % loop.length];
    a += y0 * z1 - y1 * z0;
  }
  return 0.5 * a;
}

function firstMoments(loop) {
  let a = 0, sy = 0, sz = 0;
  for (let k = 0; k < loop.length; k++) {
    const [y0, z0] = loop[k], [y1, z1] = loop[(k + 1) % loop.length];
    const c = y0 * z1 - y1 * z0;
    a += c; sy += (y0 + y1) * c; sz += (z0 + z1) * c;
  }
  return [0.5 * a, sy / 6, sz / 6];
}

function wind(loop, ccw) {
  const l = loop.map(([y, z]) => [+y, +z]);
  return (signedArea(l) > 0) !== ccw ? l.reverse() : l;
}

function centred(shape, exterior, holes = []) {
  const loops = [wind(exterior, true), ...holes.map(h => wind(h, false))];
  let a = 0, sy = 0, sz = 0;
  for (const l of loops) { const [da, dy, dz] = firstMoments(l); a += da; sy += dy; sz += dz; }
  const cy = sy / a, cz = sz / a;
  const shifted = loops.map(l => l.map(([y, z]) => [y - cy, z - cz]));
  return { shape, exterior: shifted[0], holes: shifted.slice(1) };
}

function positive(shape, dims) {
  for (const [k, v] of Object.entries(dims)) {
    if (!(typeof v === 'number' && Number.isFinite(v) && v > 0)) {
      throw new Error(`${shape}: ${k} must be a positive number, got ${v}`);
    }
  }
}

const rect = (b, d) => [[-b / 2, -d / 2], [b / 2, -d / 2], [b / 2, d / 2], [-b / 2, d / 2]];

// Flange plates tf (top and bottom), web plates tw (sides). fromParams
// also takes one wall t for both, as RHS files have always been written.
export function rhs({ d, b, tf, tw }) {
  positive('RHS', { d, b, tf, tw });
  if (2 * tf >= d || 2 * tw >= b) throw new Error(`RHS: walls tf=${tf}, tw=${tw} leave no hole in ${b} x ${d}`);
  return centred('RHS', rect(b, d), [rect(b - 2 * tw, d - 2 * tf)]);
}

export function shs({ b, t }) {
  return { ...rhs({ d: b, b, tf: t, tw: t }), shape: 'SHS' };
}

export function chs({ D, t }, nSeg = 48) {
  positive('CHS', { D, t });
  if (2 * t >= D) throw new Error(`CHS: wall t=${t} leaves no bore in D=${D}`);
  const ro = D / 2, ri = D / 2 - t;
  const ang = Array.from({ length: nSeg }, (_, k) => 2 * Math.PI * k / nSeg);
  return centred('CHS', ang.map(a => [ro * Math.cos(a), ro * Math.sin(a)]),
                 [ang.map(a => [ri * Math.cos(a), ri * Math.sin(a)])]);
}

export function iSection({ d, b, tf, tw }) {
  positive('I', { d, b, tf, tw });
  if (2 * tf >= d || tw >= b) throw new Error('I: flanges or web do not fit the overall size');
  const y = b / 2, z = d / 2, w = tw / 2;
  return centred('I', [[-y, -z], [y, -z], [y, -z + tf], [w, -z + tf], [w, z - tf],
    [y, z - tf], [y, z], [-y, z], [-y, z - tf], [-w, z - tf], [-w, -z + tf], [-y, -z + tf]]);
}

export function channel({ d, b, tf, tw }) {
  positive('C', { d, b, tf, tw });
  if (2 * tf >= d || tw >= b) throw new Error('C: flanges or web do not fit the overall size');
  const z = d / 2;
  return centred('C', [[0, -z], [b, -z], [b, -z + tf], [tw, -z + tf], [tw, z - tf],
    [b, z - tf], [b, z], [0, z]]);
}

export function angle({ d, b, t }) {
  positive('L', { d, b, t });
  if (t >= Math.min(b, d)) throw new Error('L: thickness does not fit the legs');
  return centred('L', [[0, 0], [b, 0], [b, t], [t, t], [t, d], [0, d]]);
}

export function tee({ d, b, tf, tw }) {
  positive('T', { d, b, tf, tw });
  if (tf >= d || tw > b) throw new Error('T: flange or web does not fit the overall size');
  const y = b / 2, w = tw / 2, z = d - tf;
  return centred('T', [[-w, 0], [w, 0], [w, z], [y, z], [y, d], [-y, d], [-y, z], [-w, z]]);
}

export function plateEdge({ d, b, tf, tw }) {
  positive('LP', { d, b, tf, tw });
  if (tf >= d || tw >= b) throw new Error('LP: flange or web does not fit the overall size');
  const z = d - tf;
  return centred('LP', [[0, 0], [tw, 0], [tw, z], [b, z], [b, d], [0, d]]);
}

export function flangedTee({ d, b, tf, tw, bf, tb }) {
  positive('TI', { d, b, tf, tw, bf, tb });
  if (tf + tb >= d || tw > b || tw > bf) throw new Error('TI: flanges or web do not fit the overall size');
  const y = b / 2, w = tw / 2, f = bf / 2, z = d - tf;
  return centred('TI', [[-f, 0], [f, 0], [f, tb], [w, tb], [w, z], [y, z], [y, d], [-y, d],
    [-y, z], [-w, z], [-w, tb], [-f, tb]]);
}

export function plateStrip({ b, t }) {
  positive('PL', { b, t });
  const y = b / 2, z = t / 2;
  return centred('PL', [[-y, -z], [y, -z], [y, z], [-y, z]]);
}

export function flatBar({ d, b }) {
  positive('FB', { d, b });
  const y = b / 2, z = d / 2;
  return centred('FB', [[-y, -z], [y, -z], [y, z], [-y, z]]);
}

// Shape key -> builder and its parameter names, as outline.py's LIBRARY.
export const LIBRARY = {
  RHS: [rhs, ['d', 'b', 'tf', 'tw']],
  SHS: [shs, ['b', 't']],
  CHS: [chs, ['D', 't']],
  I:   [iSection, ['d', 'b', 'tf', 'tw']],
  C:   [channel, ['d', 'b', 'tf', 'tw']],
  L:   [angle, ['d', 'b', 't']],
  T:   [tee, ['d', 'b', 'tf', 'tw']],
  LP:  [plateEdge, ['d', 'b', 'tf', 'tw']],
  PL:  [plateStrip, ['b', 't']],
  FB:  [flatBar, ['d', 'b']],
  TI:  [flangedTee, ['d', 'b', 'tf', 'tw', 'bf', 'tb']],
};

// RHS given as {d, b, t}: the same as tf = tw = t.
export function canonical(shape, params) {
  if (shape !== 'RHS' || !('t' in params)) return params;
  if ('tf' in params || 'tw' in params) throw new Error('RHS: give t, or tf and tw, not both');
  const { t, ...rest } = params;
  return { ...rest, tf: t, tw: t };
}

export function fromParams(shape, params) {
  if (!(shape in LIBRARY)) throw new Error(`unknown section shape ${shape}`);
  const [fn, names] = LIBRARY[shape];
  params = canonical(shape, params);
  const extra = Object.keys(params).filter(k => !names.includes(k));
  const missing = names.filter(k => !(k in params));
  if (extra.length || missing.length) {
    throw new Error(`${shape}: expected ${names.join(', ')}; missing [${missing}], unknown [${extra}]`);
  }
  return fn(params);
}

export function area(o) {
  return signedArea(o.exterior) + o.holes.reduce((s, h) => s + signedArea(h), 0);
}

export function bounds(o) {
  const ys = o.exterior.map(p => p[0]), zs = o.exterior.map(p => p[1]);
  return [Math.min(...ys), Math.max(...ys), Math.min(...zs), Math.max(...zs)];
}

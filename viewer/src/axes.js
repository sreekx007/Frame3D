// axes -- pure viewer module (spec 4.2, 8.6).
//
// Port of frame3d/model/axes.py: member local axes by the OpenSees vecxz
// rule. Rows x, y, z in global coordinates. Checked against the Python
// output in viewer/tests/editor.test.mjs.

export const VERTICAL_TOL = 1e-6;
export const PARALLEL_TOL = 1e-6;

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = a => Math.hypot(a[0], a[1], a[2]);
const scale = (a, k) => a.map(x => x * k);

export function localAxes(xi, xj, ref = null, roll = 0) {
  const d = [xj[0] - xi[0], xj[1] - xi[1], xj[2] - xi[2]];
  const L = norm(d);
  if (!(L > 0)) throw new Error('zero-length member: the two nodes coincide');
  const ex = scale(d, 1 / L);
  let v;
  if (ref == null) {
    v = Math.hypot(ex[0], ex[1]) < Math.sin(VERTICAL_TOL) ? [1, 0, 0] : [0, 0, 1];
  } else {
    const nv = norm(ref);
    if (!(nv > 0)) throw new Error('reference vector has zero length');
    v = scale(ref, 1 / nv);
  }
  const y = cross(v, ex);
  const ny = norm(y);
  if (ny < PARALLEL_TOL) throw new Error('reference vector is parallel to the member');
  let ey = scale(y, 1 / ny);
  let ez = cross(ex, ey);
  if (roll) {
    const c = Math.cos(roll), s = Math.sin(roll);
    [ey, ez] = [ey.map((q, i) => c * q + s * ez[i]), ez.map((q, i) => -s * ey[i] + c * q)];
  }
  return [ex, ey, ez];
}

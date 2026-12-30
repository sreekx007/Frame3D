// scene -- viewer module 4 of 5 (spec 8.3).
//
// OWNS: three.js objects -- renderer, meshes, edges, centrelines, support
// symbols, local-axis triads, labels, the perspective and three
// orthographic cameras, and the four-pane layout. First module allowed to
// import three.js.
//
// Z is up everywhere (spec 4.2). Every camera's `up` is set explicitly;
// three.js defaults to Y-up and would silently tip the model on its side.

import * as THREE from 'three';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { extrudeField, extrudeMember, memberCaps, memberEnds, modelBounds } from './geom.js';

// Orthographic views (spec 8.3 table). `dir` is where the camera sits
// relative to the model centre; `up` is screen-up. Screen-right follows as
// up x dir: plan +X, front +X, side +Y -- as the table requires.
export const ORTHO_VIEWS = {
  plan:  { dir: [0, 0, 1],  up: [0, 1, 0] },
  front: { dir: [0, -1, 0], up: [0, 0, 1] },
  side:  { dir: [1, 0, 0],  up: [0, 0, 1] },
};

// Four-pane layout: [view, x0, y0] as fractions of the canvas, y measured
// from the BOTTOM (WebGL viewport convention). Plan above front, side
// beside front: third angle (spec 8.3).
const QUAD = [
  ['plan', 0.0, 0.5], ['iso', 0.5, 0.5],
  ['front', 0.0, 0.0], ['side', 0.5, 0.0],
];

export function createScene(canvas, labelHost) {
  // Colours come from the canvas, so a page can set them for one viewer only.
  const css = name => getComputedStyle(canvas).getPropertyValue(name).trim();
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  const labels = new CSS2DRenderer({ element: labelHost });

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f98, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(0.6, -1.0, 1.4);
  scene.add(sun);

  const persp = new THREE.PerspectiveCamera(40, 1, 0.01, 1e5);
  persp.up.set(0, 0, 1);
  const ortho = {};
  for (const [k, v] of Object.entries(ORTHO_VIEWS)) {
    const c = new THREE.OrthographicCamera(-1, 1, 1, -1, -1e5, 1e5);
    c.up.set(...v.up);
    ortho[k] = c;
  }

  const groups = {
    solid: new THREE.Group(), edges: new THREE.Group(), lines: new THREE.Group(),
    supports: new THREE.Group(), triads: new THREE.Group(), labels: new THREE.Group(),
    loads: new THREE.Group(),
  };
  Object.values(groups).forEach(g => scene.add(g));

  // Owned by the editor (editor.js): grid lines, grid points, the pending
  // first point of a member. load() never clears it.
  const overlay = new THREE.Group();
  overlay.renderOrder = 20;
  scene.add(overlay);

  // Owned by the load case page (loads.js): the deflected shape. load()
  // never clears it either; the page clears it when results go stale.
  const results = new THREE.Group();
  results.renderOrder = 21;
  scene.add(results);
  const resultMat = new THREE.LineBasicMaterial({ color: 0xd0392b, depthTest: false });
  function setResultLines(lines) {
    for (const o of [...results.children]) { o.geometry?.dispose(); results.remove(o); }
    for (const pts of lines ?? []) {
      const g = new THREE.BufferGeometry().setFromPoints(pts.map(p => new THREE.Vector3(...p)));
      results.add(new THREE.Line(g, resultMat));
    }
  }

  const state = { view: 'iso', bounds: null };
  const size = new THREE.Vector2();

  function applyTheme() {
    scene.background = new THREE.Color(css('--bg') || '#f6f7f9');
  }
  applyTheme();

  function clear() {
    for (const g of Object.values(groups)) {
      for (const o of [...g.children]) {
        o.traverse(c => { c.geometry?.dispose?.(); });
        if (o.element) o.element.remove();          // CSS2D label div
        g.remove(o);
      }
    }
  }

  function label(text, pos, cls) {
    const div = document.createElement('div');
    div.className = `lbl ${cls}`;
    div.textContent = text;
    const o = new CSS2DObject(div);
    o.position.copy(pos);
    return o;
  }

  // opts.keepCamera: rebuild the model without moving the view (the editor
  // reloads after every change; a view that jumped on each tap would be
  // unusable). opts.extraPoints: more points the bounds must include, such
  // as the editor's grid, so an empty model still frames its grid.
  function load(bundle, opts = {}) {
    clear();
    const b = state.bounds = withPoints(bundle.nodes.size ? modelBounds(bundle) : null,
                                        opts.extraPoints ?? [], modelBounds(bundle).pad);
    const span = Math.max(...b.hi.map((h, i) => h - b.lo[i]));

    const steel = new THREE.MeshStandardMaterial({
      color: css('--member') || '#8fa3b8', metalness: 0.15, roughness: 0.55,
      side: THREE.DoubleSide,
      // Push faces back a little so the edge lines draw cleanly on top.
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    });
    // One material per display colour (member.color), so parts can be told apart.
    const tinted = new Map();
    const steelOf = m => {
      if (!/^#[0-9a-f]{6}$/i.test(m.color ?? '')) return steel;
      if (!tinted.has(m.color)) { const t = steel.clone(); t.color.set(m.color); tinted.set(m.color, t); }
      return tinted.get(m.color);
    };
    // Stress contour (opts.colour(memberId, s, y, z) -> [r, g, b]): per-vertex
    // colours on the true section surface, unlit so a colour on the model
    // is the colour on the bar; the edge lines carry the shape.
    const colourMat = new THREE.MeshBasicMaterial({
      vertexColors: true, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    });
    const paint = (geo, cols) => geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(cols.flat()), 3));
    const edgeMat = new THREE.LineBasicMaterial({ color: css('--edge') || '#2b3440' });
    const lineMat = new THREE.LineBasicMaterial({ color: css('--line') || '#c0392b' });

    for (const m of bundle.members) {
      const sec = bundle.sections[m.section];
      const [pi, pj] = memberEnds(bundle, m);

      // Side walls (geom.js); per-quad vertices, so normals come out flat.
      const g = extrudeMember(m, sec, pi);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
      geo.setIndex(new THREE.BufferAttribute(g.indices, 1));
      geo.computeVertexNormals();
      if (opts.colour) paint(geo, extrudeField(m, sec, (s, y, z) => opts.colour(m.id, s, y, z)));
      const mesh = new THREE.Mesh(geo, opts.colour ? colourMat : steelOf(m));
      mesh.userData.member = m.id;
      groups.solid.add(mesh);
      groups.edges.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 20), edgeMat));

      // End caps: triangulate the polygon-with-holes in 2D, place in 3D.
      const contour = sec.loops[0].map(([y, z]) => new THREE.Vector2(y, z));
      const holes = sec.loops.slice(1).map(h => h.map(([y, z]) => new THREE.Vector2(y, z)));
      const tris = THREE.ShapeUtils.triangulateShape(contour, holes);
      const flat = [contour, ...holes].flat();
      for (const cap of memberCaps(m, pi)) {
        const pos = new Float32Array(flat.length * 3);
        flat.forEach((p, k) => pos.set(cap.toWorld(p.x, p.y), 3 * k));
        const cg = new THREE.BufferGeometry();
        cg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        cg.setIndex(tris.flat());
        cg.computeVertexNormals();
        if (opts.colour) paint(cg, flat.map(q => opts.colour(m.id, cap.s, q.x, q.y)));
        const capMesh = new THREE.Mesh(cg, opts.colour ? colourMat : steelOf(m));
        capMesh.userData.member = m.id;
        groups.solid.add(capMesh);
      }

      // Centreline.
      groups.lines.add(new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...pi), new THREE.Vector3(...pj)]),
        lineMat));

      // Local-axis triad at mid-length: x red, y green, z blue (spec 4.2).
      // Drawn on top of the solid so it is visible inside a closed section.
      const mid = new THREE.Vector3(...pi).lerp(new THREE.Vector3(...pj), 0.5);
      const len = Math.max(Math.min(0.25 * m.length, 0.08 * span), 2.5 * b.pad);
      [[0, 0xd0392b], [1, 0x27ae60], [2, 0x2e6fd8]].forEach(([r, col]) => {
        const a = new THREE.ArrowHelper(new THREE.Vector3(...m.frame[r]), mid, len, col, 0.22 * len, 0.1 * len);
        a.traverse(o => { if (o.material) { o.material.depthTest = false; o.renderOrder = 10; } });
        groups.triads.add(a);
      });

      groups.labels.add(label(m.id, mid, 'member'));
    }

    for (const [id, p] of bundle.nodes) groups.labels.add(label(id, new THREE.Vector3(...p), 'node'));
    for (const o of groups.labels.children) o.visible = groups.labels.visible;

    // Support symbols, sized to the model, below the section.
    const sz = Math.max(0.04 * span, 1.5 * b.pad);
    const supMat = new THREE.MeshStandardMaterial({ color: css('--support') || '#d68910' });
    for (const s of bundle.supports) {
      const p = new THREE.Vector3(...bundle.nodes.get(s.node));
      let obj;
      if (s.kind === 'fixed') obj = new THREE.Mesh(new THREE.BoxGeometry(sz, sz, 0.35 * sz), supMat);
      else if (s.kind === 'roller') obj = new THREE.Mesh(new THREE.SphereGeometry(0.4 * sz, 16, 12), supMat);
      else {
        obj = new THREE.Mesh(new THREE.ConeGeometry(0.5 * sz, sz, 4), supMat);
        obj.rotation.x = Math.PI / 2;        // cone axis Y -> Z, apex up
      }
      obj.position.copy(p).add(new THREE.Vector3(0, 0, -b.pad - 0.5 * sz));
      groups.supports.add(obj);
    }
    if (!opts.keepCamera) fit();
  }

  // Load arrows (load case page). Each non-zero component is one arrow of
  // a fixed length (a share of the model size -- forces and moments have
  // no common scale), labelled with its value. Forces point AT the node;
  // moments are double-headed arrows along the moment vector (right-hand
  // rule) starting at the node. loads: [{ at: [x, y, z], F: [..], M: [..],
  // text: (kind, axis, value) -> label }].
  function setLoads(loads) {
    const g = groups.loads;
    for (const o of [...g.children]) {
      o.traverse(c => { c.geometry?.dispose?.(); if (c.element) c.element.remove(); });
      g.remove(o);
    }
    if (!state.bounds || !loads?.length) return;
    const span = Math.max(...state.bounds.hi.map((h, i) => h - state.bounds.lo[i]));
    const len = 0.22 * span;
    const axes = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
    const top = o => o.traverse(c => { if (c.material) { c.material.depthTest = false; c.renderOrder = 30; } });
    for (const l of loads) {
      const p = new THREE.Vector3(...l.at);
      (l.F ?? []).forEach((v, a) => {
        if (!v) return;
        const d = axes[a].clone().multiplyScalar(Math.sign(v));
        const tail = p.clone().addScaledVector(d, -len);
        const arrow = new THREE.ArrowHelper(d, tail, len, 0xd0392b, 0.24 * len, 0.13 * len);
        top(arrow); g.add(arrow);
        g.add(label(l.text('F', a, v), tail, 'load'));
      });
      (l.M ?? []).forEach((v, a) => {
        if (!v) return;
        const d = axes[a].clone().multiplyScalar(Math.sign(v));
        const arrow = new THREE.ArrowHelper(d, p, len, 0x7d3c98, 0.2 * len, 0.1 * len);
        const head2 = new THREE.Mesh(new THREE.ConeGeometry(0.05 * len, 0.2 * len, 12),
                                     new THREE.MeshBasicMaterial({ color: 0x7d3c98 }));
        head2.position.copy(p).addScaledVector(d, 0.72 * len);
        head2.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d);
        top(arrow); top(head2); g.add(arrow, head2);
        g.add(label(l.text('M', a, v), p.clone().addScaledVector(d, 1.08 * len), 'load moment'));
      });
    }
  }

  function withPoints(b, pts, pad) {
    if (!pts.length) return b ?? { lo: [-1, -1, -1], hi: [1, 1, 1], pad };
    const lo = b ? [...b.lo] : [Infinity, Infinity, Infinity];
    const hi = b ? [...b.hi] : [-Infinity, -Infinity, -Infinity];
    const r = Math.max(pad, 0.25);
    for (const p of pts) for (let c = 0; c < 3; c++) {
      lo[c] = Math.min(lo[c], p[c] - r); hi[c] = Math.max(hi[c], p[c] + r);
    }
    return { lo, hi, pad };
  }

  const centre = () => {
    const b = state.bounds;
    return new THREE.Vector3(...b.lo.map((l, i) => 0.5 * (l + b.hi[i])));
  };
  const radius = () => {
    const b = state.bounds;
    return 0.5 * Math.hypot(...b.hi.map((h, i) => h - b.lo[i]));
  };
  const aspectOf = (w, h) => Math.max(w, 1) / Math.max(h, 1);

  // Perspective: from front-right, above.
  function fitPersp(aspect) {
    const c = centre(), r = radius();
    const d = 1.05 * r / Math.sin(THREE.MathUtils.degToRad(persp.fov / 2)) / Math.min(1, aspect);
    persp.aspect = aspect;
    persp.position.copy(c).add(new THREE.Vector3(1, -1.3, 0.9).normalize().multiplyScalar(d));
    persp.near = d / 200; persp.far = d * 50;
    persp.lookAt(c);
    persp.updateProjectionMatrix();
  }

  // Orthographic: the bounds' half-extent along the view's screen axes,
  // returned as the half-height needed at this aspect; `apply` sets it.
  function orthoHalfHeight(key, aspect) {
    const v = ORTHO_VIEWS[key], b = state.bounds;
    const dir = new THREE.Vector3(...v.dir), up = new THREE.Vector3(...v.up);
    const right = new THREE.Vector3().crossVectors(up, dir);
    const ext = b.hi.map((h, i) => h - b.lo[i]);
    const half = a => 0.5 * (Math.abs(a.x) * ext[0] + Math.abs(a.y) * ext[1] + Math.abs(a.z) * ext[2]);
    return 1.12 * Math.max(half(up), half(right) / aspect);
  }

  function applyOrtho(key, aspect, hh) {
    const v = ORTHO_VIEWS[key], cam = ortho[key];
    const c = centre(), r = radius();
    Object.assign(cam, { left: -hh * aspect, right: hh * aspect, top: hh, bottom: -hh, zoom: 1 });
    cam.position.copy(c).add(new THREE.Vector3(...v.dir).multiplyScalar(4 * r));
    cam.lookAt(c);
    cam.updateProjectionMatrix();
  }

  // Fit every camera. In the four-pane view each pane has its own aspect,
  // and the three orthographic panes share ONE scale -- the largest any of
  // them needs -- so that plan, front and side read as a drawing: a member
  // is the same length on screen in every view it appears in.
  function fit() {
    if (!state.bounds) return;
    renderer.getSize(size);
    const quad = state.view === 'quad';
    const a = quad ? aspectOf(size.x / 2, size.y / 2) : aspectOf(size.x, size.y);
    fitPersp(a);
    const keys = Object.keys(ortho);
    const hh = keys.map(k => orthoHalfHeight(k, a));
    const common = Math.max(...hh);
    keys.forEach((k, i) => applyOrtho(k, a, quad ? common : hh[i]));
  }

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    renderer.setSize(w, h, false);
    labels.setSize(w, h);
    fit();
  }

  const cameraFor = view => (view === 'iso' ? persp : ortho[view]);

  function render() {
    renderer.getSize(size);
    if (state.view !== 'quad') {
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, size.x, size.y);
      const cam = cameraFor(state.view);
      renderer.render(scene, cam);
      labels.render(scene, cam);
      return;
    }
    // Four panes. Labels are off here: one label layer cannot follow four
    // cameras, and four sets of labels would not be readable anyway.
    renderer.setScissorTest(true);
    const w = size.x / 2, h = size.y / 2;
    for (const [view, fx, fy] of QUAD) {
      const x = fx * size.x, y = fy * size.y;
      renderer.setViewport(x, y, w, h);
      renderer.setScissor(x, y, w, h);
      renderer.render(scene, cameraFor(view));
    }
    renderer.setScissorTest(false);
  }

  function setView(view) {
    state.view = view;
    labels.domElement.style.visibility = view === 'quad' ? 'hidden' : '';
    fit();
  }

  // Labels are CSS elements, which a hidden group does not hide (the CSS2D
  // renderer looks at each label's own flag), so the flag is set per
  // label -- node and member labels only; load labels stay.
  function show(name, on) {
    groups[name].visible = on;
    if (name === 'labels') for (const o of groups.labels.children) o.visible = on;
  }

  // Meshes a tap can hit: the extruded members (side walls and caps).
  const pickables = () => groups.solid.children;

  return {
    renderer, scene, persp, ortho, state, pickables, overlay, setResultLines, setLoads,
    load, resize, render, fit, setView, show, cameraFor, applyTheme,
    version: THREE.REVISION,
  };
}

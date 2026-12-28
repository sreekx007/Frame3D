// ui -- viewer module 5 of 5 (spec 8.3).
//
// OWNS: camera controls per view, the toolbar, tap/click picking with the
// member info box, and the render-on-demand loop.
//
// Controls: three.js OrbitControls. In the 3D view one finger / left drag
// orbits, two fingers / right drag pans, pinch / wheel zooms. In the
// orthographic views rotation is OFF -- an elevation that can be tipped is
// no longer an elevation -- so one finger pans and pinch zooms.
//
// Rendering is on demand: a frame is drawn only when a control moves or
// something changes. A phone left showing a model should not run its GPU
// at 60 Hz for a picture that is not moving.
//
// Not yet (spec 8.3, card F8): pan and zoom shared across the four panes,
// the slab filter, and the section panel (slice 2).

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export function createUI(view, els) {
  let controls = null;
  let bundle = null;
  let pending = false;
  let picking = true;          // off while the editor owns taps

  function requestRender() {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; view.render(); });
  }

  function attachControls() {
    controls?.dispose();
    controls = null;
    const v = view.state.view;
    if (v === 'quad') return;                  // static panes; double-tap one to open it
    controls = new OrbitControls(view.cameraFor(v), els.canvas);
    controls.target.copy(view.state.bounds ? centreOf(view.state.bounds) : new THREE.Vector3());
    if (v === 'iso') {
      controls.enableRotate = true;
      controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    } else {
      controls.enableRotate = false;
      controls.screenSpacePanning = true;
      controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
      controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    }
    controls.addEventListener('change', requestRender);
    controls.update();
  }

  function centreOf(b) {
    return new THREE.Vector3(...b.lo.map((l, i) => 0.5 * (l + b.hi[i])));
  }

  function setView(v) {
    view.setView(v);
    els.panes?.classList.toggle('on', v === 'quad');
    for (const btn of els.views) btn.setAttribute('aria-pressed', String(btn.dataset.view === v));
    attachControls();
    requestRender();
  }

  // --- toolbar ------------------------------------------------------------
  for (const btn of els.views) btn.addEventListener('click', () => setView(btn.dataset.view));
  for (const t of els.toggles) {
    t.addEventListener('change', () => { view.show(t.dataset.layer, t.checked); requestRender(); });
    view.show(t.dataset.layer, t.checked);
  }
  els.fit.addEventListener('click', () => { view.fit(); attachControls(); requestRender(); });

  // Double-tap / double-click a pane of the four-pane view to open it.
  els.canvas.addEventListener('dblclick', e => {
    if (view.state.view !== 'quad') return;
    const r = els.canvas.getBoundingClientRect();
    const left = e.clientX - r.left < r.width / 2, top = e.clientY - r.top < r.height / 2;
    setView(top ? (left ? 'plan' : 'iso') : (left ? 'front' : 'side'));
  });

  // --- picking ------------------------------------------------------------
  // A tap is a pointer that goes down and up without moving more than a few
  // pixels; anything more is a drag and belongs to the controls.
  const ray = new THREE.Raycaster();
  let down = null;
  els.canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
  els.canvas.addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
    if (!picking || view.state.view === 'quad' || !bundle) return;
    const r = els.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1,
                                  -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, view.cameraFor(view.state.view));
    const hit = ray.intersectObjects(view.pickables(), false)[0];
    showInfo(hit ? bundle.members.find(m => m.id === hit.object.userData.member) : null);
  });

  function showInfo(m) {
    if (!m) { els.info.hidden = true; return; }
    const sec = bundle.sections[m.section];
    const mm = x => Math.round(x * 1000 * 10) / 10;
    const dims = Object.entries(sec.params).map(([k, v]) => `${k} ${mm(v)}`).join(' · ');
    els.info.innerHTML = '';
    const rows = [
      ['Member', m.id], ...(m.entity ? [['Entity', m.entity]] : []), ['Nodes', `${m.i} → ${m.j}`], ['Length', `${m.length.toFixed(3)} m`],
      ['Section', sec.id], ['Shape', `${sec.shape} (${dims} mm)`],
      ['Area', `${(sec.area * 1e4).toFixed(1)} cm²`],
    ];
    for (const [k, v] of rows) {
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd'); dd.textContent = v;
      els.info.append(dt, dd);
    }
    els.info.hidden = false;
  }

  // --- loading ------------------------------------------------------------
  // opts as scene.load: keepCamera, extraPoints.
  function load(b, opts = {}) {
    bundle = b;
    els.info.hidden = true;
    view.load(b, opts);
    if (!opts.keepCamera) attachControls();
    requestRender();
  }

  function setPicking(on) { picking = on; if (!on) els.info.hidden = true; }

  // The canvas is sized by CSS (#stage); follow it, whatever resized it.
  new ResizeObserver(() => { view.resize(); attachControls(); requestRender(); }).observe(els.canvas);
  window.matchMedia?.('(prefers-color-scheme: dark)')
    .addEventListener?.('change', () => { view.applyTheme(); requestRender(); });

  return { load, setView, requestRender, setPicking, get controls() { return controls; } };
}

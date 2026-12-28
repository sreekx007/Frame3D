// editor -- viewer module (spec 8.6): Edit mode. Templates, grid and levels,
// tap-to-add members on a working plane, fill commands, supports, sections,
// undo/redo, YAML out.
//
// All model logic is in model.js (pure, tested under Node). This module
// only turns taps and form fields into model.js calls, keeps the history,
// and redraws: after every change it builds the bundle with
// model.toBundle and hands it to the same viewer that shows files, so what
// the editor shows is exactly what the saved file will show.
//
// Taps: a short press that does not move. Drags belong to the camera
// controls. A tap snaps to the nearest grid point of the working plane, or
// node, within SNAP_PX screen pixels -- big enough for a finger.

import * as THREE from 'three';
import * as M from './model.js';
import { LIBRARY } from './outline.js';
import { parseBundle } from './bundle.js';

const SNAP_PX = 28;
// v2: {source, model}. A v1 draft (a bare model) is simply not read.
const DRAFT_KEY = 'frame3d.editor.draft.v2';

export function createEditor(view, ui, els, getBundleRaw) {
  let hist = null;
  let plane = { view: 'plan', at: 0 };
  let tool = 'add';
  let first = null;               // pending start point of a member
  let picked = null;              // Move node: the selected node's label
  let active = false;

  const $ = id => document.getElementById(id);
  const model = () => hist.now;

  // ---------------------------------------------------------------- draft
  // A per-browser convenience so a phone that reloads the page does not
  // lose a half-drawn model. Never the saved copy: that is the YAML.
  function saveDraft() {
    const source = getBundleRaw()?.model?.title ?? null;
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ source, model: model() })); } catch { /* private mode */ }
  }
  function loadDraft() {
    try { const s = localStorage.getItem(DRAFT_KEY); return s ? JSON.parse(s) : null; } catch { return null; }
  }

  // ------------------------------------------------------------- messages
  function say(text, kind = '') {
    els.msg.textContent = text;
    els.msg.dataset.kind = kind;
  }

  // ---------------------------------------------------------------- apply
  function commit(next, note) {
    if (hist.push(next)) { first = null; redraw(); saveDraft(); }
    if (note) say(note);
  }

  function allGridPoints() {
    const { x, y, z } = model().grid, pts = [];
    for (const zz of z) for (const yy of y) for (const xx of x) pts.push([xx, yy, zz]);
    return pts;
  }

  function redraw(opts = { keepCamera: true }) {
    const b = parseBundle(M.toBundle(model()));
    ui.load(b, { ...opts, extraPoints: allGridPoints() });
    els.onModel?.(b);
    drawOverlay();
    refreshPanel();
    ui.requestRender();
  }

  // -------------------------------------------------------------- overlay
  const lineMat = new THREE.LineBasicMaterial({ color: 0x2e6fd8, transparent: true, opacity: 0.45, depthTest: false });
  const ptMat = new THREE.PointsMaterial({ color: 0x2e6fd8, size: 9, sizeAttenuation: false, depthTest: false });
  const firstMat = new THREE.PointsMaterial({ color: 0xd0392b, size: 16, sizeAttenuation: false, depthTest: false });

  function clearOverlay() {
    for (const o of [...view.overlay.children]) { o.geometry?.dispose(); view.overlay.remove(o); }
  }

  function drawOverlay() {
    clearOverlay();
    if (!active) return;
    const g = model().grid, at = plane.at;
    // Plane coordinates: (u, v) and how they map back to (X, Y, Z).
    const [us, vs, to] = {
      plan:  [g.x, g.y, (u, v) => [u, v, at]],
      front: [g.x, g.z, (u, v) => [u, at, v]],
      side:  [g.y, g.z, (u, v) => [at, u, v]],
    }[plane.view];
    const seg = [];
    if (vs.length > 1) for (const u of us) seg.push(to(u, vs[0]), to(u, vs[vs.length - 1]));
    if (us.length > 1) for (const v of vs) seg.push(to(us[0], v), to(us[us.length - 1], v));
    if (seg.length) {
      const lg = new THREE.BufferGeometry().setFromPoints(seg.map(p => new THREE.Vector3(...p)));
      view.overlay.add(new THREE.LineSegments(lg, lineMat));
    }
    const pts = M.planePoints(g, plane);
    const pg = new THREE.BufferGeometry().setFromPoints(pts.map(p => new THREE.Vector3(...p)));
    const points = new THREE.Points(pg, ptMat);
    points.renderOrder = 21;
    view.overlay.add(points);
    const mark = first ?? (picked && model().nodes[picked]);
    if (mark) {
      const fg = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...mark)]);
      const f = new THREE.Points(fg, firstMat);
      f.renderOrder = 22;
      view.overlay.add(f);
    }
  }

  // ----------------------------------------------------------------- taps
  function screenOf(p, cam, rect) {
    const v = new THREE.Vector3(...p).project(cam);
    return [(v.x + 1) / 2 * rect.width, (1 - v.y) / 2 * rect.height, v.z];
  }

  function nearest(points, e) {
    const cam = view.cameraFor(view.state.view), rect = els.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    let best = null, bd = SNAP_PX;
    for (const p of points) {
      const [sx, sy, sz] = screenOf(p, cam, rect);
      if (sz < -1 || sz > 1) continue;
      const d = Math.hypot(sx - x, sy - y);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  function memberAt(e) {
    const rect = els.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1,
                                  -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, view.cameraFor(view.state.view));
    return ray.intersectObjects(view.pickables(), false)[0]?.object.userData.member ?? null;
  }

  // Points a member can start or end at: the plane's grid points and every
  // node lying on the plane (a split node is usually off the grid).
  function drawPoints() {
    const c = { plan: 2, front: 1, side: 0 }[plane.view];
    const onPlane = Object.values(model().nodes).filter(q => Math.abs(q[c] - plane.at) < 1e-6);
    return [...M.planePoints(model().grid, plane), ...onPlane];
  }

  function onTap(e) {
    if (view.state.view === 'quad') { say('Pick one view to edit in: 3D, Plan, Front or Side.'); return; }
    if (tool === 'add') {
      const p = nearest(drawPoints(), e);
      if (!p) { if (first) { first = null; drawOverlay(); ui.requestRender(); say('Cancelled.'); } return; }
      if (!first) { first = p; drawOverlay(); ui.requestRender(); say(`Start ${fmtP(p)}. Tap the end point.`); return; }
      if (p.every((c, k) => c === first[k])) {        // the start again: stop the chain
        first = null; drawOverlay(); ui.requestRender(); say('Stopped.'); return;
      }
      const r = M.addMember(model(), first, p, els.section.value);
      if (r.error) { say(r.error, 'warn'); first = null; drawOverlay(); ui.requestRender(); return; }
      const start = p;
      commit(r.model, `Added ${r.id}. Tap the next end point, or tap empty space to stop.`);
      first = start;                                // chain: the end starts the next member
      drawOverlay(); ui.requestRender();
    } else if (tool === 'split') {
      const id = memberAt(e);
      if (!id) return;
      const e0 = model().members[id], a = model().nodes[e0.i], b = model().nodes[e0.j];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const mode = els.splitMode.value, v = num(els.splitAt.value, 'Split value');
      const r = mode === 'parts' ? M.splitEqual(model(), id, v)
        : M.splitMember(model(), id, mode === 'mid' ? L / 2 : v);
      if (r.error) { say(r.error, 'warn'); return; }
      const nodes = r.nodes ?? [r.node];
      commit(r.model, `${id} split (${fmtLen(L)} long, from ${e0.i}): new node${nodes.length > 1 ? 's' : ''} ${nodes.join(', ')}.`);
    } else if (tool === 'assign') {
      const id = memberAt(e);
      if (!id) return;
      const sec = els.section.value;
      if (model().members[id].section === sec) { say(`${id} already has ${sec}.`); return; }
      commit(M.assignSection(model(), [id], sec), `${id}: section ${sec}.`);
    } else if (tool === 'delete') {
      const id = memberAt(e);
      if (id) commit(M.removeMembers(model(), [id]), `Deleted ${id}.`);
    } else if (tool === 'move') {
      // First tap picks a node; with one picked, a tap on a grid point or
      // node of the working plane moves it there, a tap on the picked node
      // or empty space lets go. Typed X/Y/Z + Move does the same exactly.
      if (!picked) {
        const ids = Object.keys(model().nodes);
        const p = nearest(ids.map(n => model().nodes[n]), e);
        pick(p ? M.findNode(model(), p) : null);
        return;
      }
      const p = nearest(drawPoints(), e);
      if (!p || M.findNode(model(), p) === picked) { pick(null); say('Let go.'); return; }
      doMove(p);
    } else if (tool === 'support') {
      const ids = Object.keys(model().nodes);
      const p = nearest(ids.map(n => model().nodes[n]), e);
      if (!p) return;
      const n = M.findNode(model(), p);
      const fix = els.support.value === 'free' ? [] : M.SUPPORT_PRESETS[els.support.value];
      commit(M.setSupport(model(), [n], fix), `${n}: ${els.support.value}.`);
    }
  }

  const fmtP = p => `(${p.map(M.fmt).join(', ')})`;

  function pick(n) {
    picked = n;
    const p = n && model().nodes[n];
    els.moveNode.textContent = n ? `${n} at ${fmtP(p)}` : 'No node selected';
    [els.mx.value, els.my.value, els.mz.value] = p ? p.map(M.fmt) : ['', '', ''];
    els.mgo.disabled = !n;
    if (n) {
      const free = M.freeEnds(model(), n);
      say(`${n} picked. Tap where it goes on the working plane, or type X, Y, Z and tap Move.` +
          (free.length ? ` Free ends ${free.join(', ')} move with it unless you untick the box.` : ''));
    }
    drawOverlay(); ui.requestRender();
  }

  function doMove(p) {
    const n = picked;
    const r = M.moveNode(model(), n, p, { freeEndsFollow: els.mfree.checked });
    if (r.error) { say(r.error, 'warn'); return; }
    const others = r.moved.filter(x => x !== n);
    commit(r.model, `${n} moved to ${fmtP(r.model.nodes[n])}` +
      (others.length ? `, with ${others.join(', ')}.` : '.') + ' Undo puts it back.');
    pick(null);
  }
  const fmtLen = L => `${M.fmt(Math.round(L * 1000) / 1000)} m`;

  let down = null;
  els.canvas.addEventListener('pointerdown', e => { if (active) down = [e.clientX, e.clientY, e.timeStamp]; });
  els.canvas.addEventListener('pointerup', e => {
    if (!active || !down) return;
    const moved = Math.hypot(e.clientX - down[0], e.clientY - down[1]);
    const long = e.timeStamp - down[2] > 600;
    down = null;
    if (moved <= 6 && !long) onTap(e);
  });

  // ---------------------------------------------------------------- panel
  function refreshPanel() {
    const m = model();
    // Working-plane positions: levels for plan, grid Y for front, grid X for side.
    const list = { plan: m.grid.z, front: m.grid.y, side: m.grid.x }[plane.view];
    if (!list.some(v => Math.abs(v - plane.at) < 1e-9)) plane.at = list[0];
    els.planeAt.replaceChildren(...list.map(v => {
      const o = new Option(`${{ plan: 'Z', front: 'Y', side: 'X' }[plane.view]} = ${M.fmt(v)} m`, String(v));
      o.selected = Math.abs(v - plane.at) < 1e-9;
      return o;
    }));
    for (const b of els.planeViews) b.setAttribute('aria-pressed', String(b.dataset.plane === plane.view));
    for (const b of els.tools) b.setAttribute('aria-pressed', String(b.dataset.tool === tool));
    els.support.closest('.row').hidden = tool !== 'support';
    els.splitMode.closest('.row').hidden = tool !== 'split';
    els.moveRow.hidden = tool !== 'move';
    if (picked && !(picked in m.nodes)) pick(null);
    els.splitAt.disabled = els.splitMode.value === 'mid';

    const secIds = Object.keys(m.sections);
    const keep = els.section.value;
    els.section.replaceChildren(...secIds.map(id => new Option(id, id)));
    els.section.value = secIds.includes(keep) ? keep : secIds[0];

    els.gx.value = M.formatSpacing(m.grid.x);
    els.gy.value = M.formatSpacing(m.grid.y);
    els.gz.value = M.formatSpacing(m.grid.z);
    els.gx0.value = M.fmt(m.grid.x[0]); els.gy0.value = M.fmt(m.grid.y[0]); els.gz0.value = M.fmt(m.grid.z[0]);
    if (document.activeElement !== els.title) els.title.value = m.title;

    els.counts.textContent = `${Object.keys(m.nodes).length} nodes · ${Object.keys(m.members).length} members · ` +
      `${Object.keys(m.supports).length} supports`;
    els.undo.disabled = !hist.past.length;
    els.redo.disabled = !hist.future.length;
    els.yaml.value = M.toYAML(m);
  }

  // Template fields follow the template choice.
  function showTemplateFields() {
    const t = M.TEMPLATES[els.tpl.value];
    els.tplFields.replaceChildren(...t.fields.map(([k, label, def]) => {
      if (typeof def === 'object') return sectionPicker(k, label, def);
      const l = document.createElement('label');
      l.className = 'field';
      const span = document.createElement('span'); span.textContent = label;
      const inp = document.createElement('input');
      inp.id = `tpl-${k}`; inp.name = k; inp.value = def; inp.inputMode = 'decimal'; inp.autocomplete = 'off';
      l.append(span, inp);
      return l;
    }));
    els.tplGo.disabled = !!t.pending;
    els.tplNote.textContent = t.pending
      ? 'Waiting for the template definition. The generic templates above work now.' : '';
  }

  // A template's section field: shape select plus its dimensions in mm.
  // Remembers dimensions per shape while the user switches between them.
  function sectionPicker(k, label, def) {
    const box = document.createElement('fieldset');
    box.className = 'secpick';
    const lg = document.createElement('legend'); lg.textContent = label;
    const sel = document.createElement('select');
    sel.id = `tpl-${k}-shape`; sel.setAttribute('aria-label', `${label} shape`);
    sel.append(...def.shapes.map(sh => new Option({ RHS: 'Rectangular hollow', I: 'I beam', CHS: 'Pipe' }[sh] ?? sh, sh)));
    sel.value = def.section.shape;
    const dims = document.createElement('div');
    const memo = { [def.section.shape]: def.section };
    const fill = () => {
      const [, names] = LIBRARY[sel.value];
      const had = memo[sel.value] ?? {};
      dims.replaceChildren(...names.map(n => {
        const l = document.createElement('label'); l.className = 'field small';
        const sp = document.createElement('span'); sp.textContent = `${n} (mm)`;
        const inp = document.createElement('input');
        inp.id = `tpl-${k}-${n}`; inp.inputMode = 'decimal'; inp.autocomplete = 'off';
        inp.value = had[n] ?? '';
        inp.addEventListener('change', () => { (memo[sel.value] ??= { shape: sel.value })[n] = inp.value; });
        l.append(sp, inp);
        return l;
      }));
    };
    sel.addEventListener('change', fill);
    fill();
    box.append(lg, sel, dims);
    return box;
  }

  function readTemplateField(k, def) {
    if (typeof def !== 'object') return $(`tpl-${k}`).value;
    const shape = $(`tpl-${k}-shape`).value, [, names] = LIBRARY[shape];
    const mm = Object.fromEntries(names.map(n => [n, num($(`tpl-${k}-${n}`).value, `${k} ${n}`)]));
    return M.sectionFromMM(shape, mm);
  }

  // Section form: dimension fields follow the shape; values in mm.
  function showSectionFields() {
    const [, names] = LIBRARY[els.secShape.value];
    els.secDims.replaceChildren(...names.map(k => {
      const l = document.createElement('label'); l.className = 'field small';
      const span = document.createElement('span'); span.textContent = `${k} (mm)`;
      const inp = document.createElement('input');
      inp.id = `sec-${k}`; inp.name = k; inp.inputMode = 'decimal'; inp.autocomplete = 'off';
      l.append(span, inp);
      return l;
    }));
  }

  const num = (v, what) => {
    const x = Number(String(v).trim());
    if (!Number.isFinite(x)) throw new Error(`${what}: "${v}" is not a number`);
    return x;
  };

  function guard(fn) {
    return (...a) => { try { fn(...a); } catch (err) { say(err.message, 'warn'); } };
  }

  els.tpl.addEventListener('change', showTemplateFields);
  els.tplGo.addEventListener('click', guard(() => {
    const t = M.TEMPLATES[els.tpl.value];
    const p = Object.fromEntries(t.fields.map(([k, , def]) => [k, readTemplateField(k, def)]));
    const secId = els.section.value;
    const sec = { id: secId, ...model().sections[secId] };
    const m = t.build({ ...p, title: t.label }, sec);
    commit(m, `${t.label}: ${Object.keys(m.members).length} members. Undo restores the previous model.`);
    ui.setView('iso');                     // a new model reads best in 3D first
    redraw({ keepCamera: false });
  }));

  els.gridGo.addEventListener('click', guard(() => {
    const g = {
      x: M.parseSpacing(els.gx.value, num(els.gx0.value, 'X start')),
      y: M.parseSpacing(els.gy.value, num(els.gy0.value, 'Y start')),
      z: M.parseSpacing(els.gz.value, num(els.gz0.value, 'Z start')),
    };
    commit(M.setGrid(model(), g), 'Grid updated. Existing members are kept.');
    redraw({ keepCamera: false });
  }));

  for (const b of els.planeViews) b.addEventListener('click', () => {
    plane.view = b.dataset.plane;
    first = null;
    ui.setView(plane.view);
    refreshPanel(); drawOverlay(); ui.requestRender();
  });
  els.planeAt.addEventListener('change', () => {
    plane.at = Number(els.planeAt.value); first = null; drawOverlay(); ui.requestRender();
  });
  for (const b of els.tools) b.addEventListener('click', () => {
    tool = b.dataset.tool; first = null; picked = null; refreshPanel(); pick(null);
    say({ add: 'Tap a grid point, then the next. Tap empty space to stop.',
          delete: 'Tap a member to delete it.',
          support: 'Choose a support type, then tap nodes.',
          split: 'Choose how to split, then tap a member. Distances are from its first node (shown when you tap it outside Edit).',
          assign: 'Pick the section above, then tap members to give them that section.',
          move: 'Tap the node to move.' }[tool]);
  });

  els.fillCols.addEventListener('click', guard(() => {
    const r = M.fillColumns(model(), els.section.value);
    commit(r.model, `${r.added} columns added.`);
  }));
  els.fillBeams.addEventListener('click', guard(() => {
    if (plane.view !== 'plan') { say('Beams fill on a level: switch the working plane to Plan.', 'warn'); return; }
    const r = M.fillBeams(model(), plane.at, 'both', els.section.value);
    commit(r.model, `${r.added} beams added on Z = ${M.fmt(plane.at)} m.`);
  }));
  els.supBase.addEventListener('click', guard(() => {
    const lv = model().grid.z[0];
    const fix = els.support.value === 'free' ? [] : M.SUPPORT_PRESETS[els.support.value];
    commit(M.supportLevel(model(), lv, fix), `All nodes on Z = ${M.fmt(lv)} m: ${els.support.value}.`);
  }));

  els.mgo.addEventListener('click', guard(() => {
    if (!picked) return;
    doMove([num(els.mx.value, 'X'), num(els.my.value, 'Y'), num(els.mz.value, 'Z')]);
  }));
  els.splitMode.addEventListener('change', () => {
    els.splitAt.value = { mid: '', at: '1', parts: '2' }[els.splitMode.value];
    refreshPanel();
  });
  els.secShape.addEventListener('change', showSectionFields);
  els.secAdd.addEventListener('click', guard(() => {
    const shape = els.secShape.value, [, names] = LIBRARY[shape];
    const mm = Object.fromEntries(names.map(k => [k, num($(`sec-${k}`).value, k)]));
    const id = els.secId.value.trim() || `${shape}${names.map(k => M.fmt(mm[k])).join('x')}`;
    const dims = Object.fromEntries(names.map(k => [k, M.snap(mm[k] / 1000)]));
    commit(M.withSection(model(), { id, shape, ...dims }), `Section ${id} added; new members use it.`);
    els.section.value = id;
  }));

  els.title.addEventListener('change', () => commit({ ...model(), title: els.title.value.trim() || 'Untitled frame' }));
  els.undo.addEventListener('click', () => { if (hist.undo()) { first = null; redraw(); saveDraft(); say('Undone.'); } });
  els.redo.addEventListener('click', () => { if (hist.redo()) { first = null; redraw(); saveDraft(); say('Redone.'); } });
  els.renumber.addEventListener('click', () => commit(M.renumber(model()), 'Renumbered: nodes by Z, Y, X.'));
  els.clear.addEventListener('click', () => {
    commit(M.emptyModel(), 'Cleared. Undo brings the model back.');
    redraw({ keepCamera: false });
  });

  els.copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(els.yaml.value);
      say('YAML copied.');
    } catch {
      els.yaml.focus(); els.yaml.select();
      say('Copy was blocked here: the YAML is selected, copy it by hand.', 'warn');
    }
  });
  els.download.addEventListener('click', () => {
    const blob = new Blob([els.yaml.value], { type: 'text/yaml' });
    const a = document.createElement('a');
    const safe = model().title.replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^_+|_+$/g, '') || 'frame';
    a.href = URL.createObjectURL(blob);
    a.download = `${safe}.yaml`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    say('Download started. If nothing happened, use Copy YAML.');
  });

  // ------------------------------------------------------------ enter/exit
  function enter() {
    active = true;
    document.body.classList.add('editing');
    ui.setPicking(false);
    if (!hist) {
      // Start from the draft only if it was made from the file now open;
      // otherwise the file the user picked wins (an old draft used to hide
      // a newly picked example). The draft records its source title.
      const draft = loadDraft();
      const raw = getBundleRaw();
      const source = raw?.model?.title ?? null;
      let start = M.emptyModel(), note = 'New model. Start from a template, or set the grid and draw.';
      if (draft && draft.source === source && draft.model) {
        start = draft.model; note = 'Restored your last draft from this browser.';
      } else if (raw) {
        const r = M.fromBundle(raw);
        start = r.model;
        note = `Editing "${start.title}".` + (r.warnings.length ? ` Note: ${r.warnings.join('; ')}` : '');
      }
      hist = new M.History(start);
      say(note);
    }
    showTemplateFields();
    showSectionFields();
    if (view.state.view === 'quad' || view.state.view === 'iso') ui.setView(plane.view);
    redraw({ keepCamera: false });
  }

  function exit() {
    active = false;
    first = null;
    document.body.classList.remove('editing');
    ui.setPicking(true);
    clearOverlay();
    ui.requestRender();
  }

  els.toggle.addEventListener('click', () => {
    (active ? exit : enter)();
    els.toggle.setAttribute('aria-pressed', String(active));
  });

  // For tests and tools: where a model point is on screen, in client
  // pixels, in the current view. Lets a headless browser tap a grid point.
  function clientOf(p) {
    const rect = els.canvas.getBoundingClientRect();
    const [x, y] = screenOf(p, view.cameraFor(view.state.view), rect);
    return [rect.left + x, rect.top + y];
  }

  // A different file was picked: the next Edit starts from it.
  function reset() { if (active) exit(); hist = null; }

  return { enter, exit, reset, clientOf, get model() { return hist?.now; } };
}

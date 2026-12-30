// loads -- the load case page (spec 8.7; D18).
//
// OWNS: the full-screen page the Load case button opens: one load case
// (default "Installation-PipelineLoading Check"), a nodal load at the
// bulkhead pipe's outer end (forces kN, moments kNm, global axes), the
// material, a run of the browser solver (solve.js), and its results:
// summary, reactions, member end forces and stresses, the deflected shape
// drawn over the model.
// The model is the editor's (editor.ensure / editor.apply), so a saved
// load case is one undo step, kept in the draft and written in the YAML.

import * as M from './model.js';
import { analyse, deflectedLines, autoScale, DOFS, STATIONS } from './solve.js';
import { sectionProps } from './props.js';
import { CONTOURS, pointStress, contourRange, ramp, rampCSS, ticks } from './field.js';
import { parseBundle } from './bundle.js';

// Stations along a member without loads for the contour: the stress is
// linear in s for sigma_x, so these only smooth von Mises where torsion and bending mix.
const CONTOUR_STATIONS = 12;
// Colour for stress under the threshold: neutral, so what is left in
// colour is only what exceeds it.
const BELOW = [0.70, 0.72, 0.76];

const kN = v => v / 1e3, MPa = v => v / 1e6;
const f1 = v => (Math.abs(v) < 5e-4 ? '0' : v.toFixed(Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2));

export function createLoadsPage(view, ui, editor, els) {
  let result = null, resultFor = null, scale = 1;
  const mv = els.modelViewer, rv = els.resultViewer;

  // ---- model viewer: the model and the loads in the form, live ----------
  function formLoads() {
    const val = inp => { const v = Number(String(inp.value).trim() || '0'); return Number.isFinite(v) ? v : 0; };
    const F = ['Fx', 'Fy', 'Fz'].map(k => val(els[k]));
    const Mo = ['Mx', 'My', 'Mz'].map(k => val(els[k]));
    const m = editor.ensure(), at = m.nodes[els.node.value];
    if (!at) return [];
    const ax = 'XYZ';
    return [{ at, F, M: Mo, text: (kind, a, v) => `${kind}${ax[a].toLowerCase()} ${M.fmt(v)} ${kind === 'F' ? 'kN' : 'kNm'}` }];
  }
  function drawModel(fit = false) {
    const b = parseBundle(M.toBundle(editor.ensure()));
    mv.ui.load(b, { keepCamera: !fit });
    mv.view.setLoads(formLoads());
    mv.ui.requestRender();
  }
  const redrawLoads = () => { mv.view.setLoads(formLoads()); mv.ui.requestRender(); };

  // ---- results viewer: stress contour on the section surfaces ------------
  function drawResults(fit = false) {
    if (!result) return;
    const m = resultFor, kind = els.contour.value, info = CONTOURS[kind];
    const raw = M.toBundle(m);
    // A loaded member is drawn at the stations its worst stress was searched at.
    const loadsOf = new Map(result.members.map(x => [x.id, x.loads]));
    raw.members = raw.members.map(x => {
      const ml = loadsOf.get(x.id), n = ml ? STATIONS : CONTOUR_STATIONS;
      const at = Array.from({ length: n + 1 }, (_, k) => x.length * k / n);
      return { ...x, stations: ml ? [...new Set([...at, ...ml.points.map(q => q[0])])].sort((a, b) => a - b) : at };
    });
    const b = parseBundle(raw);
    const byId = new Map(result.members.map(x => [x.id, { ...x, p: sectionProps(m.sections[x.section]) }]));
    const at = (id, s, y, z) => { const x = byId.get(id); return pointStress(x.p, x.ends, Math.min(1, s / x.L), y, z, kind, x); };
    // Range over the same points the surface is coloured at.
    const samples = [];
    for (const mb of b.members) {
      const loops = b.sections[mb.section].loops;
      for (const s of mb.stations) for (const loop of loops) for (const [y, z] of loop) samples.push(at(mb.id, s, y, z));
    }
    const range = contourRange(samples, info.diverging), col = ramp(info.diverging);
    const thr = threshold();
    const colour = (id, s, y, z) => {
      const v = at(id, s, y, z);
      return thr != null && Math.abs(v) < thr ? BELOW : col((v - range[0]) / (range[1] - range[0]));
    };
    rv.ui.load(b, { keepCamera: !fit, colour });
    rv.view.setResultLines(els.rdef.checked ? deflectedLines(m, result, Number(els.scale.value) || scale) : null);
    els.cbar.style.background = rampCSS(info.diverging);
    els.cticks.replaceChildren(...ticks(range).map(v => { const d = document.createElement('span'); d.textContent = f1(MPa(v)); return d; }));
    const peak = info.diverging ? `largest tension ${f1(MPa(Math.max(...samples)))} MPa, compression ${f1(MPa(-Math.min(...samples)))} MPa`
                                : `peak ${f1(MPa(Math.max(...samples)))} MPa`;
    const over = thr == null ? '' : (() => {
      const n = result.members.filter(x => memberPeak(x, kind) >= thr).length;
      return ` Showing only |stress| ≥ ${M.fmt(MPa(thr))} MPa: ${n} of ${result.members.length} members reach it.`;
    })();
    els.cnote.textContent = `${info.label}, MPa: ${peak}.${over} Beam theory on the true section outline; drawn on the undeformed shape.`;
    rv.ui.requestRender();
  }

  const say = (text, bad = false) => { els.msg.textContent = text; els.msg.dataset.kind = bad ? 'warn' : ''; };
  const num = (inp, what) => {
    const v = Number(String(inp.value).trim() || '0');
    if (!Number.isFinite(v)) throw new Error(`${what}: not a number`);
    return v;
  };

  function caseNames(m) { return Object.keys(m.load_cases ?? {}); }

  function fillForm() {
    const m = editor.ensure();
    const names = caseNames(m);
    const name = names.includes(els.name.value) ? els.name.value : (names.includes(M.PIPELINE_CASE) || !names.length ? M.PIPELINE_CASE : names[0]);
    els.name.value = name;
    const loads = m.load_cases?.[name]?.nodal ?? [];
    const end = M.bulkheadPipeEnd(m);
    const node = loads[0]?.node ?? end ?? Object.keys(m.nodes)[0] ?? '';
    els.node.replaceChildren(...Object.keys(m.nodes).map(n =>
      new Option(n === end ? `${n} — bulkhead pipe outer end` : `${n} (${m.nodes[n].map(M.fmt).join(', ')})`, n)));
    els.node.value = node;
    fillLoad();
    const mat = Object.values(m.materials ?? {})[0] ?? M.DEFAULT_MATERIAL;
    els.E.value = M.fmt(mat.E / 1e9); els.nu.value = M.fmt(mat.nu);
    const sup = M.supportGroups(m);
    els.sup.textContent = sup.length
      ? sup.map(g => `${g.name || 'Unnamed'} (${g.fix.join(' ')}): ${g.nodes.join(', ')}`).join(' · ')
      : 'None. Add supports in Edit → Support, or generate the PLET base frame.';
    els.nodeNote.textContent = end
      ? `Default: the bulkhead pipe's outer end, ${end}. Global axes: X along the pipeline (towards the end beam), Z up.`
      : 'No bulkhead pipe in this model; pick the node to load. Global axes, Z up.';
  }

  function fillLoad() {
    const m = editor.ensure();
    const l = (m.load_cases?.[els.name.value]?.nodal ?? []).find(x => x.node === els.node.value);
    ['Fx', 'Fy', 'Fz'].forEach((k, d) => { els[k].value = l ? M.fmt(kN(l.F[d])) : '0'; });
    ['Mx', 'My', 'Mz'].forEach((k, d) => { els[k].value = l ? M.fmt(kN(l.M[d])) : '0'; });
  }

  // Write the form into the model (one undo step). Returns the model.
  function save() {
    const out = saveModel();
    drawModel();
    return out;
  }
  function saveModel() {
    let m = editor.ensure();
    const F = ['Fx', 'Fy', 'Fz'].map(k => num(els[k], k) * 1e3);
    const Mo = ['Mx', 'My', 'Mz'].map(k => num(els[k], k) * 1e3);
    let r = M.setNodalLoad(m, els.name.value.trim(), els.node.value, F, Mo);
    if (r.error) throw new Error(r.error);
    const matId = Object.keys(r.model.materials ?? {})[0] ?? M.DEFAULT_MATERIAL.id;
    r = M.setMaterial(r.model, matId, num(els.E, 'E') * 1e9, num(els.nu, 'Poisson ratio'));
    if (r.error) throw new Error(r.error);
    editor.apply(r.model, `Load case "${els.name.value.trim()}" saved to the model.`);
    return editor.model;
  }

  function run() {
    const m = save();
    const t0 = performance.now();
    result = analyse(m, els.name.value.trim());
    resultFor = m;
    scale = autoScale(m, result, 0.08);
    els.scale.value = M.fmt(Math.round(scale));
    show(m, result, performance.now() - t0);
    draw();
    drawResults(true);
  }

  function draw() {
    const on = result && resultFor === editor.model && els.showDef.checked;
    const s = Number(els.scale.value) || scale;
    view.setResultLines(on ? deflectedLines(resultFor, result, s) : null);
    ui.requestRender();
  }

  // Results are for the model as it was at Run; any later edit makes them
  // stale, and the deflected shape is taken off.
  function modelChanged() {
    if (result && resultFor !== editor.model) {
      view.setResultLines(null);
      els.results.hidden = true;
      result = null;
      say('The model has changed since the last run. Run the analysis again.');
    }
  }

  const cell = (tag, text, cls) => { const c = document.createElement(tag); c.textContent = text; if (cls) c.className = cls; return c; };
  function table(el, head, rows) {
    el.replaceChildren();
    const tr = document.createElement('tr');
    head.forEach(h => tr.append(cell('th', h)));
    el.append(tr);
    for (const r of rows) {
      const row = document.createElement('tr');
      r.forEach((v, k) => row.append(cell(k ? 'td' : 'th', v.text ?? v, v.cls)));
      el.append(row);
    }
  }

  // Threshold in Pa, or null when off or blank.
  function threshold() {
    if (!els.thrOn.checked) return null;
    const v = Number(String(els.thr.value).trim());
    return String(els.thr.value).trim() && Number.isFinite(v) ? Math.abs(v) * 1e6 : null;
  }
  // A member's largest value of the contour quantity (ends hold the extremes).
  const memberPeak = (x, kind) => (kind === 'sx' ? x.worst.sigma : x.worst.vm);

  function renderMembers() {
    const thr = threshold(), kind = els.contour.value;
    const rows = [...result.members].sort((a, b) => b.worst.vm - a.worst.vm)
      .filter(x => thr == null || memberPeak(x, kind) >= thr);
    table(els.mem, ['Member', 'Part', 'Section', 'End', 'N kN', 'Vy kN', 'Vz kN', 'T kNm', 'My kNm', 'Mz kNm', 'σ MPa', 'τ MPa', 'σvm MPa'],
      rows.map(x => {
        const e = x.worst.forces;
        return [x.id, x.entity ?? '', x.section, x.worst.end, ...['N', 'Vy', 'Vz', 'T', 'My', 'Mz'].map(k => f1(kN(e[k]))),
                f1(MPa(x.worst.sigma)), f1(MPa(x.worst.tau)), { text: f1(MPa(x.worst.vm)), cls: 'strong' }];
      }));
    if (thr != null && !rows.length) table(els.mem, ['No member reaches the threshold'], []);
  }

  function show(m, r, ms) {
    const at = els.node.value, d = r.displacements[at];
    const worst = [...r.members].sort((a, b) => b.worst.vm - a.worst.vm);
    const mm = v => f1(v * 1e3);
    els.summary.replaceChildren(...[
      ['Load case', `${r.case}: load at ${at}`],
      ['Applied', `F = (${['Fx', 'Fy', 'Fz'].map(k => els[k].value).join(', ')}) kN, M = (${['Mx', 'My', 'Mz'].map(k => els[k].value).join(', ')}) kNm`],
      ['Largest displacement', `${mm(r.checks.maxDisp.value)} mm at ${r.checks.maxDisp.node}`],
      [`Displacement at ${at}`, `ux ${mm(d[0])}, uy ${mm(d[1])}, uz ${mm(d[2])} mm; rx ${mm(d[3])}, ry ${mm(d[4])}, rz ${mm(d[5])} mrad`],
      ['Largest von Mises stress', worst.length ? `${f1(MPa(worst[0].worst.vm))} MPa in ${worst[0].id} (at ${/^[ij]$/.test(worst[0].worst.end) ? 'end ' : ''}${worst[0].worst.end})` : '—'],
      ['Equilibrium check', `reactions balance the load to ${r.checks.equilibriumRelative.toExponential(1)} (relative)`],
      ['Solved', `${r.dofs} unknowns, ${Object.keys(m.members).length} members, ${ms.toFixed(0)} ms`],
    ].flatMap(([k, v]) => [cell('dt', k), cell('dd', v)]));

    table(els.react, ['Node', 'Support', 'Fixity', 'Rx kN', 'Ry kN', 'Rz kN', 'Mx kNm', 'My kNm', 'Mz kNm', ''],
      Object.entries(r.reactions).map(([n, v]) => {
        const fix = m.supports[n].fix;
        const uplift = fix.length === 1 && fix[0] === 'uz' && v[2] < -1e-6 * Math.max(1, ...v.map(Math.abs));
        return [n, m.supports[n].name ?? '', fix.join(' '), ...v.map((x, k) => (fix.includes(DOFS[k]) ? f1(kN(x)) : '—')),
                uplift ? { text: 'pulls down (uplift)', cls: 'warn' } : ''];
      }));

    renderMembers();
    els.results.hidden = false;
    say(`Analysis done: ${r.case}.`);
  }

  const guard = fn => () => { try { fn(); } catch (e) { say(e.message, true); } };

  function open() {
    fillForm();
    els.page.hidden = false;
    document.body.classList.add('loads-open');
    drawModel(true);
    if (result && resultFor !== editor.model) modelChanged();
    if (!result) els.results.hidden = true;
  }
  function close() {
    els.page.hidden = true;
    document.body.classList.remove('loads-open');
    draw();
    view.resize(); ui.requestRender();
  }

  els.open.addEventListener('click', guard(open));
  els.back.addEventListener('click', close);
  els.node.addEventListener('change', () => { fillLoad(); redrawLoads(); });
  els.name.addEventListener('change', () => { fillLoad(); redrawLoads(); });
  for (const k of ['Fx', 'Fy', 'Fz', 'Mx', 'My', 'Mz']) els[k].addEventListener('input', redrawLoads);
  els.contour.addEventListener('change', () => { drawResults(); renderMembers(); });
  const thrChanged = () => { if (result) { drawResults(); renderMembers(); } };
  els.thrOn.addEventListener('change', thrChanged);
  els.thr.addEventListener('change', thrChanged);
  els.thr.addEventListener('input', () => {
    if (String(els.thr.value).trim() && !els.thrOn.checked) els.thrOn.checked = true;
    thrChanged();
  });
  els.rdef.addEventListener('change', () => drawResults());
  els.save.addEventListener('click', guard(save));
  els.run.addEventListener('click', guard(run));
  // View on model: solids off, so the deflected centrelines are not hidden
  // inside the members; the Solid toggle brings them back.
  els.view.addEventListener('click', () => {
    if (els.solid?.checked) els.solid.click();
    close();
  });
  els.showDef.addEventListener('change', draw);
  els.scale.addEventListener('change', () => { draw(); drawResults(); });

  return { open, close, modelChanged, get result() { return result; } };
}

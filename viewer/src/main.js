// main -- entry point loaded by index.html. Wires the modules; decides
// nothing (the viewer counterpart of the Python `entry` layer).
//
// Which bundle: `?bundle=<path>` if given; otherwise the first entry of
// examples/index.json, which also fills the example picker. Both are
// relative fetches, so the same page works on GitHub Pages, as a claude.ai
// artifact (bundle published as a supporting file) and from a local
// `python3 -m http.server -d viewer`.

import { parseBundle, BundleError } from './bundle.js';
import { createScene } from './scene.js';
import { createUI } from './ui.js';
import { createEditor } from './editor.js';
import { createLoadsPage } from './loads.js';

const $ = id => document.getElementById(id);
const status = $('status');
const picker = $('example');

const view = createScene($('view'), $('labels'));
const ui = createUI(view, {
  canvas: $('view'),
  // The header's buttons only: the load case page has viewers of its own.
  views: [...document.querySelectorAll('header [data-view]')],
  toggles: [...document.querySelectorAll('header [data-layer]')],
  fit: $('fit'),
  info: $('info'),
  panes: $('panes'),
});
// Ortho and Pan of one viewer: each button stays pressed while it is on.
function viewTools(root, u) {
  for (const [sel, set] of [['[data-ortho]', u.setParallel], ['[data-pan]', u.setPan]]) {
    const b = root.querySelector(sel);
    b.addEventListener('click', () => {
      const on = b.getAttribute('aria-pressed') !== 'true';
      b.setAttribute('aria-pressed', String(on));
      set(on);
    });
  }
}
viewTools(document.querySelector('header'), ui);

// Keep the drawing area below the toolbar, whose height changes when it
// wraps (phone, narrow window).
const bar = document.querySelector('header');
new ResizeObserver(() => {
  document.documentElement.style.setProperty('--bar', `${bar.offsetHeight}px`);
  view.resize(ui.moved);
  ui.requestRender();
}).observe(bar);
view.resize();

// The raw bundle last loaded from a file, for the editor to start from.
let currentRaw = null;

const ids = ['msg', 'planeAt', 'section', 'support', 'tpl', 'tplFields', 'tplGo', 'tplNote',
  'gx', 'gy', 'gz', 'gx0', 'gy0', 'gz0', 'gridGo', 'fillCols', 'fillBeams', 'supBase',
  'secShape', 'secDims', 'secId', 'secAdd', 'title', 'undo', 'redo', 'renumber', 'clear',
  'copy', 'download', 'yaml', 'counts', 'splitMode', 'splitAt',
  'moveRow', 'moveNode', 'mx', 'my', 'mz', 'mfree', 'mgo',
  'nodeRow', 'nx', 'ny', 'nz', 'ngo', 'nmode', 'nnote', 'nxl', 'nyl', 'nzl', 'njoin', 'njoinl', 'nnext', 'nnextl', 'secPick', 'secUse', 'secSave', 'secDel', 'tplReset'];
const editor = createEditor(view, ui, {
  canvas: $('view'),
  toggle: $('editToggle'),
  planeViews: [...document.querySelectorAll('[data-plane]')],
  tools: [...document.querySelectorAll('[data-tool]')],
  ...Object.fromEntries(ids.map(id => [id, $(`ed-${id}`)])),
  // Keep the page title and status line on the model being edited.
  onModel: b => {
    $('title').textContent = b.model.title;
    say(`${b.members.length} members · ${b.nodes.size} nodes · ${b.sections.length} sections · editing`);
    loads?.modelChanged();
  },
}, () => currentRaw);
// Two more viewers on the load case page: the model with its loads, and
// the results with the stress contour. Each is a scene + controls of its
// own (scene.js, ui.js), on its own canvas.
function miniViewer(root) {
  const q = sel => root.querySelector(sel);
  const v = createScene(q('canvas'), q('.lp-labels'));
  const u = createUI(v, {
    canvas: q('canvas'), views: [...root.querySelectorAll('[data-view]')],
    toggles: [...root.querySelectorAll('[data-layer]')], fit: q('.lp-fit'), info: q('.lp-info'),
  });
  // Not offered here: local axes and centrelines (main viewer only).
  v.show('triads', false); v.show('lines', false);
  u.setView('iso');
  viewTools(root, u);
  return { view: v, ui: u };
}
const lpIds = ['back', 'name', 'node', 'nodeNote', 'Fx', 'Fy', 'Fz', 'Mx', 'My', 'Mz', 'E', 'nu', 'sup',
  'save', 'run', 'msg', 'results', 'summary', 'showDef', 'scale', 'view', 'react', 'mem',
  'contour', 'rdef', 'cbar', 'cticks', 'cnote', 'thrOn', 'thr'];
const loads = createLoadsPage(view, ui, editor, {
  page: $('loads'), open: $('loadsOpen'), solid: document.querySelector('header [data-layer="solid"]'),
  modelViewer: miniViewer($('lp-mv')), resultViewer: miniViewer($('lp-rv')),
  ...Object.fromEntries(lpIds.map(id => [id, $(`lp-${id}`)])),
});
window.__frame3dLoads = loads;
// Read by tools/smoke_viewer.mjs to tap model points in a headless browser.
window.__frame3dEditor = editor;

function say(text, isError = false) {
  status.textContent = text;
  status.classList.toggle('error', isError);
}

async function loadBundle(path) {
  say(`Loading ${path} …`);
  try {
    const res = await fetch(path);
    if (!res.ok) throw new BundleError(`${path}: HTTP ${res.status}`);
    const raw = await res.json();
    const b = parseBundle(raw);
    currentRaw = raw;
    ui.load(b);
    $('title').textContent = b.model.title || path;
    $('legend').replaceChildren(...(b.model.legend ?? []).map(({ name, color }) => {
      const s = document.createElement('span'), i = document.createElement('i');
      i.style.background = color; s.append(i, name); return s;
    }));
    say(`${b.members.length} members · ${b.nodes.size} nodes · ${b.sections.length} sections · ` +
        `${b.kind} · three.js r${view.version}`);
    window.__frame3d = { ready: true, three: view.version, bundle: path,
                         members: b.members.length };
  } catch (e) {
    say(`Could not load ${path}: ${e.message}`, true);
    window.__frame3d = { ready: true, three: view.version, error: String(e.message) };
  }
}

async function start() {
  const asked = new URLSearchParams(location.search).get('bundle');
  let index = [];
  try {
    const res = await fetch('examples/index.json');
    if (res.ok) index = await res.json();
  } catch { /* no index: picker stays empty */ }

  for (const e of index) {
    const o = document.createElement('option');
    o.value = `examples/${e.file}`;
    o.textContent = e.title || e.file;
    picker.append(o);
  }
  picker.hidden = index.length === 0;
  picker.addEventListener('change', () => {
    editor.reset();
    loads.modelChanged();
    $('editToggle').setAttribute('aria-pressed', 'false');
    loadBundle(picker.value);
  });

  const first = asked ?? (index[0] && `examples/${index[0].file}`);
  if (first) {
    if ([...picker.options].some(o => o.value === first)) picker.value = first;
    await loadBundle(first);
  } else {
    say('No bundle: add ?bundle=<file> to the address, or examples/index.json.');
    window.__frame3d = { ready: true, three: view.version };
  }
}

ui.setView('iso');
start();

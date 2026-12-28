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
  views: [...document.querySelectorAll('[data-view]')],
  toggles: [...document.querySelectorAll('[data-layer]')],
  fit: $('fit'),
  info: $('info'),
  panes: $('panes'),
});
// Keep the drawing area below the toolbar, whose height changes when it
// wraps (phone, narrow window).
const bar = document.querySelector('header');
new ResizeObserver(() => {
  document.documentElement.style.setProperty('--bar', `${bar.offsetHeight}px`);
  view.resize();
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
const lpIds = ['back', 'name', 'node', 'nodeNote', 'Fx', 'Fy', 'Fz', 'Mx', 'My', 'Mz', 'E', 'nu', 'sup',
  'save', 'run', 'msg', 'results', 'summary', 'showDef', 'scale', 'view', 'react', 'mem'];
const loads = createLoadsPage(view, ui, editor, {
  page: $('loads'), open: $('loadsOpen'), solid: document.querySelector('[data-layer="solid"]'),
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

// main -- entry point loaded by index.html. Wires the modules; decides
// nothing (the viewer counterpart of the Python `entry` layer).

import { createScene } from './scene.js';
import { BUNDLE_VERSION } from './bundle.js';

const canvas = document.getElementById('view');
const status = document.getElementById('status');
const view = createScene(canvas);

function frame() { view.resize(); view.render(); }
window.addEventListener('resize', frame);
frame();

status.textContent =
  `Frame3D viewer · F0 skeleton · three.js r${view.version} · ` +
  `bundle format v${BUNDLE_VERSION} · no bundle loaded`;
// Read by the headless smoke test (V13).
window.__frame3d = { ready: true, three: view.version };

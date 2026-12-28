// smoke_viewer.mjs -- open viewer/index.html in headless Chromium and
// confirm it starts: three.js loads from its pinned URL, WebGL initialises,
// and no console error is raised. The seed of V13 (spec section 10).
//
// Not part of tools/run_checks.sh: it needs network access to the CDN and
// a Chromium, and the gate must not fail because a container is offline.
//
//   node tools/smoke_viewer.mjs [screenshot.png] [query] [WxH]
//   e.g. ... shot.png 'bundle=examples/x.json' 390x844
//
// SMOKE_STEPS='<json>' runs a list of steps after load, for driving the
// editor: {"click": sel} {"fill": [sel, value]} {"select": [sel, value]}
// {"tap": [x, y]} {"tapPoint": [X, Y, Z]} {"shot": path} {"text": sel} (prints that element's text)
// {"shotEl": [sel, path]} (scrolls the element into view and shoots just it).
//
// THREE_LOCAL=<dir> serves the pinned CDN URLs from a local copy of the
// same three.js npm package (`npm pack three@0.187.0`, extracted; <dir> is
// its `package/` folder). For containers whose network allows the npm
// registry but not the CDN. Only the pinned version is intercepted, so a
// version mismatch between index.html and the local copy still fails.
//
// Exit 0 = viewer started; 1 = it did not (reason printed).

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

// Playwright is resolved the CommonJS way (NODE_PATH, global installs), so
// the script works wherever `require('playwright')` does, with no
// package.json in tools/ and nothing installed into the repo.
const { chromium } = createRequire(import.meta.url)('playwright');

const ROOT = fileURLToPath(new URL('../viewer/', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript',
                '.mjs': 'text/javascript', '.json': 'application/json' };

const server = createServer(async (req, res) => {
  const rel = normalize(decodeURIComponent(req.url.split('?')[0]))
    .replace(/^([/\\])+/, '') || 'index.html';
  try {
    const body = await readFile(join(ROOT, rel));
    res.writeHead(200, { 'content-type': TYPES[extname(rel)] ?? 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const query = process.argv[3] ? `?${process.argv[3]}` : '';
const url = `http://127.0.0.1:${server.address().port}/index.html${query}`;
const [vw, vh] = (process.argv[4] ?? '900x600').split('x').map(Number);

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: vw, height: vh } });
const errors = [];

const CDN = 'https://cdn.jsdelivr.net/npm/three@0.187.0/';
if (process.env.THREE_LOCAL) {
  await page.route(CDN + '**', async route => {
    const rel = route.request().url().slice(CDN.length);
    try {
      const body = await readFile(join(process.env.THREE_LOCAL, rel));
      await route.fulfill({ body, contentType: 'text/javascript' });
    } catch { await route.fulfill({ status: 404 }); }
  });
}
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push(String(e)));

let ok = false, info = null;
try {
  await page.goto(url);
  await page.waitForFunction(() => window.__frame3d?.ready === true, null, { timeout: 30000 });
  info = await page.evaluate(() => window.__frame3d);
  if (info.error) errors.push(`viewer reported: ${info.error}`);
  ok = errors.length === 0;
  if (process.env.SMOKE_VIEW) {
    await page.click(`[data-view="${process.env.SMOKE_VIEW}"]`);
    await page.waitForTimeout(300);
  }
  if (process.env.SMOKE_CHECK) {
    for (const layer of process.env.SMOKE_CHECK.split(',')) await page.check(`[data-layer="${layer}"]`);
    await page.waitForTimeout(200);
  }
  for (const st of JSON.parse(process.env.SMOKE_STEPS ?? '[]')) {
    if (st.click) await page.click(st.click);
    if (st.fill) await page.fill(st.fill[0], st.fill[1]);
    if (st.select) await page.selectOption(st.select[0], st.select[1]);
    if (st.tap) await page.mouse.click(st.tap[0], st.tap[1]);
    if (st.tapPoint) {                     // a model point, via the editor
      const [x, y] = await page.evaluate(p => window.__frame3dEditor.clientOf(p), st.tapPoint);
      await page.mouse.click(x, y);
    }
    if (st.shot) await page.screenshot({ path: st.shot });
    if (st.shotEl) {
      const el = page.locator(st.shotEl[0]);
      await el.scrollIntoViewIfNeeded(); await page.waitForTimeout(300);
      await el.screenshot({ path: st.shotEl[1] });
    }
    if (st.text) console.log(`  ${st.text}: ${(await page.textContent(st.text))?.trim()}`);
    await page.waitForTimeout(250);
  }
  if (errors.length) ok = false;
  if (process.env.SMOKE_TAP) {
    const [x, y] = process.env.SMOKE_TAP.split(',').map(Number);
    await page.mouse.click(x, y);
    await page.waitForTimeout(200);
  }
  if (process.argv[2]) await page.screenshot({ path: process.argv[2] });
} catch (e) {
  // A failed step (element not found, timeout) fails the run: an earlier
  // version only recorded it, and printed OK when ok had been set at load.
  errors.push(String(e));
  ok = false;
}
await browser.close();
server.close();

if (ok) {
  console.log(`smoke_viewer: OK -- three.js r${info.three}, ` +
              `${info.bundle ? `${info.members} members from ${info.bundle}, ` : ''}no console errors`);
} else {
  console.log('smoke_viewer: FAILED');
  for (const e of errors) console.log('  ' + e);
}
process.exit(ok ? 0 : 1);

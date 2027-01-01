// The pure viewer modules must import and run under plain Node: no browser,
// no DOM, no three.js. If one of them starts needing `window`, this fails
// before V14 does. Run: node --test "viewer/tests/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('every pure module imports under Node', async () => {
  const bundle = await import('../src/bundle.js');
  for (const m of ['outline', 'axes', 'geom', 'field', 'model']) await import(`../src/${m}.js`);
  assert.equal(bundle.BUNDLE_VERSION, 1);
});

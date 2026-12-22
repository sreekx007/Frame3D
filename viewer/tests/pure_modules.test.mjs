// The pure viewer modules must import and run under plain Node: no browser,
// no DOM, no three.js. If one of them starts needing `window`, this fails
// before V14 does. Run: node --test "viewer/tests/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('bundle, geom and field import under Node', async () => {
  const bundle = await import('../src/bundle.js');
  await import('../src/geom.js');
  await import('../src/field.js');
  assert.equal(bundle.BUNDLE_VERSION, 1);
});

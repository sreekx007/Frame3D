// bundle -- viewer module 1 of 5 (spec 8.3, format 8.5).
//
// OWNS: parsing and validating the viewer bundle written by frame3d.viz;
// refusing a version or kind it does not know.
// PURE: no three.js, no DOM. Runs under `node --test`.
//
// Kinds:
//   geometry-preview  nodes, members, sections, supports; no results
//                     (frame3d/viz/preview.py; viewer slice 1)
//   results           spec 8.5, arrives with F7

export const BUNDLE_VERSION = 1;
export const KNOWN_KINDS = ['geometry-preview'];

export class BundleError extends Error {}

function need(cond, msg) { if (!cond) throw new BundleError(msg); }

// Parse a bundle object (already JSON-decoded). Returns the same data with
// lookups added; never mutates the input.
export function parseBundle(raw) {
  need(raw && typeof raw === 'object', 'bundle is not an object');
  need(raw.frame3d_bundle === BUNDLE_VERSION,
       `bundle version ${raw.frame3d_bundle} is not supported (viewer reads v${BUNDLE_VERSION})`);
  need(KNOWN_KINDS.includes(raw.kind), `bundle kind "${raw.kind}" is not known`);
  need(raw.model?.units === 'SI', 'bundle units must be SI');

  const ids = raw.nodes?.ids ?? [];
  const xyz = raw.nodes?.xyz ?? [];
  need(ids.length === xyz.length, 'nodes: ids and xyz differ in length');
  const nodes = new Map();
  ids.forEach((id, k) => {
    const p = xyz[k];
    need(Array.isArray(p) && p.length === 3 && p.every(Number.isFinite),
         `node ${id}: bad coordinates`);
    nodes.set(id, p);
  });

  const sections = raw.sections ?? [];
  for (const s of sections) {
    need(Array.isArray(s.loops) && s.loops.length >= 1, `section ${s.id}: no loops`);
    for (const loop of s.loops) need(loop.length >= 3, `section ${s.id}: loop under 3 points`);
  }

  const members = raw.members ?? [];
  for (const m of members) {
    need(nodes.has(m.i) && nodes.has(m.j), `member ${m.id}: unknown node`);
    need(Number.isInteger(m.section) && m.section >= 0 && m.section < sections.length,
         `member ${m.id}: bad section index`);
    need(Array.isArray(m.frame) && m.frame.length === 3, `member ${m.id}: bad frame`);
    need(Array.isArray(m.stations) && m.stations.length >= 2, `member ${m.id}: needs >= 2 stations`);
  }

  for (const s of raw.supports ?? []) need(nodes.has(s.node), `support at unknown node ${s.node}`);

  return { ...raw, nodes, members, sections, supports: raw.supports ?? [] };
}

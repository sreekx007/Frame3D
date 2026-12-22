// scene -- viewer module 4 of 5 (spec 8.3).
//
// OWNS: three.js objects -- renderer, meshes, lines, labels, cameras and
// the four viewports. First module allowed to import three.js.
//
// F0 skeleton: renderer, one perspective camera and an axes marker, so the
// pinned three.js URL is proven to load.

import * as THREE from 'three';

export function createScene(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  const scene = new THREE.Scene();
  // Match the page background (index.html --bg) so the canvas reads as the
  // page, in both colour schemes.
  const bg = getComputedStyle(document.documentElement)
    .getPropertyValue('--bg').trim() || '#f6f7f9';
  scene.background = new THREE.Color(bg);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1000);
  // Z up (spec 4.2).
  camera.up.set(0, 0, 1);
  camera.position.set(4, -6, 4);
  camera.lookAt(0, 0, 0);
  scene.add(new THREE.AxesHelper(1.0));

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function render() { renderer.render(scene, camera); }

  return { renderer, scene, camera, resize, render, version: THREE.REVISION };
}

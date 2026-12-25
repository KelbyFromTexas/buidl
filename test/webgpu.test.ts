import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { frameCsp } from '../server/csp.ts';
import { needsWebGL, webgpuPage } from '../server/webgpu.ts';

test('only games that use WebGL-only features keep the WebGL renderer', async () => {
  for (const code of [
    'new THREE.ShaderMaterial({})', 'new THREE.RawShaderMaterial({})', 'm.onBeforeCompile = (s) => {}', 'new THREE.Points(geo, mat)',
    'new THREE.PointsMaterial()', "import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'",
    "import { Water } from 'three/addons/objects/Water.js'", 'world.renderer.shadowMap.type = 1', 'const { renderer } = world;',
    'm.clippingPlanes = [p]', 'new THREE.WebGLRenderTarget(1, 1)', '({ transmission: 1 })', 'new THREE.LineLoop(g)',
  ]) assert.equal(needsWebGL(code), true, code);
  for (const code of [
    "import * as THREE from 'three'; new THREE.MeshStandardMaterial()", "world.hud.text('score', 'Points 3')", 'world.renderer?.domElement.focus()',
    "import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'", "import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'",
  ]) assert.equal(needsWebGL(code), false, code);
  for (const name of await readdir(new URL('../games-templates/', import.meta.url))) {
    assert.equal(needsWebGL(await readFile(new URL(`../games-templates/${name}/game.js`, import.meta.url), 'utf8')), false, name);
  }
});

test('the WebGPU page changes only the import map, and its security policy allows exactly that map', async () => {
  const html = await readFile(new URL('../engine/frame.html', import.meta.url), 'utf8');
  const page = webgpuPage(html), bare = (s: string) => s.replace(/<script type="importmap">[\s\S]*?<\/script>/, '');
  assert.equal(bare(page), bare(html));
  assert.match(page, /"three":"\/vendor\/three\/build\/three\.webgpu\.js"/);
  const hashes = (s: string) => frameCsp(s, 'http://g', 'http://a').match(/'sha256-[^']+'/g)!;
  assert.equal(hashes(page).length, 1);
  assert.notDeepEqual(hashes(page), hashes(html));
});

test('premium shader-dependent scenes keep their tested legacy renderer rather than losing effects', () => {
  assert.equal(needsWebGL('world.atmospherics.configure({fogDensity:0.01})'),true);
  assert.equal(needsWebGL('world.largeWorld.build({terrainBlend:true})'),true);
  assert.equal(needsWebGL('world.graphics.configure({ambientOcclusion:true})'),true);
  assert.equal(needsWebGL('world.lighting.configure({preset:"daylight"})'),true);
});

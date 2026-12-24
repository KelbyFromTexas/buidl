import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { createWorld } from '../engine/runtime.js';
import { createSurfaces } from '../engine/surfaces.js';

function fixture() {
  const scene = new THREE.Scene();
  return { scene, surfaces: createSurfaces({THREE, scene}) };
}

test('surfaces are opt-in, do not alter the seeded game or sky and coexist with the cartoon kit', () => {
  const a = createWorld({THREE, headless: true, seed: 42});
  const b = createWorld({THREE, headless: true, seed: 42});
  assert.equal(a.scene.environment, null);
  a.kit.sky({clouds: false});
  b.kit.sky({clouds: false});
  const old = {background: a.scene.background, fog: a.scene.fog, graph: [...a.scene.children]};
  a.surfaces.material('brushedMetal');
  a.surfaces.environment('daylight');
  assert.equal(a.scene.background, old.background);
  assert.equal(a.scene.fog, old.fog);
  assert.deepEqual(a.scene.children, old.graph);
  assert.equal(a.rand(), b.rand());
  assert.equal(b.scene.environment, null);
});

test('materials are distinct, allocate only the requested details, keep normal maps linear and avoid changing other materials', () => {
  const {surfaces} = fixture();
  const stone = surfaces.material('stone'), stone2 = surfaces.material('stone'), rubber = surfaces.material('rubber');
  assert.ok(stone.isMeshStandardMaterial);
  assert.notEqual(stone, stone2);
  assert.equal(stone.normalMap, rubber.normalMap);
  assert.equal(stone.normalMap.colorSpace, THREE.NoColorSpace);
  assert.equal(stone.normalMap.wrapS, THREE.RepeatWrapping);
  assert.equal(stone.normalMap.generateMipmaps, true);
  assert.equal(stone.normalMap.image.data.byteLength, 64 * 64 * 4);
  const wood = surfaces.material('wood');
  assert.equal(wood.map.colorSpace, THREE.SRGBColorSpace);
  assert.equal(wood.map, surfaces.material('wood').map);
  assert.ok(wood.map.image.data.some((value:number) => value < 230));
  assert.equal(surfaces.material('wood', {detail:false}).normalMap, null);
  assert.equal(surfaces.material('wood', {detail:false}).map, null);
  assert.equal(surfaces.material('ceramic').normalMap, null);
  const metal = surfaces.material('brushedMetal'), painted = surfaces.material('paintedMetal');
  assert.ok(metal.metalness > 0.9 && painted.metalness < 0.15);
  assert.notDeepEqual(surfaces.material('cloth').normalMap.image.data, metal.normalMap.image.data);
  assert.equal(surfaces.material('stone', {color:'#12ab34', roughness: 11}).color.getHex(), 0x12ab34);
  assert.equal(surfaces.material('stone', {roughness:11}).roughness, 1);
  assert.equal(surfaces.material('stone', {roughness:NaN}).roughness, stone.roughness);
  assert.throws(() => surfaces.material('constructor'), /Unknown surface/);
});

test('lighting probes have a bounded linear HDR mip chain: distinct sky, floor, bright key and softer rough highlights', () => {
  const {surfaces} = fixture();
  const tex = surfaces.environment('daylight');
  assert.equal(tex, surfaces.environment('daylight'));
  assert.equal(tex.image.length, 6);
  assert.equal(tex.isPMREMTexture, true);
  assert.equal(tex.generateMipmaps, false);
  assert.equal(tex.type, THREE.HalfFloatType);
  assert.equal(tex.colorSpace, THREE.LinearSRGBColorSpace);
  let byteCount = 0;
  const maxRadiance = [0,0,0,0];
  for (const face of tex.image) {
    assert.deepEqual(face.mipmaps.map((m:any) => m.width), [32,16,8,4]);
    for (const [i, level] of face.mipmaps.entries()) {
      assert.equal(level.data.length, level.width ** 2 * 4);
      byteCount += level.data.byteLength;
      for (let p = 0; p < level.data.length; p += 4) {
        maxRadiance[i] = Math.max(maxRadiance[i], THREE.DataUtils.fromHalfFloat(level.data[p]));
        assert.equal(level.data[p+3], 0x3c00);
      }
    }
  }
  assert.equal(byteCount, 65280);
  assert.ok(maxRadiance[0] > 4 && maxRadiance[3] < 1);
  assert.ok(tex.image[2].mipmaps[0].data[2] > tex.image[3].mipmaps[0].data[2]); // +Y sky versus -Y floor
  assert.notDeepEqual(surfaces.environment('dusk').image[0].mipmaps[0].data, tex.image[0].mipmaps[0].data);
  assert.throws(() => surfaces.environment('private'), /Unknown lighting environment/);
});

test('clearing or disposing restores caller lighting, never overwrites a replacement, and releases shared textures once', () => {
  const {scene, surfaces} = fixture();
  const original = new THREE.Texture(), replacement = new THREE.Texture();
  scene.environment = original;
  const tex = surfaces.environment('studio'), normal = surfaces.material('rubber').normalMap;
  let freed = 0;
  for (const t of [tex, normal]) t.addEventListener('dispose', () => freed++);
  original.addEventListener('dispose', () => assert.fail('disposed external environment'));
  surfaces.environment('dusk');
  surfaces.environment(null);
  assert.equal(scene.environment, original);
  surfaces.environment('studio');
  scene.environment = replacement;
  surfaces.environment(null);
  assert.equal(scene.environment, replacement);
  surfaces.dispose();
  surfaces.dispose();
  assert.equal(freed, 2);
  assert.equal(scene.environment, replacement);
  assert.notEqual(surfaces.environment('studio'), tex);
});

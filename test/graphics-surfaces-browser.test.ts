// Prove the roughness-prefiltered data reaches MeshStandardMaterial, not merely that a texture was assigned.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { launchChrome } from '../genie/browser.ts';

test('WebGL PBR metal reflects the scene probe: pixels, roughness response, restoration and no GL failures', {timeout:60_000}, async t => {
  let browser;
  try { browser = await launchChrome({timeout:10_000, args:['--enable-unsafe-swiftshader']}); }
  catch (e) { if (process.env.GENIE_CHROME_PATH) throw e; return t.skip('Chrome-compatible browser unavailable'); }
  try {
    const page = await browser.newPage({viewport:{width:96,height:72}});
    const errors:string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', msg => {if (msg.type() === 'error' || /WebGL.*(?:INVALID|incomplete)/i.test(msg.text())) errors.push(msg.text());});
    const js = {
      '/engine/surfaces.js':'../engine/surfaces.js',
      '/engine/industrial-surfaces.js':'../engine/industrial-surfaces.js','/engine/outdoor-surfaces.js':'../engine/outdoor-surfaces.js','/engine/tiles.js':'../engine/tiles.js','/engine/tiles-wasm.js':'../engine/tiles-wasm.js',
      '/engine/scanned-surfaces.js':'../engine/scanned-surfaces.js',
      '/engine/curated-assets-catalog.js':'../engine/curated-assets-catalog.js',
      '/three.module.js':'../node_modules/three/build/three.module.js',
      '/three.core.js':'../node_modules/three/build/three.core.js',
    };
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'http://graphics.test') return route.abort();
      if (url.pathname === '/') return route.fulfill({contentType:'text/html',body:'<!doctype html><canvas></canvas>'});
      const file = js[url.pathname as keyof typeof js];
      if (!file) return route.abort();
      return route.fulfill({contentType:'text/javascript',body:await readFile(new URL(file, import.meta.url))});
    });
    await page.goto('http://graphics.test/');
    const result = await page.evaluate(async () => {
      const T = await import('/three.module.js'), {createSurfaces} = await import('/engine/surfaces.js');
      const renderer = new T.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:false});
      const w = 96, h = 72; renderer.setSize(w, h, false); renderer.setClearColor(0);
      const scene = new T.Scene(), camera = new T.PerspectiveCamera(40, w/h, 0.1, 30);
      camera.position.z = 3;
      const surfaces = createSurfaces({THREE:T, scene});
      const mat = surfaces.material('brushedMetal',{detail:false, color:0xffffff, metalness:1, roughness:0.1});
      const mesh = new T.Mesh(new T.SphereGeometry(0.9, 48, 36), mat);
      scene.add(mesh);
      const gl = renderer.getContext();
      function draw() {
        renderer.render(scene,camera);
        const rgba = new Uint8Array(w*h*4); gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
        const out = {glError:gl.getError(),calls:renderer.info.render.calls, lit:0, bright:0, red:0, green:0, blue:0, peak:0};
        for (let i=0;i<rgba.length;i+=4) {
          out.red += rgba[i]; out.green += rgba[i+1]; out.blue += rgba[i+2]; out.peak = Math.max(out.peak,rgba[i]);
          if (rgba[i]+rgba[i+1]+rgba[i+2]>12) out.lit++;
          if (rgba[i]>245) out.bright++;
        }
        return out;
      }
      const unlit = draw(); surfaces.environment('daylight'); const daylight = draw();
      mat.roughness = 1; const rough = draw();
      mat.roughness = 0.1; surfaces.environment('dusk'); const dusk = draw();
      surfaces.environment(null); const restored = draw();
      mesh.geometry.dispose(); mat.dispose(); surfaces.dispose(); renderer.dispose();
      return {unlit,daylight,rough,dusk,restored};
    });
    t.diagnostic(JSON.stringify(result));
    assert.deepEqual(errors,[]);
    for (const sample of Object.values(result)) {assert.equal(sample.glError,0); assert.equal(sample.calls,1);}
    assert.equal(result.unlit.lit,0);
    assert.equal(result.restored.lit,0);
    assert.ok(result.daylight.lit>1000, 'the probe must light real geometry');
    assert.ok(result.daylight.bright>result.rough.bright, 'reflected highlight should broaden and dim on rough metal');
    assert.ok(result.dusk.green < result.daylight.green * 0.8, 'dusk should be noticeably dimmer than daylight');
    assert.ok(result.dusk.red > result.dusk.green && result.daylight.red < result.daylight.green, 'warm dusk key compared with clear daylight');
  } finally { await browser.close(); }
});

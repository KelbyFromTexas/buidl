// Compare measured rendering work, not "quality scores". Output never implies a phone FPS estimate.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function compareGraphics(before,after) {
  assert.equal(before.variant,'baseline'); assert.equal(after.variant,'candidate');
  for(const key of ['chromium','seed','simulationStep']) assert.deepEqual(after[key],before[key],key+' mismatch');
  assert.ok(before.results.length>0);
  const index=rows=>{
    const byLabel=new Map(rows.map(s=>[s.label,s]));
    assert.equal(byLabel.size,rows.length,'Duplicate shot label'); return byLabel;
  };
  const a=index(before.results),b=index(after.results);assert.deepEqual([...a.keys()].sort(),[...b.keys()].sort());
  return [...a].map(([label,x])=>{
    const y=b.get(label);
    for(const k of ['scene','width','height','touch','reduced','quality','buffer','camera','rotation','fov','frames','renderer','sampledFrames','player','simulationSeconds'])
      assert.deepEqual(y[k],x[k],label+': '+k+' mismatch');
    for(const shot of [x,y]){
      assert.ok(Array.isArray(shot.errors)&&!shot.errors.length,label+' has runtime errors');
      assert.equal(shot.status,'running'); assert.ok(shot.sampledFrames>0);
      assert.match(shot.screenshotSha256,/^[a-f\d]{64}$/);
      for(const k of ['drawCalls','triangles','wallFps']) assert.ok(Number.isFinite(shot[k])&&shot[k]>0,label+': invalid '+k);
    }
    return {label,renderTier:y.graphics?.tier,drawCalls:[x.drawCalls,y.drawCalls],triangles:[x.triangles,y.triangles],
      wallFps:[x.wallFps,y.wallFps],differentImage:x.screenshotSha256!==y.screenshotSha256};
  });
}
if(process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  const dirs=process.argv.slice(2); assert.equal(dirs.length,2,'Expected <baseline-dir> <candidate-dir>');
  const [a,b]=await Promise.all(dirs.map(async d=>JSON.parse(await readFile(path.join(d,'metrics.json'),'utf8'))));
  console.table(compareGraphics(a,b).map(row=>({...row,drawCalls:row.drawCalls.join(' → '),triangles:row.triangles.join(' → '),wallFps:row.wallFps.join(' → ')})));
  console.log('Wall FPS is observed only on the named renderer, viewport and machine; not a hardware target or visual quality score.');
}

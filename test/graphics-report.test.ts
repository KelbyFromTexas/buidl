import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compareGraphics} from '../bench/graphics-report.mjs';
const shot={label:'field',scene:'field',width:900,height:506,touch:false,reduced:false,quality:'high',buffer:[900,506],camera:[7,4.2,10],rotation:[0,0,0,1],fov:70,frames:20,player:[0,0,0],simulationSeconds:20/60,renderer:'test renderer',sampledFrames:15,errors:[],status:'running',screenshotSha256:'a'.repeat(64),drawCalls:65,triangles:1200,wallFps:1.5,graphics:{tier:'high'}};
const run=(variant:string, s=shot)=>({variant,chromium:'fixture',seed:11939,simulationStep:'1/60s',results:[s]});
test('reports measured deltas without awarding quality or claiming device performance',()=>{
  assert.deepEqual(compareGraphics(run('baseline'),run('candidate',{...shot,drawCalls:45,screenshotSha256:'b'.repeat(64)})),
    [{label:'field',renderTier:'high',drawCalls:[65,45],triangles:[1200,1200],wallFps:[1.5,1.5],differentImage:true}]);
});
test('refuses different viewpoints, renderer, frame or seed, and missing or failed evidence',()=>{
  const b=run('baseline'),a=run('candidate');
  for(const change of [{camera:[4,2,1]},{rotation:[1,0,0,0]},{buffer:[1,1]},{renderer:'different adapter'},{frames:10},{simulationSeconds:0},{player:[1,0,0]},{drawCalls:0},{wallFps:Infinity},{errors:['test failure']},{screenshotSha256:''}]){
    assert.throws(()=>compareGraphics(b,{...a,results:[{...shot,...change}]}));
  }
  for(const change of [{seed:10},{results:[]},{results:[shot,shot]}]) assert.throws(()=>compareGraphics(b,{...a,...change}));
});

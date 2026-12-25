import test from 'node:test';
import assert from 'node:assert/strict';
import {largeWorldGuidance,wantsLargeWorld} from '../genie/large-world-guidance.ts';
import {wishPrompt} from '../genie/prompt.ts';
import {planSteps} from '../genie/plan.ts';

test('large-world guidance opts in only for explicit map-scale goals',async()=>{
 for(const goal of ['Build an open world survival game','Expand to 1000 square miles','Create a large-scale world','1000mi² map','Design a seamless terrain']) {
    assert.equal(wantsLargeWorld(goal),true,goal);
    const guidance=largeWorldGuidance(goal);
    assert.match(guidance,/1,000 square miles of area/);
    assert.match(guidance,/deterministic chunk-streamed terrain/);
    assert.match(guidance,/not 1,000 miles in width/);
    assert.match(guidance,/not claim an infinite world/);
 }
 for(const goal of ['Make a fighting game','Create a small puzzle map','Fix an inventory bug','Change the sky\n<error_output>open world crashed</error_output>'])assert.equal(largeWorldGuidance(goal),'',goal);
 const wish=(goal:string)=>wishPrompt({code:'export default {};',history:[],wish:goal});
 assert.match(wish('Build a 1000 square miles open world'),/Opt-in large-world construction/);
 assert.doesNotMatch(wish('Add a health bar'),/Opt-in large-world construction/);
 let system='';await planSteps('Build an open world exploration game',async s=>(system=s,'["Local expedition","Distance travel"]'));
 assert.match(system,/Opt-in large-world construction/);
});

test('ordinary wishes preserve existing open-field streaming unless size is deliberately changed',()=>{
 const code='export default {setup(world){world.largeWorld.build({areaSquareMiles:1000});}};';
 const output=wishPrompt({code,history:[],wish:'Add a health bar'});
 assert.match(output,/streamed world foundation/i);
 assert.doesNotMatch(wishPrompt({code:'export default {};',history:[],wish:'Add a health bar'}),/streamed world foundation/i);
});

// The portable rules of the first BUIDL Runtime example.
// No browser, renderer, network, database or host-specific API imports.
import { createWorld } from '../core/index.mjs';
import { normalizeControls, stepBody } from '../player/index.mjs';

export const TICK_HZ = 60;
export const MAX_CHARGE = 120;
export const PLAYERS = Object.freeze(['p1', 'p2']);
export const SCHEMAS = Object.freeze({
  transform: { version: 1, fields: { position: 'json', rotation: 'json', scale: 'json' } },
  render: { version: 1, fields: { shape: 'string', color: 'string', size: 'json' } },
  player: { version: 1, fields: { owner: 'string', x: 'integer', z: 'integer' } },
  control: { version: 1, fields: { moveX:'number', moveZ:'number', interact:'boolean', lastTick:'integer' } },
  beacon: { version: 1, fields: { charge: {type:'integer',min:0,max:MAX_CHARGE}, max: 'integer' } },
  gate: { version: 1, fields: { open: 'boolean' } }
});
export const COLORS = Object.freeze({ p1: '#19c9e8', p2:'#ffc65b', inactive:'#314861', active:'#43f6b9' });
const transform = (position) => ({position, rotation:[0,0,0], scale:[1,1,1]});
const render = (shape, color, size) => ({shape,color,size});
const BOUNDS = Object.freeze({minX:-5200,maxX:5200,minZ:-4200,maxZ:4200});
const CLOSED_OBSTACLES = Object.freeze([{minX:-2100,maxX:2100,minZ:-3200,maxZ:-2800}]);
const SIDE_OBSTACLES = Object.freeze([{minX:-5500,maxX:-2100,minZ:-3200,maxZ:-2800},{minX:2100,maxX:5500,minZ:-3200,maxZ:-2800}]);
const NO_INPUT = Object.freeze({moveX:0,moveZ:0,interact:false});
const positionFor = (x,z) => [x/1000,0.5,z/1000];

export function makeWorld(snapshot) {
  const world = createWorld(SCHEMAS,{tickHz:TICK_HZ,seed:421});
  if (snapshot) {
    world.restore(snapshot);
    return world;
  }
  world.spawn('floor',{transform:transform([0,-0.08,0]),render:render('box','#202e44',[11,0.16,9])});
  world.spawn('left-wall',{transform:transform([-5.5,0.45,0]),render:render('box','#435775',[0.2,0.9,9])});
  world.spawn('right-wall',{transform:transform([5.5,0.45,0]),render:render('box','#435775',[0.2,0.9,9])});
  world.spawn('front-wall',{transform:transform([0,0.45,4.5]),render:render('box','#435775',[11,0.9,0.2])});
  world.spawn('gate-left',{transform:transform([-3.8,0.6,-3]),render:render('box','#435775',[3.4,1.2,0.4])});
  world.spawn('gate-right',{transform:transform([3.8,0.6,-3]),render:render('box','#435775',[3.4,1.2,0.4])});
  world.spawn('exit',{transform:transform([0,0.025,-3.8]),render:render('box','#18705b',[3.2,0.05,0.8])});
  world.spawn('beacon',{transform:transform([0,0.7,0]),render:render('sphere',COLORS.inactive,[0.85,0.85,0.85]),beacon:{charge:0,max:MAX_CHARGE}});
  world.spawn('gate',{transform:transform([0,0.65,-3]),render:render('box','#895958',[4.2,1.3,0.4]),gate:{open:false}});
  PLAYERS.forEach((owner,i)=>{
    const x=i?1000:-1000,z=2300;
    world.spawn(owner,{transform:transform(positionFor(x,z)),render:render('box',COLORS[owner],[0.64,1,0.64]),player:{owner,x,z},control:{...NO_INPUT,lastTick:-1}});
  });
  return world;
}
function inputsFor(inputs,id) {
  return normalizeControls(inputs?.[id]??NO_INPUT);
}
function beaconSystem(world,{inputs}) {
  const gate = world.get('gate').components.gate;
  const beacon = world.get('beacon').components.beacon;
  let contributors=0;
  for (const id of PLAYERS) {
    const controls = inputsFor(inputs,id), entity=world.get(id);
    const player = entity.components.player;
    const next=stepBody({x:player.x,z:player.z},controls,{speed:80,halfWidth:320,halfDepth:320,bounds:BOUNDS,obstacles:gate.open?SIDE_OBSTACLES:[...SIDE_OBSTACLES,...CLOSED_OBSTACLES]});
    world.set(id,'player',{...player,x:next.x,z:next.z});
    if (next.x!==player.x||next.z!==player.z) world.set(id,'transform',{...entity.components.transform,position:positionFor(next.x,next.z)});
    if (controls.interact && next.x*next.x+next.z*next.z<=1500*1500) contributors++;
  }
  if (contributors && beacon.charge<MAX_CHARGE) {
    const charge=Math.min(MAX_CHARGE,beacon.charge+contributors);
    world.set('beacon','beacon',{charge,max:MAX_CHARGE});
    const fill=charge/MAX_CHARGE;
    const rgb=[0x31,0x48,0x61].map((c,i)=>Math.round(c+([0x43,0xf6,0xb9][i]-c)*fill).toString(16).padStart(2,'0')).join('');
    world.set('beacon','render',{...world.get('beacon').components.render,color:'#'+rgb});
    if(charge===MAX_CHARGE&&!gate.open){
      world.set('gate','gate',{open:true});
      world.set('gate','transform',{...world.get('gate').components.transform,position:[0,2.8,-3]});
      world.set('gate','render',{...world.get('gate').components.render,color:COLORS.active});
    }
  }
}
export function stepBeacon(world, inputs={}) { world.step([beaconSystem],inputs); return world.snapshot(); }
export function beaconState(snapshot){
  const byId=Object.fromEntries(snapshot.entities.map(e=>[e.id,e.components]));
  return {tick:snapshot.tick,charge:byId.beacon.beacon.charge,max:MAX_CHARGE,open:byId.gate.gate.open,players:PLAYERS.map(id=>({id,x:byId[id].player.x,z:byId[id].player.z}))};
}

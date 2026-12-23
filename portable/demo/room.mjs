// Trust boundary for the opt-in co-op demo. Commands never carry world mutations.
import { createAuthority } from '../net/index.mjs';
import { makeWorld, stepBeacon, PLAYERS } from './game.mjs';
import { normalizeControls } from '../player/index.mjs';

const isInput = (input) => input && typeof input === 'object' && !Array.isArray(input) &&
  Object.keys(input).sort().join(',')==='interact,moveX,moveZ' &&
  Number.isFinite(input.moveX) && Math.abs(input.moveX)<=1 &&
  Number.isFinite(input.moveZ) && Math.abs(input.moveZ)<=1 && typeof input.interact==='boolean';
const isPlayer = (id) => PLAYERS.includes(id);
const idle = {moveX:0,moveZ:0,interact:false};
export function createBeaconRoom(snapshot) {
  const world=makeWorld(snapshot);
  const active=new Set(), ready=new Set();
  const authority=createAuthority({
    snapshot:world.snapshot(),maxClients:2,
    ownerOf:e=>e.components.player?.owner,
    policies:{transform:'shared',render:'shared',player:{x:'shared',z:'shared'},beacon:'shared',gate:'shared',control:'server'},
    commands:{
      input:{
        validate:(ctx,payload)=>isPlayer(ctx.actor)&&isInput(payload),
        apply:(ctx,payload)=>{
          const entity=ctx.state.entities.find(e=>e.id===ctx.actor);
          entity.components.control={...normalizeControls(payload),lastTick:ctx.tick};
          return ctx.state;
        }
      }
    }
  });
  return {
    join(id) { if(!isPlayer(id)) throw new Error('Unknown seat'); const result=authority.join(id); active.add(id);return result; },
    disconnect(session) { authority.disconnect(session);active.delete(session.clientId);ready.delete(session.clientId); },
    resume(session) { const result=authority.resume(session);active.add(session.clientId);ready.delete(session.clientId);return result; },
    forget(session) { authority.forget(session); },
    input(session,seq,clientTick,payload) {
      const tick=authority.snapshot().tick;
      if(!Number.isSafeInteger(clientTick)||clientTick>tick||tick-clientTick>120) return {ok:false,code:'stale-input'};
      // The loopback host assigns the receipt tick. Client timestamps cannot advance the simulation.
      const result=authority.command(session,{type:'input',seq,tick,payload});
      if(result.ok) ready.add(session.clientId);
      return result;
    },
    advance() {
      authority.advance(working=>{
        world.restore({...working,tick:working.tick-1});
        const inputs={};
        for(const id of PLAYERS) {
          const c=working.entities.find(e=>e.id===id).components.control;
          inputs[id]=active.has(id)&&ready.has(id)&&working.tick-c.lastTick<=90?normalizeControls(c):idle;
        }
        return stepBeacon(world,inputs);
      });
      return authority.snapshot();
    },
    sync:(session,revision)=>authority.sync(session,revision),
    snapshot:()=>authority.snapshot(),
    get players(){return active.size;}
  };
}

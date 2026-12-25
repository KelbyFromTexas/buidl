// Presentation-only motion. The authored anchor never moves; all offsets live on a
// visual child, outside physics/network authority. No scene traversal or timers.
const clamp = (x, lo, hi, fallback = 0) => Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : fallback;
const smooth = t => t * t * (3 - 2 * t);
const approach = (a, b, dt, rate) => b + (a - b) * Math.exp(-dt * rate);
const TAU = Math.PI * 2;
const MAX_ACTORS = 48;
const CUES = Object.freeze({
  // Key: normalized time, height, fore/aft travel, pitch, squash. A brief hold
  // before the peak and a smaller overshoot after it sell weight without physics.
  launch: [0.42, [[0,0,0,0,0],[.21,-.07,.028,.1,.11],[.42,.10,-.045,-.08,-.10],[.73,.028,-.012,.032,-.015],[1,0,0,0,0]]],
  land:   [0.34, [[0,0,0,0,0],[.15,-.09,.035,.12,.14],[.56,.018,-.012,-.033,-.032],[1,0,0,0,0]]],
  strike: [0.40, [[0,0,0,0,0],[.22,-.035,.065,-.13,.05],[.39,.02,-.13,.24,-.07],[.59,.007,-.065,.11,-.025],[.78,-.008,.014,-.035,.012],[1,0,0,0,0]]],
  collect:[0.42, [[0,0,0,0,0],[.19,-.018,0,.03,.055],[.48,.095,0,-.035,-.08],[.78,.015,0,.012,.025],[1,0,0,0,0]]],
  recoil: [0.30, [[0,0,0,0,0],[.13,.018,.09,-.15,-.035],[.58,-.012,-.016,.035,.022],[1,0,0,0,0]]],
});
// Each camera curve is a single off-axis displacement and gentle settling,
// not a random shake. Camera pitch/FOV, aim state, controls and saved state stay intact.
const CAMERA = Object.freeze({
  land: [0.26, -.055, .014], impact: [0.21, .019, .065], launch: [0.32, .032, .022],
});

function pose(track, elapsed, channel) {
  const frames = track[1], t = Math.min(1, elapsed / track[0]);
  for (let i=1; i<frames.length; ++i) {
    const b=frames[i]; if (t>b[0]) continue;
    const a=frames[i-1], k=smooth((t-a[0])/(b[0]-a[0]));
    return a[channel]+(b[channel]-a[channel])*k;
  }
  return 0;
}

export function installMotion(world) {
  const {THREE} = world, actors = new Set(), cameraOffset = new THREE.Vector3(), cameraAfter = new THREE.Vector3();
  let hit = null, offsetApplied = false, disposed = false;
  // Do not undo an absolute camera placement/handoff made between frames.
  function clearOffset() {
    if (offsetApplied && world.camera.position.distanceToSquared(cameraAfter) < 1e-14)
      world.camera.position.sub(cameraOffset);
    offsetApplied=false; cameraOffset.set(0,0,0);
  }
  function clearCamera() { clearOffset(); hit=null; }
  function camera(kind, {strength=1}={}) {
    if (disposed || !Object.hasOwn(CAMERA,kind) || world.graphics?.reducedMotion) return false;
    const amount=clamp(strength,0,1);
    if (!amount) return false;
    // One impulse total. Repeated input cannot stack an unbounded displacement.
    hit={data:CAMERA[kind],amount,t:0};
    return true;
  }
  function actor({mixer, clips={}, height=1, walkSpeed=2.5, runSpeed=6}={}) {
    const root=new THREE.Group(), visual=new THREE.Group();
    root.name='motion-anchor'; visual.name='motion-presentation'; root.add(visual);
    const scale=clamp(height,.1,5,1), walk=clamp(walkSpeed,.1,30,2.5), run=clamp(runSpeed,walk+.1,60,Math.max(6,walk+.1));
    const names=['idle','walk','run','air'].map(k=>clips?.[k]===false ? null : typeof clips?.[k]==='string' ? clips[k].slice(0,80) : k==='air' ? null : k);
    let speed=0, target=0, turn=0, goalTurn=0, onGround=true, air=0, phase=0, playing=null, stopped=false;
    const weights=[1,0,0,0], applied=[-1,-1,-1,-1];
    function tick(dt,reduced) {
      speed=approach(speed,target,dt,13); turn=approach(turn,goalTurn,dt,11); air=approach(air,onGround?0:1,dt,18);
      const idleToWalk=smooth(clamp(speed/walk,0,1)), walkToRun=smooth(clamp((speed-walk)/(run-walk),0,1));
      // If no airborne clip was authored, retain the locomotion mix.
      const lift=names[3]?air:0;
      weights[0]=(1-idleToWalk)*(1-lift); weights[1]=idleToWalk*(1-walkToRun)*(1-lift); weights[2]=idleToWalk*walkToRun*(1-lift); weights[3]=lift;
      if(mixer && typeof mixer.weight==='function') for(let i=0;i<4;i++)
        if(names[i] && Math.abs(weights[i]-applied[i])>.001){ mixer.weight(names[i],weights[i]); applied[i]=weights[i]; }
      if(playing) { playing.t+=dt; if(playing.t>=playing.track[0] || reduced) playing=null; }
      phase=(phase+dt*TAU*(1.05+walkToRun*.7))%TAU;
      const gait=reduced ? 0 : idleToWalk*(1-air);
      const t=playing?.track, elapsed=playing?.t??0, amt=playing?.amount??0;
      const y=t?pose(t,elapsed,1)*amt:0, z=t?pose(t,elapsed,2)*amt:0;
      const pitch=t?pose(t,elapsed,3)*amt:0, squash=t?pose(t,elapsed,4)*amt:0;
      visual.position.set(0,(Math.abs(Math.sin(phase))*.024*gait+y)*scale,z*scale);
      visual.rotation.set(pitch+(reduced?0:speed/run*.045*(1-air)),0,(Math.sin(phase)*.018-turn*.09)*gait);
      const sy=1-squash, horizontal=1/Math.sqrt(sy);
      visual.scale.set(horizontal,sy,horizontal);
    }
    const handle={
      root, visual,
      get animated(){return actors.has(tick);},
      get weights(){return {idle:weights[0],walk:weights[1],run:weights[2],air:weights[3]};},
      locomotion(value,{turn:steer=0,grounded=true}={}){target=clamp(value,0,run); goalTurn=clamp(steer,-1,1); onGround=grounded!==false;},
      cue(kind,{strength=1}={}) {
        if(stopped || !actors.has(tick) || world.graphics?.reducedMotion || !Object.hasOwn(CUES,kind)) return false;
        const amount=clamp(strength,0,1); if(!amount)return false;
        playing={track:CUES[kind],amount,t:0}; return true;
      },
      // A stopped asset remains visible at its anchor. It never disposes materials,
      // clips or children that may be shared with other actors.
      stop(){actors.delete(tick);stopped=true;playing=null;visual.position.set(0,0,0);visual.rotation.set(0,0,0);visual.scale.set(1,1,1);},
      dispose(){this.stop();root.removeFromParent();},
    };
    tick.stop=()=>handle.stop();
    if(!disposed && actors.size<MAX_ACTORS) actors.add(tick);
    return handle;
  }
  function dispose(){disposed=true;clearCamera();for(const tick of actors)tick.stop();}
  world.motion=Object.freeze({actor,camera,dispose});
  return {
    beforeStep:clearOffset,
    afterStep(delta) {
      if(!actors.size && !hit)return;
      const dt=clamp(delta,0,.1), reduced=!!world.graphics?.reducedMotion;
      for(const tick of actors) tick(dt,reduced);
      if(!hit)return;
      hit.t+=dt;
      const [duration,dy,dz]=hit.data, t=hit.t/duration;
      if(reduced || t>=1){hit=null;return;}
      const envelope=Math.sin(Math.PI*Math.min(1,t/.42)/2)*((1-t)**2) *hit.amount;
      cameraOffset.set(0,dy*envelope,dz*envelope).applyQuaternion(world.camera.quaternion);
      world.camera.position.add(cameraOffset); cameraAfter.copy(world.camera.position); offsetApplied=true;
    },
    clearCamera,
    dispose,
  };
}

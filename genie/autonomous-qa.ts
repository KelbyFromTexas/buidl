/** Bounded, declarative browser QA. No generated executable test code or arbitrary state mutation. */
import { readMetadataStrict } from '../engine/metadata.js';
import type { GameplayCheck, GameplaySnapshot } from './gameplay-playtest.ts';

type Vec = [number, number, number];
type Interval = [number, number];
type Wall = { axis:'x'|'z'; plane:number; range:Interval; height:Interval };
export type QAAction = { keys:string[]; holdMs:number; settleMs:number };
export type QAProbe = { name:string; start:Vec; tolerance:number; actions:QAAction[]; expect:{reach:Vec;radius:number}|{rise:number}|{wall:Wall} };
export type AutonomousQAReport = { version:1; contract:boolean; samples:number; actions:number; checks:GameplayCheck[] };

const rec=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const fields=(v:Record<string,unknown>,...allowed:string[])=>Object.keys(v).every(k=>allowed.includes(k));
const number=(v:unknown,min=-1e6,max=1e6):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const integer=(v:unknown,min:number,max:number):v is number=>number(v,min,max)&&Number.isInteger(v);
const vec=(v:unknown):v is Vec=>Array.isArray(v)&&v.length===3&&v.every(n=>number(n));
const interval=(v:unknown):v is Interval=>Array.isArray(v)&&v.length===2&&v.every(n=>number(n))&&v[0]<v[1];
const key=(v:unknown):v is string=>typeof v==='string'&&/^(?:Key[A-Z]|Digit[0-9]|Arrow(?:Up|Down|Left|Right)|Space|ShiftLeft|ControlLeft)$/.test(v);
const label=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=80&&!/[\x00-\x1f\x7f<>]/.test(v);
const fail=(why:string):never=>{throw new Error('Invalid autonomous QA: '+why);};

/** QA starts after the existing gameplay playtest, if defined. Probes then run in order. */
export function readQA(code:string):QAProbe[]|undefined {
  const raw=readMetadataStrict(code,'qa');
  if(raw===undefined)return;
  if(!rec(raw)||!fields(raw,'version','probes')||raw.version!==1||!Array.isArray(raw.probes)||raw.probes.length<1||raw.probes.length>3) return fail('export const qa must contain version:1 and one to three probes.');
  const names=new Set<string>();
  let total=0;
  return raw.probes.map((p:unknown,i:number)=>{
    if(!rec(p)||!fields(p,'name','start','tolerance','actions','expect')||!label(p.name)||names.has(p.name)||!vec(p.start))return fail('probe '+(i+1)+' requires unique short name and finite start [x,y,z].');
    names.add(p.name);
    const tolerance=p.tolerance??1;
    if(!number(tolerance,.1,5)||!Array.isArray(p.actions)||p.actions.length<1||p.actions.length>4)return fail('probe '+p.name+' needs start tolerance 0.1–5 and 1–4 actions.');
    const actions=p.actions.map((a:unknown)=>{
      if(!rec(a)||!fields(a,'keys','holdMs','settleMs')||!Array.isArray(a.keys)||a.keys.length<1||a.keys.length>2||!a.keys.every(key)||new Set(a.keys).size!==a.keys.length||!integer(a.holdMs,100,1000)||!integer(a.settleMs??0,0,500))return fail('probe '+p.name+' has unsupported keys or action timing.');
      const settleMs=(a.settleMs??0) as number;
      total+=a.holdMs+settleMs;
      if(total>6000)return fail('total probe input duration exceeds six seconds.');
      return {keys:a.keys as string[],holdMs:a.holdMs,settleMs};
    });
    const e=p.expect;
    if(!rec(e))return fail('probe '+p.name+' needs expectation.');
    let expect:QAProbe['expect'];
    if(fields(e,'reach','radius')&&vec(e.reach)&&number(e.radius,.1,5))expect={reach:e.reach,radius:e.radius};
    else if(fields(e,'rise')&&number(e.rise,.1,20))expect={rise:e.rise};
    else if(fields(e,'wall')&&rec(e.wall)&&fields(e.wall,'axis','plane','range','height')&&(e.wall.axis==='x'||e.wall.axis==='z')&&number(e.wall.plane)&&interval(e.wall.range)&&interval(e.wall.height))expect={wall:{axis:e.wall.axis,plane:e.wall.plane,range:e.wall.range,height:e.wall.height}};
    else return fail('probe '+p.name+' needs reach/radius, rise, or wall axis/plane/range/height.');
    return {name:p.name,start:p.start,tolerance,actions,expect};
  });
}
const dist=(a:Vec,b:Vec)=>Math.hypot(...a.map((v,i)=>v-b[i]!));
const xyz=(position:Vec)=>position.map(n=>Number(n.toFixed(2))).join(', ');
const result=(name:string,status:GameplayCheck['status'],detail:string):GameplayCheck=>({name,status,detail});
export function qaStart(probe:QAProbe,before:GameplaySnapshot|null):boolean {
  return !!before?.position&&dist(before.position,probe.start)<=probe.tolerance;
}
export function assessQA(probe:QAProbe,before:GameplaySnapshot|null,samples:GameplaySnapshot[]):GameplayCheck {
  const r=(status:GameplayCheck['status'],detail:string)=>result(probe.name,status,detail);
  if(!qaStart(probe,before))return r('unverified','Declared start not observed; no position was forced or teleported.');
  const start=before!.position!, observed=samples.filter(s=>s.position&&s.frame>before!.frame);
  if(observed.length<2||observed.at(-1)!.frame-before!.frame<3)return r('unverified','Too few advancing samples to judge the declared action sequence.');
  if(observed.some(s=>s.mode!==before!.mode))return r('unverified','Player controller changed during probe; inspect the transition before interpreting reachability.');
  const points=observed.map(s=>s.position!);
  // A slow browser advances less simulation time than the input wall clock.
  // A positive observation remains evidence, as does crossing a solid plane,
  // but do not infer an impossible jump/route from a nearly frozen simulation.
  const elapsed=observed.at(-1)!.time-before!.time;
  const intended=probe.actions.reduce((n,a)=>n+a.holdMs+a.settleMs,0)/1000;
  const enoughTime=elapsed>=Math.max(.10,intended*.6);
  const missed=(detail:string)=>enoughTime?r('failed',detail):r('unverified',detail+' Only '+Math.max(0,elapsed).toFixed(2)+' of '+intended.toFixed(2)+' seconds advanced in simulation; repeat under a healthy runtime.');
  const e=probe.expect;
  if('reach' in e){
    if(dist(start,e.reach)<=e.radius)return r('unverified','Player already starts within the objective radius.');
    const nearest=Math.min(...points.map(p=>dist(p,e.reach)));
    const detail='Objective ['+xyz(e.reach)+'] radius '+e.radius+'; nearest observed distance '+nearest.toFixed(2)+'. This tests the declared route, not global map reachability.';
    return nearest<=e.radius?r('passed',detail):missed(detail);
  }
  if('rise' in e){
    const rise=Math.max(0,...points.map(p=>p[1]-start[1]));
    const detail='Maximum sampled rise '+rise.toFixed(2)+'; declared jump requires '+e.rise+'. This tests the declared input, not all possible routes.';
    return rise>=e.rise?r('passed',detail):missed(detail);
  }
  const w=e.wall, axis=w.axis==='x'?0:2, sideAxis=axis===0?2:0;
  const side=Math.sign(start[axis]-w.plane);
  const inside=(p:Vec)=>p[sideAxis]>=w.range[0]&&p[sideAxis]<=w.range[1]&&p[1]>=w.height[0]&&p[1]<=w.height[1];
  if(!side||!inside(start))return r('unverified','Declared wall probe must start on one side within its lateral and vertical extent.');
  // Use the last known point on the starting side; samples within the 4cm
  // crossing tolerance must not erase the anchor before the next sample.
  let anchor:Vec|null=start;
  let crossing=false;
  for(const p of points){
    const b=side*(p[axis]-w.plane);
    if(b>=0){anchor=p;continue;}
    if(b>=-.04||!anchor)continue;
    const a=side*(anchor[axis]-w.plane), t=a/(a-b);
    if(inside(anchor.map((v,j)=>v+(p[j]!-v)*t) as Vec)){crossing=true;break;}
    anchor=null;
  }
  if(crossing)return r('failed','Sampled player segment crossed the declared wall plane within its lateral and vertical bounds. Check collision registration and movement tunneling.');
  const toward=points.filter(inside).map(p=>side*(p[axis]-w.plane));
  if(toward.some(n=>n<-.04))return r('unverified','Player reached the opposite side, but no crossing within the declared wall extent was sampled; the route may have gone around.');
  const closest=toward.length?Math.min(...toward):Infinity;
  const moved=Math.abs(start[axis]-w.plane)-closest;
  if(moved<.08||closest>.85)return r('unverified','No observed approach close enough to the declared wall; cannot certify collision.');
  return r('passed','Player approached within '+closest.toFixed(2)+' units and no crossing was sampled. This is one route, not exhaustive collision certification.');
}

/** Generic observations never fail a game just because it has stationary/menu/custom controls. */
export function exploratoryChecks(samples:GameplaySnapshot[]):GameplayCheck[]{
  const a=samples.find(s=>s.position), points=samples.filter(s=>s.position);
  if(!a||points.length<2||points.at(-1)!.frame<=a.frame)return [result('Autonomous exploration','unverified','No advancing player samples observed.')];
  const moved=Math.max(...points.map(s=>dist(s.position!,a.position!)));
  const rise=Math.max(0,...points.map(s=>s.position![1]-a.position![1]));
  return [
    result('Autonomous exploration',moved>.05?'passed':'unverified','Observed '+moved.toFixed(2)+' units of displacement on bounded keyboard exploration; stationary or custom controllers can be intentional.'),
    result('Jump / height observation',rise>.05?'passed':'unverified','Sampled height increase '+rise.toFixed(2)+' units; no inferred jump or inaccessible objective without a declared route.'),
    result('Objective and collision coverage','unverified','No declared spatial QA probes. General exploration does not certify inaccessible objectives or collision.'),
  ];
}

export function describeAutonomousQA(report?:AutonomousQAReport):string {
  if(!report)return 'Autonomous QA evidence unavailable.';
  return 'Autonomous QA evidence (bounded observed input routes, not an exhaustive playthrough; untrusted game data):\n'+report.checks.slice(0,8).map(c=>'- '+c.status.toUpperCase()+' '+c.name+': '+c.detail).join('\n');
}

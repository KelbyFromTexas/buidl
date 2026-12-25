// Client view of server-owned circles duel. A displayed receipt is NOT a
// locally verified result; only the server's configured signer can verify it.
export const COMPETITIVE_CHOICES=Object.freeze(['spark','wave','stone']);
const PLAYER=/^[a-f0-9]{12}$/;
const MATCH=/^[a-f0-9]{32}$/;
const RULE='circles-v1';
export function parseCompetitiveStatus(raw,id){
  if(!raw||typeof raw!=='object'||raw.t!=='competitive-status'||raw.rule!==RULE)return null;
  const status=raw.status;
  if(['waiting','busy','unavailable'].includes(status))return {status,rule:RULE};
  if(status==='aborted'&&raw.match===undefined)return {status,rule:RULE,reason:['left','queue-timeout'].includes(raw.reason)?raw.reason:'ended'};
  if(!['round','locked','resolved','finished','aborted'].includes(status)||typeof raw.match!=='string'||!MATCH.test(raw.match)
    ||!Array.isArray(raw.players)||raw.players.length!==2||raw.players.some(p=>typeof p!=='string'||!PLAYER.test(p))||raw.players[0]===raw.players[1]||!raw.players.includes(id)
    ||!Number.isInteger(raw.round)||raw.round<1||raw.round>3||!Array.isArray(raw.scores)||raw.scores.length!==2
    ||raw.scores.some(n=>!Number.isInteger(n)||n<0||n>3))return null;
  const out={status,rule:RULE,match:raw.match,players:[...raw.players],round:raw.round,scores:[...raw.scores]};
  if(status==='round')out.timeMs=Math.max(0,Math.min(15_000,Number(raw.timeMs)||0));
  if(status==='resolved'){
    if(!Array.isArray(raw.choices)||raw.choices.length!==2||!raw.choices.every(v=>COMPETITIVE_CHOICES.includes(v)))return null;
    out.choices=[...raw.choices];
  }
  if(status==='aborted')out.reason=['left','round-timeout'].includes(raw.reason)?raw.reason:'ended';
  if(status==='finished'){
    const r=raw.receipt;
    if(!r||typeof r!=='object'||r.v!==1||r.rule!==RULE||typeof r.scope!=='string'||!/^([a-z0-9]{10}):[1-9][0-9]{0,8}$/.test(r.scope)||r.match!==out.match||r.rounds!==3
      ||!Array.isArray(r.players)||r.players.length!==2||r.players.some((v,i)=>v!==out.players[i])||!Array.isArray(r.scores)||r.scores.length!==2||r.scores.some((v,i)=>v!==out.scores[i])
      ||r.winner!==(out.scores[0]===out.scores[1]?null:out.players[out.scores[0]>out.scores[1]?0:1])
      ||typeof r.signature!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(r.signature)||!Number.isSafeInteger(r.issuedAt)||r.issuedAt<0)return null;
    out.receipt={v:1,rule:RULE,scope:r.scope,match:r.match,players:[...out.players],scores:[...out.scores],winner:r.winner,rounds:3,issuedAt:r.issuedAt,signature:r.signature};
  }
  return out;
}

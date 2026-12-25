// The server can attest facts about its own room, not arbitrary client game
// logic. This small protocol is deliberately unrelated to wallet claims,
// user-profile achievements, saved progress or competitive scores.
export const OBSERVE_EVERY_MS = 5000;
export const PARTICIPATION_MS = 30000;
const MAX_MS = 24*60*60*1000;
const ID = /^[a-f0-9]{12}$/;
export function roomObservation({id, joinedAt, now, players}) {
  const connectedMs = Math.max(0,Math.min(MAX_MS,Math.floor(now-joinedAt)));
  return {t:'room-observation',id,connectedMs,players,
    participation:connectedMs>=PARTICIPATION_MS};
}
export function parseRoomObservation(raw,id) {
  if (!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).length!==5||raw.t!=='room-observation'||
      typeof id!=='string'||id.length!==12||!ID.test(id)||raw.id!==id||!Number.isInteger(raw.connectedMs)||raw.connectedMs<0||raw.connectedMs>MAX_MS||
      !Number.isInteger(raw.players)||raw.players<1||raw.players>24||raw.participation!==(raw.connectedMs>=PARTICIPATION_MS)) return null;
  return Object.freeze({connectedMs:raw.connectedMs, players:raw.players, participation:raw.participation});
}

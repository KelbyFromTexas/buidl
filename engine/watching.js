// What someone who only watches is offered. The room ignores everything a watcher sends, so the only
// controls left are the ones that move their own camera. No DOM in here; client.js shows and hides.
import { LOOKING } from './controls.js';

const WATCHING = 'You are watching. To play, press Join in.';

/** Which touch controls to show, what the jump button says, and the watching line (null when playing). */
export function offered({ watching = false, touch = false, mode, jump, action, emotes, actsOnPrompt = false }) {
  if (!watching) {
    return {
      jump: mode !== 'none' && jump > 0, jumpLabel: 'JUMP', act: action !== false || actsOnPrompt,
      emote: emotes !== false, prompt: true, gameButtons: true, line: null,
    };
  }
  return {
    // Space lifts the spectator camera (controls.js), whatever the game says about jumping. A game that
    // places the camera some other way every frame leaves nothing for it to lift.
    jump: mode === 'spectator', jumpLabel: 'UP', act: false,
    emote: false, prompt: false, gameButtons: false,
    line: touch && LOOKING.has(mode) ? `${WATCHING} Drag on the right to look around.` : WATCHING,
  };
}

/**
 * The runtime turns a watcher's camera to 'spectator' and never turns it back. Call this before each step:
 * once watching is over, the game's own mode returns.
 */
export function createModeKeeper(world) {
  let mode = world.controller.mode, watched = false;
  return () => {
    const watching = world.spectating === true;
    if (!watching) {
      if (watched && world.controller.mode === 'spectator') world.controller.mode = mode;
      mode = world.controller.mode;
    }
    watched = watching;
  };
}

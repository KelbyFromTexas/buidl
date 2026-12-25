import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanPlayerSettings, DEFAULT_PLAYER_SETTINGS, parsePlayerSettings, PLAYER_SETTINGS_KEY, playerSettingsMessage, readPlayerSettings, savePlayerSettings } from '../web/src/player-settings.ts';

test('player settings are cleaned: anything odd becomes the default or the nearest value allowed', () => {
  assert.deepEqual(DEFAULT_PLAYER_SETTINGS, { sound: 1, muted: false, look: 1 });
  for (const bad of [null, undefined, 5, 'x', [], { sound: NaN, muted: 'yes', look: Infinity }, { sound: '0.5', look: '2' }]) {
    assert.deepEqual(cleanPlayerSettings(bad), DEFAULT_PLAYER_SETTINGS, String(bad));
  }
  assert.deepEqual(cleanPlayerSettings({ sound: -1, muted: true, look: 99 }), { sound: 0, muted: true, look: 3 });
  assert.deepEqual(cleanPlayerSettings({ sound: 7, look: 0, extra: 1 }), { sound: 1, muted: false, look: 0.25 });
  for (const text of ['{', '', 'null', null, undefined]) assert.deepEqual(parsePlayerSettings(text), DEFAULT_PLAYER_SETTINGS);
  assert.deepEqual(parsePlayerSettings('{"sound":0.4,"look":2}'), { sound: 0.4, muted: false, look: 2 });
});

test('player settings are kept under one key, and missing or blocked storage is harmless', () => {
  const values = new Map<string, string>();
  const storage = { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v); } };
  assert.equal(PLAYER_SETTINGS_KEY, 'pump-engine.player-settings');
  assert.deepEqual(readPlayerSettings(storage), DEFAULT_PLAYER_SETTINGS);
  savePlayerSettings(storage, { sound: 0.3, muted: true, look: 1.5 });
  assert.deepEqual([...values.keys()], [PLAYER_SETTINGS_KEY]);
  assert.deepEqual(readPlayerSettings(storage), { sound: 0.3, muted: true, look: 1.5 });
  const denied = () => { throw Error('denied'); };
  assert.deepEqual(readPlayerSettings({ getItem: denied }), DEFAULT_PLAYER_SETTINGS);
  assert.deepEqual(savePlayerSettings({ setItem: denied }, { sound: 2, look: 2 }), { sound: 1, muted: false, look: 2 });
});

test('a muted game is told the sound is 0, and the chosen level comes back with unmuting', () => {
  assert.deepEqual(playerSettingsMessage({ sound: 0.6, muted: true, look: 2 }), { genie: 1, type: 'player-settings', sound: 0, look: 2 });
  assert.equal(playerSettingsMessage({ sound: 0.6, muted: false, look: 2 }).sound, 0.6);
});

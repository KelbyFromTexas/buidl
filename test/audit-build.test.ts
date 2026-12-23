import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromeSelection } from '../genie/browser.ts';

const has = (...paths: string[]) => (p: string) => paths.includes(p);

test('browser selector honors an explicit compatible executable before installed browsers', () => {
  assert.deepEqual(chromeSelection('/custom/browser', 'linux', has('/opt/google/chrome/chrome')), {
    executablePath: '/custom/browser',
  });
});

test('browser selector preserves the installed Chrome channel by default', () => {
  assert.deepEqual(chromeSelection('', 'win32', has()), { channel: 'chrome' });
  assert.deepEqual(chromeSelection('', 'darwin', has()), { channel: 'chrome' });
  assert.deepEqual(chromeSelection('', 'linux', has('/opt/google/chrome/chrome', '/usr/bin/chromium')), {
    channel: 'chrome',
  });
  assert.deepEqual(chromeSelection('', 'linux', has()), { channel: 'chrome' });
});

test('browser selector accepts installed Linux Chrome and Chromium alternatives', () => {
  assert.deepEqual(chromeSelection('', 'linux', has('/usr/bin/google-chrome-stable', '/usr/bin/chromium')), {
    executablePath: '/usr/bin/google-chrome-stable',
  });
  assert.deepEqual(chromeSelection('', 'linux', has('/usr/bin/chromium')), {
    executablePath: '/usr/bin/chromium',
  });
});

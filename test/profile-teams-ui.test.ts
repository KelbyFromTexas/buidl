import assert from 'node:assert/strict';
import { test } from 'node:test';
import path from 'node:path';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProfileTeamsPayload } from '../sdk/profile-teams.ts';

test('creator team panel renders role labels, counts, private Studio links and safe public Play links', async () => {
  // Load the real component using the project's Vite TSX/CSS transform.
  // No browser, provider calls, network fixture, or DOM shim is necessary.
  const vite = await createServer({ configFile: false,
    root: path.resolve(import.meta.dirname, '..', 'web'),
    appType: 'custom', server: { middlewareMode: true, hmr: false, watch: null },
  });
  try {
    const { ProfileTeamsPanel } = await vite.ssrLoadModule('/src/profile/ProfileTeams.tsx');
    const own: ProfileTeamsPayload = {
      projects: [
        { id: 'aaaaaaaaaa', title: 'Public owned', role: 'owner', visibility: 'published' },
        { id: 'bbbbbbbbbb', title: '<Secret draft>', role: 'builder', visibility: 'draft' },
        { id: 'cccccccccc', title: 'Invite-only studio', role: 'owner', visibility: 'unlisted' },
      ],
      owned: 2, building: 1, total: 3, truncated: false,
    };
    const privateHtml = renderToStaticMarkup(createElement(ProfileTeamsPanel, { own: true, data: own }));
    for (const expected of ['Creator teams', 'Owned projects', 'Builder projects', 'Private draft', 'Unlisted', 'Owner', 'Builder', 'separate from multiplayer parties', 'href="/g/aaaaaaaaaa"', 'href="/g/bbbbbbbbbb"', 'href="/g/cccccccccc"', 'Open Studio for &lt;Secret draft&gt;']) {
      assert.ok(privateHtml.includes(expected), expected);
    }
    assert.ok(!privateHtml.includes('<Secret draft>'), 'project title is rendered as text, not HTML');

    const publicData: ProfileTeamsPayload = { projects: own.projects.slice(0, 1), owned: 1, building: 0, total: 1, truncated: false };
    const publicHtml = renderToStaticMarkup(createElement(ProfileTeamsPanel, { own: false, data: publicData }));
    assert.ok(publicHtml.includes('href="/p/aaaaaaaaaa"'));
    for (const hidden of ['/g/', 'bbbbbbbbbb', 'cccccccccc', 'Private draft', 'Invite-only studio', 'Your projects']) {
      assert.ok(!publicHtml.includes(hidden), 'public panel cannot expose ' + hidden);
    }
    const empty = renderToStaticMarkup(createElement(ProfileTeamsPanel, {
      own: false, data: { projects: [], total: 0, owned: 0, building: 0, truncated: false },
    }));
    assert.match(empty, /No public creator roles to show/);
    assert.match(renderToStaticMarkup(createElement(ProfileTeamsPanel, { own: false })), /Loading creator roles/);
    const error = renderToStaticMarkup(createElement(ProfileTeamsPanel, { own: true, error: 'Unavailable' }));
    assert.match(error, /role="alert">Unavailable/);
    assert.ok(!error.includes('spend') && !error.includes('api'));
    assert.match(renderToStaticMarkup(createElement(ProfileTeamsPanel, {
      own: false, data: { ...publicData, total: 40, truncated: true },
    })), /Showing the latest 1 of 40 projects/);
  } finally { await vite.close(); }
});

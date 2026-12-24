import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as store from '../server/store.ts';
import * as builders from '../server/builders.ts';
import { createProfileTeams } from '../server/social/profile-teams.ts';
import { PROFILE_TEAM_LIMIT } from '../sdk/profile-teams.ts';

const player = { id: 'g_subject_test', name: 'Profile subject' };
const other = { id: 'g_other_creator', name: 'Other creator' };
const teammate = { id: 'g_hidden_teammate', name: 'Do not expose teammate' };

async function fixture(work: () => Promise<void>) {
  const old = process.env.DATA_DIR;
  const dir = await mkdtemp(path.join(tmpdir(), 'pump-profile-teams-'));
  process.env.DATA_DIR = dir;
  try { await work(); }
  finally {
    if (old === undefined) delete process.env.DATA_DIR; else process.env.DATA_DIR = old;
    await rm(dir, { recursive: true, force: true });
  }
}
async function game(title: string, ownerId: string, state: 'draft'|'published'|'unlisted') {
  const created = await store.createGame({ ownerId, title, template: 'blank' });
  if (state === 'unlisted') await store.setDetails(created.id, { unlisted: true });
  if (state !== 'draft') await store.publish(created.id);
  return (await store.getGame(created.id))!;
}
async function addBuilder(g: store.Game, user = player) {
  const owner = g.ownerId === player.id ? player : other;
  const { invite } = await builders.invite(g, owner);
  await builders.join(g, user, invite);
  return { invite, member: builders.memberOf(g.id, user.id)! };
}

test('profile teams show real ownership and builder membership, with draft and unlisted roles confined to the subject', () => fixture(async () => {
  const publicOwned = await game('Public owned project', player.id, 'published');
  const privateOwned = await game('Private owned rehearsal', player.id, 'draft');
  const unlistedOwned = await game('Unlisted owned world', player.id, 'unlisted');
  const publicShared = await game('Public shared project', other.id, 'published');
  const privateShared = await game('Private shared rehearsal', other.id, 'draft');
  const unlistedShared = await game('Unlisted shared world', other.id, 'unlisted');
  const outsider = await game('Unrelated public project', other.id, 'published');
  await addBuilder(publicOwned, teammate);
  const membership = await addBuilder(publicShared);
  await addBuilder(publicShared, teammate);
  await addBuilder(privateShared);
  await addBuilder(unlistedShared);

  const teams = createProfileTeams();
  const own = await teams.get(player.id, false);
  assert.deepEqual([own.total, own.owned, own.building, own.truncated], [6, 3, 3, false]);
  const asMap = Object.fromEntries(own.projects.map(p => [p.id, [p.title, p.role, p.visibility]]));
  assert.deepEqual(asMap, {
    [publicOwned.id]: ['Public owned project', 'owner', 'published'],
    [privateOwned.id]: ['Private owned rehearsal', 'owner', 'draft'],
    [unlistedOwned.id]: ['Unlisted owned world', 'owner', 'unlisted'],
    [publicShared.id]: ['Public shared project', 'builder', 'published'],
    [privateShared.id]: ['Private shared rehearsal', 'builder', 'draft'],
    [unlistedShared.id]: ['Unlisted shared world', 'builder', 'unlisted'],
  });
  assert.ok(!asMap[outsider.id]);

  const visible = await teams.get(player.id, true);
  assert.deepEqual([visible.total, visible.owned, visible.building, visible.truncated], [2, 1, 1, false]);
  assert.deepEqual(new Set(visible.projects.map(p => p.id)), new Set([publicOwned.id, publicShared.id]));
  for (const row of visible.projects) assert.deepEqual(Object.keys(row).sort(), ['id', 'role', 'title', 'visibility']);
  const serialized = JSON.stringify({ own, visible });
  for (const secret of [membership.invite, membership.member.id, other.id, teammate.id, teammate.name]) {
    assert.ok(!serialized.includes(secret), 'never expose another account, private membership ID, or invite');
  }
  for (const hidden of [privateOwned, unlistedOwned, privateShared, unlistedShared, outsider]) {
    assert.ok(!JSON.stringify(visible).includes(hidden.id));
    assert.ok(!JSON.stringify(visible).includes(hidden.title));
  }

  // A live title/visibility update and removal are seen on the next request;
  // neither stale membership nor ownership associated with trashed games returns.
  await store.setDetails(publicOwned.id, { unlisted: true });
  await store.unpublish(publicShared.id);
  assert.deepEqual(await teams.get(player.id, true), { projects: [], total: 0, owned: 0, building: 0, truncated: false });
  await store.setDetails(publicOwned.id, { unlisted: false, title: 'Renamed public project' });
  await store.publish(publicShared.id);
  await builders.remove(publicShared.id, membership.member.id);
  await store.deleteGame(privateShared.id);
  const updated = await teams.get(player.id, false);
  assert.deepEqual([updated.total, updated.owned, updated.building], [4, 3, 1]);
  assert.deepEqual((await teams.get(player.id, true)).projects, [
    { id: publicOwned.id, title: 'Renamed public project', role: 'owner', visibility: 'published' },
  ]);
}));

test('public creator roster is bounded and never counts filtered private projects or party relationships', () => fixture(async () => {
  for (let i = 0; i < PROFILE_TEAM_LIMIT + 2; i++) await game('Listed ' + i, player.id, 'published');
  await game('Secret owned', player.id, 'draft');
  await game('Outsider', other.id, 'published');
  const teams = createProfileTeams();
  const publicResult = await teams.get(player.id, true);
  assert.equal(publicResult.total, PROFILE_TEAM_LIMIT + 2);
  assert.equal(publicResult.projects.length, PROFILE_TEAM_LIMIT);
  assert.equal(publicResult.owned, PROFILE_TEAM_LIMIT + 2);
  assert.equal(publicResult.building, 0);
  assert.equal(publicResult.truncated, true);
  const privateResult = await teams.get(player.id, false);
  assert.equal(privateResult.total, PROFILE_TEAM_LIMIT + 3);
  assert.equal(privateResult.projects.length, PROFILE_TEAM_LIMIT);
  assert.equal(privateResult.truncated, true);
  assert.deepEqual(await teams.get('g_no_memberships', false), { projects: [], total: 0, owned: 0, building: 0, truncated: false });
}));

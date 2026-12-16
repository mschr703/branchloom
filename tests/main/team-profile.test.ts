import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { acceptTeamMemberInvite, claimTeamMemberInvite, addTeamProject, createTeamMemberInvite, createTeamWorkspace,
  listTeamProjectMembers, revokeTeamMember, setTeamProjectAccess } from '../../src/main/team-workspace';
import { saveTeamProfile, teamProfile } from '../../src/main/team-profile';
import { profileChanged, profileInvalid, profileTaken, validProfilePicture } from '../../src/shared/team-profile';

const picture = () => randomBytes(96 * 96 * 3).toString('base64');

it('binds profile changes to the current membership and only exposes a photo inside a shared project', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-profile-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const coordinator = new TeamCoordinatorHttp(store);
  try {
    const project = store.createProject({ name: 'Shared', path: root });
    const extra = join(root, 'second');
    mkdirSync(extra);
    const second = store.createProject({ name: 'Private', path: extra });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId: project.id, ownerName: 'Alex' });
    addTeamProject(store.db, owner.credential, second.id);
    const guest = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Sam');
    const base = await coordinator.start();
    const id = guest.member.id;
    const url = base + '/v1/projects/' + project.id + '/members/' + id + '/profile';
    const send = (credential: string, value?: object) => fetch(url, {
      method: value ? 'POST' : 'GET', body: JSON.stringify(value),
      headers: { authorization: 'Bearer ' + credential, 'content-type': 'application/json' },
    });
    const change = { expectedRevision: 0, displayName: 'Milan', picture: picture() };
    expect((await send(owner.credential, change)).status).toBe(403);
    expect((await send(guest.credential, { ...change, displayName: 'Ａlex' })).status).toBe(422);
    expect((await send(guest.credential, { ...change, role: 'owner' })).status).toBe(400);
    expect((await send(guest.credential, change)).status).toBe(200);
    expect(await (await send(owner.credential)).json()).toEqual({ memberId: id, revision: 1,
      displayName: change.displayName, picture: change.picture });
    expect((await send(guest.credential, change)).status).toBe(200);
    const other = { ...change, displayName: 'Kai' };
    expect((await send(guest.credential, other)).status).toBe(409);
    expect(() => saveTeamProfile(store.db, guest.credential, project.id, id, other)).toThrow(profileChanged);
    expect(() => saveTeamProfile(store.db, guest.credential, project.id, id,
      { ...change, displayName: 'alex', expectedRevision: 1 })).toThrow(profileTaken);
    const roster = listTeamProjectMembers(store.db, owner.credential, project.id);
    expect(roster.find(m => m.id === id)).toMatchObject({ role: 'viewer', displayName: 'Milan',
      canStartAgent: false, profileRevision: 1, hasProfilePicture: true });
    expect(JSON.stringify(roster)).not.toContain(change.picture);
    expect(teamProfile(store.db, owner.credential, second.id, id).revision).toBe(1);
    setTeamProjectAccess(store.db, owner.credential, second.id, id, 'none');
    expect(() => teamProfile(store.db, owner.credential, second.id, id)).toThrow('not permitted');
    expect(() => teamProfile(store.db, guest.credential, second.id, owner.owner.id)).toThrow('not permitted');
    expect((await send(guest.credential, { ...change, expectedRevision: 1, picture: null })).status).toBe(200);
    expect(teamProfile(store.db, owner.credential, project.id, id).picture).toBeNull();
    revokeTeamMember(store.db, owner.credential, id);
    expect((await send(owner.credential)).status).toBe(403);
    expect((await send(guest.credential, change)).status).toBe(401);
  } finally { await coordinator.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('disambiguates the initial profile only once and keeps joins retryable after a rename', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-profile-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const project = store.createProject({ name: 'Shared', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId: project.id, ownerName: 'Alex' });
    const claim = () => ({
      inviteSecret: createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret,
      credential: randomBytes(32).toString('base64url'), requestId: randomUUID(), displayName: 'Ａlex',
    });
    const first = claim();
    for (const displayName of ['\u200B', '\u202eowner', 'A\u2028B']) {
      expect(() => claimTeamMemberInvite(store.db, { ...first, displayName })).toThrow('printable');
    }
    const joined = claimTeamMemberInvite(store.db, first);
    expect(joined.displayName).toBe('Ａlex (2)');
    expect(claimTeamMemberInvite(store.db, first)).toEqual(joined);
    expect(claimTeamMemberInvite(store.db, { ...claim(), displayName: 'alex' }).displayName).toBe('alex (3)');
    store.db.prepare('UPDATE team_members SET display_name = ? WHERE id = ?').run('\u202eowner', joined.id);
    const legacy = teamProfile(store.db, first.credential, project.id, joined.id);
    expect(legacy.displayName).toBe('Mitglied ' + joined.id.slice(0, 8));
    saveTeamProfile(store.db, first.credential, project.id, joined.id,
      { displayName: 'Atlas', expectedRevision: 0, picture: null });
    expect(claimTeamMemberInvite(store.db, first).displayName).toBe('Atlas');
    expect(() => claimTeamMemberInvite(store.db, { ...first, displayName: 'Atlas' })).toThrow('unavailable');
  } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('rejects malformed or oversized photos and invisible profile names before a database call', () => {
  expect(validProfilePicture(picture())).toBe(true);
  for (const bad of [false, undefined, 'https://invalid.example/photo', '<svg>', 'x'.repeat(36865),
    'x'.repeat(36863) + '=', 'A'.repeat(36864) + '\n']) expect(validProfilePicture(bad)).toBe(false);
  for (const bad of ['', ' ', 'Name ', 'one\ntwo', '\u202eowner', '\u200d', 'a'.repeat(81)]) {
    expect(() => saveTeamProfile(null!, '', '', '', { displayName: bad, picture: null, expectedRevision: 0 })).toThrow(profileInvalid);
  }
});

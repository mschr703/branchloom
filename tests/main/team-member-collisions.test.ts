import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { assessTeamMemberRunCollisions } from '../../src/main/team-member-collisions';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, addTeamProject, claimTeamMemberRun, createTeamMemberInvite,
  createTeamWorkspace, reportTeamMemberRun, reserveTeamMemberRun, resolveTeamMemberRun,
  revokeTeamMember, setTeamCapabilityGrant } from '../../src/main/team-workspace';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-member-collisions-'));
  const git = (args: string[]) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error(String(result.stderr));
  };
  git(['init', '-q']);
  git(['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
    'commit', '--allow-empty', '-qm', 'base']);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic', path: root });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const first = store.createCard({ projectId: project.id, columnId, title: 'First task' });
  const second = store.createCard({ projectId: project.id, columnId, title: 'Second task' });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team',
    projectId: project.id, ownerName: 'Owner' });
  const member = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'developer').secret, 'Member');
  setTeamCapabilityGrant(store.db, owner.credential, project.id, member.member.id, 'start_agent', true);
  const deviceId = randomUUID();
  const start = (cardId: string) => {
    const run = reserveTeamMemberRun(store, { credential: member.credential, projectId: project.id,
      cardId, deviceId, expectedRevision: 0, mutationId: randomUUID() }).run;
    claimTeamMemberRun(store, { credential: member.credential, projectId: project.id, runId: run.id, deviceId });
    return run;
  };
  const finish = (runId: string, paths: string[]) => reportTeamMemberRun(store, {
    credential: member.credential, projectId: project.id, runId, deviceId, state: 'succeeded',
    exitCode: 0, changedPaths: paths,
  });
  return { root, store, project, first, second, owner, member, start, finish, git };
}

it('warns only for overlapping reported files from distinct cards at the same Git base', () => {
  const f = fixture();
  try {
    const first = f.start(f.first.id);
    expect(assessTeamMemberRunCollisions(f.store.db, { credential: f.member.credential,
      projectId: f.project.id, runId: first.id })).toMatchObject({ state: 'pending', incomplete: true,
      matches: [] });
    f.finish(first.id, ['src/shared.ts', 'src/only-first.ts']);
    const second = f.start(f.second.id);
    expect(assessTeamMemberRunCollisions(f.store.db, { credential: f.member.credential,
      projectId: f.project.id, runId: first.id })).toMatchObject({ comparedRuns: 0,
      incomplete: true, matches: [] });
    f.finish(second.id, ['src/shared.ts', 'src/only-second.ts']);
    const assessment = assessTeamMemberRunCollisions(f.store.db, { credential: f.owner.credential,
      projectId: f.project.id, runId: first.id });
    expect(assessment).toMatchObject({ source: 'member-reported-paths', state: 'reported',
      comparedRuns: 1, incomplete: false,
      matches: [{ runId: second.id, cardId: f.second.id, paths: ['src/shared.ts'] }] });
    expect(() => assessTeamMemberRunCollisions(f.store.db, { credential: randomUUID(),
      projectId: f.project.id, runId: first.id })).toThrow();
  } finally { f.store.close(); rmSync(f.root, { recursive: true, force: true }); }
});

it('warns for differently cased Windows paths while showing the member-reported spelling', () => {
  const f = fixture();
  try {
    const first = f.start(f.first.id);
    f.finish(first.id, ['src/Board.tsx']);
    const second = f.start(f.second.id);
    f.finish(second.id, ['SRC/board.tsx']);
    expect(assessTeamMemberRunCollisions(f.store.db, { credential: f.owner.credential,
      projectId: f.project.id, runId: first.id })).toMatchObject({ comparedRuns: 1,
      incomplete: false, matches: [{ runId: second.id, paths: ['SRC/board.tsx'] }] });
  } finally { f.store.close(); rmSync(f.root, { recursive: true, force: true }); }
});

it('excludes owner-resolved same-base runs from remaining collision coverage', () => {
  const f = fixture();
  try {
    const first = f.start(f.first.id);
    f.finish(first.id, ['src/shared.ts']);
    const second = f.start(f.second.id);
    resolveTeamMemberRun(f.store, { credential: f.owner.credential, projectId: f.project.id,
      runId: second.id, reason: 'Checked that this uncertain member process ended before releasing its slot.' });
    expect(assessTeamMemberRunCollisions(f.store.db, { credential: f.owner.credential,
      projectId: f.project.id, runId: first.id })).toMatchObject({ comparedRuns: 0,
      incomplete: false, matches: [] });
  } finally { f.store.close(); rmSync(f.root, { recursive: true, force: true }); }
});

it('marks a path-capped report incomplete from either side of a comparison', () => {
  const f = fixture();
  try {
    const first = f.start(f.first.id);
    const cappedPaths = Array.from({ length: 100 }, (_, index) => `src/file-${index}.ts`);
    f.finish(first.id, cappedPaths);
    const second = f.start(f.second.id);
    f.finish(second.id, ['src/other.ts']);
    for (const runId of [first.id, second.id]) {
      expect(assessTeamMemberRunCollisions(f.store.db, { credential: f.owner.credential,
        projectId: f.project.id, runId })).toMatchObject({ state: 'reported', comparedRuns: 1,
        incomplete: true, matches: [] });
    }
  } finally { f.store.close(); rmSync(f.root, { recursive: true, force: true }); }
});

it('does not compare changed Git bases or claim clean coverage for invalid path reports', () => {
  const f = fixture();
  try {
    const first = f.start(f.first.id);
    f.finish(first.id, ['src/shared.ts']);
    f.git(['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
      'commit', '--allow-empty', '-qm', 'new base']);
    const second = f.start(f.second.id);
    f.finish(second.id, ['src/shared.ts']);
    expect(assessTeamMemberRunCollisions(f.store.db, { credential: f.member.credential,
      projectId: f.project.id, runId: first.id })).toMatchObject({ comparedRuns: 0,
      incomplete: true, differentBasePending: true, matches: [] });
    f.store.db.prepare('UPDATE team_member_runs SET changed_paths_json = ? WHERE id = ?')
      .run('{invalid', first.id);
    expect(assessTeamMemberRunCollisions(f.store.db, { credential: f.member.credential,
      projectId: f.project.id, runId: first.id })).toMatchObject({ state: 'pending',
      incomplete: true, matches: [] });
  } finally { f.store.close(); rmSync(f.root, { recursive: true, force: true }); }
});

it('does not warn about an owner-resolved run from another Git base', () => {
  const f = fixture();
  try {
    const first = f.start(f.first.id);
    f.finish(first.id, ['src/first.ts']);
    f.git(['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
      'commit', '--allow-empty', '-qm', 'new base']);
    const second = f.start(f.second.id);
    expect(assessTeamMemberRunCollisions(f.store.db, { credential: f.owner.credential,
      projectId: f.project.id, runId: first.id })).toMatchObject({ differentBasePending: true,
      incomplete: true });
    resolveTeamMemberRun(f.store, { credential: f.owner.credential, projectId: f.project.id,
      runId: second.id, reason: 'Checked that the member process has stopped before releasing the card.' });
    expect(assessTeamMemberRunCollisions(f.store.db, { credential: f.owner.credential,
      projectId: f.project.id, runId: first.id })).toMatchObject({ differentBasePending: false,
      incomplete: false, matches: [] });
  } finally { f.store.close(); rmSync(f.root, { recursive: true, force: true }); }
});

it('does not treat pending runs in another project or workspace as an incomplete comparison', () => {
  const f = fixture();
  try {
    const first = f.start(f.first.id);
    f.finish(first.id, ['src/first.ts']);
    const createOtherProject = (directory: string, label: string) => {
      const path = join(f.root, directory); mkdirSync(path);
      for (const args of [['init', '-q'], ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid',
        'commit', '--allow-empty', '-qm', label]]) {
        expect(spawnSync('git', args, { cwd: path, encoding: 'utf8', windowsHide: true }).status).toBe(0);
      }
      const project = f.store.createProject({ name: label, path });
      const card = f.store.createCard({ projectId: project.id,
        columnId: f.store.snapshot(project.id).columns[0]!.id, title: label });
      return { project, card };
    };
    const sameWorkspace = createOtherProject('same-workspace', 'Same workspace, other project');
    addTeamProject(f.store.db, f.owner.credential, sameWorkspace.project.id);
    reserveTeamMemberRun(f.store, { credential: f.owner.credential, projectId: sameWorkspace.project.id,
      cardId: sameWorkspace.card.id, deviceId: randomUUID(), expectedRevision: 0, mutationId: randomUUID() });
    const otherWorkspace = createOtherProject('other-workspace', 'Other workspace');
    const otherOwner = createTeamWorkspace(f.store.db, { workspaceName: 'Other team',
      projectId: otherWorkspace.project.id, ownerName: 'Other owner' });
    reserveTeamMemberRun(f.store, { credential: otherOwner.credential, projectId: otherWorkspace.project.id,
      cardId: otherWorkspace.card.id, deviceId: randomUUID(), expectedRevision: 0, mutationId: randomUUID() });
    expect(assessTeamMemberRunCollisions(f.store.db, { credential: f.owner.credential,
      projectId: f.project.id, runId: first.id })).toMatchObject({ differentBasePending: false,
      incomplete: false, matches: [] });
  } finally { f.store.close(); rmSync(f.root, { recursive: true, force: true }); }
});

it('serves a read-authorized collision warning without source contents and validates the client response', async () => {
  const f = fixture();
  const coordinator = new TeamCoordinatorHttp(f.store);
  try {
    const first = f.start(f.first.id); f.finish(first.id, ['src/shared.ts']);
    const second = f.start(f.second.id); f.finish(second.id, ['src/shared.ts']);
    const origin = await coordinator.start();
    const endpoint = `${origin}/v1/projects/${f.project.id}/member-runs/${first.id}/collisions`;
    const unauthorized = await fetch(endpoint);
    expect(unauthorized.status).toBe(401);
    const response = await fetch(endpoint, { headers: { Authorization: `Bearer ${f.member.credential}` } });
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain('src/shared.ts');
    expect(body).not.toContain('credential');
    const secure = {
      isAsyncEncryptionAvailable: async () => true,
      encryptStringAsync: async (value: string) => Buffer.from(value),
      decryptStringAsync: async (value: Buffer) => ({ result: value.toString(), shouldReEncrypt: false }),
    };
    const connections = new TeamConnectionStore(f.root, secure);
    await connections.save({ workspaceId: f.owner.workspaceId, memberId: f.member.member.id,
      displayName: 'Member', role: 'developer', coordinatorUrl: origin, credential: f.member.credential });
    const attempts = new TeamJoinAttemptStore(f.root, secure);
    const client = new TeamRemoteClient(connections, attempts);
    expect(await client.memberRunCollisions({ workspaceId: f.owner.workspaceId,
      projectId: f.project.id, runId: first.id })).toMatchObject({ comparedRuns: 1,
      incomplete: false, matches: [{ runId: second.id, paths: ['src/shared.ts'] }] });
    const malformed = new TeamRemoteClient(connections, attempts, async (url, init) => {
      if (String(url).endsWith('/collisions')) return new Response(JSON.stringify({
        runId: first.id, source: 'member-reported-paths', state: 'reported',
        comparedRuns: 1, incomplete: false,
        matches: [{ runId: second.id, cardId: f.second.id, paths: ['C:\\secret.txt'] }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
      return fetch(url, init);
    });
    await expect(malformed.memberRunCollisions({ workspaceId: f.owner.workspaceId,
      projectId: f.project.id, runId: first.id })).rejects.toThrow('invalid member collision assessment');
    const inconsistent = new TeamRemoteClient(connections, attempts, async (url, init) => {
      if (String(url).endsWith('/collisions')) return new Response(JSON.stringify({
        runId: first.id, source: 'member-reported-paths', state: 'reported',
        comparedRuns: 0, incomplete: false, differentBasePending: true, matches: [],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
      return fetch(url, init);
    });
    await expect(inconsistent.memberRunCollisions({ workspaceId: f.owner.workspaceId,
      projectId: f.project.id, runId: first.id })).rejects.toThrow('invalid member collision assessment');
    revokeTeamMember(f.store.db, f.owner.credential, f.member.member.id);
    const revoked = await fetch(endpoint, { headers: { Authorization: `Bearer ${f.member.credential}` } });
    expect(revoked.status).toBe(401);
  } finally { await coordinator.close(); f.store.close(); rmSync(f.root, { recursive: true, force: true }); }
});

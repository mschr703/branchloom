import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient, checkedTeamActiveMemberRunPage } from '../../src/main/team-remote-client';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace,
  listTeamActiveMemberRunReports, revokeTeamMember } from '../../src/main/team-workspace';

it('reads bounded project-wide host reports with read access and clears access after revocation', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-active-runs-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const repo = join(root, 'repo'); mkdirSync(repo);
  const project = store.createProject({ name: 'Synthetic project', path: repo });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id,
    ownerName: 'Owner' });
  const viewer = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Viewer');
  const insert = store.db.prepare(`INSERT INTO team_member_runs
    (id, workspace_id, project_id, card_id, actor_id, device_id, mutation_id, card_revision,
      base_commit, card_title, card_brief, state, created_at, expires_at, updated_at,
      changed_paths_json, stop_requested_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'running', ?, ?, ?, ?, ?)`);
  const coordinator = new TeamCoordinatorHttp(store);
  try {
    const now = Date.now();
    const cards = Array.from({ length: 51 }, (_, index) => {
      const card = store.createCard({ projectId: project.id, columnId, title: `Task ${index}` });
      const updatedAt = new Date(now - index * 1_000).toISOString();
      insert.run(randomUUID(), owner.workspaceId, project.id, card.id, viewer.member.id,
        randomUUID(), randomUUID(), '0'.repeat(40), 'Old title', 'PRIVATE BRIEF',
        updatedAt, new Date(now + 60_000).toISOString(), updatedAt,
        '["PRIVATE PATH"]', index === 0 ? updatedAt : null);
      return card;
    });
    const direct = listTeamActiveMemberRunReports(store.db, viewer.credential, project.id);
    expect(direct).toMatchObject({ truncated: true });
    expect(direct.runs).toHaveLength(50);
    expect(direct.runs[0]).toMatchObject({ cardId: cards[0]!.id, cardTitle: 'Task 0',
      actorId: viewer.member.id, actorName: 'Viewer', state: 'running', stopRequestedAt: expect.any(String) });
    expect(direct.runs.some((run) => run.cardId === cards[50]!.id)).toBe(false);
    expect(Date.parse(direct.observedAt)).toBeGreaterThanOrEqual(now);
    expect(JSON.stringify(direct)).not.toMatch(/PRIVATE|deviceId|baseCommit|changedPaths|cardBrief/);

    const base = await coordinator.start();
    const connection = { get: async () => ({ coordinatorUrl: base, credential: viewer.credential,
      memberId: viewer.member.id }) } as unknown as TeamConnectionStore;
    const remote = new TeamRemoteClient(connection, {} as TeamJoinAttemptStore);
    const input = { workspaceId: owner.workspaceId, projectId: project.id };
    const page = await remote.activeMemberRuns(input);
    expect(page).toMatchObject({ truncated: true });
    expect(page.runs).toHaveLength(50);
    expect(page.runs[0]?.cardId).toBe(cards[0]!.id);
    const route = `/v1/projects/${project.id}/member-runs/active`;
    const request = (path: string) => fetch(`${base}${path}`, {
      headers: { Authorization: `Bearer ${viewer.credential}` },
    });
    const otherProject = store.createProject({ name: 'Other project', path: root });
    expect((await request(`/v1/projects/${otherProject.id}/member-runs/active`)).ok).toBe(false);
    revokeTeamMember(store.db, owner.credential, viewer.member.id);
    expect((await request(route)).status).toBe(401);
    await expect(remote.activeMemberRuns(input)).rejects.toThrow();
  } finally { await coordinator.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('rejects malformed, unordered and duplicated host reports at the client boundary', () => {
  const stamp = '2026-12-10T00:00:00.000Z';
  const report = { runId: randomUUID(), cardId: randomUUID(), cardTitle: 'Synthetic task',
    actorId: randomUUID(), actorName: 'Member', state: 'running', updatedAt: stamp,
    stopRequestedAt: null };
  const page = { runs: [report], truncated: false, observedAt: stamp };
  expect(checkedTeamActiveMemberRunPage(page)).toEqual(page);
  for (const invalid of [
    { ...page, observedAt: '2026-12-10T00:00:00Z' },
    { ...page, runs: [{ ...report, updatedAt: 'yesterday' }] },
    { ...page, runs: [{ ...report, state: 'thinking' }] },
    { ...page, runs: [{ ...report, stopRequestedAt: '2026-12-10T00:00:00Z' }] },
    { ...page, runs: [report, report] },
    { ...page, runs: [report, { ...report, runId: randomUUID(), cardId: randomUUID(),
      updatedAt: '2026-12-10T00:00:01.000Z' }] },
  ]) expect(() => checkedTeamActiveMemberRunPage(invalid)).toThrow();
});

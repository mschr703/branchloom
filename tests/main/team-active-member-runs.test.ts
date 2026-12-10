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
  installTeamWorkspaces, listTeamActiveMemberRunReports, reportTeamMemberRun,
  listTeamCardRunEvents, revokeTeamMember } from '../../src/main/team-workspace';

it('stores only received quarter-hour device reports, without backfilling gaps or reporting after stop', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-run-checkpoints-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const repo = join(root, 'repo'); mkdirSync(repo);
  const project = store.createProject({ name: 'Synthetic project', path: repo });
  const card = store.createCard({ projectId: project.id,
    columnId: store.snapshot(project.id).columns[0]!.id, title: `Token sk-${'A'.repeat(36)}` });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id,
    ownerName: 'Owner' });
  const viewer = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Viewer');
  const runId = randomUUID(); const deviceId = randomUUID();
  const started = Date.now() - 3 * 60 * 60_000;
  const at = (minute: number) => new Date(started + minute * 60_000);
  const coordinator = new TeamCoordinatorHttp(store);
  try {
    store.db.prepare(`INSERT INTO team_member_runs
      (id, workspace_id, project_id, card_id, actor_id, device_id, mutation_id, card_revision,
        base_commit, card_title, card_brief, state, created_at, expires_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, '', 'running', ?, ?, ?)`)
      .run(runId, owner.workspaceId, project.id, card.id, owner.owner.id, deviceId,
        randomUUID(), '0'.repeat(40), card.title, at(0).toISOString(), at(120).toISOString(), at(0).toISOString());
    store.db.prepare(`INSERT INTO team_member_run_events
      (project_id, card_id, run_id, actor_id, kind, occurred_at)
      VALUES (?, ?, ?, ?, 'running', ?)`).run(project.id, card.id, runId, owner.owner.id, at(0).toISOString());
    const input = { credential: owner.credential, projectId: project.id, runId, deviceId, state: 'running' as const };
    reportTeamMemberRun(store, input, at(14));
    expect(listTeamActiveMemberRunReports(store.db, viewer.credential, project.id).checkpoints).toEqual([]);
    reportTeamMemberRun(store, input, at(15));
    reportTeamMemberRun(store, input, at(15.1));
    reportTeamMemberRun(store, input, at(30));
    reportTeamMemberRun(store, input, at(60)); // No report at minute 45: no invented checkpoint.
    let page = listTeamActiveMemberRunReports(store.db, viewer.credential, project.id);
    expect(page.checkpoints?.map((checkpoint) => checkpoint.reportedAt))
      .toEqual([at(60), at(30), at(15)].map((time) => time.toISOString()));
    expect(page.checkpoints?.map((checkpoint) => checkpoint.sourceId)).toEqual(
      [...(page.checkpoints ?? [])].map((checkpoint) => checkpoint.sourceId).sort((a, b) => b - a));
    expect(new Set(page.checkpoints?.map((checkpoint) => checkpoint.sourceId)).size).toBe(3);
    expect(page.checkpoints?.every((checkpoint) => checkpoint.cardTitle === '[Sensitive title hidden]')).toBe(true);
    expect(page.checkpointsTruncated).toBe(false);
    expect(JSON.stringify(page)).not.toContain('sk-');
    const runPage = listTeamCardRunEvents(store.db, viewer.credential, project.id, card.id, 0, runId);
    expect(runPage.checkpoints?.map((checkpoint) => checkpoint.sourceId))
      .toEqual(page.checkpoints?.map((checkpoint) => checkpoint.sourceId));
    expect(runPage.checkpointsTruncated).toBe(false);
    expect(listTeamCardRunEvents(store.db, viewer.credential, project.id, card.id).checkpoints).toBeUndefined();
    expect(JSON.stringify(runPage)).not.toContain('sk-');
    store.db.prepare('UPDATE team_member_runs SET stop_requested_at = ? WHERE id = ?')
      .run(at(61).toISOString(), runId);
    reportTeamMemberRun(store, input, at(75));
    expect(listTeamActiveMemberRunReports(store.db, viewer.credential, project.id).checkpoints).toHaveLength(3);
    expect(() => reportTeamMemberRun(store, { ...input, credential: viewer.credential }, at(90))).toThrow();
    store.db.prepare(`INSERT INTO team_member_run_checkpoints
      (run_id, project_id, card_id, actor_id, window_index, reported_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(runId, project.id, card.id, owner.owner.id, 999,
        new Date(Date.now() - 31 * 24 * 60 * 60_000).toISOString());
    installTeamWorkspaces(store.db);
    expect(store.db.prepare('SELECT 1 FROM team_member_run_checkpoints WHERE window_index = 999').get()).toBeUndefined();
    const base = await coordinator.start();
    const connection = { get: async () => ({ coordinatorUrl: base, credential: viewer.credential,
      memberId: viewer.member.id }) } as unknown as TeamConnectionStore;
    const remote = new TeamRemoteClient(connection, {} as TeamJoinAttemptStore);
    page = await remote.activeMemberRuns({ workspaceId: owner.workspaceId, projectId: project.id });
    expect(page.checkpoints).toHaveLength(3);
    const remoteRunPage = await remote.cardRunEvents({ workspaceId: owner.workspaceId,
      projectId: project.id, cardId: card.id, runId });
    expect(remoteRunPage.checkpoints?.map((checkpoint) => checkpoint.sourceId))
      .toEqual(page.checkpoints?.map((checkpoint) => checkpoint.sourceId));
    expect(remoteRunPage.checkpoints?.every((checkpoint) => checkpoint.cardTitle === '[Sensitive title hidden]')).toBe(true);
    expect((await remote.cardRunEvents({ workspaceId: owner.workspaceId, projectId: project.id,
      cardId: card.id, runId, beforeSequence: remoteRunPage.events.at(-1)!.sequence })).checkpoints).toBeUndefined();
    // Synthetic rows here exercise only the bounded read contract, not report generation.
    const insertCheckpoint = store.db.prepare(`INSERT INTO team_member_run_checkpoints
      (run_id, project_id, card_id, actor_id, window_index, reported_at) VALUES (?, ?, ?, ?, ?, ?)`);
    const readTime = Date.now() - 2_000;
    for (let index = 0; index < 101; index++) insertCheckpoint.run(runId, project.id, card.id,
      owner.owner.id, index + 100, new Date(readTime - index * 1_000).toISOString());
    const bounded = await remote.cardRunEvents({ workspaceId: owner.workspaceId,
      projectId: project.id, cardId: card.id, runId });
    expect(bounded.checkpoints).toHaveLength(100);
    expect(bounded.checkpointsTruncated).toBe(true);
    revokeTeamMember(store.db, owner.credential, viewer.member.id);
    await expect(remote.activeMemberRuns({ workspaceId: owner.workspaceId, projectId: project.id })).rejects.toThrow();
    await expect(remote.cardRunEvents({ workspaceId: owner.workspaceId, projectId: project.id,
      cardId: card.id, runId })).rejects.toThrow();
  } finally { await coordinator.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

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
  const checkpoint = { sourceId: 1, projectId: randomUUID(), runId: report.runId, cardId: report.cardId,
    cardTitle: report.cardTitle, actorId: report.actorId, actorName: report.actorName, reportedAt: stamp };
  const withCheckpoints = { ...page, checkpoints: [checkpoint], checkpointsTruncated: false };
  expect(checkedTeamActiveMemberRunPage(withCheckpoints, checkpoint.projectId)).toEqual(withCheckpoints);
  for (const invalid of [
    { ...withCheckpoints, checkpoints: [checkpoint, checkpoint] },
    { ...withCheckpoints, checkpoints: [{ ...checkpoint, reportedAt: '2026-12-10T00:00:01.000Z' }] },
    { ...withCheckpoints, checkpoints: [{ ...checkpoint, sourceId: -1 }] },
    { ...withCheckpoints, checkpoints: [{ ...checkpoint, projectId: randomUUID() }] },
  ]) expect(() => checkedTeamActiveMemberRunPage(invalid, checkpoint.projectId)).toThrow();
});

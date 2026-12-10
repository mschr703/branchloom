import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient, checkedMemberRunEvents, checkedTeamCardRunEvents } from '../../src/main/team-remote-client';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace,
  listTeamCardRunEvents, listTeamMemberRunEvents, revokeTeamMember } from '../../src/main/team-workspace';
import { TEAM_RUN_SYSTEM_MESSAGE_BODY } from '../../src/main/team-workspace';

it('keeps older card facts available when unrelated project events fill the global feed, with bounded cursor pages', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-card-run-events-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const repo = join(root, 'repo'); mkdirSync(repo);
  const project = store.createProject({ name: 'Synthetic project', path: repo });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const secretToken = 'sk-' + 'A'.repeat(36);
  const target = store.createCard({ projectId: project.id, columnId, title: `Token ${secretToken}` });
  const noise = store.createCard({ projectId: project.id, columnId, title: 'Other card' });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id,
    ownerName: 'Owner' });
  const viewer = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Viewer');
  const stamp = '2026-12-10T00:00:00.000Z';
  const insertRun = store.db.prepare(`INSERT INTO team_member_runs
    (id, workspace_id, project_id, card_id, actor_id, device_id, mutation_id, card_revision,
      base_commit, card_title, card_brief, state, created_at, expires_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, '', 'succeeded', ?, ?, ?)`);
  const insertEvent = store.db.prepare(`INSERT INTO team_member_run_events
    (project_id, card_id, run_id, actor_id, kind, occurred_at)
    VALUES (?, ?, ?, ?, 'succeeded', ?)`);
  const addEvent = (cardId: string, title: string) => {
    const id = randomUUID();
    insertRun.run(id, owner.workspaceId, project.id, cardId, viewer.member.id, randomUUID(),
      randomUUID(), '0'.repeat(40), title, stamp, stamp, stamp);
    insertEvent.run(project.id, cardId, id, viewer.member.id, stamp);
    return id;
  };
  const coordinator = new TeamCoordinatorHttp(store);
  try {
    let targetRunId = '';
    store.db.transaction(() => {
      targetRunId = addEvent(target.id, target.title);
      for (let index = 0; index < 101; index++) addEvent(noise.id, noise.title);
    })();
    const global = listTeamMemberRunEvents(store.db, viewer.credential, project.id);
    expect(global).toMatchObject({ hasMore: true });
    expect(global.events).toHaveLength(100);
    expect(global.events.some((event) => event.cardId === target.id)).toBe(false);
    const olderGlobal = listTeamMemberRunEvents(store.db, viewer.credential, project.id,
      0, global.events[0]!.sequence);
    expect(olderGlobal).toMatchObject({ hasMore: false });
    expect(olderGlobal.events).toHaveLength(2);
    expect(olderGlobal.events[0]!.cardId).toBe(target.id);
    expect(listTeamCardRunEvents(store.db, viewer.credential, project.id, target.id).events)
      .toMatchObject([{ cardId: target.id, kind: 'succeeded' }]);

    store.db.transaction(() => {
      for (let index = 0; index < 101; index++) addEvent(target.id, target.title);
      store.db.exec(`INSERT OR IGNORE INTO team_run_system_messages
        (event_sequence, project_id, card_id, run_id, created_at)
        SELECT sequence, project_id, card_id, run_id, occurred_at FROM team_member_run_events
        WHERE kind = 'succeeded'`);
    })();
    const base = await coordinator.start();
    const connection = { get: async () => ({ coordinatorUrl: base, credential: viewer.credential,
      memberId: viewer.member.id }) } as unknown as TeamConnectionStore;
    const remote = new TeamRemoteClient(connection, {} as TeamJoinAttemptStore);
    const latestGlobal = await remote.memberRunEvents({ workspaceId: owner.workspaceId,
      projectId: project.id });
    expect(latestGlobal).toMatchObject({ hasMore: true });
    expect(latestGlobal.events.find((item) => item.cardId === target.id)?.cardTitle)
      .toBe('[Sensitive title hidden]');
    const historyGlobal = await remote.memberRunEvents({ workspaceId: owner.workspaceId,
      projectId: project.id, beforeSequence: latestGlobal.events[0]!.sequence });
    expect(historyGlobal).toMatchObject({ hasMore: true });
    expect(historyGlobal.events).toHaveLength(100);
    const oldestGlobal = await remote.memberRunEvents({ workspaceId: owner.workspaceId,
      projectId: project.id, beforeSequence: historyGlobal.events[0]!.sequence });
    expect(oldestGlobal).toMatchObject({ hasMore: false });
    expect(new Set([...latestGlobal.events, ...historyGlobal.events, ...oldestGlobal.events]
      .map((item) => item.sequence)).size).toBe(203);
    const input = { workspaceId: owner.workspaceId, projectId: project.id, cardId: target.id };
    const latest = await remote.cardRunEvents(input);
    expect(latest).toMatchObject({ hasMore: true });
    expect(latest.events).toHaveLength(100);
    expect(latest.events.every((event) => event.cardId === target.id)).toBe(true);
    expect(latest.events[0]!.cardTitle).toBe('[Sensitive title hidden]');
    expect(latest.systemMessages).toHaveLength(100);
    expect(latest.systemMessages?.[0]).toMatchObject({
      sourceSequence: latest.events[0]!.sequence, cardTitle: '[Sensitive title hidden]',
      body: TEAM_RUN_SYSTEM_MESSAGE_BODY.succeeded });
    expect(new Date(latest.observedAt).toISOString()).toBe(latest.observedAt);
    const older = await remote.cardRunEvents({ ...input, beforeSequence: latest.events[0]!.sequence });
    expect(older).toMatchObject({ hasMore: false });
    expect(older.events).toHaveLength(2);
    expect(older.systemMessages?.map((message) => message.sourceSequence))
      .toEqual(older.events.map((event) => event.sequence));
    expect(older.events.every((event) => event.sequence < latest.events[0]!.sequence)).toBe(true);
    expect(new Set([...latest.events, ...older.events].map((event) => event.sequence)).size).toBe(102);
    expect(JSON.stringify(latest)).not.toContain('base_commit');
    expect(JSON.stringify(latest)).not.toContain('changedPaths');

    // One run can have events separated by other runs on the same card.
    store.db.prepare(`INSERT INTO team_member_run_events
      (project_id, card_id, run_id, actor_id, kind, occurred_at)
      VALUES (?, ?, ?, ?, 'owner_resolved', ?)`).run(project.id, target.id, targetRunId,
      viewer.member.id, stamp);
    store.db.exec(`INSERT OR IGNORE INTO team_run_system_messages
      (event_sequence, project_id, card_id, run_id, created_at)
      SELECT sequence, project_id, card_id, run_id, occurred_at FROM team_member_run_events
      WHERE kind = 'owner_resolved'`);
    const runPage = await remote.cardRunEvents({ ...input, runId: targetRunId });
    expect(runPage.events.map((event) => event.kind)).toEqual(['succeeded', 'owner_resolved']);
    expect(runPage.systemMessages?.map((message) => message.sourceSequence))
      .toEqual(runPage.events.map((event) => event.sequence));
    expect(runPage.events.every((event) => event.runId === targetRunId)).toBe(true);
    expect((await remote.cardRunEvents({ ...input, runId: targetRunId,
      beforeSequence: runPage.events[1]!.sequence })).events.map((event) => event.sequence))
      .toEqual([runPage.events[0]!.sequence]);

    const route = `/v1/projects/${project.id}/cards/${target.id}/member-run-events`;
    const request = (path: string) => fetch(`${base}${path}`, {
      headers: { Authorization: `Bearer ${viewer.credential}` },
    });
    expect((await request(`${route}?before=oops`)).status).toBe(400);
    expect((await request(`${route}?before=-1`)).status).toBe(400);
    expect((await request(`${route}?run=invalid`)).status).toBe(400);
    expect((await request(`${route}?run=${randomUUID()}`)).ok).toBe(false);
    expect((await request(`/v1/projects/${project.id}/cards/${noise.id}/member-run-events?run=${targetRunId}`)).ok)
      .toBe(false);
    const projectRoute = `/v1/projects/${project.id}/member-runs/events`;
    expect(await (await request(route)).text()).not.toContain(secretToken);
    expect(await (await request(projectRoute)).text()).not.toContain(secretToken);
    expect((await request(`${projectRoute}?before=-1`)).status).toBe(400);
    expect((await request(`${projectRoute}?after=1&before=2`)).status).toBe(400);
    const otherProject = store.createProject({ name: 'Other', path: root });
    const otherCard = store.createCard({ projectId: otherProject.id,
      columnId: store.snapshot(otherProject.id).columns[0]!.id, title: 'Private card' });
    expect((await request(`/v1/projects/${project.id}/cards/${otherCard.id}/member-run-events`)).ok).toBe(false);
    revokeTeamMember(store.db, owner.credential, viewer.member.id);
    expect((await request(route)).status).toBe(401);
    expect((await request(`${route}?run=${targetRunId}`)).status).toBe(401);
    await expect(remote.cardRunEvents(input)).rejects.toThrow();
    await expect(remote.memberRunEvents({ workspaceId: owner.workspaceId,
      projectId: project.id, beforeSequence: latestGlobal.events[0]!.sequence })).rejects.toThrow();
  } finally { await coordinator.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('rejects mismatched card IDs, malformed times and cursor overlap at the client boundary', () => {
  const projectId = randomUUID();
  const cardId = randomUUID();
  const event = { sequence: 12, projectId, cardId, cardTitle: 'Synthetic task', runId: randomUUID(),
    actorId: randomUUID(), actorName: 'Member', kind: 'succeeded', occurredAt: '2026-12-10T00:00:00.000Z' };
  const page = { events: [event], hasMore: false, observedAt: '2026-12-10T00:00:01.000Z' };
  expect(checkedTeamCardRunEvents(page, projectId, cardId)).toEqual(page);
  expect(checkedTeamCardRunEvents(page, projectId, cardId, 0, event.runId)).toEqual(page);
  expect(() => checkedTeamCardRunEvents(page, projectId, cardId, 0, randomUUID())).toThrow();
  for (const invalid of [
    { ...page, events: [{ ...event, cardId: randomUUID() }] },
    { ...page, events: [{ ...event, sequence: 13 }] },
    { ...page, observedAt: 'yesterday' },
    { ...page, observedAt: '2026-12-10T00:00:01Z' },
    { ...page, events: [{ ...event, occurredAt: '2026-12-10T00:00:00Z' }] },
    { ...page, events: [{ ...event, kind: 'thinking' }] },
  ]) expect(() => checkedTeamCardRunEvents(invalid, projectId, cardId, 13)).toThrow();
  expect(() => checkedTeamCardRunEvents(page, projectId, cardId, 13)).not.toThrow();
  expect(checkedMemberRunEvents({ events: [event], hasMore: false }, 0, projectId, 13).events)
    .toEqual([event]);
  expect(() => checkedMemberRunEvents({ events: [{ ...event, sequence: 13 }], hasMore: false },
    0, projectId, 13)).toThrow();
  const post = { sourceSequence: event.sequence, projectId, cardId, cardTitle: event.cardTitle,
    runId: event.runId, actorId: event.actorId, actorName: event.actorName, kind: event.kind,
    body: TEAM_RUN_SYSTEM_MESSAGE_BODY.succeeded, createdAt: event.occurredAt };
  expect(checkedTeamCardRunEvents({ ...page, systemMessages: [post] }, projectId, cardId).systemMessages)
    .toEqual([post]);
  for (const invalid of [
    { ...post, sourceSequence: 11 }, { ...post, cardId: randomUUID() },
    { ...post, body: 'Agent finished and changed files.' },
    { ...post, kind: 'running' }, { ...post, actorId: randomUUID() },
    { ...post, createdAt: '2026-12-10T00:00:02.000Z' },
  ]) expect(() => checkedTeamCardRunEvents({ ...page, systemMessages: [invalid] }, projectId, cardId)).toThrow();
  expect(() => checkedTeamCardRunEvents({ ...page, systemMessages: [post, post] }, projectId, cardId)).toThrow();
  const checkpoint = { sourceId: 7, projectId, cardId, cardTitle: event.cardTitle, runId: event.runId,
    actorId: event.actorId, actorName: event.actorName, reportedAt: event.occurredAt };
  const withCheckpoints = { ...page, checkpoints: [checkpoint], checkpointsTruncated: false };
  expect(checkedTeamCardRunEvents(withCheckpoints, projectId, cardId, 0, event.runId).checkpoints)
    .toEqual([checkpoint]);
  expect(() => checkedTeamCardRunEvents(withCheckpoints, projectId, cardId)).toThrow();
  expect(() => checkedTeamCardRunEvents(withCheckpoints, projectId, cardId, 13, event.runId)).toThrow();
  for (const invalid of [
    { ...checkpoint, cardId: randomUUID() }, { ...checkpoint, runId: randomUUID() },
    { ...checkpoint, reportedAt: '2026-12-10T00:00:02.000Z' },
    { ...checkpoint, reportedAt: '2026-10-01T00:00:00.000Z' },
    { ...checkpoint, sourceId: -1 },
  ]) expect(() => checkedTeamCardRunEvents({ ...withCheckpoints, checkpoints: [invalid] },
    projectId, cardId, 0, event.runId)).toThrow();
  expect(() => checkedTeamCardRunEvents({ ...withCheckpoints, checkpoints: [checkpoint, checkpoint] },
    projectId, cardId, 0, event.runId)).toThrow();
});

it('backfills historical terminal facts once when an existing coordinator database opens', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-run-system-upgrade-'));
  const path = join(root, 'studio.sqlite');
  const store = new StudioStore(path);
  try {
    const project = store.createProject({ name: 'Synthetic project', path: root });
    const card = store.createCard({ projectId: project.id,
      columnId: store.snapshot(project.id).columns[0]!.id, title: 'Review setup' });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team',
      projectId: project.id, ownerName: 'Owner' });
    const runId = randomUUID();
    const stamp = '2026-12-10T00:00:00.000Z';
    store.db.prepare(`INSERT INTO team_member_runs
      (id, workspace_id, project_id, card_id, actor_id, device_id, mutation_id, card_revision,
        base_commit, card_title, card_brief, state, created_at, expires_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, '', 'failed', ?, ?, ?)`).run(runId,
      owner.workspaceId, project.id, card.id, owner.owner.id, randomUUID(), randomUUID(),
      '0'.repeat(40), card.title, stamp, stamp, stamp);
    store.db.prepare(`INSERT INTO team_member_run_events
      (project_id, card_id, run_id, actor_id, kind, occurred_at)
      VALUES (?, ?, ?, ?, 'failed', ?)`).run(project.id, card.id, runId, owner.owner.id, stamp);
    const expiredRunId = randomUUID();
    store.db.prepare(`INSERT INTO team_member_runs
      (id, workspace_id, project_id, card_id, actor_id, device_id, mutation_id, card_revision,
        base_commit, card_title, card_brief, state, created_at, expires_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, '', 'expired', ?, ?, ?)`).run(expiredRunId,
        owner.workspaceId, project.id, card.id, owner.owner.id, randomUUID(), randomUUID(),
        '0'.repeat(40), card.title, stamp, stamp, stamp);
    store.db.prepare(`INSERT INTO team_member_run_events
      (project_id, card_id, run_id, actor_id, kind, occurred_at)
      VALUES (?, ?, ?, ?, 'expired', ?)`).run(project.id, card.id, expiredRunId, owner.owner.id, stamp);
    expect(listTeamCardRunEvents(store.db, owner.credential, project.id, card.id).systemMessages).toEqual([]);
    store.close();
    for (let attempt = 0; attempt < 2; attempt++) {
      const reopened = new StudioStore(path);
      try {
        expect(listTeamCardRunEvents(reopened.db, owner.credential, project.id, card.id)
          .systemMessages).toMatchObject([{ kind: 'failed', runId }, { kind: 'expired', runId: expiredRunId,
            body: TEAM_RUN_SYSTEM_MESSAGE_BODY.expired }]);
        expect((reopened.db.prepare('SELECT COUNT(*) AS count FROM team_run_system_messages')
          .get() as { count: number }).count).toBe(2);
      } finally { reopened.close(); }
    }
  } finally { try { store.close(); } catch { /* Reopened above. */ }
    rmSync(root, { recursive: true, force: true }); }
});

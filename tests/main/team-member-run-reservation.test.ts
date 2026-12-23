import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { decideDesignGuide } from '../../src/main/design-guide';
import { SessionRunner } from '../../src/main/cli';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { projectRunPause, setProjectRunPause } from '../../src/main/project-pause';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace,
  moveTeamCard, reserveTeamMemberRun, setTeamCapabilityGrant, setTeamCardPriority,
  revokeTeamMember, claimTeamMemberRun, reportTeamMemberRun, resolveTeamMemberRun,
  requestTeamMemberRunStop, listTeamCardRunEvents } from '../../src/main/team-workspace';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-worker-reservation-')); roots.push(root);
  const git = (args: string[]) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) throw new Error(String(result.stderr));
    return result.stdout.trim();
  };
  git(['init', '-q']);
  git(['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '--allow-empty', '-qm', 'base']);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic project', path: root });
  const column = store.snapshot(project.id).columns[0]!;
  const card = store.createCard({ projectId: project.id, columnId: column.id, title: 'Build a view', description: 'Use sample data.' });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const member = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'developer').secret, 'Member');
  const request = { credential: member.credential, projectId: project.id, cardId: card.id,
    deviceId: randomUUID(), expectedRevision: 0, mutationId: randomUUID() };
  return { root, store, project, card, owner, member, request, git };
}

it('projects only approved team rules into the private member brief and rejects a revoked reservation', () => {
  const f = fixture();
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    const key = { workspaceId: f.owner.workspaceId, projectId: f.project.id };
    const draft = { text: 'Large silhouettes.', requestScreenshot: true };
    decideDesignGuide(f.store, { ...key, expectedRevision: 0, action: 'save', draft });
    decideDesignGuide(f.store, { ...key, expectedRevision: 1, action: 'approve' });
    decideDesignGuide(f.store, { ...key, expectedRevision: 2, action: 'save', draft: { ...draft, text: 'Unapproved.' } });
    const first = reserveTeamMemberRun(f.store, f.request).run;
    expect(first.cardBrief).toContain(draft.text);
    expect(first.cardBrief).not.toContain('Unapproved.');
    expect(f.store.card(f.card.id).description).toBe(f.card.description);
    expect(reserveTeamMemberRun(f.store, f.request).run.cardBrief).toBe(first.cardBrief);
    decideDesignGuide(f.store, { ...key, expectedRevision: 3, action: 'revoke' });
    expect(() => claimTeamMemberRun(f.store, { ...f.request, runId: first.id })).toThrow('Design rules changed');
    expect(() => reserveTeamMemberRun(f.store, f.request)).toThrow('Design rules changed');
  } finally { f.store.close(); }
});

it('refuses a brief that only fits together with its design rules while quotation marks count once', () => {
  const f = fixture();
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    const key = { workspaceId: f.owner.workspaceId, projectId: f.project.id };
    decideDesignGuide(f.store, { ...key, expectedRevision: 0, action: 'save', draft: { text: 'Large silhouettes.', requestScreenshot: false } });
    decideDesignGuide(f.store, { ...key, expectedRevision: 1, action: 'approve' });
    const reserve = (description: string) => {
      f.store.updateCard({ id: f.card.id, description });
      return reserveTeamMemberRun(f.store, { ...f.request, mutationId: randomUUID(), expectedRevision: f.store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(f.card.id) as number });
    };
    expect(() => reserve('x'.repeat(20_000) + '"'.repeat(6_000))).toThrow('Member task prompt is too long.');
    expect(reserve('x'.repeat(26_000)).run.cardBrief).toContain('Large silhouettes.');
  } finally { f.store.close(); }
});

it('reserves one card on an authorized member device, persists it, and never duplicates a retry', () => {
  const f = fixture();
  try {
    expect(() => reserveTeamMemberRun(f.store, f.request)).toThrow('not permitted');
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    const first = reserveTeamMemberRun(f.store, f.request);
    expect(first).toMatchObject({ repeated: false, run: { actorId: f.member.member.id,
      deviceId: f.request.deviceId, cardId: f.card.id, cardBrief: 'Use sample data.', state: 'reserved',
      baseCommit: f.git(['rev-parse', 'HEAD']) } });
    expect(reserveTeamMemberRun(f.store, f.request)).toMatchObject({ repeated: true, run: { id: first.run.id } });
    expect(() => reserveTeamMemberRun(f.store, { ...f.request, deviceId: randomUUID() })).toThrow('Mutation ID');
    expect(() => reserveTeamMemberRun(f.store, { ...f.request, mutationId: randomUUID() })).toThrow('reserved');
    expect(() => new SessionRunner(f.store, () => undefined, () => undefined).start({ cardId: f.card.id })).toThrow('reserved');
    expect(() => moveTeamCard(f.store, { credential: f.owner.credential, projectId: f.project.id,
      cardId: f.card.id, columnId: f.store.snapshot(f.project.id).columns[1]!.id,
      expectedRevision: 0, mutationId: randomUUID() })).toThrow('reserved');
    expect(() => setTeamCardPriority(f.store, { credential: f.owner.credential, projectId: f.project.id,
      cardId: f.card.id, priority: 'high', expectedRevision: 0, mutationId: randomUUID() })).toThrow('reserved');
    f.store.close();
    const reopened = new StudioStore(join(f.root, 'studio.sqlite'));
    try { expect(reserveTeamMemberRun(reopened, f.request).run.id).toBe(first.run.id); }
    finally { reopened.close(); }
  } finally { try { f.store.close(); } catch { /* Already closed above. */ } }
});

it('posts one sourced system notice per terminal or decision event and rechecks access on reconnect', () => {
  const f = fixture();
  let reopened: StudioStore | null = null;
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    const viewer = acceptTeamMemberInvite(f.store.db,
      createTeamMemberInvite(f.store.db, f.owner.credential, f.owner.workspaceId, 'viewer').secret, 'Viewer');
    const first = reserveTeamMemberRun(f.store, f.request).run;
    const claim = { credential: f.member.credential, projectId: f.project.id,
      runId: first.id, deviceId: f.request.deviceId };
    claimTeamMemberRun(f.store, claim);
    reportTeamMemberRun(f.store, { ...claim, state: 'running' });
    reportTeamMemberRun(f.store, { ...claim, state: 'succeeded', exitCode: 0 });
    reportTeamMemberRun(f.store, { ...claim, state: 'succeeded', exitCode: 0 });
    const secondRequest = { ...f.request, deviceId: randomUUID(), mutationId: randomUUID() };
    const second = reserveTeamMemberRun(f.store, secondRequest).run;
    const secondClaim = { credential: f.member.credential, projectId: f.project.id,
      runId: second.id, deviceId: secondRequest.deviceId };
    claimTeamMemberRun(f.store, secondClaim);
    reportTeamMemberRun(f.store, { ...secondClaim, state: 'running' });
    const stop = { credential: f.owner.credential, projectId: f.project.id,
      runId: second.id, mutationId: randomUUID() };
    requestTeamMemberRunStop(f.store, stop);
    expect(requestTeamMemberRunStop(f.store, stop).repeated).toBe(true);
    resolveTeamMemberRun(f.store, { credential: f.owner.credential, projectId: f.project.id,
      runId: second.id, reason: 'Synthetic process checked and no longer active.' });
    const before = listTeamCardRunEvents(f.store.db, viewer.credential, f.project.id, f.card.id);
    expect(before.systemMessages?.map((message) => message.kind))
      .toEqual(['succeeded', 'stop_requested', 'owner_resolved']);
    expect(before.systemMessages?.map((message) => message.sourceSequence))
      .toEqual(before.events.filter((event) => ['succeeded', 'stop_requested', 'owner_resolved'].includes(event.kind))
        .map((event) => event.sequence));
    expect(before.systemMessages?.[1]?.body).toContain('Prozessende ist nicht bestätigt');
    expect((f.store.db.prepare('SELECT COUNT(*) AS count FROM team_project_messages').get() as { count: number }).count)
      .toBe(0);
    const secret = `sk-${'A'.repeat(36)}`;
    f.store.updateCard({ id: f.card.id, title: `Token ${secret}` });
    expect(JSON.stringify(listTeamCardRunEvents(f.store.db, viewer.credential, f.project.id, f.card.id)))
      .not.toContain(secret);
    f.store.close();
    reopened = new StudioStore(join(f.root, 'studio.sqlite'));
    const after = listTeamCardRunEvents(reopened.db, viewer.credential, f.project.id, f.card.id);
    expect(after.systemMessages?.map((message) => message.sourceSequence))
      .toEqual(before.systemMessages?.map((message) => message.sourceSequence));
    revokeTeamMember(reopened.db, f.owner.credential, viewer.member.id);
    expect(() => listTeamCardRunEvents(reopened!.db, viewer.credential, f.project.id, f.card.id)).toThrow();
  } finally { reopened?.close(); try { f.store.close(); } catch { /* Reopened above. */ } }
});

it('blocks sensitive title, brief and saved planning before a member reservation is persisted', () => {
  const f = fixture();
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    const secret = `sk-${'A'.repeat(26)}`;
    f.store.updateCard({ id: f.card.id, title: `Sample ${secret}`,
      description: `Do not transmit ${secret}`, nextStep: `Review ${secret}` });
    const revision = (f.store.db.prepare('SELECT content_revision AS revision FROM cards WHERE id = ?')
      .get(f.card.id) as { revision: number }).revision;
    let message = '';
    try { reserveTeamMemberRun(f.store, { ...f.request, expectedRevision: revision }); }
    catch (error) { message = error instanceof Error ? error.message : String(error); }
    expect(message).toContain('Modellübergabe gesperrt');
    expect(message).toContain('Team card title');
    expect(message).toContain('Team card brief');
    expect(message).toContain('Saved team card planning');
    expect(message).not.toContain(secret);
    expect((f.store.db.prepare('SELECT COUNT(*) AS count FROM team_member_runs').get() as { count: number }).count)
      .toBe(0);
  } finally { f.store.close(); }
});

it('rejects a claim when the frozen planned date changed without a card revision change', () => {
  const f = fixture();
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    f.store.updateCard({ id: f.card.id, plannedDueDate: '2026-12-09' });
    const revision = (f.store.db.prepare('SELECT content_revision AS revision FROM cards WHERE id = ?')
      .get(f.card.id) as { revision: number }).revision;
    const run = reserveTeamMemberRun(f.store, { ...f.request, expectedRevision: revision }).run;
    expect(run.cardPlanningContext).toContain('2026-12-09');
    expect(() => f.store.updateCard({ id: f.card.id, plannedDueDate: '2026-12-10' })).toThrow('reserved');
    // Simulate an out-of-band database edit; the ordinary app path above is locked.
    f.store.db.prepare('UPDATE cards SET planned_due_date = ? WHERE id = ?').run('2026-12-10', f.card.id);
    expect((f.store.db.prepare('SELECT content_revision AS revision FROM cards WHERE id = ?')
      .get(f.card.id) as { revision: number }).revision).toBe(revision);
    expect(() => claimTeamMemberRun(f.store, { credential: f.member.credential,
      projectId: f.project.id, runId: run.id, deviceId: f.request.deviceId })).toThrow('Card changed');
    expect((f.store.db.prepare('SELECT state FROM team_member_runs WHERE id = ?')
      .get(run.id) as { state: string }).state).toBe('reserved');
  } finally { f.store.close(); }
});

it('keeps two members on separate cards when both bring their own agent', () => {
  const f = fixture();
  try {
    const second = acceptTeamMemberInvite(f.store.db,
      createTeamMemberInvite(f.store.db, f.owner.credential, f.owner.workspaceId, 'developer').secret,
      'Second member');
    const otherCard = f.store.createCard({ projectId: f.project.id, columnId: f.card.columnId,
      title: 'Independent task', description: 'Use the second member agent.' });
    for (const actor of [f.member, second])
      setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, actor.member.id, 'start_agent', true);
    const firstRun = reserveTeamMemberRun(f.store, f.request).run;
    const otherRequest = { credential: second.credential, projectId: f.project.id,
      cardId: f.card.id, deviceId: randomUUID(), expectedRevision: 0, mutationId: randomUUID() };
    expect(() => reserveTeamMemberRun(f.store, otherRequest)).toThrow('reserved');
    const secondRun = reserveTeamMemberRun(f.store, { ...otherRequest,
      cardId: otherCard.id, mutationId: randomUUID() }).run;
    expect(secondRun.id).not.toBe(firstRun.id);
    expect(secondRun).toMatchObject({ actorId: second.member.id, cardId: otherCard.id, state: 'reserved' });
    expect(firstRun).toMatchObject({ actorId: f.member.member.id, cardId: f.card.id, state: 'reserved' });
    expect((f.store.db.prepare('SELECT COUNT(*) AS count FROM team_member_runs').get() as { count: number }).count)
      .toBe(2);
  } finally { f.store.close(); }
});

it('expires an unclaimed member reservation with one sourced topic notice and current viewer access', async () => {
  const f = fixture();
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    const viewer = acceptTeamMemberInvite(f.store.db,
      createTeamMemberInvite(f.store.db, f.owner.credential, f.owner.workspaceId, 'viewer').secret, 'Viewer');
    const reserved = reserveTeamMemberRun(f.store, f.request).run;
    const pause = setProjectRunPause(f.store, { projectId: f.project.id, paused: true });
    expect(pause.state).toBe('paused');
    const firstNotice = listTeamCardRunEvents(f.store.db, f.owner.credential, f.project.id, f.card.id);
    expect(firstNotice.systemMessages).toMatchObject([{ kind: 'expired', runId: reserved.id,
      body: 'Die Reservierung wurde beendet. Ein Agentenstart ist dadurch nicht belegt.' }]);
    expect(firstNotice.systemMessages?.[0]?.sourceSequence).toBe(firstNotice.events.find((event) =>
      event.kind === 'expired')?.sequence);
    setProjectRunPause(f.store, { projectId: f.project.id, paused: true });
    expect(listTeamCardRunEvents(f.store.db, f.owner.credential, f.project.id, f.card.id)
      .systemMessages?.map((message) => message.sourceSequence))
      .toEqual(firstNotice.systemMessages?.map((message) => message.sourceSequence));
    const coordinator = new TeamCoordinatorHttp(f.store);
    try {
      const base = await coordinator.start();
      const sourceUrl = `${base}/v1/projects/${f.project.id}/cards/${f.card.id}/member-run-events?run=${reserved.id}`;
      const read = () => fetch(sourceUrl, { headers: { Authorization: `Bearer ${viewer.credential}` } });
      const response = await read();
      expect(response.status).toBe(200);
      const page = await response.json() as { systemMessages: Array<{ sourceSequence: number; kind: string; runId: string }> };
      expect(page.systemMessages).toMatchObject([{ sourceSequence: firstNotice.systemMessages?.[0]?.sourceSequence,
        kind: 'expired', runId: reserved.id }]);
      revokeTeamMember(f.store.db, f.owner.credential, viewer.member.id);
      expect((await read()).status).toBe(401);
    } finally { await coordinator.close(); }
    expect(claimTeamMemberRun(f.store, { credential: f.member.credential, projectId: f.project.id,
      runId: reserved.id, deviceId: f.request.deviceId })).toMatchObject({ claimed: false,
      run: { id: reserved.id, state: 'expired' } });
    expect(() => reserveTeamMemberRun(f.store, { ...f.request, mutationId: randomUUID() })).toThrow('sicher angehalten');
    setProjectRunPause(f.store, { projectId: f.project.id, paused: false });
    expect(reserveTeamMemberRun(f.store, { ...f.request, mutationId: randomUUID() }).run.state).toBe('reserved');
  } finally { f.store.close(); }
});

it('waits for a claimed member worker without stopping it or accepting another start', () => {
  const f = fixture();
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    const run = reserveTeamMemberRun(f.store, f.request).run;
    const claim = { credential: f.member.credential, projectId: f.project.id,
      runId: run.id, deviceId: f.request.deviceId };
    expect(claimTeamMemberRun(f.store, claim).claimed).toBe(true);
    reportTeamMemberRun(f.store, { ...claim, state: 'running' });
    const pause = setProjectRunPause(f.store, { projectId: f.project.id, paused: true });
    expect(pause).toMatchObject({ state: 'requested', running: [{ kind: 'team-agent', id: run.id,
      cardId: f.card.id, title: f.card.title }] });
    expect(() => setProjectRunPause(f.store, { projectId: f.project.id, paused: false })).toThrow('Warte auf das Ende');
    expect(() => reserveTeamMemberRun(f.store, { ...f.request, mutationId: randomUUID() })).toThrow('sicher angehalten');
    expect(reportTeamMemberRun(f.store, { ...claim, state: 'succeeded', exitCode: 0 })).toMatchObject({
      id: run.id, state: 'succeeded' });
    expect(projectRunPause(f.store, f.project.id).state).toBe('paused');
    expect(setProjectRunPause(f.store, { projectId: f.project.id, paused: false }).state).toBe('active');
  } finally { f.store.close(); }
});

it('returns a precise locked response for a member start during owner safe pause', async () => {
  const f = fixture();
  const coordinator = new TeamCoordinatorHttp(f.store);
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    const base = await coordinator.start();
    setProjectRunPause(f.store, { projectId: f.project.id, paused: true });
    const response = await fetch(`${base}/v1/projects/${f.project.id}/cards/${f.card.id}/member-runs`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${f.member.credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: f.request.deviceId, expectedRevision: 0, mutationId: f.request.mutationId }),
    });
    expect(response.status).toBe(423);
    expect(await response.json()).toEqual({ error: 'Projekt ist sicher angehalten. Erst das Projekt bewusst fortsetzen.' });
  } finally { await coordinator.close(); f.store.close(); }
});

it('answers a move of a card in a member run as locked, not as outdated', async () => {
  const f = fixture();
  const coordinator = new TeamCoordinatorHttp(f.store);
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    reserveTeamMemberRun(f.store, f.request);
    const base = await coordinator.start();
    const response = await fetch(`${base}/v1/projects/${f.project.id}/cards/${f.card.id}/column`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${f.owner.credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ columnId: f.store.snapshot(f.project.id).columns[1]!.id, expectedRevision: 0, mutationId: randomUUID() }),
    });
    expect(await response.json()).toEqual({ error: 'A team member has reserved this card for a run on their device.' });
    expect(response.status).toBe(423);
  } finally { await coordinator.close(); f.store.close(); }
});

it('rejects wrong project, stale card and revoked member before reserving a worker', () => {
  const f = fixture();
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    expect(() => reserveTeamMemberRun(f.store, { ...f.request, projectId: randomUUID() })).toThrow('not permitted');
    f.store.updateCard({ id: f.card.id, title: 'Changed task' });
    expect(() => reserveTeamMemberRun(f.store, f.request)).toThrow('Card changed');
    revokeTeamMember(f.store.db, f.owner.credential, f.member.member.id);
    expect(() => reserveTeamMemberRun(f.store, { ...f.request, expectedRevision: 1 })).toThrow('unavailable');
    expect((f.store.db.prepare('SELECT COUNT(*) AS count FROM team_member_runs').get() as { count: number }).count).toBe(0);
  } finally { f.store.close(); }
});

it('expires only an unclaimed reservation and releases its host/card slot', () => {
  const f = fixture();
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    const started = new Date('2026-01-01T00:00:00.000Z');
    const first = reserveTeamMemberRun(f.store, f.request, started);
    const second = reserveTeamMemberRun(f.store, { ...f.request, mutationId: randomUUID() },
      new Date('2026-01-01T00:11:00.000Z'));
    expect(second.run.id).not.toBe(first.run.id);
    expect((f.store.db.prepare('SELECT state FROM team_member_runs WHERE id = ?').get(first.run.id) as { state: string }).state)
      .toBe('expired');
    const source = listTeamCardRunEvents(f.store.db, f.owner.credential, f.project.id, f.card.id);
    expect(source.systemMessages).toMatchObject([{ kind: 'expired', runId: first.run.id }]);
    expect(source.systemMessages?.[0]?.sourceSequence).toBe(source.events.find((event) =>
      event.kind === 'expired')?.sequence);
  } finally { f.store.close(); }
});

it('keeps an active member card visible and stationary in the owner board', () => {
  const f = fixture();
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    const destination = f.store.snapshot(f.project.id).columns[1]!;
    reserveTeamMemberRun(f.store, f.request);
    expect(() => f.store.updateCard({ id: f.card.id, title: 'Changed while running' })).toThrow('reserved');
    expect(() => f.store.setCardCompleted({ id: f.card.id, completed: true })).toThrow('reserved');
    expect(() => f.store.moveCard({ id: f.card.id, columnId: destination.id })).toThrow('reserved');
    expect(() => f.store.bulkUpdateCards({ projectId: f.project.id, cardIds: [f.card.id], action: 'move', columnId: destination.id })).toThrow('reserved');
    expect(() => f.store.bulkUpdateCards({ projectId: f.project.id, cardIds: [f.card.id], action: 'archive' })).toThrow('reserved');
    expect(() => f.store.setCardArchived({ id: f.card.id, archived: true })).toThrow('reserved');
    expect(f.store.card(f.card.id)).toMatchObject({ columnId: f.card.columnId, archivedAt: null });
  } finally { f.store.close(); }
});

it('accepts only the owning live member heartbeat, using coordinator time without creating another run', () => {
  const f = fixture();
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    const run = reserveTeamMemberRun(f.store, f.request).run;
    const target = { credential: f.member.credential, projectId: f.project.id,
      runId: run.id, deviceId: f.request.deviceId, state: 'running' as const };
    expect(claimTeamMemberRun(f.store, target).claimed).toBe(true);
    const first = reportTeamMemberRun(f.store, target);
    expect(reportTeamMemberRun(f.store, target).updatedAt).toBe(first.updatedAt);
    const stale = '2026-01-01T00:00:00.000Z';
    f.store.db.prepare('UPDATE team_member_runs SET updated_at = ? WHERE id = ?').run(stale, run.id);
    expect(() => reportTeamMemberRun(f.store, { ...target, deviceId: randomUUID() })).toThrow('unavailable');
    expect(() => reportTeamMemberRun(f.store, { ...target, credential: f.owner.credential })).toThrow('unavailable');
    const refreshed = reportTeamMemberRun(f.store, target);
    expect(Date.parse(refreshed.updatedAt)).toBeGreaterThan(Date.parse(stale));
    expect(refreshed).toMatchObject({ id: run.id, state: 'running', actorId: f.member.member.id });
    expect((f.store.db.prepare('SELECT COUNT(*) AS count FROM team_member_runs').get() as { count: number }).count).toBe(1);
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', false);
    expect(() => reportTeamMemberRun(f.store, target)).toThrow('not permitted');
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    revokeTeamMember(f.store.db, f.owner.credential, f.member.member.id);
    expect(() => reportTeamMemberRun(f.store, target)).toThrow('unavailable');
  } finally { f.store.close(); }
});

it('rejects running heartbeats after a terminal report or owner resolution', () => {
  const f = fixture();
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    const first = reserveTeamMemberRun(f.store, f.request).run;
    const target = { credential: f.member.credential, projectId: f.project.id,
      runId: first.id, deviceId: f.request.deviceId, state: 'running' as const };
    claimTeamMemberRun(f.store, target);
    reportTeamMemberRun(f.store, target);
    reportTeamMemberRun(f.store, { ...target, state: 'succeeded', exitCode: 0 });
    expect(() => reportTeamMemberRun(f.store, target)).toThrow('state changed');
  } finally { f.store.close(); }
});

it('requires an audited owner decision before releasing an uncertain claimed member run', () => {
  const f = fixture();
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    const run = reserveTeamMemberRun(f.store, f.request).run;
    expect(claimTeamMemberRun(f.store, { credential: f.member.credential, projectId: f.project.id,
      runId: run.id, deviceId: f.request.deviceId }).claimed).toBe(true);
    reportTeamMemberRun(f.store, { credential: f.member.credential, projectId: f.project.id,
      runId: run.id, deviceId: f.request.deviceId, state: 'running' });
    const resolution = { projectId: f.project.id, runId: run.id,
      reason: 'Member confirmed the local process ended after network loss.' };
    expect(() => resolveTeamMemberRun(f.store, { ...resolution, credential: f.member.credential }))
      .toThrow('not permitted');
    expect(() => resolveTeamMemberRun(f.store, { ...resolution, credential: f.owner.credential, reason: 'stopped' }))
      .toThrow('Describe how');
    expect(resolveTeamMemberRun(f.store, { ...resolution, credential: f.owner.credential }).state).toBe('failed');
    expect((f.store.db.prepare('SELECT reason FROM team_member_run_resolutions WHERE run_id = ?')
      .get(run.id) as { reason: string }).reason).toBe(resolution.reason);
    expect(() => reportTeamMemberRun(f.store, { credential: f.member.credential, projectId: f.project.id,
      runId: run.id, deviceId: f.request.deviceId, state: 'succeeded', exitCode: 0 })).toThrow('Owner resolved');
    expect(() => reportTeamMemberRun(f.store, { credential: f.member.credential, projectId: f.project.id,
      runId: run.id, deviceId: f.request.deviceId, state: 'failed' })).toThrow('Owner resolved');
    expect(() => reportTeamMemberRun(f.store, { credential: f.member.credential, projectId: f.project.id,
      runId: run.id, deviceId: f.request.deviceId, state: 'running' })).toThrow('Owner resolved');
    expect(setTeamCardPriority(f.store, { credential: f.owner.credential, projectId: f.project.id,
      cardId: f.card.id, priority: 'high', expectedRevision: 0, mutationId: randomUUID() }).priority).toBe('high');
  } finally { f.store.close(); }
});

it('exposes an authenticated member-run protocol without leaking the task brief to other viewers', async () => {
  const f = fixture();
  const coordinator = new TeamCoordinatorHttp(f.store);
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    const base = await coordinator.start();
    const request = (url: string, credential: string, payload?: object) => fetch(`${base}${url}`, {
      method: payload ? 'POST' : 'GET', headers: { Authorization: `Bearer ${credential}`,
        ...(payload ? { 'Content-Type': 'application/json' } : {}) },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
    const cardPath = `/v1/projects/${f.project.id}/cards/${f.card.id}/member-runs`;
    const status = await request(cardPath, f.owner.credential);
    expect(status.status).toBe(200);
    expect(await status.json()).toEqual({ run: null });
    const reservation = await request(cardPath, f.member.credential, {
      deviceId: f.request.deviceId, expectedRevision: 0, mutationId: f.request.mutationId,
    });
    expect(reservation.status).toBe(201);
    const reserved = await reservation.json() as { run: { id: string; cardBrief: string } };
    expect(reserved.run.cardBrief).toBe('Use sample data.');
    const boardPath = `/v1/projects/${f.project.id}/board`;
    const activeBoard = await request(boardPath, f.owner.credential);
    expect(activeBoard.status).toBe(200);
    expect((await activeBoard.json() as { cards: Array<{ id: string; memberRun: unknown }> }).cards
      .find((item) => item.id === f.card.id)?.memberRun).toMatchObject({
        runId: reserved.run.id, actorId: f.member.member.id, actorName: 'Member', state: 'reserved',
        updatedAt: expect.any(String),
      });
    expect((await request(boardPath, 'invalid')).status).toBe(401);
    const visible = await request(cardPath, f.owner.credential);
    expect(JSON.stringify(await visible.json())).not.toContain('Use sample data.');
    expect((await request(cardPath, f.member.credential, {
      deviceId: randomUUID(), expectedRevision: 0, mutationId: randomUUID(),
    })).status).toBe(423);
    const actionPath = `/v1/projects/${f.project.id}/member-runs/${reserved.run.id}`;
    expect((await request(`${actionPath}/claim`, f.owner.credential, { deviceId: f.request.deviceId })).status).toBe(400);
    const claimed = await request(`${actionPath}/claim`, f.member.credential, { deviceId: f.request.deviceId });
    expect(claimed.status).toBe(200);
    expect((await claimed.json() as { claimed: boolean }).claimed).toBe(true);
    expect((await request(boardPath, f.owner.credential).then((response) => response.json()) as
      { cards: Array<{ id: string; memberRun: { state: string } | null }> }).cards
      .find((item) => item.id === f.card.id)?.memberRun?.state).toBe('dispatching');
    for (const invalid of [
      { state: 'running', changedPaths: ['src/claimed.ts'] },
      { state: 'succeeded' },
      { state: 'succeeded', exitCode: 1 },
      { state: 'succeeded', exitCode: 0, changedPaths: ['.env.local'] },
      { state: 'succeeded', exitCode: 0, changedPaths: ['config/private.key'] },
      { state: 'succeeded', exitCode: 0, changedPaths: ['src\\view.ts'] },
      { state: 'succeeded', exitCode: 0, changedPaths: ['src/line\nbreak.ts'] },
      { state: 'succeeded', exitCode: 0, changedPaths: ['src/view.ts', 'src/view.ts'] },
    ]) {
      expect((await request(`${actionPath}/report`, f.member.credential,
        { deviceId: f.request.deviceId, ...invalid })).status).toBe(400);
    }
    expect((await request(cardPath, f.owner.credential).then((response) => response.json()) as
      { run: { state: string } }).run.state).toBe('dispatching');
    const running = await request(`${actionPath}/report`, f.member.credential,
      { deviceId: f.request.deviceId, state: 'running' });
    expect(running.status).toBe(200);
    expect((await request(boardPath, f.owner.credential).then((response) => response.json()) as
      { cards: Array<{ id: string; memberRun: { state: string } | null }> }).cards
      .find((item) => item.id === f.card.id)?.memberRun?.state).toBe('running');
    const completed = await request(`${actionPath}/report`, f.member.credential,
      { deviceId: f.request.deviceId, state: 'succeeded', exitCode: 0, changedPaths: ['src/view.ts'] });
    expect(completed.status).toBe(200);
    expect((await request(boardPath, f.owner.credential).then((response) => response.json()) as
      { cards: Array<{ id: string; memberRun: unknown }> }).cards.find((item) => item.id === f.card.id)?.memberRun)
      .toBeNull();
    expect((await completed.json() as { run: { state: string; changedPaths: string[] } }).run)
      .toMatchObject({ state: 'succeeded', changedPaths: ['src/view.ts'] });
    expect((await request(`${actionPath}/report`, f.member.credential,
      { deviceId: f.request.deviceId, state: 'succeeded', exitCode: 0,
        changedPaths: ['src/view.ts'] })).status).toBe(200);
    expect((await request(`${actionPath}/report`, f.member.credential,
      { deviceId: f.request.deviceId, state: 'succeeded', exitCode: 0,
        changedPaths: ['src/other.ts'] })).status).toBe(400);
  } finally { await coordinator.close(); f.store.close(); }
});

it('keeps a claimed slot occupied across an offline stop request and restart until a real terminal report', () => {
  const f = fixture();
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    const run = reserveTeamMemberRun(f.store, f.request).run;
    const worker = { credential: f.member.credential, projectId: f.project.id,
      runId: run.id, deviceId: f.request.deviceId };
    expect(claimTeamMemberRun(f.store, worker).claimed).toBe(true);
    const mutationId = randomUUID();
    const stop = requestTeamMemberRunStop(f.store, { credential: f.owner.credential,
      projectId: f.project.id, runId: run.id, mutationId });
    expect(stop).toMatchObject({ repeated: false, run: { id: run.id, state: 'dispatching' } });
    expect(stop.run.stopRequestedAt).toBeTruthy();
    expect(requestTeamMemberRunStop(f.store, { credential: f.owner.credential,
      projectId: f.project.id, runId: run.id, mutationId })).toMatchObject({ repeated: true,
      run: { stopRequestedAt: stop.run.stopRequestedAt } });
    expect(() => reserveTeamMemberRun(f.store, { ...f.request, mutationId: randomUUID() })).toThrow('reserved');
    f.store.close();
    const reopened = new StudioStore(join(f.root, 'studio.sqlite'));
    try {
      expect(reportTeamMemberRun(reopened, { ...worker, state: 'running' }).stopRequestedAt)
        .toBe(stop.run.stopRequestedAt);
      expect(() => reportTeamMemberRun(reopened, { ...worker, state: 'succeeded', exitCode: 0 }))
        .toThrow('cannot report success');
      expect(reportTeamMemberRun(reopened, { ...worker, state: 'failed' }).state).toBe('failed');
      expect(() => requestTeamMemberRunStop(reopened, { credential: f.owner.credential,
        projectId: f.project.id, runId: run.id, mutationId: randomUUID() })).toThrow('claimed member run');
    } finally { reopened.close(); }
  } finally { try { f.store.close(); } catch { /* Closed before reopening. */ } }
});

it('allows only an active owner or project admin with manage_task to request a stop', () => {
  const f = fixture();
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    const run = reserveTeamMemberRun(f.store, f.request).run;
    const worker = { credential: f.member.credential, projectId: f.project.id,
      runId: run.id, deviceId: f.request.deviceId };
    claimTeamMemberRun(f.store, worker);
    const request = { projectId: f.project.id, runId: run.id, mutationId: randomUUID() };
    expect(() => requestTeamMemberRunStop(f.store, { ...request, credential: f.member.credential }))
      .toThrow('not permitted');
    expect(() => requestTeamMemberRunStop(f.store, { ...request, credential: f.owner.credential,
      projectId: randomUUID() })).toThrow('not permitted');
    const admin = acceptTeamMemberInvite(f.store.db,
      createTeamMemberInvite(f.store.db, f.owner.credential, f.owner.workspaceId, 'admin').secret, 'Admin');
    expect(requestTeamMemberRunStop(f.store, { ...request, credential: admin.credential }).run.id).toBe(run.id);
    expect(() => requestTeamMemberRunStop(f.store, { ...request, credential: f.owner.credential }))
      .toThrow('Mutation ID');
    revokeTeamMember(f.store.db, f.owner.credential, admin.member.id);
    expect(() => requestTeamMemberRunStop(f.store, { ...request, credential: admin.credential }))
      .toThrow('unavailable');
  } finally { f.store.close(); }
});

it('delivers a stop request through the authenticated coordinator without exposing the private card prompt', async () => {
  const f = fixture();
  const coordinator = new TeamCoordinatorHttp(f.store);
  try {
    setTeamCapabilityGrant(f.store.db, f.owner.credential, f.project.id, f.member.member.id, 'start_agent', true);
    f.store.updateCard({ id: f.card.id, planningArea: 'Onboarding',
      nextStep: 'Check the setup path in the running app', plannedDueDate: '2026-12-09' });
    const revision = (f.store.db.prepare('SELECT content_revision AS revision FROM cards WHERE id = ?')
      .get(f.card.id) as { revision: number }).revision;
    const run = reserveTeamMemberRun(f.store, { ...f.request, expectedRevision: revision }).run;
    claimTeamMemberRun(f.store, { credential: f.member.credential, projectId: f.project.id,
      runId: run.id, deviceId: f.request.deviceId });
    const base = await coordinator.start();
    const url = `${base}/v1/projects/${f.project.id}/member-runs/${run.id}/stop-request`;
    const post = (credential: string, mutationId: string) => fetch(url, { method: 'POST',
      headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mutationId }) });
    const mutationId = randomUUID();
    expect((await post(f.member.credential, mutationId)).status).toBe(403);
    const first = await post(f.owner.credential, mutationId);
    expect(first.status).toBe(201);
    const body = await first.json() as { run: { stopRequestedAt: string }; repeated: boolean };
    expect(body.repeated).toBe(false);
    expect(body.run.stopRequestedAt).toBeTruthy();
    expect(JSON.stringify(body)).not.toContain('Use sample data.');
    expect(body.run).not.toHaveProperty('cardPlanningContext');
    expect(JSON.stringify(body)).not.toContain('Check the setup path in the running app');
    const repeated = await post(f.owner.credential, mutationId);
    expect(repeated.status).toBe(200);
    const repeatedBody = await repeated.json() as { run: unknown; repeated: boolean };
    expect(repeatedBody.repeated).toBe(true);
    expect(repeatedBody.run).not.toHaveProperty('cardPlanningContext');
    const board = await fetch(`${base}/v1/projects/${f.project.id}/board`,
      { headers: { Authorization: `Bearer ${f.member.credential}` } });
    expect((await board.json() as { cards: Array<{ memberRun: { stopRequestedAt: string } | null }> })
      .cards.find((card) => card.memberRun)?.memberRun?.stopRequestedAt).toBe(body.run.stopRequestedAt);
  } finally { await coordinator.close(); f.store.close(); }
});

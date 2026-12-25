import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { checkedBoard } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, claimTeamMemberRun, createTeamMemberInvite, createTeamWorkspace, reportTeamMemberRun,
  requestTeamMemberRunStop, reserveTeamMemberRun, setTeamCapabilityGrant } from '../../src/main/team-workspace';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-ended-runs-'));
  for (const args of [['init', '-q'], ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '--allow-empty', '-qm', 'base']])
    expect(spawnSync('git', args, { cwd: root, windowsHide: true }).status).toBe(0);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic project', path: root });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Mara' });
  const member = acceptTeamMemberInvite(store.db, createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'developer').secret, 'Nino');
  setTeamCapabilityGrant(store.db, owner.credential, project.id, member.member.id, 'start_agent', true);
  const coordinator = new TeamCoordinatorHttp(store);
  onTestFinished(async () => { await coordinator.close(); store.close(); removeFolder(root); });
  const start = (title: string) => {
    const card = store.createCard({ projectId: project.id, columnId, title, description: 'Use sample data.' });
    const scope = { credential: member.credential, projectId: project.id, deviceId: randomUUID() };
    const { run } = reserveTeamMemberRun(store, { ...scope, cardId: card.id, expectedRevision: 0, mutationId: randomUUID() });
    const target = { ...scope, runId: run.id };
    claimTeamMemberRun(store, target);
    reportTeamMemberRun(store, { ...target, state: 'running' });
    return { cardId: card.id, runId: run.id, end: (state: 'succeeded' | 'failed', more: { stopped?: boolean } = {}) =>
      reportTeamMemberRun(store, { ...target, state, exitCode: state === 'failed' ? 1 : 0, changedPaths: [], ...more }) };
  };
  const base = coordinator.start();
  const board = async () => checkedBoard(await (await fetch(`${await base}/v1/projects/${project.id}/board`, { headers: { Authorization: `Bearer ${owner.credential}` } })).json());
  return { store, project, owner, member, start, board };
}

it('tells for every card how its last run ended, not only for the latest runs of the project', async () => {
  const f = fixture();
  const cards = Array.from({ length: 7 }, (_, index) => { const card = f.start('Card ' + index); card.end(index ? 'succeeded' : 'failed'); return card; });
  const running = f.start('Goes on');
  const { cards: shown, recentMemberRuns } = await f.board();
  expect(recentMemberRuns).toHaveLength(5);
  const last = new Map(shown.map(card => [card.id, card.lastMemberRun]));
  for (const [index, card] of cards.entries()) expect(last.get(card.cardId)).toMatchObject({ runId: card.runId, actorId: f.member.member.id, actorName: 'Nino', state: index ? 'succeeded' : 'failed' });
  expect(last.get(running.cardId)).toBeUndefined();
});

it('keeps the request to stop with the ended run, so nobody reads it as a failure', async () => {
  const f = fixture();
  const card = f.start('Too long');
  requestTeamMemberRunStop(f.store, { credential: f.owner.credential, projectId: f.project.id, runId: card.runId, mutationId: randomUUID() });
  card.end('failed');
  const { cards, recentMemberRuns } = await f.board();
  expect(cards[0]!.lastMemberRun).toMatchObject({ state: 'failed', stopRequestedAt: expect.any(String) });
  expect(recentMemberRuns[0]).toMatchObject({ runId: card.runId, stopRequestedAt: expect.any(String) });
});

it('believes a member who stopped the own agent, but never for a run that ended well', async () => {
  const f = fixture();
  const stopped = f.start('Own stop'), done = f.start('Done');
  stopped.end('failed', { stopped: true });
  done.end('succeeded', { stopped: true });
  const last = new Map((await f.board()).cards.map(card => [card.id, card.lastMemberRun]));
  expect(last.get(stopped.cardId)?.stopRequestedAt).toEqual(expect.any(String));
  expect(last.get(done.cardId)?.stopRequestedAt).toBeUndefined();
  // Repeating the same report changes nothing.
  const events = () => f.store.db.prepare('SELECT kind, actor_id FROM team_member_run_events WHERE run_id = ? ORDER BY sequence').all(stopped.runId);
  const before = events();
  expect(before.slice(-2)).toEqual([{ kind: 'stop_requested', actor_id: f.member.member.id }, { kind: 'failed', actor_id: f.member.member.id }]);
  stopped.end('failed', { stopped: true });
  expect(events()).toEqual(before);
});

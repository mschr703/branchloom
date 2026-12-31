import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { beginModelCall } from '../../src/main/model-calls';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, listTeamMemberRunEvents, reserveTeamMemberRun,
  setTeamCapabilityGrant } from '../../src/main/team-workspace';

it('counts a manager call for the team on the device that ran it and tells nobody else', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-hosted-calls-'));
  spawnSync('git', ['init', '-q'], { cwd: root, windowsHide: true });
  spawnSync('git', ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', 'commit', '--allow-empty', '-qm', 'base'],
    { cwd: root, windowsHide: true });
  mkdirSync(join(root, 'second'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic project', path: root });
  const other = store.createProject({ name: 'Second project', path: join(root, 'second') });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Sample task', description: '' });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const member = acceptTeamMemberInvite(store.db, createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'developer').secret, 'Colleague');
  const agent = store.saveAgent({ name: 'Synthetic Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  saveTeamManagerSettings(store, { credential: owner.credential, expectedRevision: 0, agentId: agent.id, model: null, effort: 'medium', initiative: 'attentive' });
  setTeamCapabilityGrant(store.db, owner.credential, project.id, member.member.id, 'start_agent', true);
  reserveTeamMemberRun(store, { credential: member.credential, projectId: project.id, cardId: card.id, expectedRevision: 0,
    deviceId: randomUUID(), mutationId: randomUUID() });
  const { sequence } = listTeamMemberRunEvents(store.db, owner.credential, project.id).events[0]!;
  const coordinator = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, async invocation => {
    const call = beginModelCall();
    writeFileSync(invocation.outputPath, JSON.stringify({ summary: 'A member reserved a run.', citedSequences: [sequence] }));
    call.end(true, { inputTokens: 4321, cachedInputTokens: 0, outputTokens: 17 });
  });
  try {
    const base = await coordinator.start();
    const response = await fetch(`${base}/v1/projects/${project.id}/manager/brief`, { method: 'POST', body: '{}',
      headers: { Authorization: `Bearer ${owner.credential}`, 'Content-Type': 'application/json' } });
    const answer = await response.text();
    expect(response.status, answer).toBe(200);
    // A random id can contain these digits.
    expect(answer.replace(/[0-9a-f-]{36}/g, '')).not.toMatch(/4321|inputTokens|durationMs/);
    const since = new Date(Date.now() - 60_000).toISOString();
    expect(store.usageSessions({ projectId: project.id, since }).calls).toMatchObject([{ purpose: 'manager', completed: true, tokens: { inputTokens: 4321 } }]);
    expect(store.usageSessions({ projectId: other.id, since }).calls).toEqual([]);
  } finally { await coordinator.close(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); }
});

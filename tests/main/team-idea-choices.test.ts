import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { heldIdeas, knownChoices, pendingTransfer, rememberHeld, rememberTransfer } from '../../src/main/project-planning-held';
import { projectPlanningData, PLANNING_CHANGED } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { sharedIdeas, sharedTransfer } from '../../src/main/team-idea-choices';
import { readTeamTransfer, undoTeamTransfer } from '../../src/main/team-idea-transfer';
import { teamIdeaList, teamTrelloIdeas } from '../../src/main/team-trello-ideas';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import type { PlanningChange, PlanningChoice, PlanningScope } from '../../src/shared/project-planning';
import type { TeamTrelloScope } from '../../src/shared/team-trello';

/** The team server and the person's own device keep separate databases. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-choices-'));
  const host = new StudioStore(join(root, 'host.sqlite')), device = new StudioStore(join(root, 'device.sqlite'));
  onTestFinished(() => { host.close(); device.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = host.createProject({ path: root, name: 'Synthetic' }).id, columnId = host.snapshot(projectId).columns[0]!.id;
  const { credential, workspaceId, owner } = createTeamWorkspace(host.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
  teamTrelloIdeas(host, projectId, { action: 'collect', confirmed: true, items: ['A', 'B', 'C', 'D'].map((title, index) =>
    ({ title, sourceId: String(index).repeat(24), description: '', listName: null })) }, credential);
  const ids = teamIdeaList(host, projectId, credential).ideas.map(idea => idea.id) as [string, string, string, string];
  const planning = (change: PlanningChange = { action: 'read', source: 'ideas' }) => projectPlanningData(host, projectId, change, credential);
  const remote = {
    teamIdeas: vi.fn(async (_: TeamTrelloScope) => teamIdeaList(host, projectId, credential)),
    teamTransfer: vi.fn(async (_: TeamTrelloScope) => readTeamTransfer(host, projectId, credential).transfer),
    undoTeamTransfer: vi.fn(async (_: TeamTrelloScope, stamp: string) => undoTeamTransfer(host, projectId, { action: 'undo', stamp, confirmed: true }, credential).returned),
    projectPlanning: vi.fn(async (_: TeamTrelloScope, change: PlanningChange) => planning(change)),
  };
  const team = { projectId, workspaceId, expectedMemberId: owner.id };
  const scope: PlanningScope = { projectId, source: 'ideas', team: { workspaceId, expectedMemberId: owner.id } };
  const remember = (rows: PlanningChoice[], target = scope) => rememberHeld(device, target, planning(), rows);
  const transfer = () => planning({ action: 'apply', source: 'ideas', confirmed: true, reorder: true, digest: planning().digest, columnId, edits: [
    { id: ids[0], priority: 'high', area: 'World', after: [] }, { id: ids[1], priority: 'none', after: [], reference: true }, { id: ids[2], priority: 'none', after: [] }] });
  const undo = async () => sharedTransfer(device, remote, { ...team, action: 'undo', confirmed: true, stamp: (await remote.teamTransfer(team))!.stamp });
  return { host, device, ids, remote, team, scope, planning, remember, transfer, undo };
}

it('adds what this person has already decided, only on this device and only to open ideas', async () => {
  const f = fixture(), [a, b, c] = f.ids;
  expect(await sharedIdeas(f.device, f.remote, f.team)).toEqual(await f.remote.teamIdeas(f.team));
  f.remember([{ id: a, kind: 'task', timing: 'now', priority: 'high', area: 'World' }, { id: b, kind: 'unclear', timing: 'later', priority: 'none' }, { id: c, kind: 'concept', timing: 'later', priority: 'none' }]);
  const reviews = async (scope = f.team) => (await sharedIdeas(f.device, f.remote, scope))!.ideas.map(idea => idea.review);
  expect(await reviews()).toEqual([{ kind: 'task', area: 'World', priority: 'high' }, { kind: 'unclear' }, { kind: 'concept' }, undefined]);
  // Another account on the same device has its own view, and the team server is only asked for the list.
  expect(await reviews({ ...f.team, expectedMemberId: f.team.workspaceId })).toEqual([undefined, undefined, undefined, undefined]);
  expect(f.remote.teamIdeas.mock.calls.every(([input]) => Object.keys(input).sort().join() === 'expectedMemberId,projectId,workspaceId')).toBe(true);
  f.transfer();
  expect(await reviews()).toEqual([undefined, undefined, undefined, undefined]);
  f.remote.teamIdeas.mockResolvedValueOnce(undefined as never);
  expect(await sharedIdeas(f.device, f.remote, f.team)).toBeUndefined();
});

it('knows the confirmed choices again after an undo and keeps those of the other ideas', async () => {
  const f = fixture(), [a, b, c, d] = f.ids;
  f.transfer();
  f.remember([{ id: d, kind: 'concept', timing: 'later', priority: 'none' }]);
  expect(await sharedTransfer(f.device, f.remote, { ...f.team, action: 'read' })).toMatchObject({ back: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] });
  expect(await f.undo()).toBeNull();
  expect(new Map(knownChoices(f.device, f.scope).map(row => [row.id, row]))).toEqual(new Map<string, PlanningChoice>([
    [a, { id: a, kind: 'task', timing: 'now', priority: 'high', area: 'World' }], [b, { id: b, kind: 'reference', timing: 'now', priority: 'none' }],
    [d, { id: d, kind: 'concept', timing: 'later', priority: 'none' }]]));
  // An idea without any choice gets no invented one, and the next planning starts from a known collection.
  expect(knownChoices(f.device, f.scope).some(row => row.id === c)).toBe(false);
  expect(heldIdeas(f.device, f.scope, f.planning())!.changed).toBe(false);
});

it('reports the undo as done even when the choices cannot be restored', async () => {
  const f = fixture();
  f.transfer();
  f.remote.projectPlanning.mockResolvedValueOnce(f.planning()).mockRejectedValueOnce(Error('offline'));
  expect(await f.undo()).toBeNull();
  expect(f.planning().cards).toHaveLength(4);
  expect(knownChoices(f.device, f.scope)).toEqual([]);
});

it('passes a refusal on, needs the confirmation and leaves an unanswered transfer to the planning dialog', async () => {
  const f = fixture();
  f.transfer();
  await expect(sharedTransfer(f.device, f.remote, { ...f.team, action: 'undo', stamp: '0'.repeat(64) } as never)).rejects.toThrow();
  expect(f.remote.undoTeamTransfer).not.toHaveBeenCalled();
  await expect(sharedTransfer(f.device, f.remote, { ...f.team, action: 'undo', stamp: '0'.repeat(64), confirmed: true })).rejects.toThrow(PLANNING_CHANGED);
  expect(f.planning().cards).toHaveLength(1);
  rememberTransfer(f.device, f.scope, { digest: 'earlier', completed: 0, ids: [f.ids[0]] });
  await f.undo();
  expect(pendingTransfer(f.device, f.scope)).toMatchObject({ digest: 'earlier' });
  expect(knownChoices(f.device, f.scope)).toEqual([]);
});

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { saveIdea } from '../../src/main/ideas';
import type { PlannerRunner } from '../../src/main/project-planning-model';
import { ProjectPlanningService } from '../../src/main/project-planning-service';
import { PLANNING_CHANGED, projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { teamTrelloIdeas } from '../../src/main/team-trello-ideas';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import type { PlanningChoice, PlanningScope, ProjectPlanningState } from '../../src/shared/project-planning';
import { TEAM_ORDER_INVALID } from '../../src/shared/team-run-order';

const titles = ['Münze einwerfen', 'Limo ausgeben', 'Brunnen bauen', 'Weitere Getränke anbieten'];
const model = (second = 'Umgebung'): PlannerRunner => async (_agent, _signal, _schema, prompt, parse) => {
  const rows = JSON.parse(prompt.split('\n').at(-1)!).items as { n: number; title: string }[];
  const n = (...picked: number[]) => rows.filter(row => picked.some(i => titles[i] === row.title)).map(row => row.n);
  const group = { reason: 'Zuerst kaufen können', priority: 'high', role: 'code', reviewer: 'none' };
  return parse({ groups: [{ ...group, name: 'Wirtschaft', items: n(0, 1, 3) }, { ...group, name: second, items: n(2) }],
    triage: { task: rows.map(row => row.n), concept: [], reference: [], mixed: [], unclear: [], now: n(0, 1) },
    links: [], duplicates: [] });
};

async function propose(service: ProjectPlanningService, store: StudioStore, scope: PlanningScope) {
  const before = await service.handle({ ...scope, action: 'read' });
  const agentId = store.saveAgent({ kind: 'codex', name: 'Planung', enabled: true, command: 'codex', args: [], model: null }).id;
  let plan = await service.handle({ ...scope, action: 'start', agentId, goal: '', digest: before.digest,
    ideaIds: before.cards.map(card => card.id), confirmed: true });
  while (plan.status === 'running') {
    await new Promise(resolve => setTimeout(resolve, 10));
    plan = await service.handle({ ...scope, action: 'status', jobId: plan.jobId! });
  }
  expect(plan.status).toBe('ready');
  return plan;
}
const pick = (plan: ProjectPlanningState, i: number) =>
  plan.suggestions.find(row => row.id === plan.cards.find(card => card.title === titles[i])!.id)!;
const choices = (plan: ProjectPlanningState): PlanningChoice[] => plan.suggestions.map(({ id, kind, timing, priority, area }) =>
  ({ id, kind: kind!, timing: timing!, priority, ...(area && { area }) }));
const edit = ({ id, priority, area }: { id: string; priority: 'high'; area?: string }) => ({ id, priority, after: [], ...(area && { area }) });

function local() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-areas-'));
  const file = join(root, 'local.sqlite');
  let store = new StudioStore(file);
  let service = new ProjectPlanningService(store, {} as never, undefined, model());
  const stop = () => { service.dispose(); store.close(); };
  onTestFinished(() => { stop(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = store.createProject({ name: 'Automatenstadt', path: root }).id;
  for (const title of titles) saveIdea(store, { projectId, title, body: 'Text zu ' + title, turns: [], category: 'idea' });
  return { projectId, scope: { projectId, source: 'ideas' as const }, now: () => ({ store, service }),
    restart() { stop(); store = new StudioStore(file); service = new ProjectPlanningService(store, {} as never, undefined, model()); } };
}

it('keeps confirmed topics as the area of new cards and remembers them for ideas that stay behind', async () => {
  const { projectId, scope, now, restart } = local();
  const plan = await propose(now().service, now().store, scope);
  expect(plan.areas).toBe(true);
  expect(pick(plan, 0).area).toBe('Wirtschaft');
  expect(pick(plan, 2).area).toBe('Umgebung');
  const columnId = plan.ideaColumns![0]!.id;
  const first = { ...pick(plan, 0), priority: 'high' as const };
  const corrected = { ...pick(plan, 2), priority: 'high' as const, area: 'Welt' };
  const rows = choices(plan).map(row => row.id === corrected.id ? { ...row, area: 'Welt' } : row);
  const base = { ...scope, action: 'apply', jobId: plan.jobId!, digest: plan.digest, columnId, reorder: true, confirmed: true } as const;
  // The confirmed card and the remembered choice must name the same area.
  await expect(now().service.handle({ ...base, edits: [edit(corrected)], choices: choices(plan) })).rejects.toThrow();
  await expect(now().service.handle({ ...base, edits: [edit({ ...first, area: 'x'.repeat(81) })] })).rejects.toThrow();
  expect(now().store.snapshot(projectId).cards).toEqual([]);
  const result = await now().service.handle({ ...base, edits: [edit(first), edit(corrected)], choices: rows });
  expect(result).toMatchObject({ status: 'applied', created: 2 });
  // The same answer already shows what stays behind, so the list can continue without another request.
  expect(result.held).toEqual({ changed: false, rows: rows.filter(row => ![first.id, corrected.id].includes(row.id)) });

  restart();
  expect(now().store.snapshot(projectId).cards.map(card => [card.title, card.planningArea, card.description])).toEqual([
    [titles[0], 'Wirtschaft', 'Text zu ' + titles[0]], [titles[2], 'Welt', 'Text zu ' + titles[2]]]);
  // A later board change asks for a new decision about the type. The topic of the unchanged idea stays.
  now().store.createCard({ projectId, columnId, title: 'Andere Arbeit' });
  const later = await now().service.handle({ ...scope, action: 'read' });
  const drinks = later.cards.find(card => card.title === titles[3])!;
  expect(later.held).toMatchObject({ changed: true });
  expect(later.held!.rows.find(row => row.id === drinks.id)!.area).toBe('Wirtschaft');
  await now().service.handle({ ...scope, action: 'transfer', digest: later.digest, columnId, ideaIds: [drinks.id],
    confirmed: true, reviewed: [drinks.id] });
  expect(now().store.snapshot(projectId).cards.find(card => card.title === titles[3])!.planningArea).toBe('Wirtschaft');
}, 20_000);

it('accepts an area only as one short line, for new and existing cards', () => {
  const { projectId, now } = local();
  const { store } = now();
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const read = () => projectPlanningData(store, projectId, { action: 'read', source: 'ideas' });
  const { digest, cards } = read();
  const apply = (area: unknown) => () => projectPlanningData(store, projectId, { action: 'apply', source: 'ideas', digest, columnId,
    reorder: true, confirmed: true, edits: [{ id: cards[0]!.id, priority: 'none', after: [], area: area as string }] });
  for (const area of ['', ' ', ' Welt', 'Welt\nWirtschaft', 'x'.repeat(81), 7, null, undefined]) expect(apply(area)).toThrow(TEAM_ORDER_INVALID);
  const existing = store.createCard({ projectId, columnId, title: 'Vorhanden' });
  const board = projectPlanningData(store, projectId, { action: 'read' });
  const change = (area: unknown) => () => projectPlanningData(store, projectId, { action: 'apply', digest: board.digest, reorder: false, confirmed: true,
    edits: [{ id: existing.id, priority: 'high', after: [], area: area as string }] });
  for (const area of ['', ' Welt', 'Welt\nWirtschaft', 'x'.repeat(81), null, undefined]) expect(change(area)).toThrow(TEAM_ORDER_INVALID);
  expect(store.snapshot(projectId).cards).toMatchObject([{ title: 'Vorhanden', planningArea: null, priority: 'none' }]);
  change('Welt')();
  expect(store.snapshot(projectId).cards).toMatchObject([{ title: 'Vorhanden', planningArea: 'Welt', priority: 'high' }]);
});

async function team(options: { old?: boolean; second?: string } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-areas-'));
  const host = new StudioStore(join(root, 'host.sqlite')), device = new StudioStore(join(root, 'device.sqlite'));
  const server = new TeamCoordinatorHttp(host);
  const projectId = host.createProject({ name: 'Automatenstadt', path: root }).id;
  const { workspaceId, credential, owner } = createTeamWorkspace(host.db, { projectId, workspaceName: 'Team', ownerName: 'Owner' });
  teamTrelloIdeas(host, projectId, { action: 'collect', confirmed: true, items: titles.map((title, i) => ({ title,
    sourceId: (i + 100).toString(16).padStart(24, '0'), description: 'Text zu ' + title, listName: 'Ideen' })) }, credential);
  const coordinatorUrl = await server.start();
  const sent: string[] = [];
  const remote = new TeamRemoteClient({ get: async () => ({ coordinatorUrl, memberId: owner.id, credential }) } as never, {} as never,
    async (input, init) => {
      if (String(init?.body ?? '').includes('"action":"apply"')) sent.push(String(init!.body));
      const response = await fetch(input, init);
      if (!options.old || !String(input).endsWith('/v1/workspace')) return response;
      const { protocolCapabilities, ...before } = await response.json() as Record<string, unknown>;
      expect(protocolCapabilities).toMatchObject({ ideaAreas: 1 });
      return Response.json(before);
    });
  const service = new ProjectPlanningService(device, remote, undefined, model(options.second));
  onTestFinished(async () => {
    service.dispose();
    await server.close();
    host.close(); device.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const access = { projectId, workspaceId, expectedMemberId: owner.id };
  return { host, credential, device, service, remote, sent, access, projectId, saved: () => host.snapshot(projectId).cards,
    scope: { projectId, source: 'ideas' as const, team: { workspaceId, expectedMemberId: owner.id } } };
}

it('shares a confirmed area with the team and nothing else from the proposal', async () => {
  const { service, device, scope, saved, sent } = await team();
  const plan = await propose(service, device, scope);
  const chosen = { ...pick(plan, 1), priority: 'high' as const };
  await service.handle({ ...scope, action: 'apply', jobId: plan.jobId!, digest: plan.digest, columnId: plan.ideaColumns![0]!.id,
    reorder: true, confirmed: true, edits: [edit(chosen)], choices: choices(plan) });
  expect(saved()).toMatchObject([{ title: titles[1], planningArea: 'Wirtschaft', priority: 'high', description: 'Text zu ' + titles[1] }]);
  expect(sent).toHaveLength(1);
  expect(sent[0]).not.toContain('Zuerst kaufen');
  expect(sent[0]).not.toContain('Umgebung');
}, 20_000);

it('plans with an older coordinator without promising an area, and never sends one there', async () => {
  const { service, device, scope, saved, sent, remote, access } = await team({ old: true });
  const plan = await propose(service, device, scope);
  expect(plan.areas).toBeUndefined();
  expect(pick(plan, 1)).toMatchObject({ phase: 'Wirtschaft' });
  expect(pick(plan, 1).area).toBeUndefined();
  const columnId = plan.ideaColumns![0]!.id;
  await expect(remote.projectPlanning(access, { action: 'apply', source: 'ideas', digest: plan.digest, columnId, reorder: true,
    confirmed: true, edits: [{ id: pick(plan, 1).id, priority: 'none', after: [], area: 'Wirtschaft' }] })).rejects.toThrow(PLANNING_CHANGED);
  expect(sent).toEqual([]);
  await service.handle({ ...scope, action: 'apply', jobId: plan.jobId!, digest: plan.digest, columnId, reorder: true, confirmed: true,
    edits: [edit({ ...pick(plan, 1), priority: 'high' })], choices: choices(plan) });
  expect(saved()).toMatchObject([{ title: titles[1], planningArea: null }]);
}, 20_000);

it('neither proposes nor accepts an area with a private path for the team', async () => {
  const path = 'Ablage C:\\Kunden\\Nord';
  const { host, service, device, scope, saved, sent, remote, access, projectId, credential } = await team({ second: path });
  const plan = await propose(service, device, scope);
  expect(pick(plan, 2)).toMatchObject({ phase: path });
  expect(pick(plan, 2).area).toBeUndefined();
  const change = { action: 'apply' as const, source: 'ideas' as const, digest: plan.digest, columnId: plan.ideaColumns![0]!.id,
    reorder: true, confirmed: true as const, edits: [{ id: pick(plan, 2).id, priority: 'none' as const, after: [], area: path }] };
  await expect(remote.projectPlanning(access, change)).rejects.toThrow(TEAM_ORDER_INVALID);
  expect(sent).toEqual([]);
  // A changed app cannot bypass the check in its own client.
  expect(() => projectPlanningData(host, projectId, change, credential)).toThrow(TEAM_ORDER_INVALID);
  expect(saved()).toEqual([]);
}, 20_000);

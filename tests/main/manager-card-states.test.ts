import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { recordAgentQuestion } from '../../src/main/agent-questions';
import { changeCardWait, releaseCardWaits } from '../../src/main/card-waits';
import type { PrivateAnswer, runPrivateChat } from '../../src/main/cloud-private-chat';
import { DeviceManagerService } from '../../src/main/device-manager';
import { setPhaseRules } from '../../src/main/phase-rules';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { discussProject } from '../../src/main/project-chat';
import { setProjectRunPause } from '../../src/main/project-pause';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionSecret } from '../../src/main/team-connection-store';
import { requestTeamManagerReply } from '../../src/main/team-manager-replies';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import type { TeamRemoteClient } from '../../src/main/team-remote-client';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { deviceManagerErrors as errors } from '../../src/shared/device-manager';
import { TEAM_RUN_READY, TEAM_RUN_WAITING, type TeamRunDependency } from '../../src/shared/team-run-gate';

/** 24 December 2026 on this device, whatever its time zone is. */
const now = () => new Date(2026, 11, 24, 12);
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: now() }); });
afterEach(() => { vi.useRealTimers(); });

type Row = { id: string; title: string; waitsFor?: string[]; toRelease?: string[]; ready?: string[]; run?: string; needs?: string[]; result?: string };
const list = (prompt: string, name = 'Board') => {
  const value = JSON.parse(new RegExp(`^${name}[^\n]*?: ([[{].*)$`, 'mu').exec(prompt)![1]!) as Row[] | { cards: Row[] };
  return Array.isArray(value) ? value : value.cards;
};
/** What the prompt says about one card, with titles instead of numbers. */
function about(prompt: string, title: string, name?: string) {
  const rows = list(prompt, name), titleOf = (id: string) => rows.find(row => row.id === id)?.title ?? id;
  const { waitsFor, toRelease, ready, run, needs, result } = rows.find(row => row.title === title)!;
  return { ...(waitsFor && { waitsFor: waitsFor.map(titleOf) }), ...(toRelease && { toRelease: toRelease.map(titleOf) }), ...(ready && { ready: ready.map(titleOf) }), ...(run && { run }), ...(needs && { needs }), ...(result && { result }) };
}
const allPaused = 'A person paused all agent runs of this project.';
const nobodySaid = 'Nobody recorded that a card waits for another one.';

function localProject(share = false) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-manager-states-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const project = store.createProject({ name: 'Synthetic print shop', path: root });
  const owner = share ? createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Oskar' }) : undefined;
  const agent = store.saveAgent({ name: 'Nora', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: null });
  if (owner) saveTeamManagerSettings(store, { credential: owner.credential, agentId: agent.id, model: null, effort: null, initiative: 'attentive', expectedRevision: 0 });
  const { columns } = store.snapshot(project.id), column = (name: string) => columns.find(item => item.name === name)!.id;
  const card = (title: string, place = 'To Do') => store.createCard({ projectId: project.id, columnId: column(place), title }).id;
  const wait = (cardId: string, ...first: string[]) => { for (const prerequisiteCardId of first) changeCardWait(store, { cardId, prerequisiteCardId, waits: true }); };
  const finish = (id: string) => store.moveCard({ id, columnId: column('Done') });
  const release = (first: string, ...cardIds: string[]) => releaseCardWaits(store, { prerequisiteCardId: first, cardIds, released: true,
    revision: store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(first) as number });
  const start = (cardId: string) => store.createSession({ cardId, agentId: agent.id }).id;
  /** What the device of a member told the team. */
  const report = (cardId: string, state: 'running' | 'succeeded' | 'failed', at = now().toISOString()) => store.db.prepare(`INSERT INTO team_member_runs
    (id, workspace_id, project_id, card_id, actor_id, device_id, mutation_id, card_revision, base_commit, card_title, card_brief, state, created_at, expires_at, updated_at, exit_code)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 'Synthetic', '', ?, ?, ?, ?, ?)`).run(randomUUID(), owner!.workspaceId, project.id, cardId, owner!.owner.id, randomUUID(), randomUUID(), 'a'.repeat(40), state, at, at, at,
    state === 'running' ? null : Number(state === 'failed'));
  async function ask(text: string, cite = ['board'], answer = 'Gern.') {
    let prompt = '';
    const reply = await discussProject(store, { projectId: project.id, language: 'de', turns: [{ role: 'user', text }] }, async call => {
      prompt = call.stdin!;
      writeFileSync(call.outputPath, JSON.stringify({ answer, basis: 'project', citedSourceIds: cite, organizeGoal: '', suggestionKind: 'none', suggestionTitle: '', suggestionBody: '', suggestionSteps: [] }));
    });
    return { prompt, reply };
  }
  async function askTeam(question: string, cited = ['board'], meanwhile?: (attempt: number) => void) {
    const prompts: string[] = [], source = postTeamProjectMessage(store, { credential: owner!.credential, projectId: project.id, mutationId: randomUUID(), body: question }).message.id;
    await requestTeamManagerReply(store, { credential: owner!.credential, projectId: project.id, sourceMessageId: source, question, mutationId: randomUUID() }, async call => {
      prompts.push(call.stdin!);
      meanwhile?.(prompts.length);
      writeFileSync(call.outputPath, JSON.stringify({ answer: 'Gern.', citedMessageIds: [source], citedCardIds: cited }));
    });
    return { prompt: prompts.at(-1)!, prompts };
  }
  return { store, project, owner, agent, column, card, wait, finish, release, start, report, ask, askTeam };
}

describe('the conversation about an own project', () => {
  it('knows what a card still waits for, what only lacks a release and what is settled', async () => {
    const f = localProject(), print = f.card('Rechnung drucken'), layout = f.card('Rechnungsvorlage', 'Executing'), driver = f.card('Druckertreiber'), logo = f.card('Firmenlogo');
    f.wait(print, layout, driver, logo);
    for (const id of [driver, logo]) f.finish(id);
    f.release(logo, print);
    const { prompt } = await f.ask('Wann können wir die Rechnung drucken?');
    expect(about(prompt, 'Rechnung drucken')).toEqual({ waitsFor: ['Rechnungsvorlage'], toRelease: ['Druckertreiber'], ready: ['Firmenlogo'] });
    expect(about(prompt, 'Rechnungsvorlage')).toEqual({});
    expect(prompt).toContain('waitsFor names the cards');
    expect(prompt).toContain('never derive an order from titles, columns or priorities');
    expect(prompt).not.toContain(nobodySaid);
  });

  it('says that nothing is recorded instead of leaving room for a guess', async () => {
    const f = localProject();
    f.card('Rechnung drucken');
    f.card('Rechnungsvorlage');
    const { prompt } = await f.ask('Wann können wir die Rechnung drucken?');
    expect(prompt).toContain(nobodySaid);
    expect(prompt).toContain('never derive an order from titles, columns or priorities');
    expect(prompt).not.toMatch(/waitsFor|toRelease|Queue:/);
  });

  it('counts a card that is not on the board without telling its title', async () => {
    const f = localProject(), print = f.card('Rechnung drucken'), old = f.card('Altes Faxgerät'), layout = f.card('Rechnungsvorlage');
    f.wait(print, old, layout);
    f.store.setCardArchived({ id: old, archived: true });
    const { prompt } = await f.ask('Worauf wartet die Rechnung?');
    expect(about(prompt, 'Rechnung drucken')).toEqual({ waitsFor: ['other', 'Rechnungsvorlage'] });
    expect(JSON.stringify(list(prompt))).not.toContain('Faxgerät');
    expect(prompt).toContain('“other” is a card outside this list');
  });

  it('leaves out what a finished card once waited for', async () => {
    const f = localProject(), print = f.card('Rechnung drucken'), layout = f.card('Rechnungsvorlage');
    f.wait(print, layout);
    f.store.setCardCompleted({ id: print, completed: true });
    expect(about((await f.ask('Was ist fertig?')).prompt, 'Rechnung drucken')).toEqual({});
  });

  it('knows how the last run of a card ended, until the card is finished or runs again', async () => {
    const f = localProject(), failed = f.card('Kasse'), stopped = f.card('Bon'), done = f.card('Quittung'), again = f.card('Scanner'), fine = f.card('Tresor'), app = f.card('Waage');
    f.store.finishSession(f.start(failed), 'exited', 1);
    f.store.finishSession(f.start(stopped), 'stopped', null);
    f.store.finishSession(f.start(done), 'failed', 1);
    f.finish(done);
    f.store.finishSession(f.start(again), 'failed', 1);
    vi.setSystemTime(now().getTime() + 60_000);
    f.start(again);
    f.store.finishSession(f.start(fine), 'exited', 0);
    f.store.db.prepare("UPDATE sessions SET state='failed', interrupted_at=? WHERE id=?").run(now().toISOString(), f.start(app));
    const { prompt } = await f.ask('Wo hängt es gerade?');
    expect(['Kasse', 'Bon', 'Quittung', 'Scanner', 'Tresor', 'Waage'].map(title => about(prompt, title).run)).toEqual(
      ['failed', 'stopped', undefined, 'running', undefined, 'interrupted when the app was closed']);
    expect(prompt).toContain('run is the state of the latest agent run');
    expect(prompt).toContain('When asked what is stuck');
  });

  it('knows which card waits for a person', async () => {
    const f = localProject(), begin = f.column('Planning');
    f.store.updateColumn({ id: begin, agentId: f.agent.id });
    setPhaseRules(f.store, { projectId: f.project.id, columnId: begin, rules: { start: 'ask', access: 'profile', next: 'stay', nextColumnId: null },
      expected: { start: 'none', access: 'profile', next: 'project', nextColumnId: null } });
    vi.setSystemTime(now().getTime() + 60_000);
    const offered = f.card('Kasse'), asks = f.card('Bon');
    f.store.moveCard({ id: offered, columnId: begin });
    recordAgentQuestion(f.store, { sessionId: reserveCardSession(f.store, { cardId: asks, agentId: f.agent.id }).id, requestId: randomUUID(), question: 'Wie breit ist der Streifen der Vertraulichen Rolle?' });
    const { prompt } = await f.ask('Wo hängt es gerade?');
    expect(about(prompt, 'Kasse')).toEqual({ needs: ['approval of its start'] });
    expect(about(prompt, 'Bon')).toEqual({ run: 'running', needs: ['answer to a question'] });
    // The question itself belongs to the run and stays there.
    expect(prompt).not.toContain('Vertraulichen Rolle');
  });

  it('knows that the queue is paused and why', async () => {
    const f = localProject();
    f.card('Kasse');
    const queue = f.store.projectQueue(f.project.id);
    f.store.saveProjectQueue({ ...queue, state: 'paused', pauseReason: 'Vom Nutzer pausiert.' });
    expect((await f.ask('Wo hängt es gerade?')).prompt).toContain('The automatic queue of this project is paused and starts no further card. Its saved reason: "Vom Nutzer pausiert."');
    f.store.saveProjectQueue({ ...queue, state: 'running', pauseReason: null });
    expect((await f.ask('Wo hängt es gerade?')).prompt).not.toContain('automatic queue');
  });
});

it.each([['own', false], ['shared', true]] as const)('knows that a person paused every run of the %s project', async (_kind, shared) => {
  const f = localProject(shared), ask = async (question: string) => (shared ? await f.askTeam(question) : await f.ask(question)).prompt;
  f.card('Kasse');
  expect(await ask('Wo hängt es gerade?')).not.toContain(allPaused);
  setProjectRunPause(f.store, { projectId: f.project.id, paused: true });
  expect(await ask('Wo hängt es gerade?')).toContain(allPaused);
  expect(await ask('Was ist im Projekt noch offen?')).toContain(allPaused);
});

describe('the manager of a team that this device hosts', () => {
  it('gives everyone the order of the cards and the reports of the members, without a name', async () => {
    const f = localProject(true), print = f.card('Rechnung drucken'), layout = f.card('Rechnungsvorlage'), driver = f.card('Druckertreiber');
    f.wait(print, layout, driver);
    f.finish(driver);
    f.report(layout, 'failed');
    const { prompt } = await f.askTeam('Wann können wir die Rechnung drucken?');
    expect(about(prompt, 'Rechnung drucken')).toEqual({ waitsFor: ['Rechnungsvorlage'], toRelease: ['Druckertreiber'] });
    expect(about(prompt, 'Rechnungsvorlage')).toEqual({ run: 'failed' });
    expect(JSON.stringify(list(prompt))).not.toContain('Oskar');
  });

  it('does not take a run that somebody stopped for a failure', async () => {
    const f = localProject(true), layout = f.card('Rechnungsvorlage');
    f.report(layout, 'failed');
    f.store.db.prepare('UPDATE team_member_runs SET stop_requested_at=? WHERE card_id=?').run(now().toISOString(), layout);
    expect(about((await f.askTeam('Was hängt gerade?')).prompt, 'Rechnungsvorlage')).toEqual({ run: 'stopped' });
  });

  it('keeps a failed run of the owner out, because the shared board does not show it either', async () => {
    const f = localProject(true), print = f.card('Rechnung drucken');
    f.store.finishSession(f.start(print), 'failed', 1);
    expect(about((await f.askTeam('Wo hängt es gerade?')).prompt, 'Rechnung drucken')).toEqual({});
    f.start(print);
    expect(about((await f.askTeam('Wo hängt es gerade?')).prompt, 'Rechnung drucken')).toEqual({ run: 'running' });
  });

  it('gives an overview of the whole project the same order', async () => {
    const f = localProject(true), print = f.card('Rechnung drucken'), layout = f.card('Rechnungsvorlage');
    f.wait(print, layout);
    const { prompt } = await f.askTeam('Was ist im Projekt noch offen?');
    expect(about(prompt, 'Rechnung drucken', 'Project cards')).toEqual({ waitsFor: ['Rechnungsvorlage'] });
    expect(prompt).toContain('waitsFor names the cards');
  });

  it('looks again when the order behind the named card changed meanwhile', async () => {
    const f = localProject(true), print = f.card('Rechnung drucken'), layout = f.card('Rechnungsvorlage');
    f.wait(print, layout);
    const { prompts } = await f.askTeam('Wann können wir die Rechnung drucken?', [print], attempt => { if (attempt === 1) f.finish(layout); });
    expect(prompts.map(prompt => about(prompt, 'Rechnung drucken'))).toEqual([{ waitsFor: ['Rechnungsvorlage'] }, { toRelease: ['Rechnungsvorlage'] }]);
  });
});

describe('the manager of a hosted team', () => {
  const need = (prerequisiteCardId: string, status: TeamRunDependency['status'], hand?: TeamRunDependency['hand']): TeamRunDependency => ({ prerequisiteCardId, source: 'manual', status,
    detail: status === 'blocked' ? TEAM_RUN_WAITING.missing : TEAM_RUN_READY[status], runId: null, ...(hand && { hand }) });
  function fixture() {
    const store = new StudioStore(':memory:');
    const scope = { workspaceId: randomUUID(), memberId: randomUUID(), projectId: randomUUID() }, { workspaceId, memberId, projectId } = scope;
    const agentId = store.agents().find(agent => agent.kind === 'codex')!.id, origin = 'https://synthetic.example';
    const secret: TeamConnectionSecret = { workspaceId, memberId, role: 'viewer', displayName: 'Synthetic reader', coordinatorUrl: origin + '/cloud', credential: 'x'.repeat(43) };
    const workspace = { member: { workspaceId, id: memberId, role: 'viewer', revokedAt: null, displayName: secret.displayName },
      projects: [{ id: projectId, name: 'Synthetic work', archived: false, canManageTask: false, canStartAgent: false, canAcceptPlan: false }] };
    const [todo, done] = [randomUUID(), randomUUID()];
    const card = (title: string, change: object = {}) => ({ id: randomUUID(), title, columnId: todo, revision: 1, priority: 'none', nextStep: 'Confidential next step', ...change });
    const board = { projectPauseState: 'active', truncated: false, observedAt: now().toISOString(), columns: [{ id: todo, name: 'To Do' }, { id: done, name: 'Done' }],
      cards: [] as (ReturnType<typeof card> & Record<string, unknown>)[], recentMemberRuns: [] as object[] };
    const remote = { workspace: vi.fn(async () => structuredClone(workspace)), board: vi.fn(async () => structuredClone(board)) };
    const run = vi.fn<typeof runPrivateChat>();
    const reply = (cited: string[] = [], meanwhile?: () => void) => run.mockImplementationOnce(async (): Promise<PrivateAnswer> => {
      meanwhile?.();
      return { answer: 'Gern.', basis: 'project', citedCards: cited.length ? cited : ['board'], organizeGoal: '', openCards: [] };
    });
    const service = new DeviceManagerService(store, { get: async () => ({ ...secret }) }, remote as unknown as TeamRemoteClient, origin, undefined, 'win32', undefined, run, () => undefined);
    onTestFinished(() => { service.dispose(); store.close(); });
    const ask = async (question: string) => {
      const { ticket } = (await service.cloudPrivateChat({ ...scope, action: 'select', agentId, ticket: (await service.cloudPrivateChat({ ...scope, action: 'open' }))!.ticket }))!;
      return service.cloudPrivateChat({ ...scope, action: 'ask', ticket, agentId, question, confirmed: true });
    };
    return { board, card, done, ask, reply, prompt: () => run.mock.lastCall![2] };
  }

  it('knows the order that the board of this member shows', async () => {
    const f = fixture(), layout = f.card('Rechnungsvorlage'), driver = f.card('Druckertreiber', { columnId: f.done }), logo = f.card('Firmenlogo', { columnId: f.done });
    const gate = { canStart: false, dependencies: [need(layout.id, 'blocked'), need(driver.id, 'blocked', { releasedAt: null }), need(logo.id, 'member'), need(randomUUID(), 'blocked')] };
    f.board.cards = [f.card('Rechnung drucken', { runGate: gate }), layout, driver, logo];
    f.reply();
    await f.ask('Wann können wir die Rechnung drucken?');
    expect(about(f.prompt(), 'Rechnung drucken')).toEqual({ waitsFor: ['Rechnungsvorlage', 'other'], toRelease: ['Druckertreiber'], ready: ['Firmenlogo'] });
    expect(f.prompt()).toContain('waitsFor names the cards');
    expect(f.prompt()).not.toContain('Confidential next step');
  });

  it('says that nothing is recorded when no card waits', async () => {
    const f = fixture();
    f.board.cards = [f.card('Rechnung drucken', { runGate: { canStart: true, dependencies: [] } }), f.card('Rechnungsvorlage')];
    f.reply();
    await f.ask('Wann können wir die Rechnung drucken?');
    expect(f.prompt()).toContain(nobodySaid);
  });

  it('knows runs, approvals and open questions, but never who is behind them', async () => {
    const f = fixture(), member = (state: string, seconds: number) => ({ runId: randomUUID(), actorId: randomUUID(), actorName: 'Jonas Beispiel', state, stopRequestedAt: null,
      updatedAt: new Date(now().getTime() - seconds * 1_000).toISOString() });
    const failed = f.card('Kasse'), repaired = f.card('Bon'), finished = f.card('Quittung', { columnId: f.done });
    f.board.cards = [failed, repaired, finished, f.card('Scanner', { memberRun: member('running', 5) }), f.card('Tresor', { memberRun: member('running', 600) }), f.card('Waage', { memberRun: member('reserved', 5) }),
      f.card('Theke', { phase: { wait: 'start', runId: null } }), f.card('Regal', { phase: { wait: 'leave', runId: null } }), f.card('Lampe', { coordination: { id: randomUUID(), openQuestions: 2 }, assigneeMemberId: randomUUID() })];
    f.board.recentMemberRuns = [{ ...member('succeeded', 60), cardId: repaired.id }, { ...member('failed', 90), cardId: repaired.id }, { ...member('failed', 200_000), cardId: failed.id }, { ...member('failed', 90), cardId: finished.id }];
    Object.assign(f.board.cards[3]!, { lastMemberRun: member('failed', 900) });
    f.board.cards.push(f.card('Kabel', { lastMemberRun: member('failed', 900_000) }), f.card('Schild', { lastMemberRun: { ...member('failed', 900), stopRequestedAt: now().toISOString() } }));
    f.reply();
    await f.ask('Wo hängt es gerade?');
    expect(f.board.cards.map(({ title }) => [title, about(f.prompt(), title)])).toEqual([['Kasse', { run: 'failed' }], ['Bon', {}], ['Quittung', {}], ['Scanner', { run: 'running' }],
      ['Tresor', { run: 'running, but its device has not reported lately' }], ['Waage', {}], ['Theke', { needs: ['approval of its start'] }], ['Regal', { needs: ['approval to go on'] }], ['Lampe', { needs: ['answer to a question'] }], ['Kabel', { run: 'failed' }], ['Schild', { run: 'stopped' }]]);
    expect(f.prompt()).not.toContain('Jonas');
    expect(f.prompt()).toContain('say so instead of naming a person');
  });

  it('knows what became of the results that members handed over', async () => {
    const f = fixture(), result = (decision: string | null) => ({ transferId: randomUUID(), runId: randomUUID(), memberId: randomUUID(), receivedAt: now().toISOString(), decision });
    f.board.cards = [f.card('Kasse', { lastResult: result(null) }), f.card('Bon', { lastResult: result('adopted') }), f.card('Tresor', { lastResult: result('declined') }),
      // Somebody moved it, but nobody decided yet.
      f.card('Quittung', { columnId: f.done, lastResult: result(null) }), f.card('Waage')];
    f.reply();
    await f.ask('Was ist fertig geworden?');
    const waits = 'waits for the project owner to adopt it';
    expect(f.board.cards.map(({ title }) => [title, about(f.prompt(), title)])).toEqual([['Kasse', { result: waits }], ['Bon', { result: 'adopted into the project' }],
      ['Tresor', { result: 'not adopted' }], ['Quittung', { result: waits }], ['Waage', {}]]);
    expect(f.prompt()).toContain('result says what became of the latest work');
    f.board.cards = [f.card('Waage')]; f.reply(); await f.ask('Was ist fertig geworden?');
    expect(f.prompt()).not.toContain('result says what became');
  });

  it('drops an answer when what the named card waits for changed meanwhile', async () => {
    const f = fixture(), layout = f.card('Rechnungsvorlage'), print = f.card('Rechnung drucken', { runGate: { canStart: false, dependencies: [need(layout.id, 'blocked')] } });
    f.board.cards = [print, layout];
    f.reply(['C1'], () => { print.runGate = { canStart: true, dependencies: [need(layout.id, 'member')] }; });
    await expect(f.ask('Wann können wir die Rechnung drucken?')).rejects.toThrow(errors.changed);
  });
});

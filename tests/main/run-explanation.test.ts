import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { cardLinks } from '../../src/main/card-links';
import { recordFinalReport } from '../../src/main/local-session-report';
import { withModelCalls } from '../../src/main/model-calls';
import type { OwnResultDiff } from '../../src/main/own-result-diff';
import { removeFolder } from '../../src/main/remove-folder';
import { RunExplanations, type RunExplanationParts } from '../../src/main/run-explanation';
import { recordFinalHandoff } from '../../src/main/run-handoff';
import { recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import type { PlannerInvocation } from '../../src/main/workflow-planner';
import { claudeFailures } from '../../src/shared/claude-failures';
import type { RunExplanationCall } from '../../src/shared/run-explanation';
import type { TeamCardBrief } from '../../src/shared/team-card-brief';
import { claudeStandIn, type Turn } from './claude-stand-in';

const TEAM = '11111111-1111-4111-8111-111111111111', CLOUD = '22222222-2222-4222-8222-222222222222', MEMBER = '33333333-3333-4333-8333-333333333333', CARD = '55555555-5555-4555-8555-555555555555';
interface Item { id: string; kind: string; [field: string]: unknown }
type Line = [text: string, ...from: string[]];
/** A synthetic answer. It names the evidence by its kind, or by a field when there are several of one kind. */
type Reply = (evidence: Item[]) => unknown;
const evidenceOf = (prompt: string) => JSON.parse(/\n\nEvidence: (\[.*\])/.exec(prompt)![1]!) as Item[];
const says = (did: Line[], why: Line[] = []): Reply => evidence => {
  const lines = (list: Line[]) => list.map(([text, ...from]) => ({ text, from: from.map(name => evidence.find(item => item.kind === name || name in item)?.id ?? name) }));
  return { did: lines(did), why: lines(why) };
};
const watered = says([['Die Beete werden jetzt jeden Morgen gegossen.', 'report', 'files']], [['Du wolltest, dass die Pflanzen nicht vertrocknen.', 'card']]);

function fixture({ claude = undefined as string | undefined } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-explain-')), repo = join(root, 'garden');
  mkdirSync(repo);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); removeFolder(root); });
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (cwd: string, file: string, text: string, message: string) => { writeFileSync(join(cwd, file), text); git(cwd, 'add', '-A'); git(cwd, 'commit', '-qm', message); };
  git(repo, 'init', '-q', '-b', 'main');
  commit(repo, 'beds.txt', 'one\ntwo\n', 'Baseline');
  const project = store.createProject({ name: 'Synthetic garden', path: repo }), columnId = store.snapshot(project.id).columns[0]!.id;
  // Only the agents of the test may be asked.
  for (const preset of store.agents()) store.saveAgent({ ...preset, enabled: false });
  const agent = store.saveAgent({ name: 'Nora', kind: claude ? 'claude' : 'codex', command: claude ?? process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: claude ? null : 'high' });
  const replies: Array<Reply | string | Error> = [], asked: PlannerInvocation[] = [];
  const cardBrief = vi.fn(async (): Promise<TeamCardBrief | null> => null), ownDiff = vi.fn(async (): Promise<OwnResultDiff> => { throw new Error('Not on this device'); });
  const service = (hold?: Promise<unknown>) => new RunExplanations({ store, remote: { cardBrief } as RunExplanationParts['remote'], ownDiff, ...(!claude && { execute: async (call: PlannerInvocation) => {
    asked.push(call);
    await hold;
    const next = replies.shift();
    if (next === undefined) throw new Error('Unexpected model call');
    if (next instanceof Error) throw next;
    writeFileSync(call.outputPath, typeof next === 'string' ? next : JSON.stringify(next(evidenceOf(call.stdin!))));
  } }) });
  /** Records a run the way the runner does. Nothing is started. */
  async function run(work: (cwd: string) => void, { cardId = undefined as string | undefined, title = 'Beete gießen', description = 'Die Pflanzen vertrocknen, wenn niemand da ist.', said = undefined as string | undefined, state = 'exited' as 'exited' | 'failed' } = {}) {
    const card = cardId ? store.card(cardId) : store.createCard({ projectId: project.id, columnId, title, description });
    const session = store.createSession({ cardId: card.id, agentId: agent.id, worktreePath: null });
    recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind, mode: 'one-shot', configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: ['card-text'], promptDelivery: 'argv',
      git: { scope: 'project', head: git(repo, 'rev-parse', 'HEAD'), dirty: false, checkedAt: new Date().toISOString() } });
    work(repo);
    store.finishSession(session.id, state, state === 'exited' ? 0 : 1);
    await recordSessionGitResult(store, session.id, repo);
    if (said) { recordFinalReport(store, store.session(session.id), said); recordFinalHandoff(store, store.session(session.id), said); }
    return { projectId: project.id, cardId: card.id, runId: session.id };
  }
  return { store, project, agent, repo, commit, run, service, replies, asked, cardBrief, ownDiff, evidence: (index = 0) => evidenceOf(asked[index]!.stdin!) };
}
const call = (scope: Pick<RunExplanationCall, 'projectId' | 'cardId' | 'runId' | 'team'>, action: 'read' | 'ask' | 'stop', more: object = {}) => ({ ...scope, language: 'de', action, ...more }) as RunExplanationCall;
const handoff = 'Done.\n\nHandoff\nNew: The beds are watered at dawn.\nChecked: I started it once.\nOpen: The pump is loud';

describe('“Erklär mir das”', () => {
  it('asks one agent once, after the click, and keeps what it said', async () => {
    const f = fixture(), service = f.service(), run = await f.run(cwd => f.commit(cwd, 'water.txt', 'every morning\n', 'Water at dawn so that nothing dries out'), { said: handoff });
    expect(await service.handle(call(run, 'read'))).toEqual({ explanation: null, asking: false, readers: [{ id: f.agent.id, name: 'Nora' }], readerId: f.agent.id });
    expect(f.asked).toHaveLength(0);
    f.replies.push(watered);
    const { explanation } = await service.handle(call(run, 'ask'));
    expect(explanation).toMatchObject({ did: ['Die Beete werden jetzt jeden Morgen gegossen.'], why: ['Du wolltest, dass die Pflanzen nicht vertrocknen.'], by: 'Nora', sources: ['card', 'report', 'changes'] });
    expect(f.evidence()).toMatchObject([{ kind: 'card', title: 'Beete gießen', description: 'Die Pflanzen vertrocknen, wenn niemand da ist.' },
      { kind: 'report', new: 'The beds are watered at dawn.', checked: 'I started it once.', open: 'The pump is loud' }, { kind: 'changes', files: [{ path: 'water.txt', status: 'added', added: 1, removed: 0 }] },
      { kind: 'changes', lines: [{ path: 'water.txt', text: '…\n+every morning' }] }, { kind: 'changes', commits: ['Water at dawn so that nothing dries out'] }, { kind: 'end', finished: true }]);
    expect(f.asked[0]!.stdin).toContain('Write in German. Say “du”');
    // The person set a high level for planning. A short text does not need it.
    expect(f.asked[0]!.args.join(' ')).toContain('model_reasoning_effort="medium"');
    expect(f.asked[0]!.args.join(' ')).toContain('--sandbox read-only');

    // Neither a second click nor a start of the app costs anything.
    expect((await service.handle(call(run, 'ask'))).explanation).toEqual(explanation);
    expect((await f.service().handle(call(run, 'read'))).explanation).toEqual(explanation);
    expect(f.asked).toHaveLength(1);
    // Another language is another text.
    expect((await service.handle(call(run, 'read', { language: 'en' }))).explanation).toBeNull();
    // It belongs to the card and does not hold it back.
    expect(cardLinks(f.store.db, run.projectId, run.cardId, true).other).toBe(false);
    f.store.db.prepare('DELETE FROM cards WHERE id = ?').run(run.cardId);
    expect(f.store.db.prepare('SELECT count(*) FROM run_explanations').pluck().get()).toBe(0);
  });

  it('asks nobody when the run left nothing', async () => {
    const f = fixture(), run = await f.run(() => undefined);
    expect(await f.service().handle(call(run, 'ask'))).toMatchObject({ explanation: null, nothing: true, asking: false });
    expect(f.asked).toHaveLength(0);
    // What an earlier run did is no result of this one.
    const later = await f.run(() => undefined, { cardId: (await f.run(cwd => f.commit(cwd, 'water.txt', 'daily\n', 'Water'), { said: handoff })).cardId });
    expect(await f.service().handle(call(later, 'ask'))).toMatchObject({ nothing: true });
    expect(f.asked).toHaveLength(0);
  });

  it('sends back a sentence without evidence, a wish that is told as done and an invented reason', async () => {
    const f = fixture(), work = (cwd: string) => f.commit(cwd, 'water.txt', `${Math.random()}\n`, 'Water');
    for (const [wrong, problem] of [
      [says([['Es gibt jetzt auch Blumen.', 'E99']]), 'names no supplied evidence'], [says([['Es gibt jetzt auch Blumen.']]), 'names no supplied evidence'],
      [says([['Die Pflanzen werden gegossen.', 'card']]), 'took something for done that was only asked for'],
      [says([['Die Beete werden gegossen.', 'report']], [['Das spart Wasser.', 'files']]), 'gave a reason that nobody wrote down'],
      ['no json', 'was no valid JSON'], [says([]), 'did not say what was done'], [says([['x'.repeat(401), 'report']]), 'too long'],
    ] as const) {
      const run = await f.run(work, { said: handoff }), first = f.asked.length;
      f.replies.push(wrong, watered);
      expect((await f.service().handle(call(run, 'ask'))).explanation?.did, problem).toEqual(['Die Beete werden jetzt jeden Morgen gegossen.']);
      expect(f.asked[first + 1]!.stdin).toContain(problem);
      // The second time nothing of it is shown.
      const again = await f.run(work, { said: handoff });
      f.replies.push(wrong, wrong);
      expect(await f.service().handle(call(again, 'ask'))).toMatchObject({ explanation: null, failure: { by: 'Nora', message: 'The project agent returned an invalid answer' } });
    }
  });

  it('says honestly that nobody wrote down why', async () => {
    const f = fixture(), run = await f.run(cwd => f.commit(cwd, 'water.txt', 'daily\n', 'Water'), { said: handoff });
    f.replies.push(says([['Die Beete werden gegossen.', 'report']]));
    expect((await f.service().handle(call(run, 'ask'))).explanation).toMatchObject({ why: [], sources: ['report'] });
  });

  it('shows why it failed and can ask another agent', async () => {
    const f = fixture(), other = f.store.saveAgent({ name: 'Milo', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true }), service = f.service();
    const run = await f.run(cwd => f.commit(cwd, 'water.txt', 'daily\n', 'Water'), { said: handoff });
    f.replies.push(new Error('Workflow agent failed or timed out (1). Review its CLI login and model settings.'));
    const failed = await service.handle(call(run, 'ask'));
    expect(failed).toMatchObject({ explanation: null, asking: false, failure: { by: 'Nora', message: expect.stringContaining('failed or timed out (1)') }, readerId: f.agent.id });
    expect(failed.readers.map(({ name }) => name).sort()).toEqual(['Milo', 'Nora']);
    // Coming back shows the same, without a new question.
    expect(await service.handle(call(run, 'read'))).toEqual(failed);
    f.replies.push(watered);
    expect(await service.handle(call(run, 'ask', { readerId: other.id }))).toMatchObject({ explanation: { by: 'Milo' } });
    expect(await service.handle(call(run, 'read'))).not.toHaveProperty('failure');
    expect(f.asked).toHaveLength(2);
    // The levels of the usual agent say nothing about another one.
    expect(f.asked[1]!.args.join(' ')).not.toContain('model_reasoning_effort');
  });

  it('answers a second click with the same question and goes on when the page is left', async () => {
    const f = fixture(), run = await f.run(cwd => f.commit(cwd, 'water.txt', 'daily\n', 'Water'), { said: handoff });
    let go!: () => void;
    const service = f.service(new Promise<void>(done => { go = done; }));
    f.replies.push(watered);
    const first = service.handle(call(run, 'ask'));
    await vi.waitFor(() => expect(f.asked).toHaveLength(1));
    expect(await service.handle(call(run, 'read'))).toMatchObject({ asking: true, explanation: null });
    const second = service.handle(call(run, 'ask'));
    // The app closes in the middle of it. The next start knows nothing of the question and offers it again.
    expect(await f.service().handle(call(run, 'read'))).toMatchObject({ asking: false, explanation: null });
    go();
    expect(await second).toEqual(await first);
    expect(f.asked).toHaveLength(1);
  });

  it('stops the program when the person changes their mind', async () => {
    const { command, starts } = claudeStandIn('silent', { answer: { did: [{ text: 'Die Beete werden gegossen.', from: ['E2'] }], why: [] } }), f = fixture({ claude: command }), service = f.service();
    const run = await f.run(cwd => f.commit(cwd, 'water.txt', 'daily\n', 'Water'), { said: handoff });
    const asking = service.handle(call(run, 'ask'));
    await vi.waitFor(() => expect(starts()).toHaveLength(1), 10_000);
    expect(await service.handle(call(run, 'stop'))).toMatchObject({ asking: false, explanation: null });
    expect(await asking).not.toHaveProperty('failure');
    // Nothing was kept of it, so a new click asks again.
    expect((await withModelCalls(f.store.db, 'runExplanation', run, () => service.handle(call(run, 'ask')))).explanation).toMatchObject({ did: ['Die Beete werden gegossen.'], by: 'Nora' });
    expect(f.store.db.prepare('SELECT purpose, completed FROM model_calls').all()).toEqual([{ purpose: 'results', completed: 1 }]);
  }, 20_000);

  it.each<[Turn, string]>([['limit', claudeFailures.limit], ['signed out', claudeFailures.login]])('says what is wrong with Claude Code: %s', async (turn, message) => {
    const { command } = claudeStandIn(turn), f = fixture({ claude: command }), run = await f.run(cwd => f.commit(cwd, 'water.txt', 'daily\n', 'Water'), { said: handoff });
    expect(await f.service().handle(call(run, 'ask'))).toMatchObject({ explanation: null, failure: { by: 'Nora', message } });
  }, 20_000);

  it('keeps secrets, dense files and the place of a copy to itself', async () => {
    const f = fixture(), key = `sk-${'a1B2'.repeat(8)}`;
    const run = await f.run(cwd => { writeFileSync(join(cwd, 'package-lock.json'), '{"dense":"lock"}\n'); writeFileSync(join(cwd, 'settings.txt'), `${key}\n`); f.commit(cwd, 'water.txt', 'daily\n', 'Water'); },
      { description: `Nutze ${key}`, said: `I used it.\n\nHandoff\nNew: The beds are watered.\nUse: ${key}` });
    f.store.appendOutput(run.runId, '\r\n[Roblox Studio, „Synthetic Garden“: ein Skript geändert (Water), 2-mal getestet.\r\nKopie von vorher: C:\\Users\\somebody\\copies\\garden.rbxl]\r\n');
    f.replies.push(says([['Die Beete werden gegossen.', 'studio']]));
    expect((await f.service().handle(call(run, 'ask'))).explanation).toMatchObject({ sources: ['studio'] });
    const { stdin } = f.asked[0]!;
    expect(stdin).not.toContain(key);
    expect(stdin).not.toMatch(/lock"\}|garden\.rbxl|Kopie/);
    expect(f.evidence()).toMatchObject([{ kind: 'card', title: 'Beete gießen', description: '' }, { kind: 'report' }, { kind: 'changes', files: [{ path: 'package-lock.json' }, { path: 'settings.txt' }, { path: 'water.txt' }] },
      { kind: 'changes', lines: [{ path: 'water.txt' }] }, { kind: 'changes', commits: ['Water'] }, { kind: 'studio', summary: 'Roblox Studio, „Synthetic Garden“: ein Skript geändert (Water), 2-mal getestet.' }, { kind: 'end' }]);
  });

  it('knows what the person wrote to the agent, earlier runs and that a run broke off', async () => {
    const f = fixture(), first = await f.run(cwd => f.commit(cwd, 'water.txt', 'daily\n', 'Water'), { said: handoff });
    await new Promise(done => setTimeout(done, 5));
    const run = await f.run(cwd => f.commit(cwd, 'water.txt', 'twice\n', 'Water twice'), { cardId: first.cardId, state: 'failed' });
    const message = (id: string, delivery: string, sessionId: string | null, body: string) => f.store.db.prepare('INSERT INTO card_conversation_turns (id, project_id, card_id, session_id, body, delivery, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, run.projectId, run.cardId, sessionId, body, delivery, new Date().toISOString());
    message('sent', 'started', run.runId, 'Bitte zweimal am Tag.'); message('later', 'submitted', null, 'Und dreimal?'); message('draft', 'prepared', null, 'Vielleicht viermal.');
    f.replies.push(says([['Der Agent ist abgebrochen, bevor er fertig war.', 'end']], [['Du hast geschrieben, dass zweimal am Tag gegossen werden soll.', 'messages']]));
    expect((await f.service().handle(call(run, 'ask'))).explanation).toMatchObject({ sources: ['messages', 'end'] });
    expect(f.evidence()).toMatchObject([{ kind: 'card' }, { kind: 'messages', wrote: ['Bitte zweimal am Tag.'] }, { kind: 'report', earlierRuns: [{ new: 'The beds are watered at dawn.' }] }, { kind: 'changes' }, { kind: 'changes' }, { kind: 'changes' },
      { kind: 'end', finished: false, state: 'failed' }]);
  });

  it('refuses a run that still works, a strange card and an unknown project', async () => {
    const f = fixture(), service = f.service(), run = await f.run(() => undefined), other = f.store.createProject({ name: 'Orchard', path: tmpdir() });
    const live = f.store.createSession({ cardId: run.cardId, agentId: f.agent.id, worktreePath: null });
    expect(await service.handle(call({ ...run, runId: live.id }, 'ask'))).toMatchObject({ failure: { message: 'Der Lauf ist noch nicht beendet.' } });
    await expect(service.handle(call({ ...run, projectId: other.id }, 'ask'))).rejects.toThrow('gehört nicht zu diesem Projekt');
    await expect(service.handle(call({ ...run, runId: '../x' }, 'ask'))).rejects.toThrow('gibt es nicht');
    expect(f.asked).toHaveLength(0);
  });

  it('takes a run of the team from what its server hands out, and only the last one', async () => {
    const f = fixture(), service = f.service(), run = { projectId: CLOUD, team: { workspaceId: TEAM, memberId: MEMBER }, cardId: CARD, runId: '66666666-6666-4666-8666-666666666666' };
    const brief = (runId: string): TeamCardBrief => ({ workspaceId: TEAM, projectId: CLOUD, memberId: MEMBER, cardId: CARD, revision: 7, description: 'Die Pflanzen vertrocknen.', task: { title: 'Beete gießen', area: '', labels: [], nextStep: '', criteria: [], larger: null,
      reasons: ['Bitte zweimal am Tag.'], design: '', previous: { runId, startedAt: '2026-12-25T01:00:00.000Z', endedAt: '2026-12-25T02:00:00.000Z', finished: true, edited: false,
        notes: { new: 'The beds are watered.', use: '', checked: '', open: '' }, git: { head: 'a'.repeat(40), committed: true, dirty: false, files: ['water.txt'], fileCount: 3 } } } });
    f.cardBrief.mockResolvedValue(brief('77777777-7777-4777-8777-777777777777'));
    expect(await service.handle(call(run, 'ask', { revision: 7 }))).toMatchObject({ nothing: true });
    expect(f.asked).toHaveLength(0);
    f.cardBrief.mockResolvedValue(brief(run.runId));
    f.replies.push(says([['Die Beete werden gegossen.', 'report']], [['Jemand aus dem Team wollte es zweimal am Tag.', 'messages']]));
    expect((await service.handle(call(run, 'ask', { revision: 7 }))).explanation).toMatchObject({ sources: ['messages', 'report'] });
    expect(f.cardBrief).toHaveBeenLastCalledWith({ workspaceId: TEAM, projectId: CLOUD, expectedMemberId: MEMBER, cardId: CARD, expectedRevision: 7, withTask: true });
    expect(f.evidence()).toMatchObject([{ kind: 'card', title: 'Beete gießen' }, { kind: 'messages', changedTask: ['Bitte zweimal am Tag.'] }, { kind: 'report' }, { kind: 'changes', files: ['water.txt'], moreFiles: 2 }, { kind: 'end', finished: true }]);
    // Somebody else on this computer does not see it.
    expect((await service.handle(call({ ...run, team: { workspaceId: TEAM, memberId: CARD } }, 'read'))).explanation).toBeNull();

    // On the computer of the run the work itself is there as well.
    const own = { ...run, runId: '88888888-8888-4888-8888-888888888888' };
    f.cardBrief.mockResolvedValue(brief(own.runId));
    f.ownDiff.mockResolvedValue({ files: [{ path: 'water.txt', status: 'added', added: 1, removed: 0, binary: false, hidden: 0, lines: [{ kind: 'added', text: 'daily', oldLine: null, newLine: 1 }] }] } as unknown as OwnResultDiff);
    f.replies.push(says([['Die Beete werden gegossen.', 'lines']]));
    expect((await service.handle(call(own, 'ask', { revision: 7 }))).explanation).toMatchObject({ sources: ['changes'] });
    expect(f.evidence(1)).toMatchObject([{}, {}, { kind: 'report' }, { files: [{ path: 'water.txt', status: 'added' }] }, { lines: [{ path: 'water.txt', text: '+daily' }] }, {}]);
    f.cardBrief.mockRejectedValue(new Error('Team member is not permitted for this project action.'));
    expect(await service.handle(call({ ...run, runId: CARD }, 'ask', { revision: 7 }))).toMatchObject({ failure: { message: 'Team member is not permitted for this project action.' } });
  });
});

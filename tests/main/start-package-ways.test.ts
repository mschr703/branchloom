import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { previewAgentHandoff, startAgentHandoff } from '../../src/main/agent-handoff';
import * as launchers from '../../src/main/agent-launcher';
import * as defaults from '../../src/main/git-defaults';
import { createCardCriterion } from '../../src/main/card-acceptance';
import { addCardContextReference } from '../../src/main/card-context';
import { cardConversation, sendCardMessage } from '../../src/main/card-conversation';
import { AgentCardMetadataBridge } from '../../src/main/agent-card-metadata-bridge';
import { SessionRunner, type CardStart } from '../../src/main/cli';
import { addStarterRules } from '../../src/main/review-rules';
import { ruleVersions } from '../../src/shared/start-package';
import { localRunEvidence } from '../../src/main/local-session-report';
import { phaseWaits, setPhaseRules } from '../../src/main/phase-rules';
import { approvePhaseStart } from '../../src/main/phase-start';
import { assertPredecessorCode } from '../../src/main/predecessor-code';
import { changeCardWait, releaseCardWaits } from '../../src/main/card-waits';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { ProjectQueueEngine } from '../../src/main/queue';
import { recordAgentHandoff, runHandoffs } from '../../src/main/run-handoff';
import { sessionRunEvidence } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { confirmTaskRevision, taskRevisionHistory } from '../../src/main/task-revisions';
import { WorkflowEngine } from '../../src/main/workflows';

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => { vi.restoreAllMocks(); for (const done of cleanup.splice(0).reverse()) await done(); });

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args],
  { cwd, encoding: 'utf8', windowsHide: true }).trim();

/** A simulated agent that only stores the task it was given. No real CLI and no model take part. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-start-ways-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }));
  const repo = join(root, 'garden'), log = join(root, 'tasks.jsonl'), script = join(root, 'agent.cjs');
  mkdirSync(repo);
  writeFileSync(join(repo, 'plan.md'), 'Beete\n');
  git(repo, 'init', '-q'); git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'Baseline');
  writeFileSync(script, `const fs = require('node:fs'), args = process.argv.slice(2);
    if (args[0] === '--version') { console.log('simulated 1.0'); process.exit(0); }
    // A review gets its order over standard input, every other run as its last argument.
    fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(args.at(-1) === '-' ? fs.readFileSync(0, 'utf8') : args.at(-1)) + '\\n');
    const at = args.indexOf('--output-last-message');
    if (at >= 0) fs.writeFileSync(args[at + 1], 'Simulated report of the working agent.\\nHandoff\\nNew: Beds know their day.\\nUse: harvestDay(bed)\\n[JARVIS_STEP_DONE]');`);
  vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: [script] });
  const store = new StudioStore(join(root, 'studio.sqlite'));
  cleanup.push(() => store.close());
  const project = store.createProject({ name: 'Garden', path: repo });
  const codex = store.saveAgent({ name: 'Simulated Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true });
  const second = store.saveAgent({ name: 'Second Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true });
  const columns = store.snapshot(project.id).columns;
  const card = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Erntetag am Beet anzeigen',
    description: 'Jedes Beet zeigt den Tag der nächsten Ernte.' });
  createCardCriterion(store, { cardId: card.id, text: 'Der Erntetag steht an jedem Beet.' });
  addCardContextReference(store, { cardId: card.id, kind: 'file', target: 'plan.md' });
  let engine: WorkflowEngine | null = null, released = 0;
  const runner = new SessionRunner(store, () => undefined, (session, message) => engine?.onSessionFinished(session, message),
    null, null, undefined, null, undefined, () => { released++; });
  cleanup.push(async () => { runner.dispose(); await new Promise((resolve) => setTimeout(resolve, 200)); });
  // Look at the preview at the very moment of each start, whoever asks for it.
  const previews: string[] = [], inputs: CardStart[] = [];
  const start = runner.start.bind(runner);
  vi.spyOn(runner, 'start').mockImplementation((input) => { inputs.push(input); previews.push(runner.previewStart(input).text); return start(input); });
  const delivered = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as string) : [];
  const settled = async (count: number) => {
    await vi.waitFor(() => { expect(delivered()).toHaveLength(count); expect(released).toBeGreaterThanOrEqual(count); }, { timeout: 15_000, interval: 50 });
    expect(delivered()).toEqual(previews);
    return delivered();
  };
  return { root, repo, store, project, columns, card, codex, second, runner, originalStart: start, inputs, delivered, settled, useEngine: (next: WorkflowEngine) => { engine = next; return next; } };
}

const everything = ['Task: Erntetag am Beet anzeigen', 'Jedes Beet zeigt den Tag der nächsten Ernte.', '1. Der Erntetag steht an jedem Beet.', '- plan.md'];
function complete(text: string) {
  for (const part of everything) expect([part, text.split(part).length - 1]).toEqual([part, 1]);
}

/** A simulated agent works on the card before in a folder of its own. The person then finishes that card and releases this one. */
async function finishedBefore(f: ReturnType<typeof fixture>) {
  const { store, project, columns, card } = f;
  const before = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Beete planen' });
  changeCardWait(store, { cardId: card.id, prerequisiteCardId: before.id, waits: true });
  const tree = ensureCardWorktree(store, before.id);
  writeFileSync(join(tree.path, 'beds.md'), 'Beet 1\n');
  git(tree.path, 'add', '.');
  f.runner.start({ cardId: before.id, agentId: f.codex.id, mode: 'one-shot', useWorktree: true, directCardStart: true });
  git(tree.path, 'commit', '-qm', 'Plan beds');
  await f.settled(1);
  store.moveCard({ id: before.id, columnId: columns.at(-1)!.id });
  releaseCardWaits(store, { prerequisiteCardId: before.id, cardIds: [card.id], released: true,
    revision: store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(before.id) as number });
  const commit = git(tree.path, 'rev-parse', 'HEAD');
  return { before, commit, merge: () => git(f.repo, 'merge', '-q', '--ff-only', commit) };
}
const reported = (text: string) => text.split('  New: Beds know their day.\n  Use: harvestDay(bed)').length - 1;

describe('one text for every way to start a card', () => {
  it('refuses a changed rule after preview, then delivers and records the exact new version', async () => {
    const f = fixture();
    const input = { cardId: f.card.id, agentId: f.codex.id, mode: 'one-shot' as const, directCardStart: true };
    const previous = ruleVersions(f.runner.previewStart(input).parts);
    addStarterRules(f.store, { projectId: f.project.id, rules: ['Fresh harvests only.'] });
    expect(() => f.originalStart({ ...input, expectedRules: previous })).toThrow('Vorschau');
    expect(f.delivered()).toEqual([]);
    const current = f.runner.previewStart(input);
    const session = f.runner.start({ ...input, expectedRules: ruleVersions(current.parts) });
    expect((await f.settled(1))[0]!).toContain('Fresh harvests only.');
    const saved = sessionRunEvidence(f.store, { projectId: f.project.id, sessionId: session.id }).startPackage!;
    expect(saved.parts).toEqual(current.parts);
    expect(saved.parts.find(item => item.id === 'rules')?.version).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(saved)).not.toContain('Fresh harvests only.');
  }, 40_000);

  it('card window: whole package, and with a task of their own still the title', async () => {
    const f = fixture();
    const window = { cardId: f.card.id, agentId: f.codex.id, mode: 'one-shot' as const, directCardStart: true };
    const session = f.runner.start(window);
    complete((await f.settled(1))[0]!);
    expect(sessionRunEvidence(f.store, { projectId: f.project.id, sessionId: session.id }).startPackage)
      .toMatchObject({ parts: [{ id: 'title' }, { id: 'description' }, { id: 'criteria', count: 1 }, { id: 'references', count: 1 }, { id: 'tools' }], left: [] });
    f.runner.start({ ...window, prompt: 'Nur Beet 2.', leaveOut: ['description', 'references'] });
    const own = (await f.settled(2))[1]!;
    expect(own).toContain('Task: Erntetag am Beet anzeigen');
    expect(own).toContain('Instruction from the user for this run:\nNur Beet 2.');
    expect(own).toContain('1. Der Erntetag steht an jedem Beet.');
    expect(own).not.toMatch(/Jedes Beet zeigt|plan\.md/);
  }, 40_000);

  it('column start and approved start: whole package', async () => {
    const f = fixture();
    const column = f.columns[1]!;
    f.store.updateColumn({ id: column.id, agentId: f.codex.id });
    const expected = { start: 'none', access: 'profile', next: 'project', nextColumnId: null } as const;
    setPhaseRules(f.store, { projectId: f.project.id, columnId: column.id, rules: { ...expected, start: 'ask' }, expected });
    f.store.moveCard({ id: f.card.id, columnId: column.id });
    const wait = phaseWaits(f.store, f.project.id)[f.card.id]!;
    await approvePhaseStart(f.store, f.runner, { projectId: f.project.id, cardId: f.card.id, entry: (wait as { entry: string }).entry });
    // Interactive Codex receives the same text as its first argument.
    complete((await f.settled(1))[0]!);
  }, 40_000);

  it('card window after another card: its result, and what is missing until it was merged', async () => {
    const f = fixture();
    const { before, commit, merge } = await finishedBefore(f);
    const window = { cardId: f.card.id, agentId: f.codex.id, mode: 'one-shot' as const, useWorktree: true, directCardStart: true };
    expect(f.runner.previewStart(window).missingCode).toEqual([{ cardId: before.id, title: 'Beete planen', reason: 'apart', accepted: false }]);
    f.runner.start({ ...window, useWorktree: false });
    const without = (await f.settled(2))[1]!;
    complete(without);
    expect(reported(without)).toBe(1);
    expect(without).toContain(`commit ${commit.slice(0, 10)}, not in this folder.`);
    expect(without).toContain('- Beete planen: not merged into the project yet');
    merge();
    f.runner.start(window);
    // The last process still holds the worktree on Windows after writing the prompt.
    const after = (await f.settled(3))[2]!;
    expect(after).toContain(`commit ${commit.slice(0, 10)}, included in this folder.`);
    expect(after).not.toContain('Code that is missing');
  }, 60_000);

  it('the same preview again: looks at Git anew, because something else has changed', async () => {
    const f = fixture();
    const { merge } = await finishedBefore(f);
    const window = { cardId: f.card.id, agentId: f.codex.id, mode: 'one-shot' as const, useWorktree: true, directCardStart: true };
    expect(f.runner.previewStart({ ...window, prompt: 'Nur' }).missingCode).toHaveLength(1);
    expect(f.runner.previewStart({ ...window, prompt: 'Nur Beet 1' }).missingCode).toHaveLength(1);
    merge();
    expect(f.runner.previewStart({ ...window, prompt: 'Nur Beet 1' }).missingCode).toEqual([]);
  }, 60_000);

  it('updates predecessor code between prompt edits after a merge and an uncommitted edit', async () => {
    const f = fixture();
    const { before, commit, merge } = await finishedBefore(f);
    const preview = (prompt: string) => f.runner.previewStart({ cardId: f.card.id, agentId: f.codex.id,
      mode: 'one-shot', directCardStart: true, useWorktree: false, prompt });
    const initial = git(f.repo, 'rev-parse', 'HEAD');
    const commits = vi.spyOn(defaults, 'commitOf'), queries = vi.spyOn(defaults, 'git');
    // Keep every preview inside the old cache window, even on a slow Git installation.
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    try {
      const first = preview('Beet');
      expect(first.missingCode).toEqual([expect.objectContaining({ cardId: before.id, reason: 'apart' })]);
      expect(first.text).toContain(`Possible sources at Git ${initial.slice(0, 12)}`);
      merge();
      const merged = preview('Beet 1');
      expect(merged.missingCode).toEqual([]);
      expect(merged.text).toContain(`Possible sources at Git ${commit.slice(0, 12)}`);
      expect(merged.text).toContain(`commit ${commit.slice(0, 10)}, included in this folder.`);
      // Neither HEAD moves here, but the predecessor has more work outside the project.
      writeFileSync(join(f.store.cardWorktree(before.id)!.path, 'beds.md'), 'Beet 1 und 2\n');
      expect(preview('Beet 1 und 2').missingCode).toEqual([expect.objectContaining({ cardId: before.id, reason: 'uncommitted' })]);
      expect(commits.mock.calls.filter(([, ref]) => ref === 'HEAD')).toHaveLength(3);
      expect(queries.mock.calls.filter(([, op, ...args]) => op === 'rev-parse' && args.includes('HEAD'))).toHaveLength(0);
    } finally { clock.mockRestore(); }
  }, 60_000);

  it('approved start after another card: refuses while its code is missing, and starts once it is there', async () => {
    const f = fixture();
    const { merge } = await finishedBefore(f);
    const column = f.columns[1]!;
    f.store.updateColumn({ id: column.id, agentId: f.codex.id });
    const expected = { start: 'none', access: 'profile', next: 'project', nextColumnId: null } as const;
    setPhaseRules(f.store, { projectId: f.project.id, columnId: column.id, rules: { ...expected, start: 'ask' }, expected });
    f.store.moveCard({ id: f.card.id, columnId: column.id });
    const wait = phaseWaits(f.store, f.project.id)[f.card.id] as { entry: string };
    const approve = () => approvePhaseStart(f.store, f.runner, { projectId: f.project.id, cardId: f.card.id, entry: wait.entry });
    await expect(approve()).rejects.toThrow('Der Code der Vorgängerkarte „Beete planen“ fehlt im Arbeitsordner.');
    expect(f.delivered()).toHaveLength(1);
    merge();
    await approve();
    expect(reported((await f.settled(2))[1]!)).toBe(1);
  }, 60_000);

  it('keeps the chat exception for missing code out of the workflow and resumes after the merge', async () => {
    const f = fixture();
    const { before, commit, merge } = await finishedBefore(f);
    const key = { projectId: f.project.id, cardId: f.card.id, agentId: f.codex.id };
    const { token, route, checkout } = cardConversation(f.store, f.runner, key);
    const send = () => sendCardMessage(f.store, f.runner, { ...key, token, route, text: 'Beginne mit Beet 1.', useWorktree: checkout === 'worktree' });
    expect(send).toThrow('Der Code der Vorgängerkarte „Beete planen“ fehlt im Arbeitsordner.');
    expect(f.delivered()).toHaveLength(1);
    // The card window records the person's decision for this exact predecessor revision.
    assertPredecessorCode(f.store, f.card.id, checkout === 'worktree', [before.id]);
    send();
    const chat = (await f.settled(2))[1]!;
    expect(reported(chat)).toBe(1);
    expect(chat).toContain('- Beete planen: not merged into the project yet');
    const column = f.store.card(f.card.id).columnId;
    const engine = f.useEngine(new WorkflowEngine(f.store, f.runner));
    const flow = f.store.createWorkflow({ projectId: f.project.id, name: 'Garden route', cardIds: [f.card.id],
      steps: [{ id: 'write', columnId: f.columns[2]!.id, agentId: f.codex.id, requireApproval: false }] });
    const resume = () => engine.setState({ id: flow.id, state: 'running' });
    expect(resume()).toMatchObject({ state: 'paused', startError: { message: expect.stringContaining('Übernimm zuerst') } });
    expect(f.store.card(f.card.id).columnId).toBe(column);
    expect(f.delivered()).toHaveLength(2);
    expect(f.inputs).toHaveLength(2);
    merge();
    expect(resume().state).toBe('running');
    const workflow = (await f.settled(3))[2]!;
    expect(reported(workflow)).toBe(1);
    expect(workflow).toContain(`commit ${commit.slice(0, 10)}, included in this folder.`);
    expect(workflow).not.toContain('not merged into the project yet');
  }, 180_000);

  it('workflow step and independent review: stage for the worker, evidence without its report for the reviewer', async () => {
    const f = fixture();
    const engine = f.useEngine(new WorkflowEngine(f.store, f.runner));
    const flow = f.store.createWorkflow({ projectId: f.project.id, name: 'Garden route', cardIds: [f.card.id], steps: [
      { id: 'write', columnId: f.columns[2]!.id, agentId: f.codex.id, requireApproval: false, useWorktree: true },
      { id: 'review', columnId: f.columns[3]!.id, agentId: f.second.id, requireApproval: true, useWorktree: true, qualityReview: true }] });
    engine.setState({ id: flow.id, state: 'running' });
    const [worker] = await f.settled(1);
    complete(worker!);
    expect(worker).toContain('end your final message with a short handoff');
    expect(worker).toContain(`Current stage: ${f.columns[2]!.name} (step 1 of 2)`);
    expect(worker).not.toContain('Garden route');
    await vi.waitFor(() => expect(f.store.workflow(flow.id).state).toBe('paused'));
    const tree = f.store.cardWorktree(f.card.id)!.path;
    writeFileSync(join(tree, 'harvest.md'), 'Tag 90\n');
    git(tree, 'add', '.'); git(tree, 'commit', '-qm', 'Show harvest');
    f.store.approveStep(flow.id, 1);
    engine.setState({ id: flow.id, state: 'running' });
    const review = (await f.settled(2))[1]!;
    expect(f.inputs[1]!.readOnly).toBe(true);
    expect(review).toContain('Task: Erntetag am Beet anzeigen');
    expect(review).toContain('1. Der Erntetag steht an jedem Beet.');
    expect(review).toContain('diff --git a/harvest.md b/harvest.md');
    expect(review).not.toMatch(/Simulated report|- plan\.md|Beds know their day|handoff/i);
    // A reviewer has no tools. A list of files to open would only mislead it, their names say that they exist.
    expect(review).toContain('Also in the project, not shown: ');
  }, 60_000);

  it('second step of a workflow: the notes of the first one, once and without the message around them', async () => {
    const f = fixture();
    const engine = f.useEngine(new WorkflowEngine(f.store, f.runner));
    const flow = f.store.createWorkflow({ projectId: f.project.id, name: 'Garden route', cardIds: [f.card.id], steps: [
      { id: 'write', columnId: f.columns[2]!.id, agentId: f.codex.id, requireApproval: false },
      { id: 'polish', columnId: f.columns[3]!.id, agentId: f.second.id, requireApproval: false }] });
    engine.setState({ id: flow.id, state: 'running' });
    const second = (await f.settled(2))[1]!;
    complete(second);
    expect(second).toContain('(step 2 of 2)');
    expect(second.split('- New: Beds know their day.\n- Use: harvestDay(bed)')).toHaveLength(2);
    expect(second).not.toContain('Simulated report');
    const [first] = runHandoffs(f.store, { projectId: f.project.id, cardId: f.card.id }).slice(-1);
    expect(first).toMatchObject({ finished: true, notes: { new: 'Beds know their day.', use: 'harvestDay(bed)', checked: '', open: '' } });
    // The reader of the card sees the message without the lines that are shown on their own.
    expect(localRunEvidence(f.store, { projectId: f.project.id, sessionId: first!.sessionId }).finalMessage).toBe('Simulated report of the working agent.');
  }, 60_000);

  it('an agent without a final message is asked to use the local tool, one without the tool is not asked', async () => {
    const f = fixture();
    const gemini = f.store.saveAgent({ name: 'Simulated Gemini', kind: 'gemini', command: 'gemini', args: [], model: null, enabled: true });
    const input = { cardId: f.card.id, agentId: gemini.id, mode: 'one-shot' as const, directCardStart: true };
    expect(f.runner.previewStart(input).text).not.toMatch(/handoff/i);
    const bridge = new AgentCardMetadataBridge(f.store, () => undefined);
    await bridge.start();
    cleanup.push(() => bridge.close());
    const runner = new SessionRunner(f.store, () => undefined, undefined, bridge);
    cleanup.push(() => runner.dispose());
    expect(runner.previewStart(input).text).toContain('leave a short handoff for whoever continues: POST {"handoff":');
    expect(runner.previewStart({ ...input, agentId: f.codex.id }).text.match(/short handoff/g)).toHaveLength(1);
  }, 40_000);

  it('project queue: whole package for the card it picks', async () => {
    const f = fixture();
    const engine = f.useEngine(new WorkflowEngine(f.store, f.runner));
    const template = f.store.createCard({ projectId: f.project.id, columnId: f.columns[4]?.id ?? f.columns[3]!.id, title: 'Vorlage' });
    const route = f.store.createWorkflow({ projectId: f.project.id, name: 'Garden route', cardIds: [template.id],
      steps: [{ id: 'write', columnId: f.columns[2]!.id, agentId: f.codex.id, requireApproval: false }] });
    const queue = new ProjectQueueEngine(f.store, engine);
    cleanup.push(() => queue.dispose());
    queue.setState({ projectId: f.project.id, state: 'running', templateWorkflowId: route.id });
    complete((await f.settled(1))[0]!);
  }, 40_000);

  it('another attempt: whole package plus the reason of a change since the last run', async () => {
    const f = fixture();
    const window = { cardId: f.card.id, agentId: f.codex.id, mode: 'one-shot' as const, directCardStart: true };
    f.runner.start(window);
    await f.settled(1);
    const key = { projectId: f.project.id, cardId: f.card.id };
    confirmTaskRevision(f.store, { ...key, title: f.card.title, description: 'Jedes Beet zeigt den Monat der Ernte.', reason: 'Tage sind zu genau.',
      expectedContentRevision: taskRevisionHistory(f.store, key).contentRevision });
    f.runner.start(window);
    const again = (await f.settled(2))[1]!;
    expect(again.split('Jedes Beet zeigt den Monat der Ernte.')).toHaveLength(2);
    expect(again).toContain('Tage sind zu genau.');
    expect(taskRevisionHistory(f.store, key).revisions[0]!.delivery).toBe('included');
    f.runner.start(window);
    expect((await f.settled(3))[2]).not.toContain('Tage sind zu genau.');
  }, 60_000);

  it('change of agent: the same parts plus the released passages', async () => {
    const f = fixture();
    const source = f.store.createSession({ cardId: f.card.id, agentId: f.codex.id });
    recordAgentHandoff(f.store, source.id, { new: 'Beds show their day.', open: 'Labels.' });
    f.store.finishSession(source.id, 'exited', 0);
    const preview = previewAgentHandoff(f.store, { projectId: f.project.id, cardId: f.card.id, sourceSessionId: source.id, targetAgentId: f.second.id, useWorktree: false });
    startAgentHandoff(f.store, f.runner, { preview, selected: preview.passages.map(({ id, fingerprint, text }) => ({ id, fingerprint, text })) });
    const text = (await f.settled(1))[0]!;
    complete(text);
    expect(text).toContain('### Letzter Kartenlauf');
    expect(text).toContain('### Übergabe des Agenten');
    expect(text).toContain('- New: Beds show their day.\n- Open: Labels.');
    expect(text.split('Beds show their day.')).toHaveLength(2);
  }, 40_000);

  it('card conversation: whole package plus earlier messages, the newest one last', async () => {
    const f = fixture();
    const key = { projectId: f.project.id, cardId: f.card.id, agentId: f.codex.id };
    const send = (text: string) => {
      const { token, route, checkout } = cardConversation(f.store, f.runner, key);
      sendCardMessage(f.store, f.runner, { ...key, token, route, text, useWorktree: checkout === 'worktree' });
    };
    send('Beginne mit Beet 1.');
    complete((await f.settled(1))[0]!);
    send('Jetzt Beet 2.');
    const followUp = (await f.settled(2))[1]!;
    complete(followUp);
    expect(followUp.indexOf('Beginne mit Beet 1.')).toBeLessThan(followUp.indexOf('Latest user request:\nJetzt Beet 2.'));
  }, 60_000);

  it('refuses a task that is too long before anything starts and names the surplus', () => {
    const f = fixture();
    f.store.updateCard({ id: f.card.id, description: 'd'.repeat(30_000) });
    const input = { cardId: f.card.id, agentId: f.codex.id, mode: 'one-shot' as const, useWorktree: true, directCardStart: true };
    const { surplus } = f.runner.previewStart(input);
    expect(surplus).toBeGreaterThan(0);
    expect(() => f.runner.start(input)).toThrow(`Der Startauftrag ist um ${surplus} Zeichen zu lang.`);
    expect(f.store.snapshot(f.project.id).sessions).toHaveLength(0);
    expect(f.store.cardWorktree(f.card.id)).toBeNull();
  });

  it('starts nothing on Windows when task and settings of the agent together are too long', () => {
    const f = fixture();
    const agent = f.store.saveAgent({ ...f.codex, args: Array.from({ length: 4 }, () => ['-c', `note=${'n'.repeat(900)}`]).flat() });
    f.store.updateCard({ id: f.card.id, description: 'd'.repeat(29_000) });
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
    expect(() => f.runner.start({ cardId: f.card.id, agentId: agent.id, mode: 'interactive' })).toThrow(/^Der Startauftrag ist um \d+ Zeichen zu lang\./);
    const [session] = f.store.snapshot(f.project.id).sessions;
    expect(session).toMatchObject({ state: 'failed', exitCode: null });
    expect(f.store.db.prepare('SELECT session_id FROM local_unstarted_sessions').pluck().all()).toEqual([session!.id]);
    expect(f.delivered()).toEqual([]);
  });
});

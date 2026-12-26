import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentCardMetadataBridge } from '../../src/main/agent-card-metadata-bridge';
import * as launchers from '../../src/main/agent-launcher';
import { SessionRunner } from '../../src/main/cli';
import { cardNeeds, changeNeeds } from '../../src/main/card-needs';
import { changeCreations } from '../../src/main/creations';
import { runHandoffs } from '../../src/main/run-handoff';
import { cardProof } from '../../src/main/run-proof';
import { openRuleSuggestions } from '../../src/main/rule-suggestions';
import { StudioStore } from '../../src/main/store';
import { localRunEvidence } from '../../src/main/local-session-report';
import { earlierTeamRun } from '../../src/main/team-shared-runs';
import { WorkflowEngine } from '../../src/main/workflows';

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => { vi.restoreAllMocks(); for (const done of cleanup.splice(0).reverse()) await done(); });

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args],
  { cwd, encoding: 'utf8', windowsHide: true }).trim();
const secret = 'ghp_' + 'a'.repeat(25);
const long = 'Every bed shows the day of its next harvest and keeps it after a restart. '.repeat(4).trim();
const report = `Done, the beds know their day.\n\n**Handoff**\n- **New:** ${long}\n- **Use:** harvestDay(bed)\n- **Checked:** npm test, 12 passed\n- **Open:** empty beds\n\n[JARVIS_STEP_DONE]\n`;

/** Plays `claude -p`: its answer on stdout, a note on stderr, an exit code. No real program and no model take part. */
function fixture(says: { answer?: string; note?: string; code?: number; waits?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-claude-report-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }));
  const repo = join(root, 'garden'), script = join(root, 'claude.cjs');
  mkdirSync(repo);
  writeFileSync(join(repo, 'plan.md'), 'Beds\n');
  git(repo, 'init', '-q'); git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'Baseline');
  const { answer = report, note = '', code = 0, waits = false } = says;
  const play = (answer: string) => writeFileSync(script, `if (process.argv[2] === '--version') { console.log('2.1.357 (Claude Code)'); process.exit(0); }
    process.stdout.write(${JSON.stringify(answer)});
    process.stderr.write(${JSON.stringify(note)});
    process.exitCode = ${code};
    ${waits ? 'setInterval(() => undefined, 1_000);' : ''}`);
  play(answer);
  vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: [script] });
  const store = new StudioStore(join(root, 'studio.sqlite'));
  cleanup.push(() => store.close());
  const project = store.createProject({ name: 'Garden', path: repo });
  const claude = store.saveAgent({ name: 'Simulated Claude', kind: 'claude', command: 'claude', args: [], model: null, enabled: true });
  const columns = store.snapshot(project.id).columns;
  const card = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Show harvest day' });
  let engine: WorkflowEngine | null = null, released = 0;
  const runner = new SessionRunner(store, () => undefined, (session, message) => engine?.onSessionFinished(session, message), null, null, undefined, null, undefined, () => { released++; });
  cleanup.push(async () => { runner.dispose(); await new Promise((resolve) => setTimeout(resolve, 200)); });
  const input = { cardId: card.id, agentId: claude.id, mode: 'one-shot' as const };
  const settled = (count = 1) => vi.waitFor(() => expect(released).toBeGreaterThanOrEqual(count), { interval: 50 });
  const run = async () => { const { id } = runner.start(input); await settled(); return store.session(id); };
  return { store, project, columns, card, claude, runner, input, run, settled, play,
    handoffs: () => runHandoffs(store, { projectId: project.id, cardId: card.id }), useEngine: (next: WorkflowEngine) => { engine = next; return next; } };
}

describe('the report of Claude Code in a run nobody watches', () => {
  it('reaches the card and the next agent as the four notes, without the wraps of a terminal', async () => {
    const f = fixture();
    expect(await f.run()).toMatchObject({ state: 'exited', exitCode: 0 });
    expect(f.handoffs()).toMatchObject([{ agentName: 'Simulated Claude', finished: true, notes: { new: long, use: 'harvestDay(bed)', checked: 'npm test, 12 passed', open: 'empty beds' } }]);
    expect(f.handoffs()[0]!.bare).toBeUndefined();
    const next = f.runner.previewStart(f.input).text;
    expect(next).toContain('- Use: harvestDay(bed)');
    expect(next).not.toContain('No report from the agent.');
    expect(next).not.toContain('Done, the beds know their day.');
  });

  it('is asked for in the last message, because no other command is allowed there', async () => {
    const f = fixture();
    const bridge = new AgentCardMetadataBridge(f.store, () => undefined);
    await bridge.start();
    cleanup.push(() => bridge.close());
    const runner = new SessionRunner(f.store, () => undefined, undefined, bridge);
    cleanup.push(() => runner.dispose());
    const asked = runner.previewStart(f.input).text;
    expect(asked).toContain('end your final message with a short handoff');
    expect(asked).not.toContain('POST {"handoff":');
    // Somebody watches here and can allow the command.
    expect(runner.previewStart({ ...f.input, mode: 'interactive' }).text).toContain('POST {"handoff":');
  });

  it('says what is still missing without leaving those lines in the report', async () => {
    const missing = 'Missing: sound | Explosion | src/boss.ts\nMissing: model | Truhe | Workspace.Chest\n', f = fixture({ answer: report.replace('**Handoff**', `${missing}\n**Handoff**`) });
    const { needId, creationId } = { needId: randomUUID(), creationId: randomUUID() }, change = (input: object) => changeNeeds(f.store, f.project.id, { cardId: f.card.id, ...input } as never);
    // Nobody uses all this in the project yet, so nobody asks for it.
    expect(f.runner.previewStart(f.input).text).not.toContain('Missing:');
    change({ action: 'addNeed', needId, kind: 'icon', name: 'Münze', wait: true });
    expect(() => f.runner.start(f.input)).toThrow('Es fehlt noch: „Münze“.');
    changeCreations(f.store, f.project.id, { action: 'keepCreation', creationId, kind: 'icon', name: 'Goldmünze', svg: '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="28"/></svg>' });
    changeCreations(f.store, f.project.id, { action: 'hangCreation', creationId, cardId: f.card.id, on: true, needId });
    const { text } = f.runner.previewStart(f.input);
    for (const words of ['- icon “Goldmünze”: ', '\nMissing: icon, picture, sound, model or map | ']) expect(text).toContain(words);
    expect(f.runner.previewStart({ ...f.input, mode: 'interactive' }).text).not.toContain('Missing:');
    // Left out for this start the icon cannot be in the project afterwards.
    f.runner.start({ ...f.input, leaveOut: ['creations'] });
    await f.settled();
    const found = [{ kind: 'sound', name: 'Explosion', reported: true, place: 'src/boss.ts' }, { kind: 'model', name: 'Truhe', reported: true, place: 'Workspace.Chest' }];
    expect(cardNeeds(f.store, f.card.id)).toMatchObject([{ id: needId, creationId }, ...found]);
    f.runner.start(f.input);
    await f.settled(2);
    expect(cardNeeds(f.store, f.card.id)).toMatchObject(found);
    // Where somebody watches, the agent says it through its local tool while it still runs.
    f.runner.noteMissing(f.runner.start(f.input).id, [{ kind: 'picture', name: 'Karte', place: 'map.png' }]);
    await f.settled(3);
    expect(cardNeeds(f.store, f.card.id)).toMatchObject([...found, { kind: 'picture', name: 'Karte', place: 'map.png' }]);
    expect(f.handoffs()[0]!.notes).toEqual({ new: long, use: 'harvestDay(bed)', checked: 'npm test, 12 passed', open: 'empty beds' });
    expect(JSON.stringify(f.store.db.prepare('SELECT * FROM session_local_reports').all())).not.toContain('Missing:');
  });

  it('tells its points and what is still missing apart, also when one stands inside the other', async () => {
    const said = 'Proof\nThe beds know their day | shown | command npm test | 12 passed\nMissing: sound | Explosion | src/boss.ts\nEmpty beds stay empty | open | nobody tried it\n';
    const f = fixture({ answer: report.replace('**Handoff**', `${said}\n**Handoff**`) }), creationId = randomUUID();
    changeCreations(f.store, f.project.id, { action: 'keepCreation', creationId, kind: 'icon', name: 'Goldmünze', svg: '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="28"/></svg>' });
    changeCreations(f.store, f.project.id, { action: 'hangCreation', creationId, cardId: f.card.id, on: true });
    const { text } = f.runner.previewStart(f.input);
    for (const words of ['\nMissing: icon, picture, sound, model or map | ', '\nProof\n']) expect(text).toContain(words);
    await f.run();
    expect(cardProof(f.store, f.card.id)?.points).toMatchObject([{ text: 'The beds know their day' }, { text: 'Empty beds stay empty', state: 'open', words: 'nobody tried it' }]);
    expect(cardNeeds(f.store, f.card.id)).toMatchObject([{ kind: 'sound', name: 'Explosion', reported: true, place: 'src/boss.ts' }]);
    expect(f.handoffs()[0]!.notes).toEqual({ new: long, use: 'harvestDay(bed)', checked: 'npm test, 12 passed', open: 'empty beds' });
    const kept = JSON.stringify(f.store.db.prepare('SELECT * FROM session_local_reports').all());
    for (const words of ['Missing:', 'Proof', 'nobody tried it']) expect(kept).not.toContain(words);
  });

  it('takes a rule out of the same list once the person has corrected the agent', async () => {
    const says = (rule: string) => report.replace('**Handoff**', `Proof\nThe beds know their day | shown | command npm test | 12 passed\n${rule}Missing: sound | Explosion | src/boss.ts\nEmpty beds stay empty | open | nobody tried it\n\n**Handoff**`);
    const f = fixture({ answer: says('') }), creationId = randomUUID();
    changeCreations(f.store, f.project.id, { action: 'keepCreation', creationId, kind: 'icon', name: 'Goldmünze', svg: '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="28"/></svg>' });
    changeCreations(f.store, f.project.id, { action: 'hangCreation', creationId, cardId: f.card.id, on: true });
    await f.run();
    f.play(says('Rule: Tage stehen immer als Datum da. | Tage immer als Datum\n'));
    const { id } = f.runner.start({ ...f.input, directCardStart: true, prompt: 'Bitte die Tage immer als Datum zeigen.' });
    await f.settled(2);
    expect(openRuleSuggestions(f.store, f.project.id)).toMatchObject([{ body: 'Tage stehen immer als Datum da.', words: 'Tage immer als Datum' }]);
    expect(cardProof(f.store, f.card.id)?.points).toMatchObject([{ text: 'The beds know their day' }, { text: 'Empty beds stay empty', state: 'open' }]);
    expect(cardNeeds(f.store, f.card.id)).toMatchObject([{ kind: 'sound', name: 'Explosion', reported: true }]);
    expect(f.handoffs()[0]!.notes).toEqual({ new: long, use: 'harvestDay(bed)', checked: 'npm test, 12 passed', open: 'empty beds' });
    expect(JSON.stringify(f.store.db.prepare('SELECT * FROM session_local_reports WHERE session_id = ?').all(id))).not.toContain('Rule:');
  });

  it('keeps what was missing when the run fails', async () => {
    const f = fixture({ code: 1 }), needId = randomUUID(), creationId = randomUUID();
    changeNeeds(f.store, f.project.id, { action: 'addNeed', needId, cardId: f.card.id, kind: 'icon', name: 'Münze', wait: false });
    changeCreations(f.store, f.project.id, { action: 'keepCreation', creationId, kind: 'icon', name: 'Münze', svg: '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="28"/></svg>' });
    changeCreations(f.store, f.project.id, { action: 'hangCreation', creationId, cardId: f.card.id, on: true, needId });
    expect(await f.run()).toMatchObject({ state: 'failed' });
    expect(cardNeeds(f.store, f.card.id)).toMatchObject([{ id: needId, creationId }]);
  });

  it('stays with the owner when the agent did not mark it for others', async () => {
    const f = fixture({ answer: 'The beds know their day.\n' });
    await f.run();
    expect(f.handoffs()).toMatchObject([{ bare: true, notes: { new: 'The beds know their day.', use: '', checked: '', open: '' } }]);
    expect(earlierTeamRun(f.store, f.card.id)).toMatchObject({ finished: true, notes: null });
  });

  it('goes to the team only with the marked lines', async () => {
    const f = fixture();
    await f.run();
    const shared = earlierTeamRun(f.store, f.card.id);
    expect(shared).toMatchObject({ onHost: true, notes: { use: 'harvestDay(bed)' } });
    expect(JSON.stringify(shared)).not.toContain('Done, the beds');
  });

  it('hides credentials and leaves out what the program wrote beside its answer', async () => {
    const f = fixture({ answer: `Handoff\nNew: Sign-in works.\nUse: Key ${secret}\n`, note: 'Synthetic warning of the program\n' });
    const { output } = await f.run();
    const [saved] = f.handoffs();
    expect(saved!.notes).toMatchObject({ new: 'Sign-in works.', open: '' });
    expect(JSON.stringify(saved)).not.toMatch(/ghp_|warning/);
    // The terminal of the card shows both, each line from its beginning.
    expect(output).toContain('Synthetic warning of the program\r\n');
    expect(output).toContain('Handoff\r\nNew: Sign-in works.\r\n');
  });

  it('does not take the words of a failed or stopped run for a report', async () => {
    const failed = fixture({ answer: 'API Error: Request rejected (429)\n', code: 1 });
    expect(await failed.run()).toMatchObject({ state: 'failed', output: 'API Error: Request rejected (429)\r\n' });
    expect(failed.handoffs()).toEqual([]);

    const stopped = fixture({ waits: true });
    const { id } = stopped.runner.start(stopped.input);
    await vi.waitFor(() => expect(stopped.store.session(id).output).toContain('[JARVIS_STEP_DONE]'));
    stopped.runner.stop(id);
    await stopped.settled();
    expect(stopped.store.session(id).state).toBe('stopped');
    expect(stopped.handoffs()).toEqual([]);
  });

  it('shows its closing answer among the results, but never what was only printed', async () => {
    const stream = (result: object) => [{ type: 'system', subtype: 'init', model: 'claude-opus-5-6', session_id: 'synthetic' }, result]
      .map(event => JSON.stringify(event)).join('\n') + '\n';
    const reported = async (answer: string, code = 0) => {
      const f = fixture({ answer, code });
      const { id } = await f.run();
      return localRunEvidence(f.store, { projectId: f.project.id, sessionId: id }).finalMessage;
    };
    expect(await reported(stream({ type: 'result', subtype: 'success', is_error: false, result: report })))
      .toMatch(/^Done, the beds know their day\.$/);
    expect(await reported(stream({ type: 'result', subtype: 'success', is_error: false, result: `Saved with ${secret}` }))).not.toContain('ghp_');
    expect(await reported(stream({ type: 'result', subtype: 'success', is_error: true, result: 'API Error' }), 1)).toBeUndefined();
    expect(await reported('The beds know their day.\n')).toBeUndefined();
  });

  it('carries a workflow on, also when the program adds a note after its answer', async () => {
    const f = fixture({ note: 'Synthetic warning of the program\n' });
    const engine = f.useEngine(new WorkflowEngine(f.store, f.runner));
    const second = f.store.saveAgent({ name: 'Second Claude', kind: 'claude', command: 'claude', args: [], model: null, enabled: true });
    const flow = f.store.createWorkflow({ projectId: f.project.id, name: 'Garden route', cardIds: [f.card.id], steps: [
      { id: 'write', columnId: f.columns[2]!.id, agentId: f.claude.id, requireApproval: false },
      { id: 'polish', columnId: f.columns[3]!.id, agentId: second.id, requireApproval: false }] });
    engine.setState({ id: flow.id, state: 'running' });
    await f.settled(2);
    await vi.waitFor(() => expect(f.store.workflow(flow.id).state).toBe('done'));
    expect(f.handoffs().map(({ agentName, notes }) => [agentName, notes?.use])).toEqual([['Second Claude', 'harvestDay(bed)'], ['Simulated Claude', 'harvestDay(bed)']]);
  });
});

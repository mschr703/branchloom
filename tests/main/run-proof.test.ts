import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import * as launchers from '../../src/main/agent-launcher';
import { AgentCardMetadataBridge } from '../../src/main/agent-card-metadata-bridge';
import { createCardCriterion, deleteCardCriterion } from '../../src/main/card-acceptance';
import { SessionRunner } from '../../src/main/cli';
import { removeFolder } from '../../src/main/remove-folder';
import { runHandoffs } from '../../src/main/run-handoff';
import { askedPoints, cardProof, proofLines, proofRequest, readClaims, recordClaims, rememberReader } from '../../src/main/run-proof';
import { StudioStore } from '../../src/main/store';
import { proofLine, takeProof } from '../../src/shared/run-proof';

afterEach(() => { vi.restoreAllMocks(); });

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args],
  { cwd, encoding: 'utf8', windowsHide: true }).trim();

/** What the simulated agent does: files it writes, commands with what they print, and its last message. */
interface Work { files?: Record<string, string>; commands?: { command: string; prints: string; fails?: boolean }[]; says?: string; code?: number }

/** Plays `claude -p` with its documented stream. No real program and no model take part. */
function fixture(...works: Work[]) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-run-proof-'));
  onTestFinished(() => removeFolder(root));
  const repo = join(root, 'garden'), script = join(root, 'claude.cjs'), plan = join(root, 'plan.json'), file = join(root, 'studio.sqlite');
  mkdirSync(repo);
  writeFileSync(join(repo, 'beds.ts'), 'export const beds = 3;\nexport const old = true;\n');
  git(repo, 'init', '-q'); git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'Baseline');
  writeFileSync(plan, JSON.stringify(works));
  writeFileSync(script, `const fs = require('node:fs');
    if (process.argv[2] === '--version') { console.log('2.1.357 (Claude Code)'); process.exit(0); }
    const [work = {}, ...later] = JSON.parse(fs.readFileSync(${JSON.stringify(plan)}, 'utf8'));
    fs.writeFileSync(${JSON.stringify(plan)}, JSON.stringify(later));
    const say = event => process.stdout.write(JSON.stringify(event) + '\\n');
    say({ type: 'system', subtype: 'init', model: 'claude-opus-5-6', tools: ['Bash'] });
    for (const [name, text] of Object.entries(work.files ?? {})) fs.writeFileSync(name, text);
    (work.commands ?? []).forEach(({ command, prints, fails }, id) => {
      say({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: String(id), name: 'Bash', input: { command } }] } });
      say({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: String(id), content: prints, is_error: !!fails }] } });
    });
    if (!work.code) say({ type: 'result', subtype: 'success', is_error: false, result: work.says ?? '', usage: { input_tokens: 1, output_tokens: 1 } });
    process.exitCode = work.code ?? 0;`);
  vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: [script] });
  let store = new StudioStore(file);
  const project = store.createProject({ name: 'Garden', path: repo });
  const claude = store.saveAgent({ name: 'Simulated Claude', kind: 'claude', command: 'claude', args: [], model: null, enabled: true });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Show harvest day' });
  let released = 0;
  const events: string[] = [];
  let runner = new SessionRunner(store, event => { events.push(event.type); }, undefined, null, null, undefined, null, undefined, () => { released++; });
  onTestFinished(async () => { runner.dispose(); await new Promise(resolve => setTimeout(resolve, 200)); store.close(); });
  const input = { cardId: card.id, agentId: claude.id, mode: 'one-shot' as const };
  const run = async (more: object = {}) => {
    const before = released, { id } = runner.start({ ...input, ...more });
    await vi.waitFor(() => expect(released).toBeGreaterThan(before), { interval: 50 });
    return store.session(id);
  };
  return { root, repo, project, card, claude, input, run, events, get runner() { return runner; }, get store() { return store; },
    want: (...texts: string[]) => { for (const text of texts) createCardCriterion(store, { cardId: card.id, text }); },
    points: () => cardProof(store, card.id)?.points, counts: () => store.snapshot(project.id).proofCounts,
    restart: () => { runner.dispose(); store.close(); store = new StudioStore(file); runner = new SessionRunner(store, () => undefined, undefined, null, null, undefined, null, undefined, () => { released++; }); } };
}
const handoff = 'Handoff\nNew: Beds show their day.\nUse: harvestDay(bed)\nChecked: npm test\nOpen: nothing';
const proof = (...lines: string[]) => ['I added the day.', '', 'Proof', ...lines, '', handoff, '[JARVIS_STEP_DONE]'].join('\n');

describe('the list of an agent at the end of its message', () => {
  it('is read with its places and taken out of the message', () => {
    const { claims, rest } = takeProof(`Done.\n\n**Proof**\n1 | shown | file src/beds.ts | day: 212 || null\n- 2 | shown | command: \`npm test\` | "12 passed"\n3 | open | no phone here\nBeds stay blank | shown | picture | the empty bed\n\n${handoff}`);
    expect(claims).toEqual([
      { point: 1, state: 'shown', source: 'file', where: 'src/beds.ts', words: 'day: 212 || null' },
      { point: 2, state: 'shown', source: 'command', where: 'npm test', words: '12 passed' },
      { point: 3, state: 'open', source: null, where: '', words: 'no phone here' },
      { point: 'Beds stay blank', state: 'shown', source: 'picture', where: '', words: 'the empty bed' },
    ]);
    expect(rest).toBe(`Done.\n\n${handoff}`);
  });

  it('may be a table or stand in a fence', () => {
    const rows = '| Point | State | Where | Words |\n|---|:---:|---|---|\n| 1 | shown | file a.ts | const a = 1; |';
    const read = [{ point: 1, state: 'shown', source: 'file', where: 'a.ts', words: 'const a = 1;' }];
    expect(takeProof(`## Proof\n\n${rows}\n\n${handoff}`)).toEqual({ claims: read, rest: handoff });
    expect(takeProof(`Proof:\n\`\`\`\n1 | shown | file a.ts | const a = 1;\n\`\`\`\n${handoff}`)).toEqual({ claims: read, rest: handoff });
  });

  it('leaves a message without one as it is', () => {
    for (const text of ['Proof of work is in the shop.', 'Proof\nNothing to say.', 'a | b | c', handoff]) expect(takeProof(text)).toEqual({ claims: [], rest: text });
    expect(proofLine('1 | perhaps | file a.ts | x')).toBeNull();
    expect(proofLine('x'.repeat(301) + ' | shown | file a.ts | x')).toBeNull();
  });
});

describe('the points of a card after a run', () => {
  it('are looked up where the agent says that they can be seen', async () => {
    const f = fixture({ files: { 'beds.ts': 'export const beds = 3;\nexport const harvestDay = 212;\n' },
      commands: [{ command: 'npm test', prints: 'Tests  12 passed (12)' }, { command: 'npm run lint', prints: '3 problems', fails: true }],
      says: proof('1 | shown | file beds.ts | export const harvestDay = 212;', '2 | shown | command npm test | 12 passed', '3 | shown | file beds.ts | export const beds = 3;',
        '4 | shown | command npm run lint | 3 problems', '5 | open | no phone here', '6 | shown | picture | the garden', '8 | shown | file other.ts | export const harvestDay = 212;') });
    f.want('Beds know their day', 'Tests are green', 'Beds are counted', 'No lint errors', 'Fits on a phone', 'Looks tidy', 'Never mentioned', 'Other file');
    expect(f.runner.previewStart(f.input).text).toContain('Show for every point under "Done when" that it is done');
    expect(await f.run()).toMatchObject({ state: 'exited' });
    expect(f.points()).toMatchObject([
      { text: 'Beds know their day', state: 'shown', source: 'file', where: 'beds.ts', words: 'export const harvestDay = 212;' },
      { text: 'Tests are green', state: 'shown', source: 'command', where: 'npm test', words: '12 passed' },
      // The line stood there before, so this work does not show it.
      { text: 'Beds are counted', state: 'unproven' },
      { text: 'No lint errors', state: 'unproven', why: 'failed' },
      { text: 'Fits on a phone', state: 'open', words: 'no phone here' },
      { text: 'Looks tidy', state: 'unproven', source: 'picture' },
      { text: 'Never mentioned', state: 'silent' },
      { text: 'Other file', state: 'unproven', where: 'other.ts' },
    ]);
    expect(f.counts()).toEqual({ [f.card.id]: { shown: 2, of: 8 } });
    expect(f.events).toContain('evidence');
    // People and the next agent get the message without the list.
    const [notes] = runHandoffs(f.store, { projectId: f.project.id, cardId: f.card.id });
    expect(notes!.notes).toMatchObject({ new: 'Beds show their day.', open: 'nothing' });
    expect(JSON.stringify(notes)).not.toContain('| shown |');
    f.restart();
    expect(cardProof(f.store, f.card.id)).toMatchObject({ agentName: 'Simulated Claude', outdated: false });
    expect(f.counts()).toEqual({ [f.card.id]: { shown: 2, of: 8 } });
  });

  it('are settled by the agent itself when nobody has written any, and stay the same for the next one', async () => {
    const f = fixture({ files: { 'beds.ts': 'export const day = 212;\n' }, says: proof('Every bed shows its day | shown | file beds.ts | export const day = 212;', 'Empty beds stay blank | open | not built yet') },
      { files: { 'blank.ts': 'export const blank = true;\n' }, says: proof('2 | shown | file blank.ts | export const blank = true;') });
    expect(f.runner.previewStart(f.input).text).toContain('Before you start, settle on one to 4 points');
    await f.run();
    expect(f.points()).toMatchObject([{ criterionId: null, text: 'Every bed shows its day', state: 'shown' }, { criterionId: null, text: 'Empty beds stay blank', state: 'open', words: 'not built yet' }]);
    expect(f.counts()).toEqual({ [f.card.id]: { shown: 1, of: 2 } });
    expect(f.runner.previewStart(f.input).text).toContain('This card is done when:\n1. Every bed shows its day\n2. Empty beds stay blank');
    await f.run();
    // Silence about the first point is no proof, even though an earlier run had one.
    expect(f.points()).toMatchObject([{ text: 'Every bed shows its day', state: 'silent' }, { text: 'Empty beds stay blank', state: 'shown' }]);
  });

  it('say nothing after a run that broke off or without a word about them', async () => {
    const f = fixture({ code: 1 }, { says: `Done.\n\n${handoff}` }, { says: `Done.\n\n${handoff}` });
    f.want('Beds know their day');
    expect(await f.run()).toMatchObject({ state: 'failed' });
    expect(cardProof(f.store, f.card.id)).toBeNull();
    expect(f.counts()).toBeUndefined();
    await f.run();
    expect(f.points()).toMatchObject([{ state: 'silent' }]);
    // Without any point there is nothing to be silent about.
    deleteCardCriterion(f.store, { cardId: f.card.id, criterionId: askedPoints(f.store, f.card.id)[0]!.criterionId! });
    f.store.db.prepare('DELETE FROM run_proofs').run();
    await f.run();
    expect(cardProof(f.store, f.card.id)).toBeNull();
  });

  it('count on the front of the card only as long as they belong to it', async () => {
    const f = fixture({ files: { 'beds.ts': 'export const day = 212;\n' }, says: proof('1 | shown | file beds.ts | export const day = 212;') });
    f.want('Beds know their day');
    await f.run();
    f.want('Beds keep it');
    expect(f.counts()).toEqual({ [f.card.id]: { shown: 1, of: 2 } });
    // Whoever only reads, like a reviewer, changes nothing about it.
    const reader = f.store.createSession({ cardId: f.card.id, agentId: f.claude.id });
    rememberReader(f.store, reader.id);
    f.store.finishSession(reader.id, 'exited', 0);
    expect(f.counts()).toEqual({ [f.card.id]: { shown: 1, of: 2 } });
    expect(proofLines(f.store, f.card.id)).toEqual(['Beds know their day: found in the change (beds.ts): export const day = 212;']);
    expect(proofLines(f.store, f.card.id, reader.id)).toEqual([]);
    const { id } = f.store.createSession({ cardId: f.card.id, agentId: f.claude.id });
    f.store.finishSession(id, 'stopped', null);
    expect(f.counts()).toBeUndefined();
    expect(proofLines(f.store, f.card.id)).toEqual([]);
    expect(cardProof(f.store, f.card.id)).toMatchObject({ outdated: true, points: [{ state: 'shown' }] });
  });

  it('never keep a secret that an agent copied', async () => {
    const secret = 'ghp_' + 'a'.repeat(25), f = fixture({ files: { 'beds.ts': `export const key = '${secret}';\n` }, says: proof(`1 | shown | file beds.ts | export const key = '${secret}';`) });
    f.want('Beds know their day');
    await f.run();
    expect(f.points()).toMatchObject([{ state: 'unproven', words: '' }]);
    expect(JSON.stringify(f.store.db.prepare('SELECT claims_json, points_json FROM run_proofs').all())).not.toContain(secret);
  });

  it('are not asked for where the run only reads', () => {
    const f = fixture();
    expect(f.runner.previewStart({ ...f.input, readOnly: true }).text).not.toContain('settle on one');
  });
});

describe('an agent that sends its handoff itself', () => {
  it('sends the lines beside it and learns what cannot be read', async () => {
    const f = fixture();
    f.want('Beds know their day');
    const bridge = new AgentCardMetadataBridge(f.store, () => undefined);
    await bridge.start();
    onTestFinished(() => bridge.close());
    const { id } = f.store.createSession({ cardId: f.card.id, agentId: f.claude.id });
    f.store.db.prepare('INSERT INTO run_proofs (session_id, asked_json, required) VALUES (?, ?, 1)').run(id, JSON.stringify(askedPoints(f.store, f.card.id)));
    expect(() => readClaims(['done'])).toThrow('This line of "proof" cannot be read: "done". Write it as: 1 | shown |');
    expect(() => readClaims([])).toThrow('1 to 30 texts');
    recordClaims(f.store, id, readClaims(['1 | open | no water']));
    recordClaims(f.store, id, []);
    expect(f.store.db.prepare('SELECT claims_json FROM run_proofs WHERE session_id = ?').pluck().get(id)).toContain('no water');
    expect(proofRequest(askedPoints(f.store, f.card.id), { tool: true })).toContain('Send the lines as "proof" (a list of texts) beside "handoff"');
    expect(readFileSync(join(f.repo, 'beds.ts'), 'utf8')).toContain('beds');
  });
});

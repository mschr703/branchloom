import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import * as launchers from '../../src/main/agent-launcher';
import { AgentCardMetadataBridge } from '../../src/main/agent-card-metadata-bridge';
import { createCardCriterion, deleteCardCriterion, updateCardCriterion } from '../../src/main/card-acceptance';
import { SessionRunner } from '../../src/main/cli';
import * as material from '../../src/main/design-review-material';
import { removeFolder } from '../../src/main/remove-folder';
import type { RobloxStudioBridge } from '../../src/main/roblox-studio-bridge';
import { runHandoffs } from '../../src/main/run-handoff';
import { askedPoints, cardProof, lookUpPoints, proofLines, proofRequest, readClaims, recordClaims, rememberAsked, rememberReader, settleProof } from '../../src/main/run-proof';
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
    (work.commands ?? []).forEach(({ command }, id) => {
      say({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: String(id), name: 'Bash', input: { command } }] } });
    });
    (work.commands ?? []).forEach(({ prints, fails }, id) => {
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
  const finish = vi.fn<RobloxStudioBridge['finish']>(async () => null);
  let runner = new SessionRunner(store, event => { events.push(event.type); }, undefined, null, null, undefined, null, undefined, () => { released++; },
    { finish } as unknown as RobloxStudioBridge);
  onTestFinished(async () => { runner.dispose(); await new Promise(resolve => setTimeout(resolve, 200)); store.close(); });
  const input = { cardId: card.id, agentId: claude.id, mode: 'one-shot' as const };
  const run = async (more: object = {}) => {
    const before = released, { id } = runner.start({ ...input, ...more });
    await vi.waitFor(() => expect(released).toBeGreaterThan(before), { interval: 50 });
    return store.session(id);
  };
  return { root, repo, project, card, claude, input, run, events, finish, get runner() { return runner; }, get store() { return store; },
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
  it('only offers a screenshot as evidence when the local run can actually attach it', () => {
    const f = fixture();
    f.want('Shows products and prices');
    const text = f.runner.previewStart(f.input).text;
    expect(text).toContain('shown | file');
    expect(text).not.toContain('shown | picture');
    expect(text).toContain('an exact line');
    const asked = askedPoints(f.store, f.card.id);
    expect(proofRequest(asked, { pictures: false })).not.toContain('shown | picture');
    expect(proofRequest(asked, { commands: false })).not.toContain('shown | command');
    expect(proofRequest(asked, { pictures: true })).toContain('BRANCHLOOM_DESIGN_SCREENSHOT');
    expect(proofRequest(asked, { studio: true, pictures: true })).toContain('shown | playtest');
    expect(proofRequest(asked, { studio: true, pictures: true })).not.toContain('shown | picture');
  });

  it('are looked up where the agent says that they can be seen', async () => {
    const f = fixture({ files: { 'beds.ts': 'export const beds = 3;\nexport const harvestDay = 212;\n' },
      commands: [{ command: 'npm test', prints: '> garden@1.0.0 test\n> vitest run\nTests  12 passed (12)' }, { command: 'npm run lint', prints: '3 problems', fails: true }],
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
    expect(f.counts()).toEqual({ [f.card.id]: { sessionId: cardProof(f.store, f.card.id)!.sessionId, shown: 2, of: 8 } });
    expect(f.events).toContain('evidence');
    // People and the next agent get the message without the list.
    const [notes] = runHandoffs(f.store, { projectId: f.project.id, cardId: f.card.id });
    expect(notes!.notes).toMatchObject({ new: 'Beds show their day.', open: 'nothing' });
    expect(JSON.stringify(notes)).not.toContain('| shown |');
    f.restart();
    expect(cardProof(f.store, f.card.id)).toMatchObject({ agentName: 'Simulated Claude', outdated: false });
    expect(f.counts()).toEqual({ [f.card.id]: { sessionId: cardProof(f.store, f.card.id)!.sessionId, shown: 2, of: 8 } });
  });

  it('keeps npm output with the correct JSONL tool even with parallel commands and misleading headers', async () => {
    const f = fixture({ commands: [{ command: 'npm test', prints: '> app@1.0.0 test\n> vitest run\n12 passed' },
      { command: 'npm run lint', prints: 'No lint errors' }],
      says: proof('1 | shown | command npm test | 12 passed', '2 | shown | command npm run lint | No lint errors',
        '3 | shown | command npm run lint | 12 passed', '4 | shown | command vitest run | 12 passed') });
    f.want('Tests', 'Lint', 'Other tool', 'Not a separate tool');
    await f.run();
    expect(f.points()?.map(point => point.state)).toEqual(['shown', 'shown', 'unproven', 'unproven']);
  });

  it('takes playtests from the Studio counter even when a place name itself says it was tested', async () => {
    const work = { says: proof('1 | shown | playtest | Bought a hat') };
    const f = fixture(work, work);
    f.want('Shop');
    const summary = { place: 'Shop 2-mal getestet', scripts: [], built: false, backup: null, saved: true, playing: false };
    f.finish.mockResolvedValueOnce({ ...summary, plays: 0 }).mockResolvedValueOnce({ ...summary, plays: 1 });
    expect((await f.run()).output).toContain('„Shop 2-mal getestet“: nicht im Spiel getestet.');
    expect(f.points()).toMatchObject([{ source: 'playtest', state: 'unproven' }]);
    await f.run();
    expect(f.points()).toMatchObject([{ source: 'playtest', state: 'shown' }]);
  });

  it('requires the full command, a successful last attempt and a quote from a single output line', async () => {
    const run = { command: 'npm test', good: true, output: ['Tests 12 passed (12)', 'Done'] };
    const check = async (commands: typeof run[], quote: string) => {
      const result = await lookUpPoints([{ criterionId: 'test', text: 'Green' }], readClaims(['1 | shown | command npm test | ' + quote]),
        { files: async () => null, commands, picture: () => false, playtest: false });
      return result[0]?.state;
    };
    expect(await check([run], '12 passed')).toBe('shown');
    expect(await check([{ ...run, command: 'npm test:lint' }], '12 passed')).toBe('unproven');
    expect(await check([{ ...run, command: 'echo npm test' }], '12 passed')).toBe('unproven');
    expect(await check([run, { ...run, good: false }], '12 passed')).toBe('unproven');
    expect(await check([run], '')).toBe('unproven');
    expect(await check([run], '12 passed (12) Done')).toBe('unproven');
  });

  it('ties identical wording to individual criteria and never transfers proof to a replacement', async () => {
    const f = fixture({ commands: [{ command: 'npm test', prints: '12 passed' }],
      says: proof('1 | shown | command npm test | 12 passed', '2 | shown | command npm test | 12 passed', 'Green | open | ambiguous') });
    f.want('Green', 'Green');
    const cardId = f.card.id, [first, second] = askedPoints(f.store, cardId).map(point => point.criterionId!);
    await f.run();
    expect(f.counts()?.[cardId]).toMatchObject({ shown: 2, of: 2 });
    expect(f.points()?.map(point => point.criterionId)).toEqual([first, second]);
    updateCardCriterion(f.store, { cardId, criterionId: first!, text: 'Different' });
    expect(f.counts()?.[cardId]).toMatchObject({ shown: 1, of: 2 });
    deleteCardCriterion(f.store, { cardId, criterionId: second! });
    f.want('Green');
    expect(f.counts()?.[cardId]).toBeUndefined();
    expect(proofLines(f.store, cardId)).toEqual([]);
    for (const { criterionId } of askedPoints(f.store, cardId)) deleteCardCriterion(f.store, { cardId, criterionId: criterionId! });
    expect(askedPoints(f.store, cardId)).toEqual([]);
    expect(f.counts()?.[cardId]).toBeUndefined();
  });

  it('counts only a quoted addition, even beyond the display budget', async () => {
    const f = fixture({ files: { 'beds.ts': 'export const beds = 3;\n' + '// padding\n'.repeat(37_000)
      + 'const day = 42;\nconst month = 12;\n' + ' '.repeat(450) + 'const season = "spring";\n' },
      says: proof('1 | shown | file beds.ts | export const old = true;', '2 | shown | file beds.ts | -export const old = true;',
        '3 | shown | file beds.ts | 42; const month', '4 | shown | file beds.ts | +const season = "spring";') });
    f.want('Deleted', 'Deleted with marker', 'Joined fragments', 'Added late');
    await f.run();
    expect(f.points()?.map(point => point.state)).toEqual(['unproven', 'unproven', 'unproven', 'shown']);
  });

  it('holds the checkout through a delayed diff and rejects a line added meanwhile by another session without a commit', async () => {
    const f = fixture({ files: { 'beds.ts': 'export const day = 12;\n' }, says: proof('1 | shown | file beds.ts | export const day = 212;') });
    f.want('Day');
    let resume!: () => void;
    const wait = new Promise<void>(resolve => { resume = resolve; });
    const read = material.addedLineContains;
    const delayed = vi.spyOn(material, 'addedLineContains').mockImplementationOnce(async (...args) => { await wait; return read(...args); });
    const first = f.run();
    try {
      await vi.waitFor(() => expect(delayed).toHaveBeenCalledOnce(), { interval: 50 });
      expect(() => f.runner.start(f.input)).toThrow('Git-Ergebnisaufnahme');
      // A runner in another process would not share the in-memory checkout gate.
      const other = f.store.createSession({ cardId: f.card.id, agentId: f.claude.id });
      writeFileSync(join(f.repo, 'beds.ts'), 'export const day = 212;\n');
      f.store.finishSession(other.id, 'exited', 0);
    } finally { resume(); }
    const session = await first;
    expect(f.runner.hasPendingSessionCapture(session.id)).toBe(false);
    expect(f.points()).toMatchObject([{ state: 'unproven' }]);
  });

  it('starts at this run, even when the previous agent added a neighbouring line on the same card', async () => {
    const day = 'export const day = 212;', season = 'export const season = "spring";';
    const f = fixture({ files: { 'beds.ts': day + '\n' }, says: proof('1 | shown | file beds.ts | ' + day) },
      { files: { 'beds.ts': day + '\n' + season + '\n' }, says: proof('1 | shown | file beds.ts | ' + day, '2 | shown | file beds.ts | ' + season) });
    f.want('Day', 'Season');
    const first = await f.run(), cwd = first.worktreePath ?? f.repo;
    expect(f.points()?.[0]?.state).toBe('shown');
    git(cwd, 'add', 'beds.ts'); git(cwd, 'commit', '-qm', 'Day');
    await f.run();
    expect(f.points()?.map(point => point.state)).toEqual(['unproven', 'shown']);
  });

  it('does not claim pre-existing work or new lines against an uncertain starting point', async () => {
    const before = 'export const existing = 12;', after = 'export const current = 24;';
    const f = fixture({ files: { 'beds.ts': before + '\n' }, says: proof('1 | shown | file beds.ts | ' + before) },
      { files: { 'beds.ts': before + '\n' + after + '\n' }, says: proof('1 | shown | file beds.ts | ' + before, '2 | shown | file beds.ts | ' + after) });
    f.want('Existing', 'New');
    await f.run();
    await f.run();
    expect(f.points()?.map(point => point.state)).toEqual(['unproven', 'unproven']);
  });

  it('are settled by the agent itself when nobody has written any, and stay the same for the next one', async () => {
    const f = fixture({ files: { 'beds.ts': 'export const day = 212;\n' }, says: proof('Every bed shows its day | shown | file beds.ts | export const day = 212;', 'Empty beds stay blank | open | not built yet') },
      { files: { 'blank.ts': 'export const blank = true;\n' }, says: proof('2 | shown | file blank.ts | export const blank = true;') });
    expect(f.runner.previewStart(f.input).text).toContain('Before you start, settle on one to 4 points');
    const first = await f.run(), cwd = first.worktreePath ?? f.repo;
    git(cwd, 'add', 'beds.ts'); git(cwd, 'commit', '-qm', 'First change');
    expect(f.points()).toMatchObject([{ criterionId: null, text: 'Every bed shows its day', state: 'shown' }, { criterionId: null, text: 'Empty beds stay blank', state: 'open', words: 'not built yet' }]);
    expect(f.counts()).toEqual({ [f.card.id]: { sessionId: cardProof(f.store, f.card.id)!.sessionId, shown: 1, of: 2 } });
    expect(f.runner.previewStart(f.input).text).toContain('This card is done when:\n1. Every bed shows its day\n2. Empty beds stay blank');
    await f.run();
    // Silence about the first point is no proof, even though an earlier run had one.
    expect(f.points()).toMatchObject([{ text: 'Every bed shows its day', state: 'silent' }, { text: 'Empty beds stay blank', state: 'shown' }]);
    f.want('Empty beds stay blank');
    expect(f.counts()?.[f.card.id]).toBeUndefined();
    expect(proofLines(f.store, f.card.id)).toEqual([]);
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

  it('keeps the original writer and launch name through two readers, even when one sends its own proof', async () => {
    const f = fixture({ commands: [{ command: 'npm test', prints: '12 passed' }], says: proof('1 | shown | command npm test | 12 passed') });
    f.want('Green');
    const writer = await f.run();
    f.store.saveAgent({ ...f.claude, name: 'Renamed' });
    for (const claims of [readClaims(['My review | shown | picture | my screenshot']), []]) {
      const reader = f.store.createSession({ cardId: f.card.id, agentId: f.claude.id });
      rememberReader(f.store, reader.id);
      recordClaims(f.store, reader.id, claims);
      f.store.finishSession(reader.id, 'exited', 0);
      expect(f.store.db.prepare('SELECT claims_json FROM run_proofs WHERE session_id = ?').pluck().get(reader.id)).toBeNull();
      expect(await settleProof(f.store, reader.id)).toBe(false);
      // A reader could already have points in a database from an older version.
      if (claims.length) f.store.db.prepare("UPDATE run_proofs SET points_json = '[]' WHERE session_id = ?").run(reader.id);
      expect(cardProof(f.store, f.card.id)).toMatchObject({ sessionId: writer.id, agentName: 'Simulated Claude', outdated: false });
      expect(f.counts()?.[f.card.id]).toEqual({ sessionId: writer.id, shown: 1, of: 1 });
    }
  });

  it('ignores a claim handed in before a stopped or failed process finished', async () => {
    const f = fixture();
    f.want('Green');
    for (const state of ['stopped', 'failed'] as const) {
      const session = f.store.createSession({ cardId: f.card.id, agentId: f.claude.id });
      rememberAsked(f.store, session.id, askedPoints(f.store, f.card.id));
      recordClaims(f.store, session.id, readClaims(['1 | shown | command npm test | 12 passed']));
      f.store.finishSession(session.id, state, state === 'stopped' ? null : 1);
      expect(await settleProof(f.store, session.id)).toBe(false);
      expect(cardProof(f.store, f.card.id)).toBeNull();
      expect(f.counts()).toBeUndefined();
    }
  });

  it('count on the front of the card only as long as they belong to it', async () => {
    const f = fixture({ files: { 'beds.ts': 'export const day = 212;\n' }, says: proof('1 | shown | file beds.ts | export const day = 212;') });
    f.want('Beds know their day');
    await f.run();
    f.want('Beds keep it');
    expect(f.counts()).toEqual({ [f.card.id]: { sessionId: cardProof(f.store, f.card.id)!.sessionId, shown: 1, of: 2 } });
    // Whoever only reads, like a reviewer, changes nothing about it.
    const reader = f.store.createSession({ cardId: f.card.id, agentId: f.claude.id });
    rememberReader(f.store, reader.id);
    f.store.finishSession(reader.id, 'exited', 0);
    expect(f.counts()).toEqual({ [f.card.id]: { sessionId: cardProof(f.store, f.card.id)!.sessionId, shown: 1, of: 2 } });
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

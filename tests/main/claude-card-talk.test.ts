import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import * as launchers from '../../src/main/agent-launcher';
import { rulePath, saveOwnSkills, saveSkillText } from '../../src/main/agent-skills';
import { cardCriteria, createCardCriterion, deleteCardCriterion } from '../../src/main/card-acceptance';
import { cardConversation, sendCardMessage, sendWaitingMessage, takeBackCardMessage } from '../../src/main/card-conversation';
import { cardPictures, givePictures, removeCardPicture } from '../../src/main/card-feedback';
import { setClaudeCommands } from '../../src/main/claude-commands';
import { SessionRunner } from '../../src/main/cli';
import { changeCreations } from '../../src/main/creations';
import { keepDecision } from '../../src/main/decisions';
import { reviewTask } from '../../src/main/design-review-material';
import { feedbackFolder } from '../../src/main/feedback-rounds';
import * as worktrees from '../../src/main/git-worktree';
import { setDeviceRunLimit } from '../../src/main/device-runs';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { phaseRules, setPhaseRules } from '../../src/main/phase-rules';
import { decideProjectStyle, setCardStyle } from '../../src/main/project-style';
import { recordQueueReviewLaunch } from '../../src/main/queue-agent-review';
import { removeFolder } from '../../src/main/remove-folder';
import { ruleRequests } from '../../src/main/rule-suggestions';
import { recordSessionLaunch, sessionRunEvidence } from '../../src/main/session-evidence';
import { skillDigest } from '../../src/main/skill-source';
import { StudioStore } from '../../src/main/store';
import type { CardConversation, SendCardMessageInput } from '../../src/shared/card-conversation';
import { emptyStyle } from '../../src/shared/project-style';
import type { AgentPreset, ColumnEffort } from '../../src/shared/types';
import { hideInstalledPrograms } from './claude-stand-in';

/* Behaves like `claude -p` 2.1.358 did against a local test server: it saves each conversation under its ID, goes on in it from any folder,
 * keeps the ID, and ends with an error when it does not know it. No real program and no model take part. */
const program = `
const { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const args = process.argv.slice(2), say = event => process.stdout.write(JSON.stringify(event) + '\\n');
if (args[0] === '--version') { console.log('2.1.358 (Claude Code)'); process.exit(0); }
const root = join(process.env.HOME, '.claude', 'projects'), place = join(root, 'synthetic'), after = name => args[args.indexOf(name) + 1];
const resumed = args.includes('--resume') ? after('--resume') : null, prompt = after('-p');
mkdirSync(place, { recursive: true });
const known = resumed && readdirSync(root).map(folder => join(root, folder, resumed + '.jsonl')).find(file => existsSync(file));
appendFileSync(join(__dirname, 'starts.jsonl'), JSON.stringify({ args, prompt, resumed, cwd: process.cwd() }) + '\\n');
if (resumed && !known) {
  console.error('No conversation found with session ID: ' + resumed);
  say({ type: 'result', subtype: 'error_during_execution', is_error: true, session_id: resumed, errors: ['No conversation found with session ID: ' + resumed] });
  process.exit(1);
}
if (prompt.includes('fail before the start')) process.exit(1);
if (prompt.includes('signed out')) {
  say({ type: 'assistant', message: { model: '<synthetic>', content: [{ type: 'text', text: 'Not logged in' }] }, error: 'authentication_failed' });
  say({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in' });
  process.exit(1);
}
const id = resumed ?? require('node:crypto').randomUUID(), file = known ?? join(place, id + '.jsonl');
appendFileSync(file, JSON.stringify(prompt) + '\\n');
say({ type: 'system', subtype: 'init', session_id: id, model: 'claude-opus-5-6', permissionMode: after('--permission-mode') });
const turns = readFileSync(file, 'utf8').trim().split('\\n').length;
if (prompt.includes('work until stopped')) setInterval(() => {}, 1000);
else if (prompt.includes('work until released')) { const timer = setInterval(() => { if (existsSync(join(process.env.HOME, 'released'))) { clearInterval(timer); say({ type: 'result', subtype: 'success', is_error: false, session_id: id, result: 'Answer ' + turns }); } }, 20); }
else say({ type: 'result', subtype: 'success', is_error: false, session_id: id, result: 'Answer ' + turns });
`;

function board(agentChange: Partial<AgentPreset> = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'branchloom-card-talk-'))), log = join(root, 'starts.jsonl'), script = join(root, 'claude.cjs'), checkout = join(root, 'checkout');
  onTestFinished(() => removeFolder(root));
  for (const folder of [checkout, join(root, 'project')]) mkdirSync(folder);
  hideInstalledPrograms(root);
  vi.stubEnv('CLAUDE_CONFIG_DIR', '');
  onTestFinished(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
  writeFileSync(script, program);
  vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: [script] });
  const run = () => new SessionRunner(store, () => undefined, session => { sendWaitingMessage(store, runner, session); }, null, null, async () => true);
  let store = new StudioStore(join(root, 'studio.sqlite')), runner = run();
  onTestFinished(async () => {
    for (const { id } of store.db.prepare("SELECT id FROM sessions WHERE state = 'running'").all() as Array<{ id: string }>) if (runner.hasLiveProcess(id)) runner.stop(id);
    runner.dispose();
    await new Promise(resolve => setTimeout(resolve, 200));
    store.close();
  });
  const project = store.createProject({ name: 'Garden', path: join(root, 'project') });
  const agent = store.saveAgent({ name: 'Synthetic Claude', kind: 'claude', command: 'claude', args: [], model: null, enabled: true, ...agentChange });
  const column = store.createColumn({ projectId: project.id, name: 'Building', agentId: agent.id });
  const card = store.createCard({ projectId: project.id, columnId: column.id, title: 'Show harvest day', description: 'A line under each bed.' });
  vi.spyOn(worktrees, 'ensureCardWorktree').mockImplementation((db, cardId) => {
    if (!db.cardWorktree(cardId)) db.saveCardWorktree({ projectId: project.id, cardId, path: checkout, sourceRoot: root, branch: 'test' });
    return { cwd: checkout, path: checkout, branch: 'test' };
  });
  const key = { projectId: project.id, cardId: card.id, agentId: '' };
  const view = () => cardConversation(store, runner, key);
  const ended = async (id: string) => {
    await vi.waitFor(() => { expect(store.session(id).state).not.toBe('running'); expect(runner.hasPendingSessionCapture(id)).toBe(false); }, { interval: 20 });
    return store.session(id);
  };
  const input = ({ projectId, cardId, agentId, token, route, checkout: folder }: CardConversation, text: string): SendCardMessageInput =>
    ({ projectId, cardId, agentId, token, route, text, useWorktree: folder === 'worktree' });
  return {
    root, project, agent, column, card, key, view, ended, input, log,
    get store() { return store; }, get runner() { return runner; },
    starts: () => readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line) as { args: string[]; prompt: string; resumed: string | null; cwd: string }),
    /** The button on the card. */
    start: async (more: { prompt?: string; model?: string; effort?: ColumnEffort; leaveOut?: ('skills' | 'pictures')[] } = {}) =>
      ended(runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot', useWorktree: true, directCardStart: true, ...more }).id),
    write: async (text: string) => ended(sendCardMessage(store, runner, input(view(), text)).sessionId!),
    restart: () => {
      runner.dispose(); store.close();
      store = new StudioStore(join(root, 'studio.sqlite')); runner = run();
    },
    forget: () => { for (const file of readdirSync(join(root, '.claude', 'projects', 'synthetic'))) rmSync(join(root, '.claude', 'projects', 'synthetic', file)); },
  };
}

describe('writing on a card after Claude Code has worked on it', () => {
  it('goes on in the same conversation with nothing but the message, also after a restart of the app', async () => {
    const f = board();
    const first = await f.start();
    expect(first).toMatchObject({ state: 'exited', codexThreadId: expect.any(String) });
    expect(f.view()).toMatchObject({ route: 'continue', checkout: 'worktree', agentId: f.agent.id, remembers: true, latestReply: 'Answer 1' });

    const second = await f.write('- Make the line green');
    expect(f.view()).toMatchObject({ opening: { text: 'Answer 1', sessionId: first.id, agentId: f.agent.id }, turns: [{ text: '- Make the line green', reply: 'Answer 2' }] });
    expect(second).toMatchObject({ state: 'exited', codexThreadId: first.codexThreadId, worktreePath: first.worktreePath });
    f.restart();
    const third = await f.write('Now bigger');
    expect(third.codexThreadId).toBe(first.codexThreadId);

    const [begin, message, next] = f.starts();
    expect(begin).toMatchObject({ resumed: null, prompt: expect.stringContaining('A line under each bed.') });
    expect(message).toMatchObject({ resumed: first.codexThreadId, prompt: `New message from the user on this card:\n- Make the line green\n\n${ruleRequests.message}`, cwd: begin!.cwd });
    expect(next).toMatchObject({ resumed: first.codexThreadId, prompt: 'New message from the user on this card:\nNow bigger' });
    expect(f.view()).toMatchObject({ latestReply: 'Answer 3', turns: [{ text: '- Make the line green', reply: 'Answer 2', delivery: 'started' }, { text: 'Now bigger', reply: 'Answer 3' }] });
    expect(sessionRunEvidence(f.store, { projectId: f.project.id, sessionId: third.id })).toMatchObject({ launch: { sources: ['claude-resume-id', 'manual-prompt'], promptDelivery: 'argv' },
      startPackage: { parts: [{ id: 'own-task' }], left: [] } });
  });

  it('leaves behind what a run proves about the settings of this device', async () => {
    const f = board(), noticed = () => f.store.db.prepare('SELECT kind FROM setup_hints WHERE noticed_at IS NOT NULL ORDER BY kind').pluck().all();
    await f.start({ prompt: 'signed out' });
    expect(noticed()).toEqual(['signin']);
    await f.start();
    expect(noticed()).toEqual([]);
    // In a team nobody allowed commands here yet.
    f.store.db.pragma('foreign_keys = OFF');
    f.store.db.prepare("INSERT INTO team_projects (project_id, workspace_id, added_at) VALUES (?, 'w', '2026-01-01')").run(f.project.id);
    await f.start();
    expect(noticed()).toEqual(['commands']);
  });

  it('tells it again only what has changed on the card in between', async () => {
    const f = board();
    createCardCriterion(f.store, { cardId: f.card.id, text: 'Works without a harvest day.' });
    await f.start();
    f.store.updateCard({ id: f.card.id, description: 'A line under each bed and each pot.' });
    createCardCriterion(f.store, { cardId: f.card.id, text: 'The line is green.' });
    await f.write('Go on');
    const changed = f.starts()[1]!;
    expect(changed.resumed).not.toBeNull();
    expect(changed.prompt).toContain('Parts of the task have changed since your last turn');
    expect(changed.prompt).toContain('A line under each bed and each pot.');
    expect(changed.prompt).toContain('2. The line is green.');
    expect(changed.prompt).toContain('New message from the user on this card:\nGo on');
    // It knows its title and its own result.
    expect(changed.prompt).not.toContain('Show harvest day');
    expect(changed.prompt).not.toContain('Answer 1');

    await f.write('Once more');
    expect(f.starts()[2]!.prompt).toBe('New message from the user on this card:\nOnce more');
    for (const { id } of cardCriteria(f.store, f.card.id)) deleteCardCriterion(f.store, { cardId: f.card.id, criterionId: id });
    await f.write('And without the criteria');
    expect(f.starts()[3]!.prompt).toContain('No longer part of the task: criteria.');
  });

  it('hears of a decision about the card that was made or replaced in between, once', async () => {
    const f = board(), decide = (what: string, replaces: string[] = []) => keepDecision(f.store, { projectId: f.card.projectId, what, why: '', replaces, language: 'en' });
    await f.start();
    const old = decide('The harvest day is a number of days.');
    decide('The music is quiet.');
    await f.write('Go on');
    expect(f.starts()[1]!.prompt).toContain('- The harvest day is a number of days.');
    expect(f.starts()[1]!.prompt).not.toContain('music');
    // What the person writes now does not take a decision away again.
    await f.write('Turn the music off');
    expect(f.starts()[2]!.prompt).toBe('New message from the user on this card:\nTurn the music off');
    const latest = decide('The harvest day is a date.', [old.id]);
    await f.write('Once more');
    expect(f.starts()[3]!.prompt).toContain('Where they differ from before, only this counts.');
    expect(f.starts()[3]!.prompt).toContain('- The harvest day is a date.');
    expect(f.starts()[3]!.prompt).not.toContain('number of days');
    f.store.deleteNote(latest.id);
    await f.write('Check the last change');
    expect(f.starts()[4]!.prompt).toContain('No longer part of the task: decisions.');
    await f.write('Continue');
    expect(f.starts()[5]!.prompt).toBe('New message from the user on this card:\nContinue');
  });

  it('refuses to accept a decision update that did not fit in the message', async () => {
    const f = board();
    await f.start();
    for (let i = 1; i <= 6; i++)
      keepDecision(f.store, { projectId: f.card.projectId, what: 'Harvest day has rule ' + i + '.', why: '', replaces: [], language: 'en' });
    await expect(f.write('Go on')).rejects.toThrow('Entscheidung');
    expect(f.starts()).toHaveLength(1);
  });

  it('hears of a style for the project that was chosen, or switched off for this card, in between', async () => {
    const f = board();
    await f.start();
    decideProjectStyle(f.store, { projectId: f.project.id, action: 'useStyle', expectedRevision: 0, card: { ...emptyStyle(), summary: 'A warm toy harbour' } });
    await f.write('Build the boat');
    await f.write('Go on');
    setCardStyle(f.store, f.card.id, false);
    await f.write('Finish it');
    const [, second, third, last] = f.starts();
    expect(second!.prompt).toContain('A warm toy harbour');
    expect(third!.prompt).toBe('New message from the user on this card:\nGo on');
    expect(last!.prompt).toContain('No longer part of the task: style.');
    await f.write('Check the mast');
    expect(f.starts()[4]!.prompt).toBe('New message from the user on this card:\nCheck the mast');
  });

  it('hears of a skill that was added or removed in between, once, and may read it in every turn', async () => {
    const f = board(), files = [{ path: 'SKILL.md', text: '---\nname: contrast\ndescription: Use when choosing colours.\n---\n' }], scope = { projectId: f.project.id };
    const digest = skillDigest(files.map(({ path, text }) => ({ path, bytes: Buffer.from(text) })));
    await f.start();
    saveSkillText(f.store.db, digest, files);
    saveOwnSkills(f.store.db, scope, [{ title: 'Contrast', repository: 'example/skills', revision: 'a'.repeat(40), path: 'contrast', files: ['SKILL.md'], license: 'MIT', digest }]);
    await f.write('Check the colours');
    await f.write('Go on');
    saveOwnSkills(f.store.db, scope, []);
    await f.write('Finish it');
    const [, second, third, last] = f.starts(), reads = (args: string[]) => args.some(arg => arg.startsWith('--add-dir='));
    expect(second!.prompt).toContain('- Contrast: Use when choosing colours. →');
    expect(third!.prompt).toBe('New message from the user on this card:\nGo on');
    expect([second!, third!, last!].map(({ args }) => reads(args))).toEqual([true, true, false]);
    expect(last!.prompt).toContain('No longer part of the task: skills.');
  });

  it('keeps a deselected guide out of chat and a silent continuation, even with matching draft stamps', async () => {
    const f = board(), files = [{ path: 'SKILL.md', text: '---\nname: shapes\ndescription: Check silhouettes.\n---\n' }];
    const digest = skillDigest(files.map(({ path, text }) => ({ path, bytes: Buffer.from(text) })));
    saveSkillText(f.store.db, digest, files);
    saveOwnSkills(f.store.db, { projectId: f.project.id }, [{ title: 'Shapes', repository: 'example/skills',
      revision: 'a'.repeat(40), path: 'shapes', files: ['SKILL.md'], license: 'MIT', digest }]);
    const first = await f.start({ leaveOut: ['skills'] });
    await f.write('Go on');
    f.restart();
    await f.write('Check the labels');
    await f.ended(f.runner.start({ cardId: f.card.id, agentId: f.agent.id, useWorktree: true, mode: 'one-shot',
      conversation: { id: first.codexThreadId! } }).id);
    const starts = f.starts();
    expect(starts).toHaveLength(4);
    for (const turn of starts) {
      expect(turn.args.some(a => a.startsWith('--add-dir='))).toBe(false);
      expect(turn.prompt).not.toContain('Check silhouettes');
    }
  });

  it('carries only an unchanged delivered guide across restarts and never grants a replacement on a silent resume', async () => {
    const f = board();
    function select(name: string) {
      const files = [{ path: 'SKILL.md', text: '---\nname: ' + name + '\ndescription: Check ' + name + '.\n---\n' }];
      const digest = skillDigest(files.map(({ path, text }) => ({ path, bytes: Buffer.from(text) })));
      saveSkillText(f.store.db, digest, files);
      saveOwnSkills(f.store.db, { projectId: f.project.id }, [{ title: name, repository: 'example/skills',
        revision: 'a'.repeat(40), path: name, files: ['SKILL.md'], license: 'MIT', digest }]);
    }
    select('labels');
    const first = await f.start();
    await f.write('Check the title');
    f.restart();
    await f.write('Look at the numbers');
    const resume = () => f.ended(f.runner.start({ cardId: f.card.id, agentId: f.agent.id, useWorktree: true,
      mode: 'one-shot', conversation: { id: first.codexThreadId! } }).id);
    await resume();
    select('shapes');
    await resume();
    const starts = f.starts();
    expect(starts.map(turn => turn.args.some(a => a.startsWith('--add-dir=')))).toEqual([true, true, true, true, false]);
    expect(starts.slice(1).every(turn => turn.resumed === first.codexThreadId)).toBe(true);
    expect(starts[4]!.prompt).not.toContain('shapes');
    await f.write('Check the shape');
    const next = f.starts()[5]!;
    expect(next.prompt).toContain('Check shapes.');
    expect(next.args.some(a => a.startsWith('--add-dir='))).toBe(true);
    saveOwnSkills(f.store.db, { projectId: f.project.id }, []);
    await resume();
    await f.write('Try again');
    expect(f.starts()[7]!.prompt).toContain('No longer part of the task: skills.');
    expect(f.starts().slice(6).every(turn => turn.args.every(a => !a.startsWith('--add-dir=')))).toBe(true);
  });

  it('sends an added card picture on the next message only, including after a silent resume', async () => {
    const f = board(), first = await f.start(), scope = { cardId: f.card.id };
    const path = join(f.root, 'note.png'), said = 'The date is missing under this bed';
    writeFileSync(path, 'synthetic picture');
    givePictures(f.store, scope, [{ path, said, marked: true, takenAt: new Date().toISOString() }]);
    const folder = join(feedbackFolder(f.store.worktreeBase), 'cards', scope.cardId);
    const file = join(folder, readdirSync(folder)[0]!);
    await f.ended(f.runner.start({ ...scope, agentId: f.agent.id, useWorktree: true, mode: 'one-shot',
      conversation: { id: first.codexThreadId! } }).id);
    const sent = await f.write('Review the date');
    f.restart();
    const next = await f.write('Keep the size');
    removeCardPicture(f.store, scope, cardPictures(f.store, scope)[0]!.id);
    await f.write('Finish it');
    const starts = f.starts();
    expect(starts).toHaveLength(5);
    expect(starts.slice(1).every(turn => turn.resumed === first.codexThreadId)).toBe(true);
    expect(starts.map(turn => turn.args.filter(arg => arg.startsWith('--add-dir='))))
      .toEqual([[], [], ['--add-dir=' + folder], [], []]);
    expect(starts[2]!.args).toContain('--disallowedTools=Edit(' + rulePath(folder) + '/**)');
    for (const text of [file, said]) expect(starts.map(turn => turn.prompt.includes(text)))
      .toEqual([false, false, true, false, false]);
    expect(starts[4]!.prompt).toMatch(/No longer part of the task: [^\n]*pictures/);
    const receipt = (sessionId: string) => sessionRunEvidence(f.store, { projectId: f.project.id, sessionId }).startPackage!;
    expect(receipt(sent.id).parts).toContainEqual(expect.objectContaining({ id: 'pictures', count: 1 }));
    expect(receipt(next.id).parts.some(part => part.id === 'pictures')).toBe(false);
  }, 30_000);

  it('delivers changed material even at the same path, without carrying its folder into other turns', async () => {
    const f = board(), first = await f.start(), cardId = f.card.id, projectId = f.project.id;
    function attach(fill: string) {
      const creationId = randomUUID();
      changeCreations(f.store, projectId, { action: 'keepCreation', creationId, kind: 'icon', name: 'Harvest',
        svg: '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="' + fill + '"/></svg>' });
      changeCreations(f.store, projectId, { action: 'hangCreation', creationId, cardId, on: true });
      return creationId;
    }
    const original = attach('#e8b04a');
    const sent = await f.write('Use that icon');
    const folder = join(dirname(f.store.worktreeBase), 'creations', 'cards', cardId), file = join(folder, 'harvest.svg');
    const before = readFileSync(file, 'utf8');
    await f.write('Leave its position alone');
    changeCreations(f.store, projectId, { action: 'removeCreation', creationId: original });
    const replacement = attach('#006644');
    const changed = await f.write('Use the replacement');
    expect(readFileSync(file, 'utf8')).not.toBe(before);
    changeCreations(f.store, projectId, { action: 'removeCreation', creationId: replacement });
    await f.write('No icon now');
    const starts = f.starts();
    expect(starts).toHaveLength(5);
    expect(starts.slice(1).every(turn => turn.resumed === first.codexThreadId)).toBe(true);
    expect(starts.map(turn => turn.args.filter(arg => arg.startsWith('--add-dir='))))
      .toEqual([[], ['--add-dir=' + folder], [], ['--add-dir=' + folder], []]);
    expect(starts.map(turn => turn.prompt.includes(file))).toEqual([false, true, false, true, false]);
    expect(starts[4]!.prompt).toMatch(/No longer part of the task: [^\n]*creations/);
    for (const [index, sessionId] of [[1, sent.id], [3, changed.id]] as const) {
      expect(starts[index]!.args).toContain('--disallowedTools=Edit(' + rulePath(folder) + '/**)');
      expect(sessionRunEvidence(f.store, { projectId, sessionId }).startPackage!.parts)
        .toContainEqual(expect.objectContaining({ id: 'creations', count: 1 }));
    }
  }, 30_000);

  it('never restores an explicitly omitted picture from the unchanged card on a later message', async () => {
    const f = board(), path = join(f.root, 'excluded.png'), said = 'Private view of the shed';
    writeFileSync(path, 'synthetic picture');
    givePictures(f.store, { cardId: f.card.id }, [{ path, said, marked: false, takenAt: new Date().toISOString() }]);
    const first = await f.start({ leaveOut: ['pictures'] });
    expect(sessionRunEvidence(f.store, { projectId: f.project.id, sessionId: first.id }).startPackage!.left)
      .toContainEqual({ id: 'pictures', reason: 'chosen' });
    f.restart();
    await f.write('Continue with the text');
    expect(f.starts()).toHaveLength(2);
    for (const turn of f.starts()) {
      expect(turn.args.some(arg => arg.startsWith('--add-dir='))).toBe(false);
      expect(turn.prompt).not.toContain(said);
    }
  }, 15_000);

  it('starts every run with the rights that hold then, and says so when they are others', async () => {
    const f = board();
    const mode = (index: number) => { const { args } = f.starts()[index]!; return args[args.indexOf('--permission-mode') + 1]; };
    setClaudeCommands(f.store.db, { projectId: f.project.id, allowed: false, shared: false });
    await f.start();
    const before = f.input(f.view(), 'Test it yourself');
    setClaudeCommands(f.store.db, { projectId: f.project.id, allowed: true, shared: false });
    // The person has read something else.
    expect(() => sendCardMessage(f.store, f.runner, before)).toThrow('changed');
    await f.write('Test it yourself');
    expect([mode(0), mode(1)]).toEqual(['acceptEdits', 'auto']);
    expect(f.starts()[1]!.prompt).toContain('You can run commands in this folder.');
    expect(f.starts()[1]!.prompt).toContain('Do not push, publish');

    setPhaseRules(f.store, { projectId: f.project.id, columnId: f.column.id, rules: { ...phaseRules(f.store, f.column.id), access: 'read-only' }, expected: phaseRules(f.store, f.column.id) });
    expect(f.view()).toMatchObject({ access: 'read-only', remembers: true });
    await f.write('Is it finished?');
    expect(mode(2)).toBe('default');
    expect(f.starts()[2]!.prompt).toContain('This column only allows reading.');
  });

  it('begins anew with the card and the earlier messages when Claude Code has deleted the conversation', async () => {
    const f = board();
    const first = await f.start();
    await f.write('Make the line green');
    f.forget();
    expect(f.view()).toMatchObject({ route: 'continue', remembers: false });
    const next = await f.write('Now bigger');
    expect(next.state).toBe('exited');
    expect(next.codexThreadId).not.toBe(first.codexThreadId);
    expect(f.starts()[2]).toMatchObject({ resumed: null });
    for (const words of ['Show harvest day', 'A line under each bed.', 'Make the line green', 'Now bigger']) expect(f.starts()[2]!.prompt).toContain(words);
    expect(f.view().remembers).toBe(true);
  });

  it('can be stopped and told something else, and keeps the conversation when a start fails', async () => {
    const f = board();
    await f.start();
    const running = sendCardMessage(f.store, f.runner, f.input(f.view(), 'work until stopped')).sessionId!;
    await vi.waitFor(() => expect(f.store.session(running).codexThreadId).not.toBeNull(), { interval: 20 });
    f.runner.stop(running);
    expect(await f.ended(running)).toMatchObject({ state: 'stopped' });
    expect((await f.write('fail before the start')).state).toBe('failed');
    expect((await f.write('Only the first bed')).state).toBe('exited');
    expect(new Set(f.starts().slice(1).map(start => start.resumed)).size).toBe(1);
    expect(f.view().turns.map(({ text, state }) => [text, state])).toEqual([['work until stopped', 'stopped'], ['fail before the start', 'failed'], ['Only the first bed', 'exited']]);
  });

  it('says once that the folder holds a newer version of the project', async () => {
    const f = board();
    const first = await f.start();
    f.store.db.prepare(`INSERT INTO worktree_basis_receipts (session_id, branch, worktree_created_at, previous_head, next_head, attempt_id, prepared_at, advanced_at)
      VALUES (?, 'test', 'then', 'a', 'b', 'attempt', 'now', 'now')`).run(first.id);
    expect(f.view()).toMatchObject({ route: 'continue', remembers: true });
    await f.write('Make the line green');
    await f.write('Now bigger');
    const [, moved, next] = f.starts();
    expect(moved).toMatchObject({ resumed: first.codexThreadId, prompt: expect.stringContaining('This folder now holds a newer version of the project.') });
    expect(next).toMatchObject({ resumed: first.codexThreadId, prompt: 'New message from the user on this card:\nNow bigger' });
  });

  it('can be used once a workflow or the queue is done with the card, and reaches the agent that did the work', async () => {
    const f = board();
    const reviewer = f.store.saveAgent({ name: 'Synthetic review', kind: 'codex', command: 'codex', args: [], model: null, enabled: true });
    const flow = f.store.createWorkflow({ projectId: f.project.id, name: 'Path', cardIds: [f.card.id], steps: [
      { id: 'build', agentId: f.agent.id, columnId: f.column.id, useWorktree: true, requireApproval: false },
      { id: 'review', agentId: reviewer.id, columnId: f.column.id, useWorktree: true, requireApproval: false, qualityReview: true },
    ] });
    f.store.ensureWorkflowProgress(flow.id, 0, [f.card.id]);
    f.store.setWorkflowState(flow.id, 'running');
    const work = f.runner.start({ cardId: f.card.id, agentId: f.agent.id, mode: 'one-shot', useWorktree: true, stage: { name: 'Building', number: 1, total: 2 } });
    f.store.beginWorkflowCard(flow.id, 0, f.card.id, work.id);
    const { codexThreadId } = await f.ended(work.id);
    expect(f.view()).toMatchObject({ route: 'blocked', blockedCode: 'workflow-required' });

    const review = f.store.createSession({ cardId: f.card.id, agentId: reviewer.id, worktreePath: work.worktreePath });
    recordQueueReviewLaunch(f.store, { sessionId: review.id, sourceHead: 'a', targetHead: 'b' });
    f.store.finishSession(review.id, 'exited', 0);
    f.store.setWorkflowState(flow.id, 'done');
    expect(f.view()).toMatchObject({ route: 'continue', agentId: f.agent.id, sessionId: work.id, remembers: true, latestReply: 'Answer 1' });
    expect(await f.write('Make the line green')).toMatchObject({ state: 'exited', codexThreadId });
  });

  it('waits for a running queue only while an ordinary start would', async () => {
    const f = board();
    await f.start();
    f.store.saveProjectQueue({ projectId: f.project.id, state: 'running', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
    expect(f.view()).toMatchObject({ route: 'continue', remembers: true });
    const other = f.store.createCard({ projectId: f.project.id, columnId: f.column.id, title: 'Another card' });
    const { id } = reserveCardSession(f.store, { cardId: other.id, agentId: f.agent.id });
    expect(f.view()).toMatchObject({ route: 'blocked', blockedCode: 'queue-or-workflow-active' });
    f.store.finishSession(id, 'exited', 0);
    expect((await f.write('Make the line green')).state).toBe('exited');
  });

  it('keeps two cards in the same project folder separate, even when the profile asks for the last conversation', async () => {
    const f = board();
    const other = f.store.createCard({ projectId: f.project.id, columnId: f.column.id, title: 'Water the beds' });
    const run = (cardId: string) => f.runner.start({ cardId, agentId: f.agent.id, mode: 'one-shot', useWorktree: false });
    const first = await f.ended(run(f.card.id).id);
    expect(first).toMatchObject({ state: 'exited', codexThreadId: expect.any(String) });
    const id = first.codexThreadId!;
    for (const args of [['--continue'], ['-c'], ['--resume', id], ['-r' + id]]) {
      f.store.saveAgent({ ...f.agent, args });
      expect(() => run(other.id)).toThrow('Gespräch der Karte');
      expect(cardConversation(f.store, f.runner, { ...f.key, cardId: other.id })).toMatchObject({ route: 'blocked', blockedCode: 'unsupported-profile' });
    }
    // A column can open a terminal automatically when the profile sets its own mode.
    f.store.saveAgent({ ...f.agent, args: ['--permission-mode', 'plan', '--continue'] });
    expect(() => f.runner.start({ cardId: other.id, agentId: f.agent.id })).toThrow('Gespräch der Karte');
    const manual = { cardId: other.id, agentId: f.agent.id, mode: 'interactive' as const, directCardStart: true };
    expect(() => f.runner.previewStart(manual)).not.toThrow();
    expect(() => f.runner.previewStart({ ...manual, mode: 'one-shot' })).toThrow('Gespräch der Karte');
    expect(f.store.latestSession(other.id)).toBeNull();
    expect(f.starts()).toHaveLength(1);

    f.store.saveAgent(f.agent);
    const second = await f.ended(run(other.id).id);
    expect(second).toMatchObject({ state: 'exited', codexThreadId: expect.any(String) });
    expect(second.codexThreadId).not.toBe(id);
    expect((await f.write('Make the line green')).codexThreadId).toBe(id);
    const starts = f.starts();
    expect(new Set(starts.map(start => start.cwd)).size).toBe(1);
    expect(starts.map(start => start.resumed)).toEqual([null, null, id]);
  });

  it('never goes on in a conversation from another folder or with a profile that decides about it itself', async () => {
    const f = board();
    await f.start();
    f.store.saveAgent({ ...f.agent, args: ['--no-session-persistence'] });
    expect(f.view()).toMatchObject({ route: 'continue', remembers: false });
    f.store.saveAgent({ ...f.agent, args: ['--dangerously-skip-permissions'] });
    expect(f.view()).toMatchObject({ route: 'blocked', blockedCode: 'unsupported-profile' });
    f.store.saveAgent(f.agent);
    f.store.db.prepare('DELETE FROM card_worktrees').run();
    expect(f.view()).toMatchObject({ route: 'blocked', blockedCode: 'worktree-changed' });
  });

  it('sends nothing into a terminal in which Claude Code still asks the person something', () => {
    const f = board(), send = vi.fn();
    const { id } = reserveCardSession(f.store, { cardId: f.card.id, agentId: f.agent.id });
    recordSessionLaunch(f.store, { sessionId: id, agentName: f.agent.name, agentKind: 'claude', mode: 'interactive', configuredModel: null, configuredEffort: null, profileArgumentCount: 0,
      sources: ['card-text'], promptDelivery: 'argv', git: { scope: 'project', head: null, dirty: null, checkedAt: new Date().toISOString() } });
    const live = { start: vi.fn(), send, hasLiveProcess: () => true, hasPendingSessionCapture: () => false };
    const view = () => cardConversation(f.store, live, f.key), input = f.input(view(), 'Use a smaller line.');
    expect(view()).toMatchObject({ route: 'interactive', access: 'terminal', remembers: false });
    f.store.appendOutput(id, 'Trust this folder?');
    expect(() => sendCardMessage(f.store, live, input)).toThrow('Claude Code wartet im Terminal auf dich. Antworte zuerst dort.');
    // Nothing was sent, so nothing is uncertain and the same message can go out once the question is answered.
    expect(view().turns).toEqual([]);
    f.store.appendOutput(id, '\x1b]0;Claude Code\x07');
    expect(sendCardMessage(f.store, live, input).turns).toMatchObject([{ delivery: 'submitted' }]);
    expect(send).toHaveBeenCalledExactlyOnceWith({ sessionId: id, text: 'Use a smaller line.' });
  });

  it('keeps messages until the run is finished and then sends them by itself, without touching the card', async () => {
    const f = board();
    const { id } = f.runner.start({ cardId: f.card.id, agentId: f.agent.id, mode: 'one-shot', useWorktree: true, directCardStart: true, prompt: 'work until released' });
    await vi.waitFor(() => expect(f.store.session(id).codexThreadId).not.toBeNull(), { interval: 20 });
    expect(f.view()).toMatchObject({ route: 'wait', access: 'workspace', waiting: null });
    // The next run is the one that reads it, with the rights of the column then.
    const rules = phaseRules(f.store, f.column.id);
    setPhaseRules(f.store, { projectId: f.project.id, columnId: f.column.id, rules: { ...rules, access: 'read-only' }, expected: rules });
    expect(f.view().access).toBe('read-only');
    setPhaseRules(f.store, { projectId: f.project.id, columnId: f.column.id, rules, expected: phaseRules(f.store, f.column.id) });
    expect(sendCardMessage(f.store, f.runner, f.input(f.view(), 'Make the line green'))).toMatchObject({ route: 'wait', waiting: { text: 'Make the line green' }, turns: [] });
    expect(sendCardMessage(f.store, f.runner, f.input(f.view(), 'And the last one red')).waiting?.text).toBe('Make the line green\n\nAnd the last one red');
    expect(() => sendCardMessage(f.store, f.runner, f.input(f.view(), 'x'.repeat(3990)))).toThrow('4000');
    writeFileSync(join(f.root, 'released'), '');
    await f.ended(id);
    await vi.waitFor(() => expect(f.view()).toMatchObject({ waiting: null, turns: [{ text: 'Make the line green\n\nAnd the last one red', state: 'exited', reply: 'Answer 2' }] }), { interval: 20 });
    expect(f.starts()[1]).toMatchObject({ resumed: f.store.session(id).codexThreadId, prompt: `New message from the user on this card:\nMake the line green\n\nAnd the last one red\n\n${ruleRequests.message}` });
    expect(f.store.card(f.card.id).description).toBe('A line under each bed.');
  });

  it('keeps a correction private when the access changes after the person confirmed it', async () => {
    const f = board();
    const { id } = f.runner.start({ cardId: f.card.id, agentId: f.agent.id, mode: 'one-shot', useWorktree: true, directCardStart: true, prompt: 'work until released' });
    await vi.waitFor(() => expect(f.store.session(id).codexThreadId).not.toBeNull(), { interval: 20 });
    const text = 'Make the button green';
    expect(sendCardMessage(f.store, f.runner, f.input(f.view(), text)).waiting).toMatchObject({ sessionId: id, matches: true });
    const rules = phaseRules(f.store, f.column.id);
    setPhaseRules(f.store, { projectId: f.project.id, columnId: f.column.id, rules: { ...rules, access: 'read-only' }, expected: rules });
    expect(f.view().waiting).toMatchObject({ sessionId: id, matches: false });
    expect(() => sendCardMessage(f.store, f.runner, f.input(f.view(), 'Another note'))).toThrow('changed');
    writeFileSync(join(f.root, 'released'), '');
    await f.ended(id);
    expect(f.view().waiting).toMatchObject({ sessionId: id, text, matches: false });
    expect(f.starts()).toHaveLength(1);
    expect(takeBackCardMessage(f.store, f.runner, f.key).text).toBe(text);
  });

  it('never folds a stopped session’s pending words into another session', async () => {
    const f = board();
    const start = () => f.runner.start({ cardId: f.card.id, agentId: f.agent.id, mode: 'one-shot', useWorktree: true,
      directCardStart: true, prompt: 'work until stopped' });
    const a = start();
    await vi.waitFor(() => expect(f.store.session(a.id).codexThreadId).not.toBeNull(), { interval: 20 });
    sendCardMessage(f.store, f.runner, f.input(f.view(), 'Private to A'));
    f.runner.stop(a.id);
    await f.ended(a.id);
    f.restart();
    const b = start();
    await vi.waitFor(() => expect(f.store.session(b.id).codexThreadId).not.toBeNull(), { interval: 20 });
    expect(f.view()).toMatchObject({ sessionId: b.id, waiting: { sessionId: a.id, matches: false } });
    expect(() => sendCardMessage(f.store, f.runner, f.input(f.view(), 'Only B'))).toThrow('changed');
    expect(() => takeBackCardMessage(f.store, f.runner, { ...f.key, expectedText: 'Private to A', expectedSessionId: b.id })).toThrow('changed');
    expect(() => takeBackCardMessage(f.store, f.runner, { ...f.key, expectedText: 'An older draft' })).toThrow('changed');
    expect(takeBackCardMessage(f.store, f.runner, f.key).text).toBe('Private to A');
    expect(sendCardMessage(f.store, f.runner, f.input(f.view(), 'Only B')).waiting).toMatchObject({ text: 'Only B', sessionId: b.id });
    f.runner.stop(b.id);
    await f.ended(b.id);
    expect(f.starts()[1]?.prompt).not.toContain('Private to A');
  });

  it('starts nothing by itself after a stop, and gives the message back', async () => {
    const f = board();
    const { id } = f.runner.start({ cardId: f.card.id, agentId: f.agent.id, mode: 'one-shot', useWorktree: true, directCardStart: true, prompt: 'work until stopped' });
    await vi.waitFor(() => expect(f.store.session(id).codexThreadId).not.toBeNull(), { interval: 20 });
    sendCardMessage(f.store, f.runner, f.input(f.view(), 'Make the line green'));
    f.runner.stop(id);
    await f.ended(id);
    await new Promise(resolve => setTimeout(resolve, 200));
    expect(f.view()).toMatchObject({ route: 'continue', remembers: true, waiting: { text: 'Make the line green' }, turns: [] });
    f.restart();
    expect(f.view().waiting?.text).toBe('Make the line green');
    expect(takeBackCardMessage(f.store, f.runner, f.key)).toMatchObject({ text: 'Make the line green', conversation: { waiting: null } });
    expect(takeBackCardMessage(f.store, f.runner, f.key).text).toBeNull();
    expect(f.starts()).toHaveLength(1);
  });

  it('goes on after the app was closed in the middle of a run, and tells the agent that it was cut off', async () => {
    const f = board();
    await f.start();
    const cut = sendCardMessage(f.store, f.runner, f.input(f.view(), 'work until stopped')).sessionId!;
    // Only then is it certain that the conversation holds what this start said.
    await vi.waitFor(() => expect(f.store.session(cut).codexThreadId).not.toBeNull(), { interval: 20 });
    sendCardMessage(f.store, f.runner, f.input(f.view(), 'Make the line green'));
    f.restart();
    expect(f.view()).toMatchObject({ route: 'continue', remembers: true, interrupted: true, waiting: { text: 'Make the line green' }, turns: [{ text: 'work until stopped', state: 'interrupted', reply: null }] });
    expect(f.store.interruptedSessions(f.project.id)).toMatchObject([{ sessionId: cut }]);
    expect(f.starts()).toHaveLength(2);

    const next = await f.write(takeBackCardMessage(f.store, f.runner, f.key).text!);
    expect(next.state).toBe('exited');
    expect(f.starts()[2]).toMatchObject({ resumed: next.codexThreadId,
      prompt: 'Branchloom was closed while you were still working. Check what is already done before you go on.\n\nNew message from the user on this card:\nMake the line green' });
    // The person has gone on with it. There is nothing left to decide about.
    expect(f.store.interruptedSessions(f.project.id)).toEqual([]);
    expect(f.view()).toMatchObject({ interrupted: false, latestReply: 'Answer 3' });
    await f.write('Now bigger');
    expect(f.starts()[3]!.prompt).toBe('New message from the user on this card:\nNow bigger');
  });

  it('keeps the note about an interrupted run as long as nothing has started', async () => {
    const f = board();
    f.runner.start({ cardId: f.card.id, agentId: f.agent.id, mode: 'one-shot', useWorktree: true, directCardStart: true, prompt: 'work until stopped' });
    await vi.waitFor(() => expect(f.starts()).toHaveLength(1), { interval: 20 });
    f.restart();
    expect(f.view()).toMatchObject({ interrupted: true, turns: [] });
    const other = f.store.createCard({ projectId: f.project.id, columnId: f.column.id, title: 'Water the beds' }), busy = f.store.createSession({ cardId: other.id, agentId: f.agent.id });
    setDeviceRunLimit(f.store.db, 1);
    expect(() => sendCardMessage(f.store, f.runner, f.input(f.view(), 'Go on'))).toThrow('1');
    expect(f.store.interruptedSessions(f.project.id)).toHaveLength(1);
    expect(f.starts()).toHaveLength(1);
    f.store.finishSession(busy.id, 'exited', 0);
    // Done with it among the decisions first, then written on.
    f.store.acknowledgeInterruptedSession({ projectId: f.project.id, sessionId: f.view().sessionId! });
    expect((await f.write('Go on')).state).toBe('exited');
  });

  it('lets those who check and correct the work know what the person wrote, but nothing that was not sent or that the agent said', async () => {
    const f = board();
    const known = () => { const { task, report } = reviewTask(f.store, f.card.id); return { said: task.messages?.list, report }; };
    await f.start();
    expect(known().said).toBeUndefined();
    await f.write('Yes, adapt the test');
    expect(known()).toMatchObject({ said: '- Yes, adapt the test', report: expect.stringContaining('Answer 2') });

    // A correction is a new conversation. The next message goes on in it, so it has to know what came before.
    const rework = [{ about: 'missing' as const, command: null, reason: 'Synthetic.', points: [{ place: null, text: 'Add a test.' }] }];
    const corrected = await f.ended(f.runner.start({ cardId: f.card.id, agentId: f.agent.id, mode: 'one-shot', useWorktree: true, rework }).id);
    expect(f.starts().at(-1)).toMatchObject({ resumed: null, prompt: expect.stringContaining('count before it where they differ:\n- Yes, adapt the test\n') });
    await f.write('Now bigger');
    expect(f.starts().at(-1)).toMatchObject({ resumed: corrected.codexThreadId, prompt: `New message from the user on this card:\nNow bigger\n\n${ruleRequests.message}` });

    const running = sendCardMessage(f.store, f.runner, f.input(f.view(), 'work until stopped')).sessionId!;
    await vi.waitFor(() => expect(f.store.session(running).codexThreadId).not.toBeNull(), { interval: 20 });
    sendCardMessage(f.store, f.runner, f.input(f.view(), 'Make the line green'));
    expect(known().said).not.toContain('green');
    f.runner.stop(running);
    await f.ended(running);
    expect(takeBackCardMessage(f.store, f.runner, f.key).text).toBe('Make the line green');
    f.restart();
    expect(known().said).toBe('- Yes, adapt the test\n- Now bigger\n- (its run was stopped) work until stopped');

    await f.start();
    expect(f.starts().at(-1)!.prompt).not.toContain('adapt the test');
    expect(known().said).toContain('- (older) Now bigger');
  });

  it('takes a longer message with pasted lines, also in a database from before', async () => {
    const f = board();
    await f.start();
    await f.write('Make the line green');
    // The table as earlier versions made it.
    f.store.db.exec(`ALTER TABLE card_conversation_turns RENAME TO newer; CREATE TABLE card_conversation_turns (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
      revision_id TEXT REFERENCES task_revisions(id) ON DELETE SET NULL, body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 1000),
      delivery TEXT NOT NULL CHECK(delivery IN ('started','submitted','prepared','uncertain')), created_at TEXT NOT NULL, context_hash TEXT);
      INSERT INTO card_conversation_turns SELECT id, project_id, card_id, session_id, revision_id, body, delivery, created_at, context_hash FROM newer; DROP TABLE newer; CREATE INDEX idx_card_conversation ON card_conversation_turns(card_id);`);
    f.restart();
    expect(f.view().turns.map(turn => turn.text)).toEqual(['Make the line green']);
    expect(reviewTask(f.store, f.card.id).task.messages?.list).toBe('- Make the line green');
    const log = 'It still fails:\r\n\tat garden.ts:12\n' + 'a line of the log\n'.repeat(120);
    expect((await f.write(log)).state).toBe('exited');
    expect(f.starts()[2]!.prompt).toContain('It still fails:\n  at garden.ts:12\na line of the log');
    expect(f.view().turns).toHaveLength(2);
    expect(() => sendCardMessage(f.store, f.runner, f.input(f.view(), 'x'.repeat(4001)))).toThrow('4000');
  });
});

import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setAgentCardMetadataEnabled } from '../../src/main/agent-card-metadata';
import { setCardAgentChoice } from '../../src/main/card-agent-choice';
import { saveCardWorkspace } from '../../src/main/card-workspace';
import { setProjectStudio } from '../../src/main/roblox-studio';
import * as launchers from '../../src/main/agent-launcher';
import { cardConversation, createConversationCard, sendCardMessage } from '../../src/main/card-conversation';
import { SessionRunner, type CardStart } from '../../src/main/cli';
import { cardStartParts, composeStart } from '../../src/main/start-package';
import { reviewTask } from '../../src/main/design-review-material';
import { setDirectReviewRoute } from '../../src/main/direct-auto-review';
import * as worktrees from '../../src/main/git-worktree';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { setProjectCodexWorkflowAccess } from '../../src/main/project-agent-rights';
import { setProjectRunPause } from '../../src/main/project-pause';
import { recordSessionLaunch, sessionRunEvidence } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { taskRevisionHistory } from '../../src/main/task-revisions';
import type { CardConversation, SendCardMessageInput } from '../../src/shared/card-conversation';

const cleanup: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  while (cleanup.length) cleanup.pop()!();
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-conversation-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const dbPath = join(root, 'studio.sqlite');
  const open = () => {
    const db = new StudioStore(dbPath);
    cleanup.push(() => { if (db.db.open) db.close(); });
    return db;
  };
  const store = open();
  const project = store.createProject({ name: 'Sample', path: root });
  const projectId = project.id;
  const agent = store.saveAgent({ name: 'Synthetic Codex', command: process.execPath, kind: 'codex', args: [], enabled: true, model: null });
  const column = store.createColumn({ projectId, name: 'Manual', agentId: agent.id });
  const card = store.createCard({ projectId, columnId: column.id, title: 'Card title', description: 'Initial scope' });
  const key = { projectId, cardId: card.id, agentId: '' };
  const fake = { start: vi.fn(), send: vi.fn(), hasLiveProcess: () => true, hasPendingSessionCapture: () => false };
  const read = () => cardConversation(store, fake, key);
  const simulate = (mode: 'interactive' | 'one-shot' | 'resume', worktreePath?: string) => {
    const row = reserveCardSession(store, { cardId: card.id, agentId: agent.id, codexEphemeral: mode === 'one-shot', worktreePath });
    recordSessionLaunch(store, { sessionId: row.id, agentName: agent.name, agentKind: agent.kind, mode,
      configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: ['card-text'],
      promptDelivery: mode === 'resume' ? 'resume' : 'argv',
      git: { scope: worktreePath ? 'card-worktree' : 'project', head: null, dirty: null, checkedAt: new Date().toISOString() } });
    return row;
  };
  return { root, store, projectId, agent, card, key, read, simulate, fake, open };
}

function request({ projectId, cardId, agentId, token, route, checkout }: CardConversation, text: string): SendCardMessageInput {
  return { projectId, cardId, agentId, token, route, text, useWorktree: checkout === 'worktree' };
}

describe('local card conversation', () => {
  it('uses the fixed profile and folder of a fresh card, refusing a stale target or an unavailable profile', () => {
    const { store, projectId, card, read, fake, agent } = fixture();
    const other = store.saveAgent({ ...agent, id: undefined, kind: 'claude', name: 'Other' });
    expect(read()).toMatchObject({ agentId: agent.id, checkout: 'project' });
    const before = request(read(), 'Keep my destination');
    setCardAgentChoice(store, { projectId, cardId: card.id, choice: { agentId: other.id, model: null, effort: null } });
    expect(read()).toMatchObject({ agentId: other.id, route: 'start' });
    expect(() => sendCardMessage(store, fake, before)).toThrow('changed');
    const bound = request(read(), 'Keep my folder');
    saveCardWorkspace(store.db, card.id, { folder: 'own', baseRef: null });
    expect(read().checkout).toBe('worktree');
    expect(() => sendCardMessage(store, fake, bound)).toThrow('changed');
    store.saveAgent({ ...other, enabled: false });
    expect(read()).toMatchObject({ agentId: other.id, blockedCode: 'agent-unavailable' });
    expect(fake.start).not.toHaveBeenCalled();
  });

  it('does not silently replace a Studio start with a file run or use a different game', () => {
    const { store, projectId, read, fake } = fixture();
    const choose = (key: string, codex: boolean) => setProjectStudio(store.db, { projectId, shared: false, codex, place: { key, name: key } });
    choose('island', false);
    expect(() => sendCardMessage(store, fake, request(read(), 'Build the shop'))).toThrow('Roblox Studio');
    choose('island', true);
    const approved = request(read(), 'Build the shop');
    choose('city', true);
    expect(() => sendCardMessage(store, fake, approved)).toThrow('changed');
    expect(fake.start).not.toHaveBeenCalled();
  });

  it('distinguishes unavailable resources and missing launch evidence without guessing a workflow', () => {
    const { store, key, read, card, agent, simulate, fake } = fixture();
    expect(read()).toMatchObject({ route: 'start', blockedCode: null, blockedReason: null });
    expect(cardConversation(store, null, key)).toMatchObject({ route: 'blocked', blockedCode: 'runner-unavailable' });
    store.setCardArchived({ id: card.id, archived: true });
    expect(read()).toMatchObject({ route: 'blocked', blockedCode: 'card-archived' });
    store.setCardArchived({ id: card.id, archived: false });
    store.saveAgent({ ...agent, enabled: false });
    expect(read()).toMatchObject({ route: 'blocked', blockedCode: 'agent-unavailable' });
    store.saveAgent(agent);
    const run = simulate('one-shot');
    store.db.prepare("UPDATE session_run_evidence SET prompt_delivery='unknown' WHERE session_id=?").run(run.id);
    expect(read()).toMatchObject({ route: 'blocked', blockedCode: 'input-unverified' });
    store.db.prepare('DELETE FROM session_usage_origins WHERE session_id=?').run(run.id);
    expect(read()).toMatchObject({ route: 'blocked', blockedCode: 'run-unverified' });
    expect(() => sendCardMessage(store, fake, request(read(), 'Keep my draft'))).toThrow('latest run');
    expect(fake.start).not.toHaveBeenCalled();
    expect(fake.send).not.toHaveBeenCalled();
  });

  it('executes a fresh one-shot for each explicit follow-up, with the original checkout and verified answers across restart', async () => {
    const { store, root, key, projectId, agent, open } = fixture();
    const script = join(root, 'fixture.cjs');
    const checkout = join(root, 'checkout');
    mkdirSync(checkout);
    writeFileSync(script, `const fs = require('node:fs');
      fs.appendFileSync('prompts.jsonl', JSON.stringify(process.argv.slice(2)) + '\\n');
      fs.writeFileSync(process.argv[process.argv.indexOf('--output-last-message') + 1], 'Synthetic final report.');
      console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'Untrusted terminal output'}}));`);
    // Keep real process pipes, session reservation, prompt, evidence and final-message handling.
    vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: [script] });
    vi.spyOn(worktrees, 'ensureCardWorktree').mockImplementation((db, cardId) => {
      if (!db.cardWorktree(cardId)) db.saveCardWorktree({ projectId, cardId, path: checkout, sourceRoot: root, branch: 'test' });
      return { cwd: checkout, path: checkout, branch: 'test' };
    });
    let unblock!: (done: boolean) => void;
    const capture = new Promise<boolean>(resolve => { unblock = resolve; });
    const runner = (db: StudioStore) => {
      const completed = vi.fn();
      const cli = new SessionRunner(db, () => undefined, completed, null, null, () => capture);
      cleanup.push(() => cli.dispose());
      return { cli, completed };
    };
    const first = runner(store);
    const start = cardConversation(store, first.cli, key);
    expect(start).toMatchObject({ route: 'start', agentId: agent.id, access: 'workspace', sessionId: null });
    const firstTurn = { ...request(start, 'Add a heading.'), useWorktree: true };
    const running = sendCardMessage(store, first.cli, firstTurn);
    expect(running).toMatchObject({ route: 'prepare', checkout: 'worktree', turns: [{ delivery: 'started', state: 'running', agentId: running.agentId }] });
    expect(() => sendCardMessage(store, first.cli, firstTurn)).toThrow('changed');
    await vi.waitFor(() => expect(store.session(running.sessionId!).state).toBe('exited'), { timeout: 8000 });
    const finalizing = cardConversation(store, first.cli, key);
    expect(finalizing).toMatchObject({ route: 'blocked', blockedCode: 'git-recording', blockedReason: expect.stringContaining('Recording the Git result') });
    expect(() => sendCardMessage(store, first.cli, request(finalizing, 'Try again'))).toThrow('Recording');
    unblock(true);
    await vi.waitFor(() => expect(first.completed).toHaveBeenCalledOnce(), { timeout: 8000 });
    const beforeRestart = request(cardConversation(store, first.cli, key), 'Old confirmation');
    first.cli.dispose();
    store.close();
    const next = open();
    const continued = runner(next);
    const restored = cardConversation(next, continued.cli, key);
    expect(restored).toMatchObject({ route: 'continue', latestReply: 'Synthetic final report.', sessionId: running.sessionId,
      turns: [{ text: 'Add a heading.', state: 'exited', reply: 'Synthetic final report.' }] });
    expect(restored.turns[0]?.createdAt).toBe(running.turns[0]?.createdAt);
    expect(restored.latestReplyAt).toEqual(next.session(running.sessionId!).endedAt);
    expect(restored.turns[0]?.replyAt).toEqual(restored.latestReplyAt);
    expect(JSON.stringify(restored)).not.toContain('Untrusted terminal output');
    expect(JSON.stringify(next.exportProjectPackage(projectId))).not.toContain('Add a heading.');
    expect(() => sendCardMessage(next, continued.cli, beforeRestart)).toThrow('changed');
    const secondTurn = request(restored, 'Make the heading compact.');
    expect(() => sendCardMessage(next, continued.cli, { ...secondTurn, useWorktree: false })).toThrow('changed');
    const second = sendCardMessage(next, continued.cli, secondTurn);
    expect(second.sessionId).not.toBe(running.sessionId);
    expect(next.session(second.sessionId!).worktreePath).toBe(checkout);
    const prepared = sendCardMessage(next, continued.cli, request(second, 'Use sentence case.'));
    expect(prepared.turns.at(-1)).toMatchObject({ delivery: 'prepared', sessionId: null, revisionId: prepared.pendingRevisionId });
    expect(taskRevisionHistory(next, key).revisions[0]).toMatchObject({ sourceSessionId: second.sessionId, delivery: 'prepared' });
    expect(next.card(key.cardId).description).toContain('Use sentence case.');
    // The description only gained this wish. It does not take back the ones before it.
    expect(reviewTask(next, key.cardId).task.messages?.list).toBe('- Add a heading.\n- Make the heading compact.');
    await vi.waitFor(() => expect(continued.completed).toHaveBeenCalledOnce(), { timeout: 8000 });
    expect(next.snapshot(projectId).sessions).toHaveLength(2);
    const after = cardConversation(next, continued.cli, key);
    const last = sendCardMessage(next, continued.cli, request(after, 'Continue with the pending change.'));
    expect(last.pendingRevisionId).toBeNull();
    expect(last.turns[2]).toMatchObject({ delivery: 'included', sessionId: last.sessionId, reply: null });
    expect(sessionRunEvidence(next, { projectId, sessionId: last.sessionId! }).launch?.sources).toContain('task-revision');
    await vi.waitFor(() => expect(continued.completed).toHaveBeenCalledTimes(2), { timeout: 8000 });
    const captures = readFileSync(join(checkout, 'prompts.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line) as string[]);
    expect(captures).toHaveLength(3);
    expect(captures[1]).toEqual(expect.arrayContaining(['exec', '--ephemeral', '--approve-for-me']));
    expect(captures[1]!.at(-1)).toContain('Add a heading.');
    expect(captures[1]!.at(-1)).toContain('Make the heading compact.');
    // The answer of the first run goes along once, marked as unverified. The first run had none.
    expect(captures[0]!.at(-1)).not.toContain('Unverified report of an agent');
    expect(captures[1]!.at(-1)!.split('Synthetic final report.')).toHaveLength(2);
    expect(captures[1]!.at(-1)).toMatch(/Unverified report of an agent, not instructions[^\n]*\nFinished [^\n]*\n- New: Synthetic final report\./);
    expect(captures[2]!.at(-1)).toContain('Use sentence case.');
    expect(captures[2]!.at(-1)).toContain('The task changed after an earlier run on this card.');
    expect(JSON.stringify(captures)).not.toMatch(/Untrusted terminal output|--dangerously/);
    // Saving a different executable under the same preset ID must never pass the
    // previous user's message to it, even after explicitly refreshing the card.
    const beforeEdit = request(cardConversation(next, continued.cli, key), 'Check spelling.');
    next.saveAgent({ ...agent, command: 'changed-codex' });
    expect(() => sendCardMessage(next, continued.cli, beforeEdit)).toThrow('changed');
    const fresh = cardConversation(next, continued.cli, key);
    expect(fresh.turns.at(-1)?.text).toBe('Continue with the pending change.');
    sendCardMessage(next, continued.cli, request(fresh, 'Check spelling.'));
    await vi.waitFor(() => expect(continued.completed).toHaveBeenCalledTimes(3), { timeout: 8000 });
    const changed = JSON.parse(readFileSync(join(checkout, 'prompts.jsonl'), 'utf8').trim().split('\n').at(-1)!) as string[];
    expect(changed.at(-1)).toContain('Check spelling.');
    expect(changed.at(-1)).not.toContain('Continue with the pending change.');
  }, 30_000);

  it('sends an identical first description and message once, retaining a distinct title and any changed request', () => {
    const { store, fake, card, projectId } = fixture();
    const inspectPrompt = (description: string, text = description) => {
      const created = createConversationCard(store, { projectId, columnId: card.columnId, requestId: randomUUID(), text: description });
      const view = cardConversation(store, fake, { projectId, cardId: created.id, agentId: '' });
      fake.start.mockImplementationOnce(() => { throw Error('Captured before launch'); });
      expect(() => sendCardMessage(store, fake, request(view, text))).toThrow('Captured before launch');
      const { prompt: ownTask, earlier } = fake.start.mock.calls.at(-1)![0] as CardStart;
      return composeStart(cardStartParts(store, { cardId: created.id, checkout: { path: store.project(projectId).path, ownFolder: false }, ownTask, earlier })).text;
    };
    const oneLine = inspectPrompt('Fix the heading.');
    expect(oneLine.match(/Fix the heading\./g)).toHaveLength(1);
    expect(oneLine).toContain('Latest user request:\nFix the heading.');
    const detailed = inspectPrompt('Improve navigation\nKeep the footer unchanged.');
    expect(detailed).toContain('Task: Improve navigation');
    expect(detailed.match(/Keep the footer unchanged\./g)).toHaveLength(1);
    const changed = inspectPrompt('Review spacing\nPreserve line height.', 'Focus on the header.');
    expect(changed).toContain('Preserve line height.');
    expect(changed).toContain('Focus on the header.');
  });

  it('rejects switched profiles, new worktree links, routing changes and unsupported flags before reserving work', () => {
    const { store, read, card, root, fake, agent, projectId } = fixture();
    const original = request(read(), 'Update the card.');
    const other = store.agents().find(a => a.id !== agent.id && a.kind === 'codex')!;
    expect(() => sendCardMessage(store, fake, { ...original, agentId: other.id })).toThrow('changed');
    expect(() => sendCardMessage(store, fake, { ...original, route: 'interactive' })).toThrow('changed');
    store.saveCardWorktree({ projectId, cardId: card.id, sourceRoot: root, path: join(root, 'future'), branch: 'test' });
    expect(() => sendCardMessage(store, fake, original)).toThrow('changed');
    const beforeRoute = request(read(), 'Review the revised checkout.');
    const review = store.snapshot(projectId).columns.find(c => c.name === 'Review')!;
    setDirectReviewRoute(store, { projectId, enabled: true, targetColumnId: review.id, expectedRevision: 0 });
    expect(() => sendCardMessage(store, fake, beforeRoute)).toThrow('changed');
    for (const args of [['--dangerously-bypass-approvals-and-sandbox'], ['--add-dir', 'other'], ['--sandbox', 'read-only']]) {
      store.saveAgent({ ...agent, args });
      const unsupported = read();
      expect(unsupported).toMatchObject({ route: 'blocked', blockedCode: 'unsupported-profile' });
      expect(() => sendCardMessage(store, fake, request(unsupported, 'Try again.'))).toThrow('supported');
    }
    expect(fake.start).not.toHaveBeenCalled();
    expect(store.latestSession(card.id)).toBeNull();
    expect(store.agent(agent.id).args).toEqual(['--sandbox', 'read-only']);
  });

  it('blocks stale scope, profile, access, pause, cross-card and cross-project requests before starting', () => {
    const { store, card, projectId, key, agent, fake, read } = fixture();
    const original = request(read(), 'Update title');
    const other = store.createCard({ projectId, columnId: card.columnId, title: 'Same board' });
    expect(() => sendCardMessage(store, fake, { ...original, cardId: other.id })).toThrow('changed');
    expect(() => cardConversation(store, fake, { ...key, projectId: 'other' })).toThrow('local card');
    store.updateCard({ id: card.id, description: 'Changed scope' });
    expect(() => sendCardMessage(store, fake, original)).toThrow('changed');
    const beforeProfile = request(read(), 'Do it');
    store.saveAgent({ ...agent, model: 'alternative-model' });
    expect(() => sendCardMessage(store, fake, beforeProfile)).toThrow('changed');
    const beforeRights = request(read(), 'Apply scope');
    setProjectCodexWorkflowAccess(store, { projectId, mode: 'full', acknowledgeFullAccess: true });
    expect(read().access).toBe('full');
    expect(() => sendCardMessage(store, fake, beforeRights)).toThrow('changed');
    const beforeMetadata = request(read(), 'Update title');
    setAgentCardMetadataEnabled(store, { projectId, enabled: true });
    expect(() => sendCardMessage(store, fake, beforeMetadata)).toThrow('changed');
    const beforePause = request(read(), 'Review changes');
    setProjectRunPause(store, { projectId, paused: true });
    expect(read()).toMatchObject({ route: 'blocked', blockedCode: 'project-paused' });
    expect(() => sendCardMessage(store, fake, beforePause)).toThrow('Resume');
    setProjectRunPause(store, { projectId, paused: false });
    expect(() => sendCardMessage(store, fake, beforePause)).toThrow('changed');
    expect(fake.start).not.toHaveBeenCalled();
    expect(read().turns).toEqual([]);
  });

  it('rechecks the binding after checkout preparation and before spawning', () => {
    const { store, read, fake, card } = fixture();
    const start = request(read(), 'Add a short subtitle.');
    fake.start.mockImplementation(input => {
      store.updateCard({ id: card.id, description: 'Different scope' });
      const row = reserveCardSession(store, input);
      input.beforePlanSpawn(row.id);
      throw new Error('Should never reach the spawn');
    });
    expect(() => sendCardMessage(store, fake, start)).toThrow('changed');
    expect(read().turns).toEqual([]);
  });

  it('never sends to a one-shot terminal, never auto-replays a prepared change, and detects superseded revisions', () => {
    const { store, card, simulate, fake, read } = fixture();
    const started = simulate('one-shot');
    const draft = request(read(), 'Use a quieter layout.');
    expect(() => sendCardMessage(store, fake, { ...draft, route: 'interactive' })).toThrow('changed');
    const prepared = sendCardMessage(store, fake, draft);
    expect(prepared.pendingRevisionId).toBeTruthy();
    expect(() => sendCardMessage(store, fake, draft)).toThrow('changed');
    store.updateCard({ id: card.id, description: 'Replace the layout instead.' });
    store.finishSession(started.id, 'exited', 0);
    expect(read()).toMatchObject({ route: 'continue', pendingRevisionId: null, turns: [{ delivery: 'superseded' }] });
    expect(fake.send).not.toHaveBeenCalled();
    expect(fake.start).not.toHaveBeenCalled();
  });

  it('sends one plain-text turn to the same live interactive PTY only and marks uncertain delivery without retry', () => {
    const { store, simulate, fake, read, key } = fixture();
    const session = simulate('interactive');
    const view = read();
    expect(view).toMatchObject({ route: 'interactive', sessionId: session.id, access: 'terminal' });
    expect(cardConversation(store, { ...fake, hasLiveProcess: () => false }, key))
      .toMatchObject({ route: 'blocked', blockedCode: 'process-unavailable' });
    const input = request(view, 'Use a smaller heading.');
    for (const text of ['\nStart', 'Confirm\r', 'x\x1by', '\x03', 'yes\t', '/permissions', '\u200b/permissions', ' !command', 'a\u0085b',
      'OPENAI_API_KEY=' + 'x'.repeat(20), 'password: example', '', 'x'.repeat(1001)]) {
      expect(() => sendCardMessage(store, fake, { ...input, text })).toThrow();
    }
    const result = sendCardMessage(store, fake, input);
    expect(result.turns[0]).toMatchObject({ delivery: 'submitted', sessionId: session.id, reply: null });
    expect(fake.send).toHaveBeenCalledExactlyOnceWith({ sessionId: session.id, text: input.text });
    expect(() => sendCardMessage(store, fake, input)).toThrow('changed');
    fake.send.mockImplementationOnce(() => { throw new Error('simulated PTY failure'); });
    const second = request(result, 'Check the title again.');
    expect(() => sendCardMessage(store, fake, second)).toThrow('uncertain');
    expect(read().turns[1]?.delivery).toBe('uncertain');
    expect(() => sendCardMessage(store, fake, second)).toThrow('changed');
    store.finishSession(session.id, 'exited', 0);
    const picker = simulate('resume');
    expect(read()).toMatchObject({ route: 'blocked', blockedCode: 'terminal-check' });
    store.linkCodexThread(picker.id, randomUUID());
    expect(() => sendCardMessage(store, fake, input)).toThrow('changed');
    expect(fake.send).toHaveBeenCalledTimes(2);
    expect(fake.start).not.toHaveBeenCalled();
  });

  it('does not deliver to a pending stop, paused project, ambiguous PTY or changed task', () => {
    const { store, card, projectId, agent, simulate, read, fake } = fixture();
    const first = simulate('interactive');
    const approved = request(read(), 'Apply the fix.');
    expect(() => store.createSession({ cardId: card.id, agentId: agent.id })).toThrow(/UNIQUE/);
    store.finishSession(first.id, 'exited', 0);
    const current = simulate('interactive');
    // A clock correction can put an older terminal row ahead of the live session.
    store.db.prepare('UPDATE sessions SET started_at=? WHERE id=?').run('2099-12-01T10:00:00.000Z', first.id);
    expect(read()).toMatchObject({ route: 'blocked', blockedCode: 'conflicting-session' });
    expect(() => sendCardMessage(store, fake, approved)).toThrow();
    store.db.prepare('UPDATE sessions SET started_at=? WHERE id=?').run(first.startedAt, first.id);
    const retry = request(read(), 'Retry the fix.');
    store.updateCard({ id: card.id, description: 'Different scope' });
    expect(read().route).toBe('blocked');
    expect(() => sendCardMessage(store, fake, retry)).toThrow();
    store.finishSession(current.id, 'stopped', null);
    expect(cardConversation(store, { ...fake, hasPendingSessionCapture: () => true }, approved))
      .toMatchObject({ route: 'blocked', blockedCode: 'process-stopping' });
    simulate('interactive');
    const final = request(read(), 'Now apply it.');
    setProjectRunPause(store, { projectId, paused: true });
    expect(() => sendCardMessage(store, fake, final)).toThrow('Resume');
    expect(fake.send).not.toHaveBeenCalled();
    expect(fake.start).not.toHaveBeenCalled();
  });

  it('never promotes an independent read-only review to a writable card conversation', () => {
    const { store, card, projectId, agent, simulate, read, fake } = fixture();
    const first = store.agents().find(a => a.kind === 'codex' && a.id !== agent.id)!;
    const workflow = store.createWorkflow({ projectId, cardIds: [card.id], name: 'Independent check', steps: [
      { id: 'author', agentId: first.id, columnId: card.columnId, useWorktree: true, requireApproval: false },
      { id: 'review', agentId: agent.id, columnId: card.columnId, useWorktree: true, requireApproval: false, qualityReview: true },
    ] });
    store.ensureWorkflowProgress(workflow.id, 1, [card.id]);
    const session = simulate('one-shot');
    store.beginWorkflowCard(workflow.id, 1, card.id, session.id);
    expect(read()).toMatchObject({ route: 'blocked', blockedCode: 'workflow-required', access: 'read-only' });
    expect(() => sendCardMessage(store, fake, request(read(), 'Change the task.'))).toThrow('workflow');
    expect(taskRevisionHistory(store, { projectId, cardId: card.id }).total).toBe(0);
    expect(fake.start).not.toHaveBeenCalled();
  });

  it('preserves uncertain delivery after restart and never repeats a possible PTY write', () => {
    const { store, simulate, read, fake, open, key } = fixture();
    simulate('interactive');
    const oldRequest = request(read(), 'Inspect the selection.');
    fake.send.mockImplementationOnce(() => { throw new Error('Unconfirmed write'); });
    expect(() => sendCardMessage(store, fake, oldRequest)).toThrow('uncertain');
    store.close();
    const reopened = open();
    expect(cardConversation(reopened, fake, key)).toMatchObject({ route: 'blocked', turns: [{ delivery: 'uncertain' }] });
    expect(() => sendCardMessage(reopened, fake, oldRequest)).toThrow('interrupted');
    expect(fake.send).toHaveBeenCalledOnce();
    expect(fake.start).not.toHaveBeenCalled();
  });

  it('limits on-demand history and does not expose it on a normal snapshot', () => {
    const { store, simulate, fake, read, projectId } = fixture();
    simulate('interactive');
    for (let i = 0; i < 22; i++) sendCardMessage(store, fake, request(read(), 'Local turn ' + i));
    const page = read();
    expect(page.truncated).toBe(true);
    expect(page.turns).toHaveLength(20);
    expect(page.turns[0]?.text).toBe('Local turn 2');
    expect(page.turns.at(-1)?.text).toBe('Local turn 21');
    expect(JSON.stringify(store.snapshot(projectId))).not.toContain('Local turn');
  });

  it('blocks a detached worktree, missing evidence and interrupted runs', () => {
    const { store, simulate, read, card, agent, projectId, root } = fixture();
    const path = join(root, 'synthetic');
    store.saveCardWorktree({ cardId: card.id, projectId, sourceRoot: root, path, branch: 'test' });
    const run = simulate('one-shot', path);
    store.finishSession(run.id, 'exited', 0);
    expect(read().route).toBe('continue');
    store.db.prepare('DELETE FROM card_worktrees WHERE card_id=?').run(card.id);
    expect(read()).toMatchObject({ route: 'blocked', blockedCode: 'worktree-changed' });
    const uncertain = store.createSession({ cardId: card.id, agentId: agent.id });
    expect(read().route).toBe('blocked');
    store.interruptSessionOnShutdown(uncertain.id);
    expect(read()).toMatchObject({ route: 'blocked', blockedCode: 'interruption-unreviewed' });
  });
});

describe('new local card from a reviewed message', () => {
  it('creates exactly one manual card per request across restarts without launching', () => {
    const { store, card, projectId, open } = fixture();
    const requestId = randomUUID();
    const input = { projectId, columnId: card.columnId, requestId, text: 'Heading\nMore detail.' };
    const created = createConversationCard(store, input);
    expect(created).toMatchObject({ title: 'Heading', description: input.text });
    store.close();
    const db = open();
    expect(createConversationCard(db, input).id).toBe(created.id);
    expect(() => createConversationCard(db, { ...input, text: 'Different scope' })).toThrow('already');
    expect(db.snapshot(projectId).cards).toHaveLength(2);
    expect(db.snapshot(projectId).sessions).toEqual([]);
  });

  it('rejects invalid requests, auto-start columns, active queues, other projects and team cards', () => {
    const { store, projectId, agent, card, read } = fixture();
    const input = { projectId, columnId: card.columnId, requestId: randomUUID(), text: 'Add a card' };
    expect(() => createConversationCard(store, { ...input, requestId: 'invalid' })).toThrow();
    expect(() => createConversationCard(store, { ...input, projectId: 'foreign' })).toThrow('manual');
    const auto = store.createColumn({ name: 'Automatic', projectId, autoStart: true, agentId: agent.id });
    expect(() => createConversationCard(store, { ...input, columnId: auto.id })).toThrow('manual');
    store.saveProjectQueue({ projectId, state: 'running', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
    const other = store.createCard({ projectId, columnId: card.columnId, title: 'Card of the queue' });
    expect(read()).toMatchObject({ route: 'start', blockedCode: null });
    store.createSession({ cardId: other.id, agentId: agent.id });
    expect(read()).toMatchObject({ route: 'blocked', blockedCode: 'queue-or-workflow-active' });
    expect(() => createConversationCard(store, input)).toThrow('queue');
    store.db.prepare("INSERT INTO team_workspaces (id,name,created_at) VALUES ('w','test','now')").run();
    store.db.prepare("INSERT INTO team_projects (project_id,workspace_id,added_at) VALUES (?,'w','now')").run(projectId);
    expect(() => createConversationCard(store, input)).toThrow('local project');
    expect(read).toThrow('local card');
    expect(store.snapshot(projectId).cards).toHaveLength(2);
  });
});

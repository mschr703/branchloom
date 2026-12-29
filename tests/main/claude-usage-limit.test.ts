import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentPreset, Session } from '../../src/shared/types';
import * as launchers from '../../src/main/agent-launcher';
import { ClaudeJsonlOutput, keepsClaudeConversation } from '../../src/main/claude-jsonl';
import { claudeUsageLimit } from '../../src/main/claude-usage-limit';
import { buildAgentArgs, SessionRunner } from '../../src/main/cli';
import { limitPlan } from '../../src/main/codex-usage-limit';
import { sessionRunEvidence } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';

/** Shaped like the types of the Agent SDK 0.3.358. Every value is made up. */
const conversation = '0c0f6a52-6d0c-4c0e-9d2a-5a3f1f2b7c11';
const reached = new Date('2027-03-01T10:00:00.000Z');
const inHours = (hours: number) => reached.getTime() / 1000 + hours * 3600;
const event = (info: object) => ({ type: 'rate_limit_event', rate_limit_info: info, session_id: conversation });
const rejected = (more: object = {}) => event({ status: 'rejected', rateLimitType: 'five_hour', resetsAt: inHours(2), overageStatus: 'rejected', overageDisabledReason: 'out_of_credits', ...more });
const start = { type: 'system', subtype: 'init', model: 'claude-opus-5-6', session_id: conversation };
const failed = { type: 'result', subtype: 'success', is_error: true, result: "You've hit your session limit · resets 1pm" };
const done = { type: 'result', subtype: 'success', is_error: false, result: 'Done' };
const stream = (...events: object[]) => events.map(item => JSON.stringify(item) + '\n').join('');
const read = (...events: object[]) => { const output = new ClaudeJsonlOutput(true); output.feed(stream(...events)); output.flush(); return output.usageLimit(); };

describe('the usage limit of Claude Code', () => {
  it('is the reason of a failed run and of nothing else', () => {
    expect(read(start, rejected(), failed)?.windows).toEqual([{ usedPercent: 100, minutes: 300, resetsAt: '2027-03-01T12:00:00.000Z' }]);
    expect(read(start, rejected(), done)).toBeNull();
    expect(read(start, rejected())).toBeNull();
    expect(read(start, failed)).toBeNull();
    expect(read(start, event({ status: 'allowed_warning', rateLimitType: 'five_hour', resetsAt: inHours(2), utilization: .95 }), failed)).toBeNull();
    // Later the limit was free again, and the run ended for another reason.
    expect(read(start, rejected(), event({ status: 'allowed' }), failed)).toBeNull();
    expect(read(start, rejected({ isUsingOverage: true, overageStatus: 'allowed' }), failed)).toBeNull();
    expect(read(start, { type: 'rate_limit_event' }, failed)).toBeNull();
  });

  it('retains the parent reset time across helper events and ordinary output before an explicit limit', () => {
    const turn = { type: 'assistant', session_id: conversation, message: { content: [{ type: 'text', text: 'Reading the file' }] } };
    const limited = { ...turn, error: 'rate_limit', is_api_error_message: true };
    const child = { parent_tool_use_id: 'ticket', session_id: 'other' };
    const helperEvents = [
      { ...turn, ...child }, { ...limited, ...child }, { ...done, ...child }, { ...failed, ...child },
      { ...event({ status: 'allowed' }), ...child }, { ...rejected({ resetsAt: inHours(6) }), ...child },
      { ...start, ...child }, { type: 'user', ...child, message: { content: [] } },
    ];
    const expected = [{ usedPercent: 100, minutes: 300, resetsAt: '2027-03-01T12:00:00.000Z' }];
    for (const helper of helperEvents) {
      expect(read(start, rejected(), helper, limited, failed)?.windows).toEqual(expected);
      expect(read(start, rejected(), helper, failed)?.windows).toEqual(expected);
      expect(read(start, helper, failed)).toBeNull();
    }
    expect(read(start, rejected(), turn, ...helperEvents, limited, failed)?.windows).toEqual(expected);
    expect(read(start, rejected(), turn, failed)).toBeNull();
    expect(read(start, rejected(), turn, limited, done)).toBeNull();
    for (const cleared of [start, event({ status: 'allowed' }), event({ status: 'allowed_warning' }),
      { ...limited, error: 'authentication_failed' }, { ...turn, session_id: 'another' }])
      expect(read(start, rejected(), turn, cleared, limited, failed)?.windows).toEqual([]);
  });

  it('continues by itself only after a stated time within a day', () => {
    const plan = (info: object) => limitPlan(claudeUsageLimit({ status: 'rejected', ...info }, reached)!, 1);
    expect(plan({ rateLimitType: 'five_hour', resetsAt: inHours(2) })).toEqual({ ask: null, resetsAt: '2027-03-01T12:00:00.000Z', resumeAt: '2027-03-01T12:01:00.000Z' });
    for (const rateLimitType of ['seven_day', 'seven_day_opus', 'seven_day_sonnet', 'seven_day_overage_included'])
      expect(plan({ rateLimitType, resetsAt: inHours(2) })).toMatchObject({ ask: 'weekly', resumeAt: null });
    // A type of a later version is judged by its distance.
    expect(plan({ rateLimitType: 'new', resetsAt: inHours(3) })).toMatchObject({ ask: null });
    expect(plan({ rateLimitType: 'new', resetsAt: inHours(30) })).toMatchObject({ ask: 'weekly' });
    expect(plan({ rateLimitType: 'overage', resetsAt: inHours(2) })).toMatchObject({ ask: 'account' });
    expect(plan({ errorCode: 'credits_required' })).toMatchObject({ ask: 'account' });
    for (const resetsAt of [undefined, 0, 'soon', inHours(-1), Number.MAX_VALUE]) expect(plan({ rateLimitType: 'five_hour', resetsAt })).toMatchObject({ ask: 'time', resumeAt: null });
  });

  it('tells the conversation once, and only for a run that may go on', () => {
    const kept = new ClaudeJsonlOutput(true);
    expect([kept.feed(stream(start)).threadId, kept.feed(stream(done)).threadId, kept.flush().threadId]).toEqual([conversation, null, null]);
    expect(new ClaudeJsonlOutput().feed(stream(start)).threadId).toBeNull();
  });
});

describe('the conversation of a run with Claude Code', () => {
  const agent = (args: string[]): AgentPreset => ({ id: 'claude', name: 'Claude', kind: 'claude', command: 'claude', args, model: 'opus', enabled: true });

  it('is resumed with everything else the run was started with', () => {
    const first = buildAgentArgs(agent(['--add-dir', 'docs', '--permission-mode', 'plan']), 'Build it', 'one-shot', undefined, undefined, undefined, false, { id: null });
    expect(first).not.toContain('--resume');
    const next = buildAgentArgs(agent(['--add-dir', 'docs', '--permission-mode', 'plan']), 'Go on', 'one-shot', undefined, undefined, undefined, false, { id: conversation });
    expect(next).toEqual([...first.slice(0, -2), '--resume', conversation, '-p', 'Go on']);
  });

  it('rejects a profile-selected conversation before adding any card prompt or resume ID', () => {
    for (const args of [['--session-id', conversation], ['--session-id=' + conversation], ['--resume'], ['--resume=' + conversation],
      ['-r', 'name'], ['-r=' + conversation], ['-pr' + conversation], ['-c'], ['-pc'], ['--continue'], ['--fork-session'], ['--no-session-persistence', '-c'],
      ['--from-pr=18'], ['--teleport'], ['--cloud', 'session_example'], ['--remote=session_example'], ['--allow-account-switch'],
      ['--resume-session-at', conversation], ['--rewind-files', conversation], ['attach', conversation], ['respawn', conversation]]) {
      expect(keepsClaudeConversation(args)).toBe(false);
      expect(() => buildAgentArgs(agent(args), 'Go on', 'one-shot', undefined, undefined, undefined, false, { id: conversation })).toThrow('Gespräch der Karte');
    }
    const option = '--resume=private-transcript.jsonl';
    expect(() => buildAgentArgs(agent([option]), 'Task', 'one-shot')).toThrow(new Error('Das Claude-Code-Profil darf das Gespräch der Karte nicht vorgeben. Entferne „--resume“ unter „Agenten“.'));
    expect(buildAgentArgs(agent(['-c']), 'Task', 'interactive')).toContain('-c');
  });

  it('can still start without saving a conversation or without structured output', () => {
    for (const args of [[], ['--verbose'], ['--output-format', 'stream-json'], ['--model', 'sonnet']]) expect(keepsClaudeConversation(args)).toBe(true);
    for (const args of [['--no-session-persistence'], ['--output-format', 'text']]) {
      expect(keepsClaudeConversation(args)).toBe(false);
      expect(buildAgentArgs(agent(args), 'Task', 'one-shot')).toEqual(expect.arrayContaining([...args, '-p', 'Task']));
    }
  });
});

const cleanup: Array<() => void> = [];
afterEach(() => { vi.restoreAllMocks(); for (const step of cleanup.splice(0).reverse()) step(); });

it('hands the limit over with the end of the run and goes on in the same conversation', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-claude-limit-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }));
  // Plays `claude -p`. No real program and no model take part.
  const script = join(root, 'claude.cjs'), log = join(root, 'starts.jsonl'), path = join(root, 'project');
  mkdirSync(path);
  writeFileSync(script, `const args = process.argv.slice(2);
    if (args[0] === '--version') { console.log('2.1.357 (Claude Code)'); process.exit(0); }
    require('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(args) + '\\n');
    const goesOn = args.includes('--resume');
    process.stdout.write(goesOn ? ${JSON.stringify(stream(start, done))} : ${JSON.stringify(stream(start, rejected(), failed))});
    process.exitCode = goesOn ? 0 : 1;`);
  vi.spyOn(launchers, 'resolveAgentLauncher').mockReturnValue({ executable: process.execPath, prefixArgs: [script] });
  const store = new StudioStore(join(root, 'studio.sqlite'));
  cleanup.push(() => store.close());
  const project = store.createProject({ name: 'Garden', path });
  const agent = store.saveAgent({ name: 'Simulated Claude', kind: 'claude', command: 'claude', args: [], model: 'opus', enabled: true });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Show harvest day' });
  const ends: Array<{ session: Session; limit: string | null | undefined }> = [];
  const runner = new SessionRunner(store, () => undefined, session => { ends.push({ session, limit: runner.usageLimit(session.id)?.windows[0]?.resetsAt }); }, null, null, async () => false);
  cleanup.push(() => runner.dispose());
  const run = async (conversation?: { id: string | null }) => {
    const { id } = runner.start({ cardId: card.id, agentId: agent.id, mode: 'one-shot', prompt: 'Synthetic task', ...(conversation && { conversation }) });
    const before = ends.length;
    await vi.waitFor(() => expect(ends).toHaveLength(before + 1), { interval: 50 });
    return store.session(id);
  };
  const first = await run({ id: null });
  expect(first).toMatchObject({ state: 'failed', codexThreadId: conversation, codexEphemeral: true });
  expect(first.output).not.toContain(conversation);
  expect(ends[0]!.limit).toBe('2027-03-01T12:00:00.000Z');
  // It is only told while the end is being reported.
  await vi.waitFor(() => expect(runner.usageLimit(first.id)).toBeNull(), { interval: 50 });

  const next = await run({ id: conversation });
  expect(next).toMatchObject({ state: 'exited', codexThreadId: conversation });
  expect(sessionRunEvidence(store, { projectId: project.id, sessionId: next.id }).launch?.sources).toEqual(['claude-resume-id']);
  const [task, message] = readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line) as string[]) as [string[], string[]];
  expect(task.at(-1)).toContain('Synthetic task');
  expect(message.slice(-4)).toEqual(['--resume', conversation, '-p', 'The usage limit has reset. Continue where you left off, in the language of this conversation.']);

  // Every run on a card remembers its conversation, so that the person can go on writing there. A profile that keeps none stays as it is.
  expect(await run()).toMatchObject({ state: 'failed', codexThreadId: conversation, codexEphemeral: true });
  store.saveAgent({ ...agent, args: ['--no-session-persistence'] });
  expect(await run()).toMatchObject({ state: 'failed', codexThreadId: null, codexEphemeral: false });
  expect(ends[3]!.limit).toBeUndefined();
});

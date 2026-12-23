import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CodexJsonlOutput } from '../../src/main/codex-jsonl';
import { recordCodexObservedEvents } from '../../src/main/codex-observed-events';
import { readLocalTeamUsage, recordLocalTeamStart, recordLocalTeamUsage } from '../../src/main/local-team-usage';
import { sessionRunEvidence } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { runLocalMemberProcess } from '../../src/main/team-member-worker';
import type { CodexTokenUsage } from '../../src/shared/usage';

const receipt = { input_tokens: 100, cached_input_tokens: 70, output_tokens: 15 };
const tokens = { inputTokens: 100, cachedInputTokens: 70, outputTokens: 15 };
const line = (usage: unknown = receipt) => JSON.stringify({ type: 'turn.completed', usage });
const roots: string[] = [];
let store: StudioStore;
afterEach(() => {
  vi.restoreAllMocks();
  store?.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-counts-'));
  roots.push(root);
  const db = join(root, 'counts.sqlite');
  store = new StudioStore(db);
  return { root, restart() { store.close(); store = new StudioStore(db); } };
}

describe('one-shot provider receipts', () => {
  it('reads only numeric counters from a completed JSONL event, across chunks and flush', () => {
    const stream = new CodexJsonlOutput();
    const fake = line();
    stream.feed(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: fake } }) + '\n');
    stream.feed(JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', aggregated_output: fake } }) + '\n');
    stream.feed(JSON.stringify({ type: 'turn.failed', usage: receipt }) + '\n');
    stream.feed(JSON.stringify({ type: 'turn.completed', status: 'failed', usage: receipt }) + '\n');
    stream.feed(JSON.stringify({ type: 'turn.completed', error: { message: 'private' }, usage: receipt }) + '\n');
    stream.feed('Tokens used: 1000\n');
    expect(stream.tokenUsage()).toBeNull();
    stream.drainEvents();
    const actual = line({ ...receipt, secret: 'private', reasoning_output_tokens: 10, total_tokens: 9999 });
    stream.feed(actual.slice(0, -3));
    stream.feed(actual.slice(-3));
    expect(stream.tokenUsage()).toBeNull();
    stream.flush();
    expect(stream.drainEvents()).toEqual([{ kind: 'turn-completed', tokens }]);
    expect(stream.tokenUsage()).toEqual(tokens);
    stream.feed(fake + '\n');
    expect(stream.tokenUsage()).toEqual(tokens);
    stream.feed(line({ ...receipt, output_tokens: 16 }) + '\n' + fake + '\n');
    expect(stream.tokenUsage()).toBeNull();
  });

  it('keeps reported zeroes and absent cache distinct and rejects malformed or unsafe receipts', () => {
    const read = (usage: unknown) => {
      const stream = new CodexJsonlOutput();
      stream.feed(line(usage) + '\n');
      return stream.tokenUsage();
    };
    expect(read({ input_tokens: 0, output_tokens: 0 })).toEqual({ inputTokens: 0, cachedInputTokens: null, outputTokens: 0 });
    expect(read({ ...receipt, cached_input_tokens: 0 })).toEqual({ ...tokens, cachedInputTokens: 0 });
    for (const invalid of [null, [], {}, { input_tokens: 5 }, { output_tokens: 3 },
      { ...receipt, input_tokens: '100' }, { ...receipt, output_tokens: 3.2 },
      { ...receipt, cached_input_tokens: -1 }, { ...receipt, cached_input_tokens: 101 },
      { ...receipt, output_tokens: true }, { ...receipt, input_tokens: Number.MAX_SAFE_INTEGER }]) {
      expect(read(invalid)).toBeNull();
    }
  });

  it.each([false, true])('keeps contradictory completions unknown in a single packet, both trimmed = %s', bothTrimmed => {
    const { root, restart } = fixture();
    const projectId = store.createProject({ name: 'Synthetic', path: root }).id;
    const cardId = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Card' }).id;
    const sessionId = store.createSession({ cardId, agentId: store.agents()[0]!.id }).id;
    const commands = (JSON.stringify({ type: 'item.started', item: { type: 'command_execution' } }) + '\n').repeat(100);
    const stream = new CodexJsonlOutput();
    stream.feed(line() + '\n' + commands + line({ ...receipt, output_tokens: 16 }) + '\n' + (bothTrimmed ? commands : ''));
    expect(stream.tokenUsage()).toBeNull();
    const events = stream.drainEvents();
    expect(events).toHaveLength(100);
    expect(events.at(-1)?.kind).toBe(bothTrimmed ? 'command-started' : 'turn-completed');
    recordCodexObservedEvents(store, sessionId, events);
    const read = () => store.usageSessions({ projectId, since: new Date(Date.now() - 86_400_000).toISOString() }).sessions[0]?.tokens;
    expect(read()).toBeUndefined();
    restart();
    recordCodexObservedEvents(store, sessionId, [{ kind: 'turn-completed', tokens }]);
    expect(read()).toBeUndefined();
    expect(sessionRunEvidence(store, { projectId, sessionId }).tokens).toBeUndefined();
  });

  it('keeps identical measurements trimmed from one packet without inventing a completion in the event history', () => {
    const { root } = fixture();
    const projectId = store.createProject({ name: 'Synthetic', path: root }).id;
    const cardId = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Card' }).id;
    const sessionId = store.createSession({ cardId, agentId: store.agents()[0]!.id }).id;
    const stream = new CodexJsonlOutput();
    stream.feed((line() + '\n').repeat(2) + '{"type":"item.started","item":{"type":"command_execution"}}\n'.repeat(100));
    const events = stream.drainEvents();
    expect(events.every(event => event.kind === 'command-started')).toBe(true);
    expect(recordCodexObservedEvents(store, sessionId, events)).toBe(100);
    expect(store.db.prepare('SELECT DISTINCT kind FROM codex_observed_events').all()).toEqual([{ kind: 'command-started' }]);
    expect(sessionRunEvidence(store, { projectId, sessionId }).tokens).toEqual(tokens);
    expect(stream.drainEvents()).toEqual([]);
  });

  it('persists one receipt across restart and event trimming, joins only its own card and ignores terminal text', () => {
    const { root, restart } = fixture();
    const other = join(root, 'other');
    mkdirSync(other);
    const session = (path: string) => {
      const projectId = store.createProject({ name: 'Synthetic', path }).id;
      const cardId = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Card' }).id;
      const agentId = store.agents()[0]!.id;
      return { projectId, cardId, agentId, id: store.createSession({ cardId, agentId }).id };
    };
    const first = session(root), second = session(other);
    store.finishSession(first.id, 'exited', 0);
    const historical = store.createSession({ cardId: first.cardId, agentId: first.agentId });
    store.appendOutput(historical.id, 'private ' + line());
    const read = (projectId = first.projectId) =>
      store.usageSessions({ projectId, since: new Date(Date.now() - 86_400_000).toISOString() }).sessions;
    const stream = new CodexJsonlOutput();
    stream.feed(line() + '\n');
    const events = stream.drainEvents();
    vi.spyOn(store, 'session').mockImplementation(() => { throw new Error('No transcript reads'); });
    recordCodexObservedEvents(store, first.id, events);
    recordCodexObservedEvents(store, first.id, events);
    for (let i = 0; i < 3; i++)
      recordCodexObservedEvents(store, first.id, Array.from({ length: 100 }, () => ({ kind: 'command-started' as const })));
    expect(read()).toHaveLength(2);
    expect(read(second.projectId)[0]?.tokens).toBeUndefined();
    expect(read().find(row => row.id === historical.id)?.tokens).toBeUndefined();
    expect(JSON.stringify(read())).not.toContain('private');
    restart();
    expect(read().find(row => row.id === first.id)).toMatchObject({ cardId: first.cardId, tokens });
    recordCodexObservedEvents(store, first.id, [{ kind: 'turn-completed', tokens: { ...tokens, inputTokens: 101 } }]);
    recordCodexObservedEvents(store, first.id, events);
    expect(read().find(row => row.id === first.id)?.tokens).toBeUndefined();
    store.db.prepare('DELETE FROM sessions WHERE id = ?').run(first.id);
    expect(store.db.prepare('SELECT * FROM session_codex_usage').all()).toEqual([]);
  });
});

function team() {
  const run = { workspaceId: randomUUID(), projectId: randomUUID(), actorId: randomUUID(), deviceId: randomUUID(),
    cardId: randomUUID(), id: randomUUID(), cardBrief: 'private', cardTitle: 'hidden' };
  const { workspaceId, projectId, actorId, deviceId } = run;
  const member = { id: actorId, workspaceId, role: 'developer' as const, displayName: 'Member', revokedAt: null };
  const project = { id: projectId, name: 'Project', canStartAgent: true, canEditDraft: false, canManageTask: false,
    canProposePlan: false, canAcceptPlan: false, canShareResult: false };
  const remote = {
    checkoutSession: vi.fn(async () => ({ memberId: actorId, fingerprint: 'local-only' })),
    workspace: vi.fn(async () => ({ member, projects: [project] })),
  };
  const scope = { workspaceId, projectId, expectedMemberId: actorId };
  const read = (filter: { cardId?: string; runId?: string; visibleRuns?: string[]; expectedMemberId?: string } = {}) =>
    readLocalTeamUsage(store, remote, deviceId, { ...scope, ...filter });
  return { run, remote, project, read };
}

describe('device-local team usage', () => {
  it('scopes receipts to the authenticated member, device, project, workspace and exact run, without saving content', async () => {
    const { restart } = fixture();
    const { run, read, remote } = team();
    const context = { addedCharacters: 532, sourceCount: 2, omittedSources: 4, omittedCharacters: 75 };
    for (const field of ['workspaceId', 'projectId', 'deviceId', 'actorId']) {
      recordLocalTeamUsage(store, { ...run, [field]: randomUUID() }, tokens);
    }
    recordLocalTeamUsage(store, run, null, context);
    recordLocalTeamUsage(store, run, tokens, context);
    recordLocalTeamUsage(store, run, tokens);
    recordLocalTeamUsage(store, run, null);
    recordLocalTeamUsage(store, { ...run, id: randomUUID(), cardId: randomUUID() }, null);
    expect(JSON.stringify(store.db.prepare('SELECT * FROM local_team_usage').all())).not.toMatch(/hidden|private/);
    restart();
    const all = await read();
    expect(all.runs).toHaveLength(2);
    expect(all.runs.filter(row => row.tokens === null)).toHaveLength(1);
    expect(await read({ cardId: run.cardId, runId: run.id })).toEqual({ truncated: false,
      runs: [{ cardId: run.cardId, runId: run.id, tokens, context }] });
    expect((await read({ cardId: randomUUID(), runId: run.id })).runs).toEqual([]);
    expect(remote.workspace.mock.calls.every(args => JSON.stringify(args) === JSON.stringify([run.workspaceId]))).toBe(true);
    recordLocalTeamUsage(store, run, { ...tokens, outputTokens: 8 });
    recordLocalTeamUsage(store, run, tokens);
    expect((await read({ cardId: run.cardId })).runs[0]?.tokens).toBeNull();
  });

  it('limits activity lookups to visible local runs and never sends the search list to the coordinator', async () => {
    fixture();
    const { run, read, remote } = team();
    const other = randomUUID();
    recordLocalTeamUsage(store, run, tokens, { addedCharacters: 123 });
    recordLocalTeamUsage(store, { ...run, id: randomUUID() }, tokens);
    recordLocalTeamUsage(store, { ...run, id: other, deviceId: randomUUID() }, tokens);
    for (const visibleRuns of [[], ['not-a-run'], Array(251).fill(run.id)])
      await expect(read({ visibleRuns })).rejects.toThrow();
    await expect(read({ visibleRuns: [run.id], cardId: run.cardId })).rejects.toThrow();
    expect(remote.workspace).not.toHaveBeenCalled();
    expect(await read({ visibleRuns: [other, run.id] })).toEqual({ truncated: false,
      runs: [{ runId: run.id, cardId: run.cardId, tokens, context: null }] });
    expect(remote.workspace).toHaveBeenCalledExactlyOnceWith(run.workspaceId);
  });

  it('fails closed on a switched account, stale permissions and invalid query scopes', async () => {
    fixture();
    const { run, read, remote, project } = team();
    recordLocalTeamUsage(store, run, tokens);
    await expect(read({ expectedMemberId: randomUUID() })).rejects.toThrow();
    await expect(read({ runId: run.id })).rejects.toThrow();
    await expect(read({ cardId: '' })).rejects.toThrow();
    project.canStartAgent = false;
    await expect(read()).rejects.toThrow();
    project.canStartAgent = true;
    remote.checkoutSession.mockResolvedValueOnce({ memberId: run.actorId, fingerprint: 'local-only' })
      .mockRejectedValueOnce(new Error('switched'));
    await expect(read()).rejects.toThrow('switched');
  });

  it('keeps what went along with a start only with that one run, also after an upgrade', async () => {
    const { restart } = fixture();
    const { run, read } = team();
    store.db.exec('ALTER TABLE local_team_usage DROP COLUMN start_json');
    restart();
    const receipt = { characters: 900, parts: [{ id: 'title' as const, characters: 60 }, { id: 'criteria' as const, characters: 300, count: 2 }],
      left: [{ id: 'split' as const, reason: 'chosen' as const }] };
    recordLocalTeamUsage(store, run, null);
    recordLocalTeamStart(store, run, { ...receipt, text: 'private' } as typeof receipt);
    recordLocalTeamUsage(store, run, tokens);
    // A late second report cannot change the record.
    recordLocalTeamStart(store, run, { ...receipt, characters: 1 });
    restart();
    expect((await read({ cardId: run.cardId, runId: run.id })).runs[0]).toMatchObject({ tokens, startPackage: receipt });
    expect((await read({ cardId: run.cardId })).runs[0]).not.toHaveProperty('startPackage');
    expect(JSON.stringify(store.db.prepare('SELECT * FROM local_team_usage').all())).not.toContain('private');
  });

  it('distinguishes the complete correction prompt from an added context count across a local upgrade', async () => {
    const { restart } = fixture();
    const { run, read } = team();
    store.db.exec('ALTER TABLE local_team_usage DROP COLUMN prompt_characters');
    restart();
    const context = { addedCharacters: 0, promptCharacters: 1212 };
    recordLocalTeamUsage(store, run, tokens, context);
    restart();
    expect((await read()).runs[0]?.context).toEqual(context);
  });

  it('reads final stdout usage past the local log cap, ignores stderr and keeps the worker outcome independent', async () => {
    const { root } = fixture();
    const received: Array<CodexTokenUsage | null> = [];
    const output: string[] = [];
    const child = [
      `process.stderr.write(JSON.stringify({type:"turn.completed",usage:{input_tokens:1,output_tokens:1}})+"\\n");`,
      `process.stdout.write("x".repeat(300000)+"\\n");`,
      `process.stdout.write(JSON.stringify({type:"turn.completed",usage:${JSON.stringify(receipt)}}));`,
    ].join('');
    const code = await runLocalMemberProcess({ cwd: root, executable: process.execPath, args: ['-e', child],
      codexJson: true, onUsage: usage => { received.push(usage); throw new Error('optional receipt failure'); },
      onEvent: event => { if (event.type === 'raw') output.push(event.data); } });
    expect(code).toBe(0);
    expect(received).toEqual([tokens]);
    expect(output.join('')).toHaveLength(256 * 1024);
    expect(output.join('')).not.toContain('cached_input_tokens');
  });
});

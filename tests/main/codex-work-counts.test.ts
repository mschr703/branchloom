import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CodexJsonlOutput } from '../../src/main/codex-jsonl';
import { recordCodexObservedEvents } from '../../src/main/codex-observed-events';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

const line = (value: object) => `${JSON.stringify(value)}\n`;
const item = (type: 'started' | 'completed' | 'failed', id: string | undefined, kind: string, more: object = {}) =>
  line({ type: `item.${type}`, item: { ...(id ? { id } : {}), type: kind, ...more } });
const command = (type: 'started' | 'completed', id?: string) =>
  item(type, id, 'command_execution', { command: 'npm test', ...(type === 'completed' ? { exit_code: 0, status: 'completed' } : {}) });
const spawn = (type: 'started' | 'completed' | 'failed', id: string, threads: string[]) =>
  item(type, id, 'collab_tool_call', { tool: 'spawn_agent', receiver_thread_ids: threads, status: type === 'completed' ? 'completed' : 'in_progress' });

function counts(...lines: string[]) {
  const decoder = new CodexJsonlOutput();
  for (const text of lines) decoder.feed(text);
  return decoder.workCounts();
}

describe('work counted from Codex events', () => {
  it('counts every call once, even when its start, its end and a repeated end arrive', () => {
    expect(counts(line({ type: 'turn.started' }),
      command('started', 'a'), command('completed', 'a'), command('completed', 'a'),
      command('completed', 'b'),
      command('started', 'c'), // still open when the run was stopped
      item('completed', 'd', 'file_change', { status: 'completed', changes: [{ path: 'x.ts' }] }),
      item('completed', 'e', 'mcp_tool_call', { server: 's', tool: 't', status: 'completed' }),
      item('completed', 'f', 'web_search', { query: 'q' }), item('completed', 'g', 'tool_call', { tool: 'view_image' }),
      item('completed', 'h', 'agent_message', { text: 'done' }), item('completed', 'i', 'reasoning', { text: '-' }),
    )).toEqual({ commands: 3, fileChanges: 1, tools: 3, subagents: 0, cacheWriteTokens: null, partial: false });
  });

  it('counts distinct started sub-agents, not the calls that wait for them', () => {
    expect(counts(line({ type: 'turn.started' }),
      spawn('started', 'a', []), spawn('completed', 'a', ['one']), spawn('completed', 'a', ['one']), spawn('completed', 'b', ['two']),
      spawn('failed', 'c', ['three']),
      item('completed', 'd', 'collab_tool_call', { tool: 'wait', receiver_thread_ids: ['one', 'two', 'four'], status: 'completed' }),
    )).toMatchObject({ tools: 4, subagents: 2 });
  });

  it('tells a counted zero from an unread run and says when lines were lost', () => {
    expect(counts()).toBeNull();
    expect(counts('plain terminal text\n')).toBeNull();
    expect(counts(line({ type: 'turn.started' }))).toMatchObject({ commands: 0, tools: 0, partial: false });
    expect(counts(line({ type: 'turn.started' }), command('started', 'a'), item('completed', 'a', 'command_execution', { aggregated_output: 'x'.repeat(70_000) })))
      .toMatchObject({ commands: 1, partial: true });
    expect(counts(line({ type: 'turn.started' }), '{"type":"item.comp\n')).toMatchObject({ partial: true });
  });

  it('takes the cache writes reported with the turn, and drops conflicting reports', () => {
    const turn = (written: unknown) => line({ type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 5, cache_write_input_tokens: written } });
    expect(counts(turn(30), turn(30))).toMatchObject({ cacheWriteTokens: 30 });
    expect(counts(turn(0))).toMatchObject({ cacheWriteTokens: 0 });
    expect(counts(turn(30), turn(31))).toMatchObject({ cacheWriteTokens: null });
    expect(counts(turn(-1))).toMatchObject({ cacheWriteTokens: null });
    expect(counts(turn(undefined))).toMatchObject({ cacheWriteTokens: null });
  });

  it('stores the latest count per session, reads it after a restart and leaves older runs without one', () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-counts-'));
    roots.push(root);
    const file = join(root, 'studio.sqlite');
    let store = new StudioStore(file);
    const project = store.createProject({ name: 'Counts', path: root });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Counted' });
    const agentId = store.agents()[0]!.id;
    const older = store.createSession({ cardId: card.id, agentId });
    store.finishSession(older.id, 'exited', 0);
    const counted = store.createSession({ cardId: card.id, agentId });
    const decoder = new CodexJsonlOutput();
    decoder.feed(line({ type: 'turn.started' }) + command('completed', 'a'));
    recordCodexObservedEvents(store, counted.id, decoder.drainEvents());
    // More than one saved history: the stored events are trimmed, the count is not.
    for (let i = 0; i < 260; i++) {
      decoder.feed(command('completed', `n${i}`));
      if (i % 50 === 0) recordCodexObservedEvents(store, counted.id, decoder.drainEvents());
    }
    // A tool call is no saved event. It still has to reach the count.
    recordCodexObservedEvents(store, counted.id, decoder.drainEvents());
    decoder.feed(item('completed', 'mcp', 'mcp_tool_call', { status: 'completed' }));
    recordCodexObservedEvents(store, counted.id, decoder.drainEvents());
    store.close();
    store = new StudioStore(file);
    try {
      const page = store.usageSessions({ projectId: project.id, since: new Date(Date.now() - 86_400_000).toISOString() });
      expect(page.sessions.find(run => run.id === counted.id)!.work)
        .toEqual({ commands: 261, fileChanges: 0, tools: 1, subagents: 0, cacheWriteTokens: null, partial: false });
      expect(page.sessions.find(run => run.id === older.id)!.work).toBeUndefined();
      expect(decoder.drainEvents().counts).toBeUndefined();
    } finally { store.close(); }
  });
});

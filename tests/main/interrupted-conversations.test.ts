import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { linkInterruptedConversations } from '../../src/main/interrupted-conversations';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { recordSessionProcess } from '../../src/main/session-processes';
import { StudioStore } from '../../src/main/store';

const THREAD = '019a0000-0000-7000-8000-00000000abcd', OTHER = '019a0000-0000-7000-8000-00000000ffff';
const roots: string[] = [], stores: StudioStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) if (store.db.open) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function interrupted(options: { ephemeral?: boolean; thread?: string } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-interrupted-'));
  roots.push(root);
  const file = join(root, 'studio.sqlite'), first = new StudioStore(file);
  const project = first.createProject({ name: 'Interrupted', path: root });
  const card = first.createCard({ projectId: project.id, columnId: first.snapshot(project.id).columns[0]!.id, title: 'Lost' });
  const agent = first.agents().find(item => item.kind === 'codex')!;
  const session = reserveCardSession(first, { cardId: card.id, agentId: agent.id, codexEphemeral: options.ephemeral, codexThreadId: options.thread });
  recordSessionProcess(first.db, { sessionId: session.id, pid: 500, executable: 'codex', cwd: root, spawnedAt: session.startedAt });
  first.close();
  const store = new StudioStore(file);
  stores.push(store);
  return { root, store, project, session };
}

describe('conversation of an interrupted run', () => {
  it('links the one conversation that the CLI recorded for this run', async () => {
    const { root, store, session } = interrupted();
    const lookup = vi.fn(async () => THREAD);
    await linkInterruptedConversations(store, lookup);
    expect(lookup).toHaveBeenCalledWith({ cwd: root, startedAt: session.startedAt, until: expect.any(String), beganWithin: 60_000 });
    expect(store.session(session.id)).toMatchObject({ state: 'failed', codexThreadId: THREAD });
  });

  it('claims nothing when the record is unclear', async () => {
    const { store, session } = interrupted();
    await linkInterruptedConversations(store, async () => null);
    expect(store.session(session.id).codexThreadId).toBeNull();
  });

  it.each([['a one-shot run', { ephemeral: true }], ['a run with a known conversation', { thread: OTHER }]])('leaves %s alone', async (_name, options) => {
    const { store, session } = interrupted(options);
    const lookup = vi.fn(async () => THREAD);
    await linkInterruptedConversations(store, lookup);
    expect(lookup).not.toHaveBeenCalled();
    expect(store.session(session.id).codexThreadId).toBe(options.thread ?? null);
  });

  it('leaves an interruption alone that the person has already settled', async () => {
    const { store, project, session } = interrupted();
    store.acknowledgeInterruptedSession({ projectId: project.id, sessionId: session.id });
    const lookup = vi.fn(async () => THREAD);
    await linkInterruptedConversations(store, lookup);
    expect(lookup).not.toHaveBeenCalled();
  });
});

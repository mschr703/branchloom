import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';

afterEach(() => { vi.useRealTimers(); });

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'branchloom-held-texts-'))), store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(async () => { store.close(); await removeFolder(root); });
  const projectId = store.createProject({ name: 'Garden', path: root }).id;
  const columnId = store.snapshot(projectId).columns.find(column => column.name.toLowerCase() === 'to do')!.id;
  const agentId = store.saveAgent({ name: 'Synthetic agent', kind: 'custom', command: process.execPath, args: [], model: null, enabled: true }).id;
  const start = (title: string, text: string) => {
    const run = store.createSession({ cardId: store.createCard({ projectId, columnId, title }).id, agentId });
    store.appendOutput(run.id, text);
    return store.session(run.id);
  };
  return { store, projectId, start, ended: (title: string, text: string) => store.finishSession(start(title, text).id, 'completed', 0) };
}

/** How many texts of runs the database hands out meanwhile. */
function textsRead(store: StudioStore, work: () => unknown): number {
  const prepare = store.db.prepare.bind(store.db);
  let read = 0;
  const spy = vi.spyOn(store.db, 'prepare').mockImplementation(((sql: string) => {
    const statement = prepare(sql);
    if (statement.reader && statement.columns().some(column => column.table === 'sessions' && column.column === 'output')) {
      const all = statement.all.bind(statement), get = statement.get.bind(statement);
      statement.all = (...values: unknown[]) => { const rows = all(...values); read += rows.length; return rows; };
      statement.get = (...values: unknown[]) => { const row = get(...values); if (row !== undefined) read++; return row; };
    }
    return statement;
  }) as typeof store.db.prepare);
  try { work(); return read; } finally { spy.mockRestore(); }
}

it('leaves out only the text of ended runs that the window still has', () => {
  const { store, projectId, start, ended } = fixture();
  const fence = ended('Paint the fence', 'Painted. '), roses = ended('Water the roses', 'Watered. '), lawn = start('Mow the lawn', 'Mowing. ');
  const whole = store.snapshot(projectId);
  expect(whole.sessions.map(run => run.output).sort()).toEqual(['Mowing. ', 'Painted. ', 'Watered. ']);
  expect(whole.heldOutputs).toBeUndefined();

  // The one that still runs always comes with its text, whatever the window says.
  const { heldOutputs, ...next } = store.snapshot(projectId, { [fence.id]: fence.lastOutputAt!, [lawn.id]: lawn.lastOutputAt! });
  expect(heldOutputs).toEqual([fence.id]);
  expect(next).toEqual({ ...whole, sessions: whole.sessions.map(run => run.id === fence.id ? { ...run, output: '' } : run) });

  const held = { [fence.id]: fence.lastOutputAt!, [roses.id]: roses.lastOutputAt! };
  expect(textsRead(store, () => store.snapshot(projectId))).toBe(3);
  expect(textsRead(store, () => store.snapshot(projectId, held))).toBe(1);
});

it('sends the text again when an ended run wrote something more', () => {
  const { store, projectId, ended } = fixture(), fence = ended('Paint the fence', 'Painted. ');
  vi.useFakeTimers({ now: Date.parse(fence.lastOutputAt!) + 5 });
  const look = (at: string | null | undefined) => { const { heldOutputs, sessions } = store.snapshot(projectId, { [fence.id]: at ?? null }); return { text: sessions[0]!.output, held: heldOutputs?.length ?? 0 }; };
  expect(look(fence.lastOutputAt)).toEqual({ text: '', held: 1 });
  store.appendOutput(fence.id, '[Note] ');
  expect(look(fence.lastOutputAt)).toEqual({ text: 'Painted. [Note] ', held: 0 });
  // A last line from the terminal waits up to a second for the database.
  const noted = store.session(fence.id).lastOutputAt;
  store.collectOutput(fence.id, 'Bye.');
  expect(look(noted)).toEqual({ text: 'Painted. [Note] Bye.', held: 0 });
});

it('also keeps a run without any time of its last output, as from an earlier version', () => {
  const { store, projectId, ended } = fixture(), fence = ended('Paint the fence', 'Painted. ');
  store.db.prepare('UPDATE sessions SET last_output_at = NULL WHERE id = ?').run(fence.id);
  expect(store.snapshot(projectId, { [fence.id]: null }).heldOutputs).toEqual([fence.id]);
  expect(store.snapshot(projectId, {}).sessions[0]!.output).toBe('Painted. ');
});

it('finds the next cards of the queue without reading what the runs wrote', () => {
  const { store, projectId, start, ended } = fixture();
  ended('Paint the fence', 'Painted. '); start('Mow the lawn', 'Mowing. ');
  expect(store.queueCandidates(projectId).map(card => card.title)).toEqual(['Paint the fence', 'Mow the lawn']);
  for (const look of [() => store.queueCandidates(projectId), () => store.runnableQueueCandidates(projectId), () => store.queueLeavesOut(projectId)])
    expect(textsRead(store, look)).toBe(0);
});

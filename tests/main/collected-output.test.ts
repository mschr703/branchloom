import Database from 'better-sqlite3';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { SessionRunner } from '../../src/main/cli';
import { OutputEvents } from '../../src/main/output-events';
import { removeFolder } from '../../src/main/remove-folder';
import { searchSessionTranscripts } from '../../src/main/session-search';
import { StudioStore } from '../../src/main/store';

afterEach(() => { vi.useRealTimers(); });

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'branchloom-collected-output-'))), file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  onTestFinished(async () => { if (store.db.open) store.close(); await removeFolder(root); });
  const project = store.createProject({ name: 'Garden', path: root });
  const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0]!.id, title: 'Paint the fence' });
  const agent = store.saveAgent({ name: 'Synthetic agent', kind: 'custom', command: process.execPath, args: [], model: null, enabled: true });
  const run = store.createSession({ cardId: card.id, agentId: agent.id });
  return { store, project, card, agent, run,
    /** What the database itself has. */
    saved: () => store.db.prepare('SELECT output, last_output_at AS at FROM sessions WHERE id = ?').get(run.id) as { output: string; at: string | null },
    reopen: () => { store.close(); store = new StudioStore(file); return store; } };
}

it('shows the text of a terminal at once and writes it to the database once a second', async () => {
  const { store, project, card, run, saved } = fixture();
  vi.useFakeTimers();
  store.collectOutput(run.id, '');
  for (let i = 0; i < 30; i++) store.collectOutput(run.id, `${i},`);
  const output = Array.from({ length: 30 }, (_, i) => `${i},`).join(''), lastOutputAt = new Date().toISOString();
  const everywhere = () => {
    for (const shown of [store.session(run.id), store.latestSession(card.id), store.activeSessionForProject(project.id), store.sessionForProject(project.id, run.id), store.snapshot(project.id).sessions[0]])
      expect(shown).toMatchObject({ output, lastOutputAt });
  };
  everywhere();
  expect(saved()).toEqual({ output: '', at: null });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(saved()).toEqual({ output, at: lastOutputAt });
  everywhere();
});

it('does not hold the app up while an adoption beside it writes, and saves the text afterwards', async () => {
  const { store, run, saved } = fixture(), beside = new Database(store.db.name);
  try {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    beside.exec('BEGIN IMMEDIATE');
    store.collectOutput(run.id, 'Sanding. ');
    const begun = Date.now();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(Date.now() - begun).toBeLessThan(5_000);
    expect(store.session(run.id).output).toBe('Sanding. ');
    expect(saved().output).toBe('');
    beside.exec('COMMIT');
    // Everything else that is written waits instead of getting lost.
    expect(store.db.pragma('busy_timeout', { simple: true })).toBe(30_000);
    store.collectOutput(run.id, 'Painting.');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(saved().output).toBe('Sanding. Painting.');
  } finally { beside.close(); }
});

it('keeps the last 200,000 characters, as with every single write', async () => {
  const { store, run, saved } = fixture();
  vi.useFakeTimers();
  store.appendOutput(run.id, 'a'.repeat(150_000));
  store.collectOutput(run.id, 'b'.repeat(120_000));
  const kept = 'a'.repeat(80_000) + 'b'.repeat(120_000);
  expect(store.session(run.id).output === kept).toBe(true);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(saved().output === kept).toBe(true);
});

it('has everything in the database and in order when a note follows and when the run ends', () => {
  const { store, project, run, saved } = fixture();
  vi.useFakeTimers();
  store.collectOutput(run.id, 'Primer. ');
  store.appendOutput(run.id, '[Note] ');
  expect(saved().output).toBe('Primer. [Note] ');
  store.collectOutput(run.id, 'Weatherproof varnish.');
  expect(store.sessionState(run.id)).toBe('running');
  expect(store.finishSession(run.id, 'exited', 0).output).toBe('Primer. [Note] Weatherproof varnish.');
  expect(saved().output).toBe('Primer. [Note] Weatherproof varnish.');
  expect(store.sessionState(run.id)).toBe('exited');
  expect(() => store.sessionState('missing')).toThrow('Session not found');
  // The search takes the text at the moment the run ends.
  expect(searchSessionTranscripts(store.db, project.id, 'varnish').map(hit => hit.sessionId)).toEqual([run.id]);
});

it('loses nothing when the app closes', () => {
  const closing = fixture();
  vi.useFakeTimers();
  closing.store.collectOutput(closing.run.id, 'First coat.');
  closing.store.interruptSessionOnShutdown(closing.run.id);
  expect(closing.saved().output).toMatch(/^First coat\.\n\[Branchloom closed/);
  const other = fixture();
  other.store.collectOutput(other.run.id, 'Second coat.');
  expect(other.reopen().session(other.run.id).output).toMatch(/^Second coat\.\n\[Branchloom restarted/);
});

it('keeps the text and tries again when the database refuses a write', async () => {
  const { store, run, saved } = fixture();
  vi.useFakeTimers();
  store.db.exec("CREATE TEMP TRIGGER full BEFORE UPDATE OF output ON sessions BEGIN SELECT RAISE(FAIL, 'synthetic: disk is full'); END");
  store.collectOutput(run.id, 'First coat. ');
  await vi.advanceTimersByTimeAsync(1_000);
  expect(saved().output).toBe('');
  expect(store.session(run.id).output).toBe('First coat. ');
  store.db.exec('DROP TRIGGER full');
  store.collectOutput(run.id, 'Second coat.');
  await vi.advanceTimersByTimeAsync(1_000);
  expect(saved().output).toBe('First coat. Second coat.');
});

it('gives the window every character once, however its looks at the saved state fall between the pieces', async () => {
  const { store, project, run } = fixture();
  vi.useFakeTimers();
  // The rules of the window: a piece is added, a saved state replaces everything.
  let shown = '', whole = '';
  const events = new OutputEvents(event => { shown += event.data; });
  const look = () => { events.release(); shown = store.snapshot(project.id).sessions[0]!.output; };
  for (let i = 0; i < 300; i++) {
    const piece = `<${i}>`;
    whole += piece;
    store.collectOutput(run.id, piece);
    events.send({ sessionId: run.id, cardId: run.cardId, type: 'output', data: piece });
    if (i % 7 === 3) { look(); expect(shown).toBe(whole); }
    if (i % 41 === 5) events.typed(run.id);
    await vi.advanceTimersByTimeAsync([3, 32, 61, 140][i % 4]!);
  }
  await vi.advanceTimersByTimeAsync(100);
  expect(shown).toBe(whole);
  look();
  expect(shown).toBe(whole);
});

it('writes a terminal that redraws all the time once a second and has the whole text when it ends', async () => {
  const { store, card, run, agent } = fixture();
  store.finishSession(run.id, 'exited', 0);
  const program = "let i = 0; const draw = () => { process.stdout.write('<' + i + '>'); if (++i < 60) setTimeout(draw, 25); }; draw();";
  store.saveAgent({ ...agent, args: ['-e', program] });
  store.db.exec('CREATE TEMP TABLE writes (run TEXT); CREATE TEMP TRIGGER counted AFTER UPDATE OF output ON sessions BEGIN INSERT INTO writes VALUES (new.id); END');
  let pieces = 0, id = '';
  const began = Date.now();
  await new Promise<void>(ended => {
    const runner = new SessionRunner(store, event => { if (event.type === 'output') pieces++; }, () => ended());
    onTestFinished(() => runner.dispose());
    id = runner.start({ cardId: card.id, agentId: agent.id, prompt: '' }).id;
  });
  const writes = store.db.prepare('SELECT count(*) FROM writes').pluck().get() as number, seconds = (Date.now() - began) / 1_000;
  expect(writes).toBeLessThanOrEqual(Math.ceil(seconds) + 1);
  expect(writes).toBeLessThan(pieces);
  const text = store.db.prepare('SELECT output FROM sessions WHERE id = ?').pluck().get(id) as string;
  expect([...text.matchAll(/<(\d+)>/g)].map(([, number]) => Number(number))).toEqual(Array.from({ length: 60 }, (_, i) => i));
}, 60_000);

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { SessionRunner } from '../../src/main/cli';
import { previewCardMemory, resolveCardMemory } from '../../src/main/card-memory';
import { CARD_MEMORY_MAX_CHARACTERS, formatCardMemory, type CardMemorySelection } from '../../src/shared/card-memory';
import { sessionRunEvidence } from '../../src/main/session-evidence';

const cleanup: Array<() => void> = [];
afterEach(() => { for (const fn of cleanup.splice(0)) fn(); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-memory-launch-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  const project = store.createProject({ name: 'Tests', path: root });
  const col = store.snapshot(project.id).columns[0]!;
  const create = (title: string) => store.createCard({ projectId: project.id, columnId: col.id,
    title, description: 'Verwende [[Umsteigen]] und [[Nachtzug]] als Referenz.' });
  const write = (title: string, body: string) => store.saveNote({ projectId: project.id, title, body, tags: [], links: [] });
  const card = create('Neue Reise');
  const first = write('Umsteigen', 'Am Bahnsteig bleiben. Sonderzeichen $& bleiben unverändert.');
  const second = write('Nachtzug', 'Nicht gewählter Inhalt.');
  const script = join(root, 'collect.cjs');
  const captured = join(root, 'received.txt');
  writeFileSync(script, 'require("node:fs").writeFileSync(process.argv[3], process.argv[2]);');
  const agent = store.saveAgent({ name: 'Test CLI', kind: 'custom', command: process.execPath,
    args: [script, '{prompt}', captured], enabled: true, model: null });
  const request = { projectId: project.id, cardId: card.id, agentId: agent.id };
  const preview = previewCardMemory(store, request);
  const item = preview.items.find((row) => row.id === first.id)!;
  const memory = { query: '', sources: [{ id: item.id, fingerprint: item.fingerprint }] };
  const start = { cardId: card.id, agentId: agent.id, mode: 'one-shot' as const, directCardStart: true };
  cleanup.push(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }); });
  return { root, store, create, write, request, first, second, preview, item, memory, start, captured };
}

describe('explicit memory for a single direct card run', () => {
  it('sends exactly the previewed text to a real local process once, and records only provenance', async () => {
    const { store, captured, request, memory, item, first, second, start } = fixture();
    let done: () => void;
    const runner = new SessionRunner(store, () => undefined, () => done());
    const run = async (choice?: CardMemorySelection) => {
      const completed = new Promise<void>((resolve) => { done = resolve; });
      const session = runner.start({ ...start, memory: choice });
      await completed;
      const launch = sessionRunEvidence(store, { projectId: request.projectId, sessionId: session.id }).launch!;
      return { launch, delivered: readFileSync(captured, 'utf8') };
    };
    try {
      const selected = await run(memory);
      const extra = formatCardMemory([item]);
      expect(extra.length).toBeLessThanOrEqual(CARD_MEMORY_MAX_CHARACTERS);
      expect(selected.delivered.endsWith(extra)).toBe(true);
      expect(selected.delivered).toContain(first.body);
      expect(selected.delivered).not.toContain(second.body);
      expect(selected.launch.sources).toEqual(['card-text', 'card-memory']);
      expect(selected.launch.memory).toEqual([{ ...memory.sources[0], kind: 'note', characters: first.body.length }]);
      expect(JSON.stringify(selected.launch)).not.toContain(first.body);
      const usage = store.usageSessions({ projectId: request.projectId, since: new Date(Date.now() - 3_600_000).toISOString() });
      expect(usage.sessions[0]?.memory).toEqual({ sources: 1, excerptCharacters: first.body.length });
      expect(JSON.stringify(usage)).not.toContain(first.body);
      expect(usage.sessions[0]?.tokens).toBeUndefined();
      const next = await run();
      expect(next.delivered + '\n\n' + extra).toBe(selected.delivered);
      expect(next.launch.sources).toEqual(['card-text']);
      expect(next.launch.memory).toBeUndefined();
    } finally { runner.dispose(); }
  }, 20_000);

  it('rejects a stale source before opening a worktree or reserving a session', () => {
    const { store, request, first, memory, start } = fixture();
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    try {
      store.saveNote({ ...first, body: 'Neue Entscheidung.' });
      expect(() => runner.start({ ...start, useWorktree: true, memory })).toThrow(/Memory-Auswahl passt nicht mehr/);
      expect(store.snapshot(request.projectId).sessions).toHaveLength(0);
      store.deleteNote(first.id);
      expect(() => runner.start({ ...start, memory })).toThrow(/erneut prüfen/);
      expect(store.snapshot(request.projectId).sessions).toHaveLength(0);
    } finally { runner.dispose(); }
  });

  it('binds the project, card, task, query, recipient and content outside a shortened excerpt', () => {
    const { root, store, request, create, first, memory } = fixture();
    const other = create('Andere Reise');
    const folder = join(root, 'another'); mkdirSync(folder);
    const project = store.createProject({ name: 'Other', path: folder });
    expect(() => previewCardMemory(store, { ...request, projectId: project.id })).toThrow(/Projekt/);
    const receiver = store.saveAgent({ ...store.agent(request.agentId), id: undefined, name: 'Other CLI' });
    for (const override of [{ agentId: receiver.id }, { cardId: other.id }, { prompt: 'Neuer Auftrag' }]) {
      expect(() => resolveCardMemory(store, { ...request, ...override }, memory)).toThrow(/erneut prüfen/);
    }
    expect(() => resolveCardMemory(store, request, { ...memory, query: first.title })).toThrow(/erneut prüfen/);
    const body = 'a'.repeat(1000);
    store.saveNote({ ...first, body });
    const old = previewCardMemory(store, request).items.find((item) => item.id === first.id)!;
    store.saveNote({ ...first, body: body + 'b' });
    expect(() => resolveCardMemory(store, request, { query: '', sources: [old] })).toThrow(/erneut prüfen/);
    const next = previewCardMemory(store, request).items.find((item) => item.id === first.id)!;
    store.updateCard({ id: request.cardId, title: 'Neuer Titel' });
    expect(() => resolveCardMemory(store, request, { query: '', sources: [next] })).toThrow(/erneut prüfen/);
  });

  it('rejects invalid counts, duplicates, forged or stale selections and ignores supplied passage text', () => {
    const { store, request, memory, item, start } = fixture();
    const incoming = { ...item, excerpt: 'altered in renderer', title: 'altered title' };
    const exact = resolveCardMemory(store, request, { query: '', sources: [incoming] });
    expect(exact.text).toBe(formatCardMemory([item]));
    for (const sources of [[], [item, item], [item, item, item, item], [{ ...item, fingerprint: '0'.repeat(64) }]]) {
      expect(() => resolveCardMemory(store, request, { query: '', sources })).toThrow(/Memory/);
    }
    expect(() => previewCardMemory(store, { ...request, query: 'x'.repeat(121) })).toThrow();
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    try {
      expect(() => runner.start({ ...start, directCardStart: false, memory })).toThrow(/direkten Kartenstart/);
      expect(() => runner.start({ ...start, prompt: '', memory })).toThrow(/direkten Kartenstart/);
      expect(store.snapshot(request.projectId).sessions).toHaveLength(0);
    } finally { runner.dispose(); }
  });
});

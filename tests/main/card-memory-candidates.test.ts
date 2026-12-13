import { randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { cardMemoryCandidates } from '../../src/main/card-memory-candidates';
import { setCardRunDependencies } from '../../src/main/parallel-runs';
import { StudioStore } from '../../src/main/store';

const stamp = '2026-01-01T00:00:00.000Z';
let store: StudioStore;
afterEach(() => { store?.close(); vi.restoreAllMocks(); });

function fixture() {
  store = new StudioStore(':memory:');
  const projectId = randomUUID();
  const columnId = randomUUID();
  const otherId = randomUUID();
  const projects = store.db.prepare('INSERT INTO projects (id, name, path, created_at) VALUES (?, ?, ?, ?)');
  projects.run(projectId, 'Demo', 'demo', stamp);
  projects.run(otherId, 'Other', 'other', stamp);
  store.db.prepare('INSERT INTO columns (id, project_id, name, position) VALUES (?, ?, ?, 0)').run(columnId, projectId, 'Review');
  const task = (title: string, description = '') => store.createCard({ projectId, columnId, title, description });
  const card = task('A');
  const note = (title: string, body = 'Details', tags: string[] = [], links: string[] = []) =>
    store.saveNote({ projectId, title, body, tags, links });
  const find = (prompt = '', query = '') => cardMemoryCandidates(store, store.card(card.id), prompt, query);
  return { card, note, find, task, projectId, otherId };
}

it('matches only unique explicit titles outside code, exact card links and the current project', () => {
  const { card, note, find, otherId } = fixture();
  const direct = note('Direct', 'Details', [], [card.id]);
  const explicit = note('Überblick');
  note('Ambiguous'); note('AMBIGUOUS'); note('Example'); note('Latest');
  store.saveNote({ projectId: otherId, title: 'Überblick', body: 'Hidden', tags: [], links: [card.id] });
  store.updateCard({ id: card.id, description: '[[AMBIGUOUS]] and `[[Example]]`' });
  const result = find('[[u\u0308berblick]]');
  expect(result.items.map((item) => item.id)).toEqual([explicit.id, direct.id]);
  expect(result.items[0]?.reason).toContain('[[');
  expect(result.items[1]?.reason).toContain('Karte');
  expect(find('', 'Hidden').items).toEqual([]);
});

it('suggests only one hop from an explicit safe note, with the referring source bound to its revision', () => {
  const { note, find, otherId } = fixture();
  const root = note('Reise', 'Siehe [[Zug]] und `[[Versteckt]]` sowie [[Doppelt]].');
  const target = note('Zug', '[[Reservierung]]');
  note('Versteckt'); note('Reservierung'); note('Doppelt'); note('DOPPELT');
  store.saveNote({ projectId: otherId, title: 'Zug', body: 'Private', tags: [], links: [] });
  const matched = () => find('[[Reise]]').items;
  expect(matched().map((item) => item.id)).toEqual([root.id, target.id]);
  const prior = matched()[1]!;
  expect(prior.reason).toContain('Reise');
  store.saveNote({ ...root, body: 'Neue Planung [[Zug]]' });
  expect(matched()[1]!.revision).not.toBe(prior.revision);
  store.saveNote({ ...root, body: 'password=example [[Zug]]' });
  expect(matched()).toEqual([]);
});

it('requires a shared tag or at least two distinct specific terms without a direct reference', () => {
  const { card, note, find } = fixture();
  store.updateCard({ id: card.id, title: 'Kalender', labels: ['Design'] });
  const tagged = note('A', 'Kontrast', ['design']);
  const relevant = note('Kalender', 'Darstellung der Kalenderwoche und Zeitzonen');
  note('Einzelwort', 'Kalender Kalender'); note('Karte', 'Bitte machen und Projekt prüfen');
  expect(find('Bitte Projekt prüfen und Zeitzonen ergänzen').items.map((item) => item.id)).toEqual([tagged.id, relevant.id]);
  expect(find('', 'kalenDERwo').items.map((item) => item.id)).toEqual([relevant.id]);
});

it('only suggests historical session notes through a title link or explicit search and never reads sessions', () => {
  const { note, card, find } = fixture();
  const saved = note('Verlauf', 'Branchloom · Agentenlauf\n\nKalender Zeitzonen', ['agentenlauf'], [card.id]);
  vi.spyOn(store, 'snapshot').mockImplementation(() => { throw new Error('No bulk reads'); });
  vi.spyOn(store, 'latestSession').mockImplementation(() => { throw new Error('No run output'); });
  expect(find('Kalender Zeitzonen').items).toEqual([]);
  expect(find('[[Verlauf]]').items[0]).toMatchObject({ id: saved.id, warning: expect.stringContaining('Agentenlauf') });
  expect(find('', 'Zeitzonen').items[0]?.warning).toMatch(/historisch/i);
});

it('includes only direct prerequisites, explicitly separates planning from results and binds changes beyond the excerpt', () => {
  const { card, task, find } = fixture();
  const prior = task('Vorgänger', 'x'.repeat(800));
  const earlier = task('Indirekt');
  const split = task('Teilkarte');
  setCardRunDependencies(store, { cardId: prior.id, prerequisiteCardIds: [earlier.id] });
  setCardRunDependencies(store, { cardId: card.id, prerequisiteCardIds: [prior.id] });
  store.db.prepare('INSERT INTO card_splits VALUES (?, ?, ?, ?, ?, ?)').run(randomUUID(), earlier.id, card.id, split.id, 1, stamp);
  const result = find();
  expect(result.items.map((item) => item.id).sort()).toEqual([prior.id, split.id].sort());
  const before = result.items.find((item) => item.id === prior.id)!;
  expect(before).toMatchObject({ kind: 'dependency', truncated: true, warning: expect.stringContaining('kein Arbeitsergebnis') });
  expect(before.excerpt).toContain('Frühere Planung');
  expect(before.excerpt).toContain('Review');
  expect(before.excerpt.length).toBeLessThanOrEqual(550);
  store.updateCard({ id: prior.id, description: prior.description + 'y' });
  const after = find().items.find((item) => item.id === prior.id)!;
  expect(after.excerpt).toBe(before.excerpt);
  expect(after.revision).not.toBe(before.revision);
  store.setCardCompleted({ id: prior.id, completed: true });
  expect(find().items.find((item) => item.id === prior.id)?.excerpt).toContain('als erledigt markiert');
  expect(find('', 'Vorgänger').items).toEqual([]);
});

it('projects only the latest historical QA date and outcome and invalidates the revision as evidence changes', () => {
  const { card, task, projectId, find } = fixture();
  const prior = task('Review');
  setCardRunDependencies(store, { cardId: card.id, prerequisiteCardIds: [prior.id] });
  const initial = find().items[0]!;
  const report = store.db.prepare(`INSERT INTO card_qa_reports
    (id, card_id, project_id, requested_url, started_at, ended_at, status, diagnostics_json, note)
    VALUES (?, ?, ?, 'hidden.invalid', ?, ?, ?, '["hidden diagnostics"]', 'hidden details')`);
  report.run(randomUUID(), prior.id, projectId, stamp, stamp, 'passed');
  const passed = find().items[0]!;
  expect(passed.revision).not.toBe(initial.revision);
  expect(passed.warning).toContain('Historische QA vom 2026-01-01 (UTC): bestanden');
  report.run(randomUUID(), prior.id, projectId, stamp, '2026-01-02T00:00:00.000Z', 'failed');
  const failed = find().items[0]!;
  expect(failed.revision).not.toBe(passed.revision);
  expect(failed.warning).toContain('2026-01-02 (UTC): nicht bestanden. Aktualität nicht geprüft.');
  expect(JSON.stringify(failed)).not.toContain('hidden');
});

it('blocks sensitive or control-bearing full sources even when the offending text would be clipped or hidden', () => {
  const { note, card, find, task } = fixture();
  const suffix = 'unseen'.repeat(130);
  for (const [index, value] of ['sk-' + 'x'.repeat(25), 'Passwort: example', 'Bearer example', '\x1b[0m', '\u202e'].entries()) {
    note('Private ' + index, suffix + '\n' + value, [], [card.id]);
  }
  note('Private tag', 'Details', ['password=example'], [card.id]);
  const prior = task('Private task', suffix + '\nKennwort = example');
  setCardRunDependencies(store, { cardId: card.id, prerequisiteCardIds: [prior.id] });
  expect(find()).toEqual({ items: [], limited: false, blocked: 7 });
  expect(find('', 'private')).toEqual({ items: [], limited: false, blocked: 6 });
});

it('clips around search hits, binds the entire saved note and warns about historical Git citations without reading Git', () => {
  const { note, find, projectId } = fixture();
  const source = note('A'.repeat(140), 'before '.repeat(140) + 'Needle ' + 'after '.repeat(200));
  const lookup = () => find('', 'needle').items[0]!;
  const initial = lookup();
  expect(initial.title).toHaveLength(120);
  expect(initial.excerpt).toMatch(/^….*Needle.*…$/);
  expect(initial.excerpt.length).toBeLessThanOrEqual(550);
  expect(initial.truncated).toBe(true);
  store.db.prepare('UPDATE notes SET body = ? WHERE id = ?').run(source.body + '!', source.id);
  const edited = lookup();
  expect(edited.excerpt).toBe(initial.excerpt);
  expect(edited.revision).not.toBe(initial.revision);
  store.db.prepare('INSERT INTO memory_git_sources VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(source.id, projectId, 'synthetic-repository', 'a'.repeat(40), 'Synthetic subject', stamp, stamp);
  const linked = lookup();
  expect(linked.revision).not.toBe(edited.revision);
  expect(linked.warning).toContain('Historischer Git-Stand aaaaaaaaaa');
  expect(JSON.stringify(linked)).not.toContain('synthetic-repository');
  store.db.prepare('UPDATE memory_git_sources SET subject = ? WHERE note_id = ?').run('password=example', source.id);
  expect(find('', 'needle')).toEqual({ items: [], limited: false, blocked: 1 });
});

it('limits results and body reads and gives explicit links priority over unrelated large notes', () => {
  const { note, find, projectId } = fixture();
  const chosen = note('Chosen', 'Kalender Zeitzonen');
  const insert = store.db.prepare('INSERT INTO notes VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  for (let i = 0; i < 12; i++) insert.run(randomUUID(), projectId, 'Batch ' + i,
    'Kalender Zeitzonen ' + 'x'.repeat(199_900), '[]', '[]', stamp, '2099-01-01T00:00:00.000Z');
  const reads = vi.spyOn(store, 'note');
  const result = find('Kalender Zeitzonen [[Chosen]]');
  expect(result.items).toHaveLength(6);
  expect(result.items[0]?.id).toBe(chosen.id);
  expect(result.limited).toBe(true);
  expect(reads.mock.calls.length).toBeLessThan(13);
});

it('does not resolve an explicit link as unique if the title catalogue is only partial', () => {
  const { note, find, projectId } = fixture();
  note('Reference');
  const insert = store.db.prepare('INSERT INTO notes VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  for (let i = 0; i < 512; i++) insert.run(randomUUID(), projectId, i ? 'Other ' + i : 'Reference',
    'Details', '[]', '[]', stamp, '2099-01-01T00:00:00.000Z');
  expect(find('[[Reference]]')).toEqual({ items: [], limited: true, blocked: 0 });
});

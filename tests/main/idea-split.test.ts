import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { previewIdeaMatches, unlinkIdeaMatch } from '../../src/main/idea-matches';
import { splitIdea, undoIdeaSplit } from '../../src/main/idea-split';
import { listIdeas, saveIdea } from '../../src/main/ideas';
import { heldIdeas, rememberHeld } from '../../src/main/project-planning-held';
import { projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { acceptTrelloIdeas, previewTrelloIdeas } from '../../src/main/trello-ideas';
import { effectiveKind } from '../../src/shared/planning-triage';
import type { IdeaSplitInput } from '../../src/shared/idea-split';

const board = JSON.stringify({ name: 'Synthetic', lists: [{ id: 'c'.repeat(24), name: 'Wirtschaft' }], cards: [
  { id: 'a'.repeat(24), idList: 'c'.repeat(24), name: 'Automat', desc: 'Der Automat nimmt nur Münzen. Zeige den Preis vor dem Kauf an.', closed: false }] });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-idea-split-')), file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  const projectId = store.createProject({ name: 'Synthetic', path: root }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const ideas = () => listIdeas(store, projectId);
  const collect = () => {
    const preview = previewTrelloIdeas(store, { projectId, json: board });
    acceptTrelloIdeas(store, { projectId, json: board, sourceIds: ['a'.repeat(24)], category: 'backlog', fingerprint: preview.fingerprint });
    return ideas()[0]!;
  };
  const input = (idea: { id: string; updatedAt: string }): IdeaSplitInput => ({ projectId, ideaId: idea.id, expectedUpdatedAt: idea.updatedAt, confirmed: true,
    task: { title: 'Preis anzeigen', body: 'Zeige den Preis vor dem Kauf an.' }, rule: { title: 'Nur Münzen', body: 'Der Automat nimmt nur Münzen.' } });
  const planning = () => projectPlanningData(store, projectId, { action: 'read', source: 'ideas' });
  const held = (data = planning()) => heldIdeas(store, { projectId, source: 'ideas' }, data);
  const transfer = (ids: { id: string; reference?: true }[]) => projectPlanningData(store, projectId, { action: 'apply', source: 'ideas', confirmed: true, reorder: true,
    digest: planning().digest, columnId, edits: ids.map(edit => ({ priority: 'none' as const, after: [], ...edit })) });
  const restart = () => { store.close(); store = new StudioStore(file); };
  return { current: () => store, projectId, columnId, ideas, collect, input, planning, held, transfer, restart };
}

it('turns one mixed note into a rule and a task and keeps the original with both', () => {
  const f = fixture(), source = f.collect();
  const digest = f.planning().digest;
  const parts = splitIdea(f.current(), f.input(source));
  f.restart();
  const all = new Map(f.ideas().map(idea => [idea.id, idea]));
  expect(all.size).toBe(3);
  expect(all.get(source.id)).toMatchObject({ title: source.title, body: source.body, updatedAt: source.updatedAt, mergedIntoIdeaId: parts.taskId,
    split: { role: 'source', taskId: parts.taskId, ruleId: parts.ruleId, undo: true } });
  expect(all.get(parts.taskId)).toMatchObject({ title: 'Preis anzeigen', body: 'Zeige den Preis vor dem Kauf an.', category: 'backlog', trelloList: 'Wirtschaft',
    mergedIntoIdeaId: null, split: { role: 'task', sourceId: source.id } });
  expect(all.get(parts.ruleId)).toMatchObject({ title: 'Nur Münzen', trelloList: 'Wirtschaft', split: { role: 'rule', sourceId: source.id } });

  // Both parts can be planned. The rule arrives as a concept, and the original is not offered twice.
  const data = f.planning(), { cards, digest: after, excluded } = data, held = f.held(data);
  expect(cards.map(card => [card.title, card.column, effectiveKind(card, held, held?.rows.find(row => row.id === card.id))]).sort())
    .toEqual([['Nur Münzen', 'Wirtschaft', 'concept'], ['Preis anzeigen', 'Wirtschaft', undefined]]);
  expect(held?.changed).toBe(false);
  expect(excluded.locked).toBe(1);
  expect(after).not.toBe(digest);
  expect(f.current().db.prepare('SELECT 1 FROM cards').get()).toBeUndefined();
  expect(f.current().db.prepare('SELECT 1 FROM sessions').get()).toBeUndefined();
});

it('creates no second task from the same Trello card, before and after the transfer', () => {
  const f = fixture(), { taskId, ruleId } = splitIdea(f.current(), f.input(f.collect()));
  // Neither the Ideenraum import nor the direct import to the board may take the card a second time.
  const again = () => {
    const ideas = previewTrelloIdeas(f.current(), { projectId: f.projectId, json: board });
    const cards = f.current().previewTrelloImport({ projectId: f.projectId, json: board }), pick = { projectId: f.projectId, json: board, sourceIds: ['a'.repeat(24)] };
    return [ideas.eligible, cards.eligible, acceptTrelloIdeas(f.current(), { ...pick, fingerprint: ideas.fingerprint, category: 'idea' }).created.length,
      f.current().acceptTrelloImport({ ...pick, fingerprint: cards.fingerprint, columnId: f.columnId }).created.length];
  };
  expect(again()).toEqual([0, 0, 0, 0]);
  f.transfer([{ id: taskId }, { id: ruleId, reference: true }]);
  expect(f.current().db.prepare('SELECT title FROM cards ORDER BY title').pluck().all()).toEqual(['Nur Münzen', 'Preis anzeigen']);
  expect(f.current().db.prepare('SELECT c.title FROM card_references r JOIN cards c ON c.id=r.id').pluck().all()).toEqual(['Nur Münzen']);
  expect(again()).toEqual([0, 0, 0, 0]);
  expect(f.planning().cards).toEqual([]);
  expect(f.ideas().find(idea => idea.split?.role === 'source')?.split).toMatchObject({ undo: false });
});

it('lets a later explicit choice about the rule win and keeps no preset behind', () => {
  const f = fixture(), { taskId, ruleId } = splitIdea(f.current(), f.input(f.collect()));
  const scope = { projectId: f.projectId, source: 'ideas' as const }, preset = f.held()!.rows;
  expect(preset).toEqual([{ id: ruleId, kind: 'concept', timing: 'later', priority: 'none' }]);
  rememberHeld(f.current(), scope, f.planning(), preset);
  saveIdea(f.current(), { projectId: f.projectId, title: 'Another note', body: '', category: 'idea', turns: [] });
  expect(f.held()).toEqual({ changed: false, rows: preset });
  rememberHeld(f.current(), scope, f.planning(), [{ ...preset[0]!, kind: 'task', priority: 'high' }]);
  expect(f.held()).toEqual({ changed: false, rows: [{ ...preset[0], kind: 'task', priority: 'high' }] });
  expect(taskId).not.toBe(ruleId);
});

it('answers a repeated confirmation with the same parts and refuses a different or outdated one', () => {
  const f = fixture(), source = f.collect(), command = f.input(source);
  const parts = splitIdea(f.current(), command);
  expect(splitIdea(f.current(), command)).toEqual(parts);
  expect(() => splitIdea(f.current(), { ...command, rule: { title: 'Other', body: '' } })).toThrow('bereits aufgeteilt');
  expect(f.ideas()).toHaveLength(3);
  const own = saveIdea(f.current(), { projectId: f.projectId, title: 'Own', body: 'A. B.', category: 'idea', turns: [] });
  const changed = saveIdea(f.current(), { projectId: f.projectId, id: own.id, title: 'Own', body: 'A. B. C.', category: 'idea', turns: [] });
  expect(() => splitIdea(f.current(), f.input(own))).toThrow('geändert');
  for (const wrong of [{ confirmed: false }, { rule: { title: ' ', body: 'x' } }, { task: { title: 'x'.repeat(161), body: '' } }, { rule: { title: 'x', body: 'y'.repeat(30_001) } }, { ideaId: 'missing' }])
    expect(() => splitIdea(f.current(), { ...f.input(changed), ...wrong } as never)).toThrow();
  expect(f.ideas()).toHaveLength(4);
  // A part leads back to exactly one original, so it is not divided once more.
  for (const id of [parts.taskId, parts.ruleId])
    expect(() => splitIdea(f.current(), f.input(f.ideas().find(idea => idea.id === id)!))).toThrow('bereits verbunden');
});

it('undoes a split only while nobody worked with the parts', () => {
  const f = fixture(), source = f.collect(), command = f.input(source);
  const { taskId } = splitIdea(f.current(), command);
  undoIdeaSplit(f.current(), { projectId: f.projectId, ideaId: source.id });
  expect(f.ideas()).toEqual([source]);
  expect(f.planning().cards.map(card => card.title)).toEqual([source.title]);
  expect(() => undoIdeaSplit(f.current(), { projectId: f.projectId, ideaId: source.id })).toThrow();
  const next = splitIdea(f.current(), command);
  expect(next.taskId).not.toBe(taskId);
  saveIdea(f.current(), { projectId: f.projectId, id: next.taskId, title: 'Preis groß anzeigen', body: '', category: 'backlog', turns: [] });
  expect(f.ideas().find(idea => idea.id === source.id)?.split).toMatchObject({ undo: false });
  expect(() => undoIdeaSplit(f.current(), { projectId: f.projectId, ideaId: source.id })).toThrow('bereits bearbeitet');
  expect(f.ideas()).toHaveLength(3);
});

it.each(['linked', 'main idea', 'placed', 'drafted', 'transferred'])('keeps the parts once one of them was %s', way => {
  const f = fixture(), source = f.collect(), { db } = f.current(), { taskId, ruleId } = splitIdea(f.current(), f.input(source));
  const other = saveIdea(f.current(), { projectId: f.projectId, title: 'Other', body: '', category: 'idea', turns: [] });
  const link = (idea: string, from: string) => db.prepare("INSERT INTO idea_match_links (project_id, idea_id, source_kind, source_id, linked_at) VALUES (?,?,'idea',?,'')").run(f.projectId, idea, from);
  const undo = () => f.ideas().find(idea => idea.id === source.id)!.split;
  expect(undo()).toMatchObject({ undo: true });
  if (way === 'linked') link(other.id, ruleId);
  if (way === 'main idea') link(ruleId, other.id);
  if (way === 'placed') db.prepare("INSERT INTO whiteboard_nodes (id, project_id, title, description, x, y, reference_kind, idea_id, plan_state, created_at, updated_at) VALUES ('n', ?, '', '', 0, 0, 'idea', ?, 'draft', '', '')").run(f.projectId, ruleId);
  if (way === 'drafted') db.prepare('UPDATE ideas SET synthesis_sources_json=? WHERE id=?').run(JSON.stringify([{ id: taskId }]), other.id);
  if (way === 'transferred') f.transfer([{ id: ruleId, reference: true }]);
  expect(undo()).toMatchObject({ undo: false });
  expect(() => undoIdeaSplit(f.current(), { projectId: f.projectId, ideaId: source.id })).toThrow('bereits bearbeitet');
});

it('keeps the link between the original and its parts out of the duplicate check', () => {
  const f = fixture(), source = f.collect(), { taskId } = splitIdea(f.current(), f.input(source));
  expect(() => unlinkIdeaMatch(f.current(), { projectId: f.projectId, ideaId: taskId, kind: 'idea', sourceId: source.id })).toThrow('aufgeteilt');
  expect(previewIdeaMatches(f.current(), { projectId: f.projectId, ideaId: taskId }).links).toEqual([]);
  expect(() => saveIdea(f.current(), { projectId: f.projectId, id: source.id, title: 'Changed', body: '', category: 'idea', turns: [] })).toThrow('ursprüngliche Quelle');
});

it('rolls back completely when the second part cannot be saved', () => {
  const f = fixture(), source = f.collect();
  f.current().db.exec("CREATE TRIGGER stop BEFORE INSERT ON ideas WHEN NEW.title='Nur Münzen' BEGIN SELECT RAISE(ABORT,'rollback'); END");
  expect(() => splitIdea(f.current(), f.input(source))).toThrow('rollback');
  expect(f.ideas()).toEqual([source]);
});

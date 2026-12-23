import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { localCardKnowledge } from '../../src/main/card-knowledge';
import { localCardTrash } from '../../src/main/card-trash';
import { ideaTransfer } from '../../src/main/idea-transfer';
import { listIdeas, saveIdea } from '../../src/main/ideas';
import { projectPlanningData } from '../../src/main/project-planning-store';
import { StudioStore } from '../../src/main/store';
import { acceptTrelloIdeas, previewTrelloIdeas } from '../../src/main/trello-ideas';
import { createWhiteboardNode, whiteboardSnapshot } from '../../src/main/whiteboard';
import type { PlanningEdit } from '../../src/shared/project-planning';

const board = JSON.stringify({ name: 'Synthetic', lists: [{ id: 'c'.repeat(24), name: 'Wirtschaft' }], cards: [
  { id: 'a'.repeat(24), idList: 'c'.repeat(24), name: 'Preis anzeigen', desc: 'Zeige den Preis vor dem Kauf an.', closed: false }] });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-idea-transfer-')), file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = store.createProject({ name: 'Synthetic', path: root }).id;
  const [column, other] = store.snapshot(projectId).columns.map(item => item.id) as [string, string];
  const collect = () => { const preview = previewTrelloIdeas(store, { projectId, json: board });
    return acceptTrelloIdeas(store, { projectId, json: board, sourceIds: ['a'.repeat(24)], category: 'backlog', fingerprint: preview.fingerprint }); };
  const add = (title: string) => saveIdea(store, { projectId, title, body: 'Text ' + title, category: 'idea', turns: [] }).id;
  const planning = () => projectPlanningData(store, projectId, { action: 'read', source: 'ideas' });
  const transfer = (edits: (Partial<PlanningEdit> & { id: string })[]) => projectPlanningData(store, projectId, { action: 'apply', source: 'ideas', confirmed: true, reorder: true,
    place: 'start', digest: planning().digest, columnId: column, edits: edits.map(edit => ({ priority: 'none' as const, after: [], ...edit })) }).cardIds!;
  const read = () => ideaTransfer(store, { projectId, action: 'read' });
  const undo = (stamp = read()!.stamp) => ideaTransfer(store, { projectId, action: 'undo', stamp, confirmed: true });
  const ideas = () => listIdeas(store, projectId);
  const titles = () => store.snapshot(projectId).cards.filter(card => !card.archivedAt).map(card => card.title).sort();
  return { get store() { return store; }, projectId, column, other, collect, add, planning, transfer, read, undo, ideas, titles, restart: () => { store.close(); store = new StudioStore(file); } };
}

it('takes the last transfer back completely and leaves the board and the notes as before', () => {
  const f = fixture(), old = f.store.createCard({ projectId: f.projectId, columnId: f.column, title: 'Vorhanden' });
  const imported = f.collect().created[0]!.id, placed = f.add('Platz bauen'), rule = f.add('Nur Münzen'), open = f.add('Bleibt offen');
  const node = createWhiteboardNode(f.store, { projectId: f.projectId, title: 'Platz bauen', x: 10, y: 20, planState: 'draft', reference: { kind: 'idea', ideaId: placed } });
  const before = f.ideas();
  expect(f.read()).toBeNull();
  const cards = f.transfer([{ id: placed, priority: 'high', area: 'Welt' }, { id: imported, after: [placed] }, { id: rule, reference: true }]);
  f.restart();
  expect(f.read()).toMatchObject({ stay: [], back: [{ ideaId: placed, cardId: cards[0], title: 'Platz bauen' }, { ideaId: imported, title: 'Preis anzeigen' }, { ideaId: rule, title: 'Nur Münzen' }] });

  expect(f.undo()).toBeNull();
  f.restart();
  expect(f.read()).toBeNull();
  expect(f.store.snapshot(f.projectId).cards).toEqual([{ ...old, position: expect.any(Number) }]);
  const text = ({ id, title, body, cardId, trelloList }: ReturnType<typeof f.ideas>[number]) => ({ id, title, body, cardId, trelloList });
  expect(new Map(f.ideas().map(idea => [idea.id, text(idea)]))).toEqual(new Map(before.map(idea => [idea.id, text(idea)])));
  expect(whiteboardSnapshot(f.store, f.projectId).nodes).toMatchObject([{ id: node.id, x: 10, y: 20, reference: { kind: 'idea' } }]);
  // What the person had decided about these notes is still known. An untouched note gets no invented type.
  const known = (id: string) => f.ideas().find(idea => idea.id === id)!.review;
  expect([known(placed), known(rule), known(open)]).toEqual([{ kind: 'task', priority: 'high', area: 'Welt' }, { kind: 'reference' }, undefined]);

  // A renewed import and a renewed transfer still know the source, so nothing appears twice.
  expect(f.collect()).toMatchObject({ created: [] });
  f.transfer([{ id: imported }, { id: placed }]);
  expect(f.titles()).toEqual(['Platz bauen', 'Preis anzeigen', 'Vorhanden']);
});

it('keeps every card where something has happened since and names the reason', () => {
  const f = fixture(), { store, projectId } = f, names = ['Frei', 'Bearbeitet', 'Verschoben', 'Notiz', 'Papierkorb', 'Grundlage', 'Agent', 'Kriterium'];
  const ids = names.map(f.add);
  const cards = f.transfer(ids.map((id, index) => ({ id, after: index === 6 ? [ids[5]!] : [] })));
  store.updateCard({ id: cards[1]!, priority: 'low' });
  store.moveCard({ id: cards[2]!, columnId: f.other });
  store.saveNote({ projectId, title: 'Wissen', body: '', tags: [], links: [cards[3]!] });
  const { columnId, title, updatedAt, archivedAt } = store.card(cards[4]!);
  localCardTrash(store, { action: 'move', projectId, cardId: cards[4]!, confirmed: true, expected: { columnId, title, updatedAt, archivedAt } });
  store.db.prepare("INSERT INTO sessions (id,project_id,card_id,agent_id,state,started_at,output) VALUES ('s',?,?,?,'exited',?,'')").run(projectId, cards[6]!, store.agents()[0]!.id, updatedAt);
  store.db.prepare("INSERT INTO card_acceptance_criteria (id,card_id,text,position,created_at,updated_at) VALUES ('k',?,'Sichtbar',0,?,?)").run(cards[7]!, updatedAt, updatedAt);

  const preview = f.read()!;
  expect(preview.back.map(item => item.title)).toEqual(['Frei']);
  // Only what stays on the board can still depend on something. Its basis therefore stays as well.
  expect(Object.fromEntries(preview.stay.map(item => [item.title, item.reason]))).toEqual({ Bearbeitet: 'edited', Verschoben: 'edited', Notiz: 'used', Papierkorb: 'edited', Grundlage: 'needed', Agent: 'used', Kriterium: 'used' });
  f.undo();
  expect(f.titles()).toEqual(['Agent', 'Bearbeitet', 'Grundlage', 'Kriterium', 'Notiz', 'Verschoben']);
  expect(f.ideas().filter(idea => !idea.cardId).map(idea => idea.title)).toEqual(['Frei']);
  expect(f.read()).toBeNull();
});

it('refuses a stale, unconfirmed or unsafe undo and changes nothing', () => {
  const f = fixture(), { store, projectId } = f, ids = ['A', 'B'].map(f.add);
  const [a] = f.transfer(ids.map(id => ({ id })));
  const { stamp } = f.read()!;
  const refused = (act: () => unknown) => { expect(act).toThrow(); expect(f.titles()).toEqual(['A', 'B']); expect(f.ideas().every(idea => idea.cardId)).toBe(true); };
  refused(() => ideaTransfer(store, { projectId, action: 'undo', stamp } as never));
  refused(() => f.undo('other'));
  store.db.exec("CREATE TEMP TRIGGER fail BEFORE DELETE ON cards WHEN OLD.title='B' BEGIN SELECT RAISE(ABORT, 'Synthetic stop'); END");
  refused(() => f.undo(stamp));
  store.db.exec('DROP TRIGGER fail');
  store.db.prepare("INSERT INTO project_queues(project_id,state,updated_at) VALUES(?,'running','x') ON CONFLICT(project_id) DO UPDATE SET state='running'").run(projectId);
  expect(() => f.undo(stamp)).toThrow('Warteschlange zuerst pausieren');
  expect(f.titles()).toEqual(['A', 'B']);
  store.db.prepare("UPDATE project_queues SET state='off' WHERE project_id=?").run(projectId);
  // Somebody edits a card between the preview and the confirmation.
  store.updateCard({ id: a!, nextStep: 'Weiter' });
  refused(() => f.undo(stamp));
  expect(f.read()!.back.map(item => item.title)).toEqual(['B']);
});

it('offers only the last transfer', () => {
  const f = fixture(), [a, b] = ['A', 'B'].map(f.add) as [string, string];
  f.transfer([{ id: a }]);
  f.transfer([{ id: b }]);
  expect(f.read()!.back.map(item => item.title)).toEqual(['B']);
  f.undo();
  expect(f.titles()).toEqual(['A']);
  expect(f.read()).toBeNull();
});

it('keeps a reference whose text was released as project knowledge', () => {
  const f = fixture(), { projectId } = f;
  const [coin, free] = f.transfer([{ id: f.add('Münzen'), reference: true }, { id: f.add('Frei') }]);
  const { cards } = localCardKnowledge(f.store, { projectId, action: 'knowledge', cardIds: [coin!] });
  const release = (action: 'release' | 'withdraw', { id, stamp } = cards[0]!) =>
    localCardKnowledge(f.store, { projectId, action, confirmed: true, cards: [{ id, stamp }] }).cards[0]!;
  const released = release('release');
  expect(f.read()).toMatchObject({ back: [{ cardId: free }], stay: [{ cardId: coin, reason: 'used' }] });
  release('withdraw', released);
  expect(f.read()).toMatchObject({ back: [{ cardId: coin }, { cardId: free }], stay: [] });
});

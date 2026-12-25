import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { changeNeeds, projectNeeds, waitedNeeds } from '../../src/main/card-needs';
import { cardCreations, changeCreations, projectCreations } from '../../src/main/creations';
import { cardRunGate } from '../../src/main/parallel-runs';
import { queueOutlook } from '../../src/main/queue-outlook';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';

const coin = '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="#e8b04a"/></svg>', boom = { file: 'boom.ogg', size: 7, sha256: 'a'.repeat(64) };
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-card-needs-')), store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); removeFolder(root); });
  const project = (name: string) => { const path = join(root, name); mkdirSync(path); return store.createProject({ name, path }).id; };
  const projectId = project('Beispielprojekt');
  const card = (title: string, to = projectId) => store.createCard({ projectId: to, columnId: store.snapshot(to).columns.find(({ name }) => /to.?do/i.test(name))?.id ?? store.snapshot(to).columns[0]!.id, title }).id;
  const change = (input: object) => changeNeeds(store, projectId, input as never), make = (input: object) => changeCreations(store, projectId, input as never);
  return { store, projectId, project, card, change, make, needs: () => projectNeeds(store, projectId),
    add: (cardId: string, name = 'Explosion', more: object = {}) => { const needId = randomUUID(); change({ action: 'addNeed', needId, cardId, kind: 'sound', name, wait: false, ...more }); return needId; },
    keep: (kind = 'sound', name = 'Bumm') => { const creationId = randomUUID(); make({ action: 'keepCreation', creationId, name, ...(kind === 'icon' ? { kind, svg: coin } : { kind, file: kind === 'sound' ? boom : { ...boom, file: 'boom.png' } }) }); return creationId; },
    hang: (creationId: string, cardId: string, needId?: string, on = true) => make({ action: 'hangCreation', creationId, cardId, on, ...(needId && { needId }) }) };
}

it('remembers what a card still needs, and whether its agent waits for it', () => {
  const f = fixture(), cardId = f.card('Boss bauen'), id = f.add(cardId, '  Explosion \n laut ');
  expect(f.needs()).toEqual([{ id, cardId, kind: 'sound', name: 'Explosion laut', wait: false, memberId: null }]);
  f.change({ action: 'changeNeed', needId: id, wait: true });
  expect(f.needs()[0]!.wait).toBe(true);
  f.change({ action: 'removeNeed', needId: id });
  expect(f.needs()).toEqual([]);
  for (const change of [{ action: 'changeNeed', needId: id, wait: true }, { action: 'removeNeed', needId: randomUUID() }]) expect(() => f.change(change)).toThrow('Das fehlt an der Karte nicht mehr.');
});

it('refuses what makes no sense', () => {
  const f = fixture(), cardId = f.card('Boss bauen'), foreign = f.card('Fremd', f.project('Anderes Beispiel'));
  for (const more of [{ kind: 'video' }, { name: '' }, { name: 'x'.repeat(61) }, { wait: 1 }, { needId: 'x' }]) expect(() => f.add(cardId, 'Explosion', more)).toThrow('Ungültige Sammlung.');
  expect(() => f.add(cardId, 'ghp_' + 'a1B2'.repeat(9))).toThrow('Zugangsdaten aus dem Namen entfernen.');
  for (const other of [foreign, randomUUID()]) expect(() => f.add(other)).toThrow('Diese Karte gibt es nicht mehr.');
  expect(() => f.change({ action: 'somethingElse', needId: randomUUID() })).toThrow('Ungültige Sammlung.');
  for (let index = 0; index < 20; index++) f.add(cardId, `Klang ${index}`);
  expect(() => f.add(cardId)).toThrow('Mehr als 20 Sachen können an einer Karte nicht fehlen. Entferne zuerst etwas.');
  // Said once more with the same name it stays one entry. An answer that got lost is asked for again.
  const [first] = f.needs();
  f.change({ action: 'addNeed', needId: first!.id, cardId, kind: 'sound', name: 'Klang 0', wait: false });
  expect(f.needs()).toHaveLength(20);
  f.store.db.prepare('DELETE FROM cards WHERE id = ?').run(cardId);
  expect(f.needs()).toEqual([]);
});

it('takes something from the collection in its place, and is open again without it', () => {
  const f = fixture(), cardId = f.card('Boss bauen'), other = f.card('Laden bauen'), need = f.add(cardId), sound = f.keep(), icon = f.keep('icon', 'Goldmünze');
  expect(projectCreations(f.store, f.projectId)[0]).toEqual({ id: sound, kind: 'sound', name: 'Bumm', file: boom, cards: [], memberId: null });
  expect(() => f.hang(icon, cardId, need)).toThrow('Das passt nicht zu dem, was hier fehlt.');
  expect(() => f.hang(sound, other, need)).toThrow('Das fehlt an der Karte nicht mehr.');
  // A refused step leaves nothing behind.
  expect(cardCreations(f.store, other)).toEqual([]);
  f.hang(sound, cardId, need);
  expect(f.needs()[0]).toMatchObject({ id: need, creationId: sound });
  expect(cardCreations(f.store, cardId)).toEqual([{ id: sound, kind: 'sound', name: 'Bumm', file: boom }]);
  f.hang(sound, cardId, undefined, false);
  expect(f.needs()[0]).not.toHaveProperty('creationId');
  f.hang(sound, cardId);
  // Without a word about it, only the very same name counts.
  expect(f.needs()[0]).not.toHaveProperty('creationId');
  const same = f.keep('sound', 'explosion');
  f.hang(same, cardId);
  expect(f.needs()[0]).toMatchObject({ creationId: same });
  f.make({ action: 'removeCreation', creationId: same });
  expect(f.needs()[0]).not.toHaveProperty('creationId');
  // Somebody who draws an icon outside of the app has a picture.
  const wish = f.add(cardId, 'Münze', { kind: 'icon' }), picture = f.keep('picture', 'Münze groß');
  f.hang(picture, cardId, wish);
  expect(f.needs()[1]).toMatchObject({ kind: 'icon', creationId: picture });
});

it('holds the start and the queue back only while something is missing that the agent has to wait for', () => {
  const f = fixture(), cardId = f.card('Boss bauen'), next = f.card('Laden bauen'), need = f.add(cardId), gate = () => cardRunGate(f.store, cardId);
  expect(gate().canStart).toBe(true);
  expect(f.store.runnableQueueCandidates(f.projectId).map(({ id }) => id)).toEqual([cardId, next]);
  f.change({ action: 'changeNeed', needId: need, wait: true });
  f.add(cardId, 'Musik', { wait: true });
  expect(waitedNeeds(f.store.db, [cardId, next])).toEqual(new Map([[cardId, ['Explosion', 'Musik']]]));
  expect(gate()).toMatchObject({ canStart: false, waitsForSlot: false, blockers: ['Es fehlt noch: „Explosion“, „Musik“. Gib es der Karte unter „Material“ oder lass den Agenten dort mit einem Platzhalter anfangen.'] });
  expect(f.store.runnableQueueCandidates(f.projectId).map(({ id }) => id)).toEqual([next]);
  expect(f.store.waitingQueueCandidates(f.projectId).map(({ id }) => id)).toEqual([cardId]);
  expect(queueOutlook(f.store, f.projectId)).toMatchObject({ next: [{ id: next }], waiting: { cards: [{ id: cardId, waitsFor: [{ title: 'Explosion', state: 'material' }, { title: 'Musik', state: 'material' }] }] } });
  f.change({ action: 'changeNeed', needId: f.needs()[1]!.id, wait: false });
  f.hang(f.keep(), cardId, need);
  expect(gate().canStart).toBe(true);
  expect(f.store.runnableQueueCandidates(f.projectId).map(({ id }) => id)).toEqual([cardId, next]);
});

it('notes what an agent left open and forgets what it has put in', () => {
  const f = fixture(), cardId = f.card('Boss bauen'), done = f.add(cardId, 'Explosion'), open = f.add(cardId, 'Musik', { wait: true }), again = f.add(cardId, 'Münze', { kind: 'icon' }), sound = f.keep(), icon = f.keep('icon', 'Goldmünze'), hung = f.keep('sound', 'Schritt');
  f.hang(sound, cardId, done); f.hang(icon, cardId, again); f.hang(hung, cardId);
  const report = (found: object[], built: object[] = []) => f.change({ action: 'reportNeeds', cardId, found, built });
  report([{ kind: 'sound', name: ' musik', place: 'src/music.ts' }, { kind: 'picture', name: 'Münze', place: 'ui/coin.png' }, { kind: 'model', name: 'Truhe', place: 'Workspace.Chest' }, { kind: 'sound', name: 'Schritt' }, { kind: 'model', name: 'truhe' }],
    [{ needId: done, creationId: sound }, { needId: again, creationId: icon }, { needId: open, creationId: sound }]);
  expect(f.needs()).toEqual([
    { id: open, cardId, kind: 'sound', name: 'Musik', wait: true, place: 'src/music.ts', memberId: null },
    // Named as still missing, so it is not in yet, whatever the agent had got.
    { id: again, cardId, kind: 'icon', name: 'Münze', wait: false, place: 'ui/coin.png', creationId: icon, memberId: null },
    { id: expect.any(String), cardId, kind: 'model', name: 'Truhe', wait: false, reported: true, place: 'Workspace.Chest', memberId: null },
    // It hangs on the card and could not be put in.
    { id: expect.any(String), cardId, kind: 'sound', name: 'Schritt', wait: false, reported: true, creationId: hung, memberId: null },
  ]);
  // Somebody has chosen another one while the agent was at work.
  const later = f.keep('sound', 'Bumm 2'), chosen = f.add(cardId, 'Knall');
  f.hang(sound, cardId, chosen); f.hang(later, cardId, chosen);
  report([], [{ needId: chosen, creationId: sound }]);
  expect(f.needs().find(({ id }) => id === chosen)).toMatchObject({ creationId: later });
  for (const wrong of [[{ kind: 'video', name: 'Film' }], [{ kind: 'sound', name: 'x'.repeat(61) }], Array.from({ length: 13 }, (_, index) => ({ kind: 'sound', name: `Klang ${index}` }))]) expect(() => report(wrong)).toThrow('Ungültige Sammlung.');
  // The card is full at some point. The report of a run is no reason to fail then.
  for (const part of ['a', 'b']) report(Array.from({ length: 12 }, (_, index) => ({ kind: 'sound', name: `Klang ${part}${index}` })));
  expect(f.needs()).toHaveLength(20);
});

it('leaves out cards that are put away', () => {
  const f = fixture(), cardId = f.card('Boss bauen');
  f.add(cardId);
  f.store.db.prepare("UPDATE cards SET archived_at = '2026-12-25' WHERE id = ?").run(cardId);
  expect(f.needs()).toEqual([]);
  expect(() => f.add(cardId)).toThrow('Diese Karte gibt es nicht mehr.');
});

import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { localCardKnowledge } from '../../src/main/card-knowledge';
import { previewCardMemory, resolveCardMemory } from '../../src/main/card-memory';
import { localCardReferences } from '../../src/main/card-reference';
import { localCardTrash } from '../../src/main/card-trash';
import { assertConversationSources, bindRunSources, runSourceLost } from '../../src/main/run-source-access';
import { requireCurrentManagerRevision, exchangeManagerDecisions } from '../../src/main/manager-run-decisions';
import { cardFacts } from '../../src/main/predecessor-results';
import { recordAgentHandoff, previousRun } from '../../src/main/run-handoff';
import { SessionRunner } from '../../src/main/cli';
import { sessionRunEvidence } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { CARD_MEMORY_STALE } from '../../src/shared/card-memory';

function project() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-knowledge-')), file = join(root, 'test.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5 }); });
  const projectId = store.createProject({ name: 'Automatenstadt', path: root }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const task = (title: string, description = '', { planningArea, ...more }: { labels?: string[]; planningArea?: string } = {}) => {
    const { id } = store.createCard({ projectId, columnId, title, description, ...more });
    if (planningArea) store.updateCard({ id, planningArea });
    return id;
  };
  const mark = (action: 'convert' | 'restore', ...ids: string[]) => {
    const { preview } = localCardReferences(store, { projectId, action: 'preview', cardIds: ids });
    const { items } = localCardReferences(store, { projectId, action: 'list' });
    const cards = (action === 'convert' ? preview! : items.filter(item => ids.includes(item.id))).map(({ id, stamp }) => ({ id, stamp }));
    return localCardReferences(store, { projectId, action, confirmed: true, cards });
  };
  const reference = (title: string, description = '', more?: Parameters<typeof task>[2]) => {
    const id = task(title, description, more);
    mark('convert', id);
    return id;
  };
  const look = (...cardIds: string[]) => localCardKnowledge(store, { projectId, action: 'knowledge', cardIds }).cards;
  const decide = (action: 'release' | 'withdraw', ...ids: string[]) => localCardKnowledge(store, { projectId, action, confirmed: true,
    cards: look(...ids).map(({ id, stamp }) => ({ id, stamp })) }).cards;
  const request = (cardId: string) => ({ projectId, cardId, agentId: store.agents()[0]!.id });
  const offered = (cardId: string, query?: string) => previewCardMemory(store, { ...request(cardId), ...(query && { query }) });
  return { root, projectId, task, mark, reference, look, decide, request, offered, get store() { return store; },
    restart() { store.close(); store = new StudioStore(file); } };
}

it('offers a reference to a fitting task only after its release and keeps it that way after a restart', () => {
  const t = project();
  const coin = t.reference('Münze', 'Eine Münze ist die kleinste Währung.');
  const work = t.task('Preis in Münzen anzeigen'), other = t.task('Himmel einfärben');
  expect(t.offered(work).items).toEqual([]);
  expect(t.look(coin)).toMatchObject([{ id: coin, title: 'Münze', state: 'open', releasedAt: null,
    text: 'Eine Münze ist die kleinste Währung.', truncated: false }]);

  expect(t.decide('release', coin)).toMatchObject([{ id: coin, state: 'released' }]);
  t.restart();
  expect(t.look(coin)[0]).toMatchObject({ state: 'released', releasedAt: expect.stringMatching(/^\d{4}-/) });
  expect(t.offered(work).items).toMatchObject([{ id: coin, kind: 'reference', title: 'Münze', excerpt: 'Eine Münze ist die kleinste Währung.' }]);
  expect(t.offered(other).items).toEqual([]);

  expect(t.decide('withdraw', coin)).toMatchObject([{ state: 'open', releasedAt: null }]);
  expect(t.offered(work).items).toEqual([]);
});

it('does not pass on a withdrawn report to a dependent card, even through a second report', () => {
  const t = project();
  const coin = t.reference('Münze', 'Eine Münze ist die kleinste Währung.'), work = t.task('Preis in Münzen anzeigen'), next = t.task('Kasse');
  t.decide('release', coin);
  const write = (cardId: string, ids: string[], reports: string[]) => {
    const { id } = t.store.createSession({ cardId, agentId: t.store.agents()[0]!.id });
    bindRunSources(t.store.db, id, cardId, null, ids, reports);
    recordAgentHandoff(t.store, id, { new: 'Eine Münze.' });
    t.store.finishSession(id, 'exited', 0);
    return id;
  };
  const first = write(work, [coin], []);
  const predecessor = () => cardFacts(t.store, { cardId: work, title: 'Preis', revision: 0, by: 'released' }, null);
  const sent = predecessor();
  expect(sent).toMatchObject({ notes: { new: 'Eine Münze.' }, reports: [first] });
  write(next, [], sent.reports!);
  expect(previousRun(t.store, next)?.notes?.new).toBe('Eine Münze.');
  t.decide('withdraw', coin);
  expect(predecessor()).toMatchObject({ notes: null, changed: true });
  expect(previousRun(t.store, next)).toBeUndefined();
  expect(() => requireCurrentManagerRevision(t.store, next)).toThrow();
});

it('requests a real local stop on withdrawal and keeps that context closed after re-release and restart', async () => {
  const t = project();
  const coin = t.reference('Münze', 'Eine Münze ist die kleinste Währung.'), work = t.task('Preis in Münzen anzeigen');
  t.decide('release', coin);
  const script = join(t.root, 'wait.cjs');
  writeFileSync(script, 'setTimeout(() => {}, 30_000);');
  const agent = t.store.saveAgent({ name: 'Test CLI', kind: 'custom', command: process.execPath, args: [script, '{prompt}'], enabled: true, model: null });
  const [item] = previewCardMemory(t.store, { projectId: t.projectId, cardId: work, agentId: agent.id }).items;
  const runner = new SessionRunner(t.store, () => undefined, () => undefined);
  const thread = randomUUID();
  try {
    const session = runner.start({ cardId: work, agentId: agent.id, mode: 'one-shot', directCardStart: true,
      memory: { query: '', sources: [{ id: item!.id, fingerprint: item!.fingerprint }] } });
    t.store.db.prepare('UPDATE sessions SET codex_thread_id=? WHERE id=?').run(thread, session.id);
    t.decide('withdraw', coin);
    t.decide('release', coin);
    expect(() => exchangeManagerDecisions(t.store, session.id, { decisions: 'read' })).toThrow('unavailable');
    expect(() => requireCurrentManagerRevision(t.store, work)).toThrow();
    await expect.poll(() => t.store.session(session.id).state, { timeout: 8000 }).toBe('stopped');
    await expect.poll(() => runner.hasLiveProcess(session.id) || runner.hasPendingSessionCapture(session.id), { timeout: 8000 }).toBe(false);
    expect(previousRun(t.store, work)).toBeUndefined();
  } finally { runner.dispose(); }
  t.restart();
  expect(() => assertConversationSources(t.store.db, work, thread)).toThrow('Quellen');
  expect(() => assertConversationSources(t.store.db, work, null)).toThrow('Quellen');
  const session = t.store.createSession({ cardId: work, agentId: agent.id });
  expect(() => bindRunSources(t.store.db, session.id, work, thread, [])).toThrow('Quellen');
  expect(() => requireCurrentManagerRevision(t.store, work)).not.toThrow();
}, 20_000);

it('gives a chosen run exactly the released text and nothing after a withdrawal', () => {
  const t = project();
  const coin = t.reference('Münze', 'Eine Münze ist die\n\nkleinste Währung.'), work = t.task('Preis in Münzen anzeigen');
  t.decide('release', coin);
  const [item] = t.offered(work).items;
  const choice = { query: '', sources: [{ id: item!.id, fingerprint: item!.fingerprint }] };
  const { text, receipt } = resolveCardMemory(t.store, t.request(work), choice);
  expect(JSON.parse(text.split('\n')[1]!)).toMatchObject({ Referenz: 'Münze', Text: t.look(coin)[0]!.text });
  expect(receipt).toMatchObject([{ id: coin, kind: 'reference' }]);
  t.decide('withdraw', coin);
  expect(() => resolveCardMemory(t.store, t.request(work), choice)).toThrow(CARD_MEMORY_STALE);
});

it('hands the released text to a real local process and records where it came from', async () => {
  const t = project();
  const coin = t.reference('Münze', 'Eine Münze ist die kleinste Währung.'), work = t.task('Preis in Münzen anzeigen');
  t.decide('release', coin);
  const script = join(t.root, 'collect.cjs'), captured = join(t.root, 'received.txt');
  writeFileSync(script, 'require("node:fs").writeFileSync(process.argv[3], process.argv[2]);');
  const agent = t.store.saveAgent({ name: 'Test CLI', kind: 'custom', command: process.execPath, args: [script, '{prompt}', captured], enabled: true, model: null });
  const [item] = previewCardMemory(t.store, { projectId: t.projectId, cardId: work, agentId: agent.id }).items;
  let done!: () => void;
  const completed = new Promise<void>(resolve => { done = resolve; });
  const runner = new SessionRunner(t.store, () => undefined, () => done());
  try {
    const session = runner.start({ cardId: work, agentId: agent.id, mode: 'one-shot', directCardStart: true,
      memory: { query: '', sources: [{ id: item!.id, fingerprint: item!.fingerprint }] } });
    await completed;
    expect(readFileSync(captured, 'utf8')).toContain('"Referenz":"Münze"');
    expect(readFileSync(captured, 'utf8')).toContain('Eine Münze ist die kleinste Währung.');
    expect(sessionRunEvidence(t.store, { projectId: t.projectId, sessionId: session.id }).launch).toMatchObject({
      sources: ['card-text', 'card-memory'], memory: [{ id: coin, kind: 'reference' }] });
    const thread = randomUUID();
    const later = t.store.createSession({ cardId: work, agentId: agent.id });
    t.store.finishSession(later.id, 'exited', 0);
    t.store.db.prepare('UPDATE sessions SET codex_thread_id=? WHERE card_id=?').run(thread, work);
    // Simulate an older installation that kept direct receipts alone. The same card ID was released again.
    t.store.db.exec(`DROP TRIGGER run_reference_local_deleted; DROP TRIGGER run_reference_member_deleted;
      DROP TRIGGER withdrawn_run_source; DROP TRIGGER changed_run_source; DROP TRIGGER lost_run_code_access;
      DROP TRIGGER claimed_run_source; DROP TABLE run_reference_access;`);
    t.decide('withdraw', coin);
    t.decide('release', coin);
    t.restart();
    expect(runSourceLost(t.store.db, session.id, false)).toBe(true);
    expect(runSourceLost(t.store.db, later.id, false)).toBe(true);
    expect(() => assertConversationSources(t.store.db, work, thread)).toThrow('Quellen');
  } finally { runner.dispose(); }
}, 20_000);

it('asks for a new release once the text has changed, but not after a move or a new priority', () => {
  const t = project();
  const coin = t.reference('Münze', 'Eine Münze ist die kleinste Währung.'), work = t.task('Preis in Münzen anzeigen');
  t.decide('release', coin);
  t.store.updateCard({ id: coin, priority: 'high' });
  t.store.moveCard({ id: coin, columnId: t.store.snapshot(t.projectId).columns[1]!.id });
  expect(t.look(coin)[0]!.state).toBe('released');
  const shown = t.look(coin)[0]!;
  t.store.updateCard({ id: coin, description: 'Ein Schein ist die kleinste Währung.' });
  expect(t.look(coin)[0]).toMatchObject({ state: 'changed', text: 'Ein Schein ist die kleinste Währung.' });
  expect(t.offered(work).items).toEqual([]);
  // Only the text that was on the screen can be released.
  expect(() => localCardKnowledge(t.store, { projectId: t.projectId, action: 'release', confirmed: true,
    cards: [{ id: coin, stamp: shown.stamp }] })).toThrow('Kartenstand geändert');
  expect(t.decide('release', coin)[0]!.state).toBe('released');
  expect(t.offered(work).items).toMatchObject([{ excerpt: 'Ein Schein ist die kleinste Währung.' }]);
});

it('drops the release with the marker, the trash and a deleted card', () => {
  const t = project();
  const coin = t.reference('Münze', 'Kleinste Währung'), work = t.task('Preis in Münzen anzeigen');
  t.decide('release', coin);
  const { columnId, title, updatedAt, archivedAt } = t.store.card(coin);
  localCardTrash(t.store, { projectId: t.projectId, action: 'move', confirmed: true, cardId: coin, expected: { columnId, title, updatedAt, archivedAt } });
  expect(t.offered(work).items).toEqual([]);
  expect(() => t.look(coin)).toThrow('Kartenstand geändert');
  const [trashed] = localCardTrash(t.store, { projectId: t.projectId, action: 'list' }).items;
  localCardTrash(t.store, { projectId: t.projectId, action: 'restore', confirmed: true, cardId: coin, stamp: trashed!.stamp });
  expect(t.offered(work).items).toMatchObject([{ id: coin }]);

  t.mark('restore', coin);
  expect(t.offered(work).items).toEqual([]);
  t.mark('convert', coin);
  expect(t.look(coin)[0]!.state).toBe('open');
  t.decide('release', coin);
  // An archived reference rests and comes back with its release.
  t.store.setCardArchived({ id: coin, archived: true });
  expect(t.offered(work).items).toEqual([]);
  expect(() => t.look(coin)).toThrow('Kartenstand geändert');
  t.store.setCardArchived({ id: coin, archived: false });
  expect(t.offered(work).items).toMatchObject([{ id: coin }]);
  t.store.db.prepare('DELETE FROM cards WHERE id=?').run(coin);
  expect(t.store.db.prepare('SELECT count(*) FROM card_knowledge').pluck().get()).toBe(0);
});

it('ends the release with a new title and shows the title where there is no other text', () => {
  const t = project();
  const coin = t.reference('Eine Münze ist die kleinste Währung'), work = t.task('Preis in Münzen anzeigen');
  expect(t.look(coin)[0]!.text).toBe('Eine Münze ist die kleinste Währung');
  t.decide('release', coin);
  expect(t.offered(work).items[0]!.excerpt).toBe('Eine Münze ist die kleinste Währung');
  t.store.updateCard({ id: coin, title: 'Eine Münze ist ein Schein' });
  expect(t.look(coin)[0]!.state).toBe('changed');
  expect(t.offered(work).items).toEqual([]);
});

it('confirms only the state that was on the screen', () => {
  const t = project(), coin = t.reference('Münze', 'Kleinste Währung');
  const choose = (action: 'release' | 'withdraw', { id, stamp }: { id: string; stamp: string }) => () =>
    localCardKnowledge(t.store, { projectId: t.projectId, action, confirmed: true, cards: [{ id, stamp }] });
  expect(() => t.decide('withdraw', coin)).toThrow('Kartenstand geändert');
  const [open] = t.look(coin);
  // A team card counts its changes. Two of them can share one time.
  t.store.db.prepare('UPDATE cards SET content_revision=content_revision+1 WHERE id=?').run(coin);
  expect(choose('release', open!)).toThrow('Kartenstand geändert');
  t.decide('release', coin);
  expect(() => t.decide('release', coin)).toThrow('Kartenstand geändert');
  t.store.updateCard({ id: coin, description: 'Zweitkleinste Währung' });
  const [old] = t.look(coin);
  t.decide('release', coin);
  // Someone else has released the new text in the meantime. An older screen does not take that back.
  expect(choose('withdraw', old!)).toThrow('Kartenstand geändert');
  expect(t.look(coin)[0]!.state).toBe('released');
});

it('says that the list is limited and trusts no title link then', () => {
  const t = project();
  const rule = t.reference('Preisliste', 'Wasser kostet zwei Münzen.'), work = t.task('Automaten aufstellen', 'Siehe [[Preisliste]].');
  t.decide('release', rule);
  expect(t.offered(work)).toMatchObject({ limited: false, items: [{ id: rule }] });
  t.store.db.transaction(() => {
    for (let index = 0; index < 512; index++) {
      const id = t.task('Farbe ' + index);
      t.store.db.prepare('INSERT INTO card_references(id,stamp,created_at) VALUES(?,?,?)').run(id, id, '2026-01-01T00:00:00.000Z');
      t.store.db.prepare('INSERT INTO card_knowledge(id,text_hash,stamp,created_at) VALUES(?,?,?,?)').run(id, 'x', id, '2026-01-01T00:00:00.000Z');
    }
  })();
  expect(t.offered(work)).toMatchObject({ limited: true, items: [] });
}, 20_000);

it('keeps room for notes beside word matches and never guesses between equal titles', () => {
  const t = project();
  const same = [t.reference('Preisliste', 'Wasser kostet zwei Taler.'), t.reference('Preisliste', 'Saft kostet drei Taler.')];
  const work = t.task('Automaten aufstellen', 'Siehe [[Preisliste]].');
  t.decide('release', ...same);
  expect(t.offered(work).items.map(item => item.reason)).not.toContain('Über [[Titel]] verknüpft');
  const many = Array.from({ length: 5 }, (_, index) => t.reference('Regel ' + index, 'Ein Getränkeautomat hat Fach ' + index + '.'));
  t.decide('release', ...many);
  expect(t.offered(t.task('Getränkeautomat lackieren')).items).toHaveLength(3);
});

it('accepts only references of this project and refuses the whole selection otherwise', () => {
  const t = project();
  const coin = t.reference('Münze'), shop = t.reference('Laden'), work = t.task('Preis anzeigen');
  expect(() => t.look(work)).toThrow('Kartenstand geändert');
  expect(() => t.look(randomUUID())).toThrow('Kartenstand geändert');
  expect(() => t.look(coin, coin)).toThrow('Kartenstand geändert');
  mkdirSync(join(t.root, 'zwei'));
  const other = t.store.createProject({ name: 'Zweites Projekt', path: join(t.root, 'zwei') }).id;
  expect(() => localCardKnowledge(t.store, { projectId: other, action: 'knowledge', cardIds: [coin] })).toThrow('Kartenstand geändert');
  const [first] = t.look(coin);
  const release = (cards: { id: string; stamp: string }[], confirmed: unknown = true) => () => localCardKnowledge(t.store,
    { projectId: t.projectId, action: 'release', confirmed, cards } as never);
  expect(release([{ id: coin, stamp: first!.stamp }, { id: shop, stamp: 'x' }])).toThrow('Kartenstand geändert');
  expect(release([{ id: coin, stamp: first!.stamp }], false)).toThrow('Kartenstand geändert');
  expect(t.look(coin, shop).map(card => card.state)).toEqual(['open', 'open']);
  expect(t.decide('release', coin, shop).map(card => card.state)).toEqual(['released', 'released']);
  // Repeating a finished release or withdrawal is a changed state, not a second success.
  expect(release([{ id: coin, stamp: first!.stamp }])).toThrow('Kartenstand geändert');
});

it('never releases a text that looks like it holds credentials', () => {
  const t = project();
  const secret = t.reference('Zugang Münzdienst', 'Passwort: hunter2'), work = t.task('Münzdienst anbinden');
  expect(t.look(secret)).toMatchObject([{ state: 'protected', text: null }]);
  expect(() => t.decide('release', secret)).toThrow('Kartenstand geändert');
  t.store.updateCard({ id: secret, description: 'Der Dienst zählt Münzen.' });
  t.decide('release', secret);
  t.store.updateCard({ id: secret, description: 'Der Dienst zählt Münzen. Passwort: hunter2' });
  expect(t.look(secret)[0]).toMatchObject({ state: 'protected', releasedAt: expect.any(String) });
  expect(t.offered(work)).toMatchObject({ items: [] });
  // An earlier version may have let a text through that this one recognizes.
  const { title, description } = t.store.card(secret);
  t.store.db.prepare('UPDATE card_knowledge SET text_hash=?').run(createHash('sha256').update(JSON.stringify([title, description])).digest('hex'));
  expect(t.offered(work)).toMatchObject({ blocked: 1, items: [] });
  expect(t.decide('withdraw', secret)[0]).toMatchObject({ state: 'protected', releasedAt: null });
});

it('finds released references by link, label, area, words and search, with the strongest reason first', () => {
  const t = project();
  const label = t.reference('Farben', 'Alles in Blau.', { labels: ['Laden'] });
  const words = t.reference('Kassenbon', 'Der Getränkeautomat druckt keinen Beleg.');
  const area = t.reference('Öffnungszeiten', 'Rund um die Uhr.', { planningArea: 'Verkauf' });
  const link = t.reference('Preisliste', 'Wasser kostet zwei Münzen.');
  const far = t.reference('Wetter', 'Es regnet nie.');
  const work = t.task('Automaten aufstellen', 'Siehe [[Preisliste]].', { labels: ['laden'], planningArea: 'Verkauf' });
  t.decide('release', label, words, area, link, far);
  expect(t.offered(work).items.map(item => [item.id, item.reason])).toEqual([
    [link, 'Über [[Titel]] verknüpft'],
    [label, 'Referenz und Karte haben ein gemeinsames Schlagwort'],
    [area, 'Gleicher Planungsbereich'],
    [words, 'Gemeinsame Begriffe mit Karte oder Auftrag'],
  ]);
  expect(t.offered(work, 'regnet').items.map(item => item.id)).toEqual([far]);
  expect(t.offered(work, 'Wett').items).toMatchObject([{ id: far, reason: 'Suchbegriff im Titel' }]);
  expect(t.offered(work, 'laden').items.map(item => item.id)).toEqual([label]);
});

it('shows the shortened text before the release and hands over the same one', () => {
  const t = project();
  const long = t.reference('Münze', 'Anfang der Regel. ' + 'Mehr Text. '.repeat(80) + 'Schlusswort.');
  const work = t.task('Preis in Münzen anzeigen');
  const [card] = t.look(long);
  expect(card).toMatchObject({ truncated: true });
  expect(card!.text!.length).toBeLessThanOrEqual(550);
  t.decide('release', long);
  expect(t.offered(work).items[0]!.excerpt).toBe(card!.text);
  // A search never brings up a passage that nobody saw before the release.
  expect(t.offered(work, 'Schlusswort').items).toEqual([]);
  expect(t.offered(work, 'Anfang').items[0]!.excerpt).toBe(card!.text);
});

it('does not pass an unreleased reference as a prerequisite', () => {
  const t = project();
  const coin = t.reference('Münze', 'Kleinste Währung'), work = t.task('Himmel einfärben');
  t.store.db.prepare('INSERT INTO card_run_dependencies (child_card_id, prerequisite_card_id, created_at) VALUES (?, ?, ?)')
    .run(work, coin, new Date().toISOString());
  expect(t.offered(work).items).toEqual([]);
});

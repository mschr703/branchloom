import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { answerAgentQuestions, recordAgentQuestion } from '../../src/main/agent-questions';
import { cardDecisions, decideDecisionDraft, keepDecision, projectDecisions, restoreDecision, suggestDecisions } from '../../src/main/decisions';
import { cardStartParts, composeStart } from '../../src/main/start-package';
import { StudioStore } from '../../src/main/store';
import { decisionsLike, type FoundDecision } from '../../src/shared/decisions';

const cleanup: Array<() => void> = [];
afterEach(() => { for (const done of cleanup.splice(0).reverse()) done(); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-decisions-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'studio.sqlite'), store = new StudioStore(file);
  cleanup.push(() => { if (store.db.open) store.close(); });
  const project = store.createProject({ name: 'Garden', path: root }), projectId = project.id, columnId = store.snapshot(projectId).columns[0]!.id;
  const agent = store.saveAgent({ name: 'Fixture', kind: 'custom', command: process.execPath, args: [], model: null, enabled: true });
  const card = (title: string, description = '', labels: string[] = []) => store.createCard({ projectId, columnId, title, description, labels });
  const keep = (what: string, why = '', replaces: string[] = []) => keepDecision(store, { projectId, what, why, replaces, language: 'de' });
  const ask = (cardId: string, question: string) => {
    const session = store.createSession({ cardId, agentId: agent.id });
    store.db.prepare('INSERT INTO session_card_revisions (session_id, card_id, content_revision) SELECT ?, id, content_revision FROM cards WHERE id = ?').run(session.id, cardId);
    return recordAgentQuestion(store, { sessionId: session.id, requestId: randomUUID(), question });
  };
  /** An agent on this card asks and the person answers. */
  const answer = (cardId: string, question: string, text: string) => {
    const row = ask(cardId, question);
    const answered = answerAgentQuestions(store, { projectId, questionIds: [row.id], expectedRevisions: { [row.id]: row.cardRevision }, answer: text }, () => {});
    store.finishSession(row.sessionId, 'exited', 0);
    return answered[0]!;
  };
  const reopen = () => { store.close(); const again = new StudioStore(file); cleanup.push(() => again.close()); return again; };
  return { root, store, projectId, card, keep, ask, answer, reopen, now: () => projectDecisions(store, projectId) };
}
const what = (list: readonly { what: string }[]) => list.map(item => item.what);
const coins: FoundDecision = { decision: 'Im Shop zahlt man nur mit Münzen.', reason: 'Kinder sollen kein Geld ausgeben.', words: 'Wir nehmen nur Münzen im Shop', replaces: [], cards: [] };
const message = 'Okay, entschieden. Wir nehmen nur Münzen im Shop, Kinder sollen kein Geld ausgeben.';

describe('a decision the person keeps', () => {
  it('stands in Memory as a note and says what, why and when', () => {
    const { store, projectId, keep, now } = fixture();
    const kept = keep('Im Shop zahlt man  nur mit Münzen. ', 'Kinder sollen kein Geld ausgeben.');
    expect(kept).toMatchObject({ kind: 'note', what: 'Im Shop zahlt man nur mit Münzen.', why: 'Kinder sollen kein Geld ausgeben.', cards: [] });
    expect(store.snapshot(projectId).notes).toMatchObject([{ id: kept.id, title: kept.what, body: kept.why, tags: ['entscheidung'] }]);
    expect(now()).toEqual({ current: [kept], replaced: [], drafts: [] });
    expect(Date.parse(kept.at)).toBeGreaterThan(Date.now() - 60_000);
  });

  it('counts when it was written down before this version, and stops counting without its label', () => {
    const { store, projectId, now } = fixture();
    const note = store.saveNote({ projectId, title: 'We only use coins.', body: 'No real money.', tags: ['Decision', 'shop'], links: [] });
    store.saveNote({ projectId, title: 'Just a note', body: '', tags: [], links: [] });
    expect(now().current).toMatchObject([{ id: note.id, what: 'We only use coins.', why: 'No real money.' }]);
    store.saveNote({ projectId, id: note.id, title: note.title, body: note.body, tags: ['shop'], links: [] });
    expect(now().current).toEqual([]);
  });

  it('takes the place of an earlier one, which stays readable and says so itself', () => {
    const { store, projectId, keep, now, reopen } = fixture();
    const first = keep('Im Shop zahlt man mit Robux.'), second = keep('Im Shop zahlt man nur mit Münzen.', '', [first.id]);
    expect(what(now().current)).toEqual([second.what]);
    expect(now().replaced).toMatchObject([{ id: first.id, what: first.what, replaced: { by: { id: second.id, what: second.what } } }]);
    const notes = new Map(store.snapshot(projectId).notes.map(note => [note.id, note]));
    expect(notes.get(first.id)).toMatchObject({ title: first.what, tags: ['ersetzte entscheidung'] });
    expect(notes.get(second.id)!.links).toEqual([first.id]);
    expect(projectDecisions(reopen(), projectId)).toMatchObject({ current: [{ id: second.id }], replaced: [{ id: first.id, replaced: { by: { id: second.id } } }] });
  });

  it('can hold again, and the note alone is enough to know that one was replaced', () => {
    const { store, projectId, keep, now } = fixture();
    const first = keep('Im Shop zahlt man mit Robux.'), second = keep('Im Shop zahlt man nur mit Münzen.', '', [first.id]);
    store.deleteNote(second.id);
    expect(now()).toMatchObject({ current: [], replaced: [{ id: first.id, replaced: { by: null } }] });
    restoreDecision(store, { projectId, id: first.id });
    expect(now()).toMatchObject({ current: [{ id: first.id }], replaced: [] });
    expect(store.note(first.id).tags).toEqual(['entscheidung']);
    expect(() => restoreDecision(store, { projectId, id: first.id })).toThrow('gilt schon');
  });

  it('refuses what is empty, too long, from another project or already replaced', () => {
    const { root, store, projectId, keep, now } = fixture(), path = join(root, 'other');
    mkdirSync(path);
    const other = store.createProject({ name: 'Other', path }), first = keep('Eins.');
    keep('Zwei.', '', [first.id]);
    expect(() => keep(' ')).toThrow('Entscheidung');
    expect(() => keep('x'.repeat(201))).toThrow('Entscheidung');
    expect(() => keep('Drei.', '', [first.id])).toThrow('gilt nicht mehr');
    expect(() => keepDecision(store, { projectId: other.id, what: 'Drei.', why: '', replaces: [now().current[0]!.id], language: 'de' })).toThrow('gilt nicht mehr');
    expect(() => keepDecision(store, { projectId, what: 'Drei.', why: '', replaces: [], language: 'xx' as never })).not.toThrow();
    expect(what(now().current)).toEqual(['Drei.', 'Zwei.']);
  });

  it('is still told apart after the project was exported', () => {
    const { root, store, projectId, keep } = fixture(), path = join(root, 'copy');
    mkdirSync(path);
    keep('Nur Münzen.', '', [keep('Robux.').id]);
    const copy = store.importProjectPackage({ name: 'Copy', path, json: JSON.stringify(store.exportProjectPackage(projectId)) });
    expect(projectDecisions(store, copy.id)).toMatchObject({ current: [{ what: 'Nur Münzen.' }], replaced: [{ what: 'Robux.', replaced: { by: null } }] });
  });
});

describe('an answer to an agent', () => {
  it('is a decision of its card, without a note', () => {
    const { store, projectId, card, answer, now } = fixture(), shop = card('Shop bauen');
    answer(shop.id, 'Welche Währung nimmt der Shop?', 'Nur Münzen.');
    expect(now().current).toMatchObject([{ kind: 'answer', what: 'Nur Münzen.', question: 'Welche Währung nimmt der Shop?', cards: [{ id: shop.id, title: 'Shop bauen' }] }]);
    expect(store.snapshot(projectId).notes).toEqual([]);
  });

  it('can be replaced by a newer decision and hold again', () => {
    const { store, projectId, card, answer, keep, now } = fixture(), shop = card('Shop bauen');
    answer(shop.id, 'Welche Währung nimmt der Shop?', 'Robux.');
    const old = now().current[0]!, next = keep('Der Shop nimmt nur Münzen.', '', [old.id]);
    expect(now()).toMatchObject({ current: [{ id: next.id }], replaced: [{ id: old.id, kind: 'answer', replaced: { by: { what: next.what } } }] });
    expect(store.note(next.id).links).toEqual([]);
    restoreDecision(store, { projectId, id: old.id });
    expect(now().replaced).toEqual([]);
  });
});

describe('a decision read out of the chat with the manager', () => {
  it('waits for the person and rests on their own words', () => {
    const { store, projectId, card, now } = fixture(), shop = card('Shop bauen');
    const drafts = suggestDecisions(store, projectId, [{ ...coins, cards: [shop.id] }], message);
    expect(drafts).toMatchObject([{ what: coins.decision, why: coins.reason, words: coins.words, replaces: [], cards: [{ id: shop.id, title: 'Shop bauen' }] }]);
    expect(now()).toEqual({ current: [], replaced: [], drafts });
    expect(suggestDecisions(store, projectId, [{ ...coins, decision: 'Alles kostet Robux.', words: 'alles kostet Robux' }], message)).toEqual([]);
  });

  it('may rest on a plain yes, but only if that was the whole message', () => {
    const { store, projectId } = fixture(), yes = { ...coins, words: 'Ja' };
    expect(suggestDecisions(store, projectId, [yes], 'Ja, und leg noch eine Karte an.')).toEqual([]);
    expect(suggestDecisions(store, projectId, [yes], ' ja! ')).toHaveLength(1);
  });

  it('is kept as it is or with other words, and replaces what it names', () => {
    const { store, projectId, card, keep, now, reopen } = fixture(), shop = card('Shop bauen'), old = keep('Im Shop zahlt man mit Robux.');
    const [draft] = suggestDecisions(store, projectId, [{ ...coins, replaces: [old.id, 'unknown'], cards: [shop.id, 'unknown'] }], message);
    expect(draft!.replaces).toEqual([{ id: old.id, what: old.what }]);
    expect(decideDecisionDraft(store, { projectId, id: draft!.id, keep: true, what: ' Der Shop nimmt nur Münzen. ', language: 'de' }))
      .toMatchObject({ what: 'Der Shop nimmt nur Münzen.', why: coins.reason, words: coins.words, cards: [{ id: shop.id }] });
    expect(now()).toMatchObject({ current: [{ what: 'Der Shop nimmt nur Münzen.' }], replaced: [{ id: old.id }], drafts: [] });
    expect(() => decideDecisionDraft(store, { projectId, id: draft!.id, keep: true, language: 'de' })).toThrow('nicht mehr offen');
    expect(projectDecisions(reopen(), projectId).current).toMatchObject([{ words: coins.words, cards: [{ id: shop.id }] }]);
  });

  it('is still kept when the one it names was replaced in the meantime', () => {
    const { store, projectId, keep, now } = fixture(), old = keep('Robux.');
    const [draft] = suggestDecisions(store, projectId, [{ ...coins, replaces: [old.id] }], message);
    keep('Gar kein Shop.', '', [old.id]);
    decideDecisionDraft(store, { projectId, id: draft!.id, keep: true, language: 'de' });
    expect(what(now().current)).toEqual([coins.decision, 'Gar kein Shop.']);
  });

  it('does not come twice, whether it was dismissed, is waiting or is known', () => {
    const { store, projectId, keep, now } = fixture();
    const [draft] = suggestDecisions(store, projectId, [coins, coins], message);
    expect(now().drafts).toHaveLength(1);
    expect(suggestDecisions(store, projectId, [coins], message)).toEqual([]);
    expect(decideDecisionDraft(store, { projectId, id: draft!.id, keep: false })).toBeNull();
    expect(suggestDecisions(store, projectId, [coins], message)).toEqual([]);
    keep('Der Shop öffnet um acht.');
    expect(suggestDecisions(store, projectId, [{ ...coins, decision: 'der Shop öffnet um acht', words: 'öffnet um acht' }], 'Der Shop öffnet um acht.')).toEqual([]);
  });

  it('leaves out credentials and texts that are no short sentence', () => {
    const { store, projectId } = fixture(), secret = 'ghp_' + 'a'.repeat(36);
    expect(suggestDecisions(store, projectId, [{ ...coins, decision: `Wir nehmen ${secret}.`, words: 'Wir nehmen nur' }, { ...coins, decision: 'x'.repeat(201) }], message)).toEqual([]);
    expect(suggestDecisions(store, projectId, [{ ...coins, words: `nimm ${secret}` }], `Ja, nimm ${secret}`)).toEqual([]);
    expect(suggestDecisions(store, projectId, [{ ...coins, reason: `Wegen ${secret}` }], message)).toMatchObject([{ what: coins.decision, why: '' }]);
  });
});

describe('the decisions an agent gets with a card', () => {
  const texts = (list: ReturnType<typeof cardDecisions>) => list.map(item => item.what);

  it('keeps an uncertain shared reply and later corrections apart even when both cards match the same words', () => {
    const { root, store, projectId, card, keep, ask, reopen } = fixture();
    const left = ask(card('Shop Farbe links').id, 'Welche Farbe hat der Shop links?');
    const right = ask(card('Shop Farbe rechts').id, 'Welche Farbe hat der Shop rechts?');
    const rule = keep('Shop Farbe immer matt.').what;
    const original = 'Shop Farbe grün.', corrected = 'Shop Farbe blau.';
    const [shared] = answerAgentQuestions(store, { projectId, questionIds: [left.id, right.id],
      expectedRevisions: { [left.id]: left.cardRevision, [right.id]: right.cardRevision }, answer: original },
    sessionId => { if (sessionId === left.sessionId) throw new Error('Terminal unavailable'); });
    for (const q of [left, right]) store.finishSession(q.sessionId, 'exited', 0);
    const prompt = (db: StudioStore, cardId: string) => composeStart(cardStartParts(db, { cardId, checkout: { path: root, ownFolder: false } })).text;
    expect(prompt(store, left.cardId)).not.toContain(original);
    expect(prompt(store, right.cardId)).toContain(original);
    const revise = (expectedAnswerId: string, answer: string) => answerAgentQuestions(store, {
      projectId, questionIds: [left.id], expectedRevisions: { [left.id]: left.currentRevision }, expectedAnswerId, answer, standalone: true,
    }, () => { throw new Error('Unexpected input'); })[0]!;
    const first = revise(shared!.answerId!, 'Shop Farbe gelb.');
    revise(first.answerId!, corrected);
    const again = reopen();
    const a = prompt(again, left.cardId), b = prompt(again, right.cardId);
    expect(a).toContain(corrected);
    expect(a).not.toContain(original);
    expect(a).not.toContain(left.question);
    expect(b).toContain(original);
    expect(b).not.toContain(corrected);
    expect(texts(cardDecisions(again, left.cardId))).toEqual([rule]);
    expect(texts(cardDecisions(again, right.cardId))).toEqual([rule]);
    expect(what(projectDecisions(again, projectId).current).sort()).toEqual([rule, original, corrected].sort());
  });

  it('are those its words are about, and no others', () => {
    const { store, card, keep } = fixture();
    keep('Im Shop zahlt man nur mit Münzen.'); keep('Die Beete sind immer runde Kreise.'); keep('Die Musik ist leise.');
    const shop = card('Shop für Samen bauen'), beds = card('Beet bepflanzen', 'Ein rundes Beet, in das man Samen legt.'), other = card('Startbildschirm malen');
    expect(texts(cardDecisions(store, shop.id))).toEqual(['Im Shop zahlt man nur mit Münzen.']);
    expect(texts(cardDecisions(store, beds.id))).toEqual(['Die Beete sind immer runde Kreise.']);
    expect(texts(cardDecisions(store, other.id))).toEqual([]);
    expect(texts(cardDecisions(store, other.id, 'Mach auch die Musik an, aber leise.'))).toEqual(['Die Musik ist leise.']);
  });

  it('do not follow from one word that half of the board uses', () => {
    const { store, card, keep } = fixture();
    keep('Der Garten ist nachts dunkel.');
    const cards = ['Garten anlegen', 'Garten gießen', 'Garten umzäunen', 'Garten verkaufen', 'Garten teilen'].map(title => card(title));
    expect(texts(cardDecisions(store, cards[0]!.id))).toEqual([]);
    expect(texts(cardDecisions(store, card('Garten nachts beleuchten').id))).toEqual(['Der Garten ist nachts dunkel.']);
  });

  it('are always there when the decision names the card or shares a label with it', () => {
    const { store, projectId, card } = fixture(), menu = card('Menü malen'), labelled = card('Etwas anderes', '', ['Preise']);
    const [draft] = suggestDecisions(store, projectId, [{ ...coins, cards: [menu.id] }], message);
    expect(cardDecisions(store, menu.id)).toEqual([]);
    decideDecisionDraft(store, { projectId, id: draft!.id, keep: true, language: 'de' });
    expect(texts(cardDecisions(store, menu.id))).toEqual([coins.decision]);
    store.saveNote({ projectId, title: 'Alles in Euro.', body: '', tags: ['entscheidung', 'preise'], links: [] });
    expect(texts(cardDecisions(store, labelled.id))).toEqual(['Alles in Euro.']);
  });

  it('stay with the card when a newer one replaces what was decided for it', () => {
    const { store, projectId, card, answer, keep, now } = fixture(), sign = card('Schild malen'), door = card('Tür malen');
    answer(sign.id, 'Welche Farbe?', 'Grün.');
    const yellow = keep('Lieber gelb.', '', [now().current[0]!.id]);
    expect(yellow.cards).toEqual([{ id: sign.id, title: 'Schild malen' }]);
    expect(texts(cardDecisions(store, sign.id))).toEqual(['Lieber gelb.']);
    expect(cardDecisions(store, door.id)).toEqual([]);
    const [draft] = suggestDecisions(store, projectId, [{ decision: 'Doch blau.', reason: '', words: 'Doch blau', replaces: [yellow.id], cards: [door.id] }], 'Doch blau.');
    decideDecisionDraft(store, { projectId, id: draft!.id, keep: true, language: 'de' });
    expect(texts(cardDecisions(store, sign.id))).toEqual(['Doch blau.']);
    expect(texts(cardDecisions(store, door.id))).toEqual(['Doch blau.']);
  });

  it('never are ones that were replaced, look like credentials or belong to the answers of the card itself', () => {
    const { store, card, keep, answer } = fixture(), shop = card('Shop bauen'), sign = card('Shop bekommt ein Schild', 'Welche Farbe hat der Shop?'), secret = 'ghp_' + 'a'.repeat(36);
    keep('Im Shop zahlt man nur mit Münzen.', '', [keep('Im Shop zahlt man mit Robux.').id]);
    keep(`Der Shop nutzt ${secret}.`);
    answer(shop.id, 'Welche Farbe hat der Shop?', 'Grün.');
    expect(texts(cardDecisions(store, shop.id))).toEqual(['Im Shop zahlt man nur mit Münzen.']);
    expect(texts(cardDecisions(store, sign.id)).sort()).toEqual(['Grün.', 'Im Shop zahlt man nur mit Münzen.']);
    expect(texts(cardDecisions(store, sign.id, '', [cardDecisions(store, sign.id).find(item => item.kind === 'answer')!.id]))).toEqual(['Im Shop zahlt man nur mit Münzen.']);
  });

  it('need more than one word in common with an answer given on another card', () => {
    const { store, card, answer } = fixture(), shop = card('Shop bauen');
    answer(shop.id, 'Soll der Shop nachts schließen?', 'Ja.');
    expect(texts(cardDecisions(store, card('Shop beschriften').id))).toEqual([]);
    expect(texts(cardDecisions(store, card('Shop nachts beleuchten').id))).toEqual(['Ja.']);
  });
});

it('finds the earlier decisions on the same subject, which a new one may replace', () => {
  const { store, projectId, keep } = fixture();
  keep('Der Shop liegt am Eingang.');
  keep('Im Shop zahlt man mit Robux.');
  keep('Die Musik ist leise.');
  const like = (text: string) => decisionsLike(text, projectDecisions(store, projectId).current).map(item => item.what);
  expect(like('Im Shop zahlt man mit Coins.')).toEqual(['Im Shop zahlt man mit Robux.']);
  expect(like('Wir nehmen Coins im Shop')).toEqual(['Im Shop zahlt man mit Robux.', 'Der Shop liegt am Eingang.']);
  expect(like('Karten haben immer ein Bild')).toEqual([]);
  expect(like('')).toEqual([]);
});

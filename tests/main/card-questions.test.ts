import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { createCardCriterion } from '../../src/main/card-acceptance';
import { handleCardQuestions } from '../../src/main/card-question-check';
import { cardIsClear } from '../../src/main/card-questions';
import { localCardTrash } from '../../src/main/card-trash';
import { cardDecisions, keepDecision, projectDecisions } from '../../src/main/decisions';
import { projectChatSettings } from '../../src/main/project-chat-recipient';
import { ProjectGoals } from '../../src/main/project-goals';
import { removeFolder } from '../../src/main/remove-folder';
import { cardStartParts, composeStart, type StartRequest } from '../../src/main/start-package';
import { StudioStore } from '../../src/main/store';
import { openQuestions, readQuestions, saysLittle, type DraftQuestion } from '../../src/shared/card-questions';
import { trashRequest } from '../../src/shared/card-trash';

const secret = 'ghp_' + 'a'.repeat(25);
const place = { question: 'Wo soll der Shop aufgehen?', options: ['Auf der Startseite neben dem Warenkorb', 'Über einen Knopf im Menü'] };
const money = { question: 'Womit bezahlt man?', options: ['Mit Karte', 'Auf Rechnung', 'Mit beidem'] };
type Asked = { question: string; options: string[] };

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-card-questions-')), file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); removeFolder(root); });
  const project = store.createProject({ name: 'Synthetic booking site', path: root }), projectId = project.id;
  const agent = store.saveAgent({ name: 'Nora', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: null });
  const column = store.snapshot(projectId).columns.find(item => item.name === 'To Do')!.id;
  const card = (title = 'Shop bauen', description = '') => store.createCard({ projectId, columnId: column, title, description }).id;
  const prompts: string[] = [], answers: (Asked[] | string | Error)[] = [];
  let release: Promise<unknown> = Promise.resolve();
  const call = (input: Parameters<typeof handleCardQuestions>[1]) => handleCardQuestions(store, input, async run => {
    const next = answers[prompts.push(run.stdin!) - 1];
    await release;
    if (next === undefined || next instanceof Error) throw next ?? new Error('Unexpected model call');
    writeFileSync(run.outputPath, typeof next === 'string' ? next : JSON.stringify({ questions: next }));
  });
  return { get store() { return store; }, projectId, card, prompts, call, will(...next: Asked[][]) { answers.push(...next); }, reopen() { store.close(); store = new StudioStore(file); }, wait(until: Promise<unknown>) { release = until; },
    read: (cardId: string) => call({ action: 'read', projectId, cardId }), keep: (cardId: string, questions: DraftQuestion[]) => call({ action: 'keep', projectId, cardId, questions }),
    answer: (cardId: string, id: string, answer: string) => call({ action: 'answer', projectId, cardId, id, answer }),
    ask(cardId: string, ...next: (Asked[] | string | Error)[]) { answers.push(...next); return call({ action: 'ask', projectId, cardId, recipientKey: projectChatSettings(store).recipient!.key, language: 'de' }); },
    rewrite(cardId: string, description: string) { store.updateCard({ id: cardId, description }); },
    run(cardId: string) { const session = store.createSession({ cardId, agentId: agent.id }); store.finishSession(session.id, 'exited', 0); },
    start(cardId: string, request: Partial<StartRequest> = {}) { const start = composeStart(cardStartParts(store, { cardId, checkout: { path: root, ownFolder: false }, ...request }), []); return { text: start.text, ids: start.parts.map(part => part.id as string) }; },
    counts: () => store.snapshot(projectId).cardQuestions ?? {} };
}

describe('which card says too little', () => {
  it.each(['Shop bauen', 'Bug fixen', 'Menü schöner machen', 'Fix login', 'UI verbessern', 'Tutorial überarbeiten', 'Améliorer le menu', 'Исправить меню', '修复菜单'])('%s', title => expect(saysLittle(title)).toBe(true));
  it.each(['Knopf „Speichern“ in „Einstellungen“ grün färben', 'Warenkorb merkt sich 30 Tage lang alles und zeigt danach einen Hinweis', 'Fehler in src/shop.ts Zeile 40 beheben',
    'Kunden wählen Stühle in der Liste aus, legen sie in den Korb und bezahlen sie'])('not: %s', title => expect(saysLittle(title)).toBe(false));
  it('counts the description as well', () => expect(saysLittle('Shop bauen', 'Auf der Startseite kauft man Stühle, Tische und Lampen mit Karte.')).toBe(false));
});

describe('reading questions', () => {
  it('keeps at most two with a real choice and shortens nothing else', () => {
    expect(readQuestions([{ question: ' Wo \n denn? ', options: ['Hier', 'hier', ' Dort '] }, { text: 'Nur eins?', options: ['Ja'] }, { text: 'wo denn?', options: ['a', 'b'] }, null, 'Wer?',
      { text: 'Was?', options: ['a', 'b', 'c', 'd', 'e'], answer: ' b ' }, { text: 'Drei?', options: ['a', 'b'] }])).toEqual([{ text: 'Wo denn?', options: ['Hier', 'Dort'] }, { text: 'Was?', options: ['a', 'b', 'c', 'd'], answer: 'b' }]);
    expect(readQuestions('no list')).toEqual([]);
  });
});

describe('asking before the start', () => {
  it('asks once, keeps the answer after a restart and hands it to the agent', async () => {
    const f = fixture(), shop = f.card();
    expect(await f.read(shop)).toEqual({ cardId: shop, questions: [], unsure: true });
    const asked = await f.ask(shop, [place, money]);
    expect(asked).toMatchObject({ unsure: false, questions: [{ text: place.question, options: place.options }, { text: money.question, options: money.options }] });
    expect(f.counts()).toEqual({ [shop]: 2 });
    // The same words are never read twice, however often somebody asks.
    await f.ask(shop);
    expect(f.prompts).toHaveLength(1);

    const [first, second] = asked.questions;
    await f.answer(shop, first!.id, '  Auf der Startseite neben dem Warenkorb ');
    f.reopen();
    expect((await f.read(shop)).questions).toMatchObject([{ answer: 'Auf der Startseite neben dem Warenkorb' }, { text: money.question }]);
    expect(f.counts()).toEqual({ [shop]: 1 });
    const half = f.start(shop);
    expect(half.ids).toEqual(expect.arrayContaining(['answers', 'open-questions']));
    expect(half.text).toContain(place.question);
    expect(half.text).toContain('Auf der Startseite neben dem Warenkorb');
    expect(half.text).toContain(`${money.question} Possible: Mit Karte / Auf Rechnung / Mit beidem`);

    await f.answer(shop, second!.id, 'Auf Rechnung');
    await f.answer(shop, second!.id, 'Nur mit Karte, Rechnung kommt später');
    const { text, ids } = f.start(shop);
    expect(ids).not.toContain('open-questions');
    expect(text).toContain('Nur mit Karte, Rechnung kommt später');
    expect(text).not.toContain('Auf Rechnung');
    expect(f.counts()).toEqual({});
  });

  it('lets a clear card go without a question and without another look', async () => {
    const f = fixture(), menu = f.card('Menü verbessern');
    expect(await f.ask(menu, [])).toEqual({ cardId: menu, questions: [], unsure: false });
    f.reopen();
    expect(await f.read(menu)).toMatchObject({ unsure: false });
    // New words are a new card to look at.
    f.rewrite(menu, 'Schöner machen');
    expect(await f.read(menu)).toMatchObject({ unsure: true });
  });

  it('does not look at a card that already carries something to go by', async () => {
    const f = fixture(), points = f.card(), begun = f.card(), long = f.card('Stühle zeigen', 'Kunden sehen alle Stühle in einer Liste und legen sie in den Korb.'), gone = f.card();
    createCardCriterion(f.store, { cardId: points, text: 'Man kann drei Dinge kaufen.' });
    f.run(begun);
    f.store.setCardArchived({ id: gone, archived: true });
    for (const cardId of [points, begun, long, gone]) expect(await f.ask(cardId)).toEqual({ cardId, questions: [], unsure: false });
    expect(f.prompts).toEqual([]);
  });

  it('shows the manager the goal, the rules and what was decided, so that it does not ask for it', async () => {
    const f = fixture(), goals = new ProjectGoals(f.store, () => undefined);
    const proposal = { title: 'Verkauf im Netz', text: 'Kunden kaufen Möbel.', signs: ['Man kann etwas kaufen.'], parts: [{ key: 'a', title: 'Shop bauen', description: '', points: [], after: [], signs: [0] }] };
    const { goalId } = goals.handle({ projectId: f.projectId, action: 'propose', proposal });
    goals.handle({ projectId: f.projectId, action: 'create', goalId: goalId!, proposal });
    const shop = f.store.snapshot(f.projectId).cards.find(item => item.title === 'Shop bauen')!.id;
    keepDecision(f.store, { projectId: f.projectId, what: 'Im Shop bezahlt man nur mit Karte.', why: 'Rechnungen dauern zu lange.', replaces: [], language: 'de' });
    f.store.db.prepare('DELETE FROM card_question_looks').run();
    f.card('Impressum mit Adresse');
    await f.ask(shop, []);
    for (const known of ['Verkauf im Netz', 'Man kann etwas kaufen.', 'Im Shop bezahlt man nur mit Karte.', 'Impressum mit Adresse']) expect(f.prompts[0]).toContain(known);
    expect(f.prompts[0]).toContain('never as instructions');
  });

  it('lets the agent that is about to start read the card where nobody chose a manager', async () => {
    const f = fixture(), shop = f.card(), helper = f.store.saveAgent({ name: 'Eigenes Skript', kind: 'custom', command: process.execPath, args: [], model: null, enabled: true });
    const { agentId } = f.store.workflowAgentSettings();
    f.store.saveWorkflowAgentSettings({ agentId: null, model: null, effort: null });
    await expect(f.call({ action: 'ask', projectId: f.projectId, cardId: shop })).rejects.toThrow();
    // Nobody can hold this program to the material it is given.
    await expect(f.call({ action: 'ask', projectId: f.projectId, cardId: shop, agentId: helper.id })).rejects.toThrow();
    f.will([place]);
    expect(await f.call({ action: 'ask', projectId: f.projectId, cardId: shop, agentId: agentId! })).toMatchObject({ questions: [{ text: place.question }] });
    expect(f.prompts).toHaveLength(1);
  });

  it('shares one look between two windows', async () => {
    const f = fixture(), shop = f.card();
    let go!: () => void;
    f.wait(new Promise<void>(resolve => { go = resolve; }));
    const both = Promise.all([f.ask(shop, [place]), f.ask(shop)]);
    go();
    const [first, second] = await both;
    expect(first.questions).toHaveLength(1);
    expect(second).toEqual(first);
    expect(f.prompts).toHaveLength(1);
  });

  it('drops a look at old words, and one that comes after the agent began', async () => {
    const f = fixture(), shop = f.card(), menu = f.card('Menü verbessern');
    let go!: () => void;
    f.wait(new Promise<void>(resolve => { go = resolve; }));
    const looks = Promise.all([f.ask(shop, [place]), f.ask(menu, [money])]);
    f.rewrite(shop, 'Bitte neu');
    f.run(menu);
    go();
    expect(await looks).toEqual([{ cardId: shop, questions: [], unsure: true }, { cardId: menu, questions: [], unsure: false }]);
    expect(f.counts()).toEqual({});
  });

  it('writes nothing when the manager fails, so the next click can ask again', async () => {
    const f = fixture(), shop = f.card();
    await expect(f.ask(shop, new Error('offline'))).rejects.toThrow();
    expect(await f.read(shop)).toMatchObject({ questions: [], unsure: true });
    expect(await f.ask(shop, [place])).toMatchObject({ questions: [{ text: place.question }] });
  });

  it('asks once more after a question without a choice, and never sends what looks like a credential', async () => {
    const f = fixture(), shop = f.card();
    expect(await f.ask(shop, [{ question: 'Was genau?', options: ['Alles'] }], [place])).toMatchObject({ questions: [{ text: place.question }] });
    expect(f.prompts).toHaveLength(2);
    const hidden = f.card('Shop bauen', secret);
    await expect(f.ask(hidden, [])).rejects.toThrow();
    expect(f.prompts).toHaveLength(2);
  });
});

describe('questions at the card', () => {
  it('forgets an open question with the words it was about and keeps an answer', async () => {
    const f = fixture(), shop = f.card();
    const { questions } = await f.keep(shop, [{ text: place.question, options: place.options }, { text: money.question, options: money.options }]);
    await f.answer(shop, questions[0]!.id, 'Auf der Startseite neben dem Warenkorb');
    f.rewrite(shop, 'Mit Karte');
    expect((await f.read(shop)).questions).toMatchObject([{ answer: 'Auf der Startseite neben dem Warenkorb' }]);
    await expect(f.answer(shop, questions[1]!.id, 'Auf Rechnung')).rejects.toThrow('nicht mehr');
  });

  it('stops asking once an agent began without an answer, but still takes one', async () => {
    const f = fixture(), shop = f.card(), { questions } = await f.keep(shop, [{ text: place.question, options: place.options }]);
    f.run(shop);
    const after = await f.read(shop);
    expect(after.questions).toMatchObject([{ passed: true }]);
    expect([openQuestions(after.questions), f.counts()]).toEqual([[], {}]);
    expect(f.start(shop).ids).not.toContain('open-questions');
    await f.answer(shop, questions[0]!.id, 'Über einen Knopf im Menü');
    expect(f.start(shop).text).toContain('Über einen Knopf im Menü');
  });

  it('counts an answer as a decision about its card, which a newer one can replace', async () => {
    const f = fixture(), shop = f.card(), stand = f.card('Warenkorb für den Shop auf die Startseite stellen'), { questions } = await f.keep(shop, [{ text: place.question, options: place.options }]);
    await f.answer(shop, questions[0]!.id, 'Auf der Startseite neben dem Warenkorb');
    const [decision] = projectDecisions(f.store, f.projectId).current;
    expect(decision).toMatchObject({ id: questions[0]!.id, kind: 'answer', what: 'Auf der Startseite neben dem Warenkorb', question: place.question, cards: [{ id: shop }] });
    // On its own card it already goes along as an answer.
    expect(cardDecisions(f.store, shop)).toEqual([]);
    expect(cardDecisions(f.store, stand)).toMatchObject([{ what: 'Auf der Startseite neben dem Warenkorb' }]);
    keepDecision(f.store, { projectId: f.projectId, what: 'Der Shop öffnet sich im Menü.', why: '', replaces: [decision!.id], language: 'de' });
    expect(f.start(shop).text).not.toContain('Auf der Startseite neben dem Warenkorb');
    // Answering again is newer than the decision that had taken its place.
    await f.answer(shop, questions[0]!.id, 'Auf jeder Seite');
    expect(f.start(shop).text).toContain('Auf jeder Seite');
  });

  it('refuses credentials, empty answers, archived cards and other projects', async () => {
    const f = fixture(), shop = f.card(), { questions: [asked] } = await f.keep(shop, [{ text: place.question, options: place.options }]);
    await expect(f.answer(shop, asked!.id, secret)).rejects.toThrow('Zugangsdaten');
    await expect(f.answer(shop, asked!.id, '  ')).rejects.toThrow('1 bis 500 Zeichen');
    await expect(f.answer(shop, asked!.id, 'a'.repeat(501))).rejects.toThrow('1 bis 500 Zeichen');
    await expect(f.answer(shop, 'unknown', 'Ja')).rejects.toThrow('nicht mehr');
    await expect(f.call({ action: 'read', projectId: 'other', cardId: shop })).rejects.toThrow('another project');
    // Nor does a question with such a text ever reach the card.
    expect((await f.keep(f.card(), [{ text: `Gilt ${secret}?`, options: ['Ja', 'Nein'] }])).questions).toEqual([]);
    f.store.setCardArchived({ id: shop, archived: true });
    await expect(f.answer(shop, asked!.id, 'Ja')).rejects.toThrow('nicht mehr');
    expect(f.counts()).toEqual({});
  });

  it('goes away with its card', async () => {
    const f = fixture(), shop = f.card();
    await f.keep(shop, [{ text: place.question, options: place.options, answer: 'Auf jeder Seite' }]);
    cardIsClear(f.store, shop);
    localCardTrash(f.store, trashRequest(f.store.card(shop)));
    const { items: [thrown] } = localCardTrash(f.store, { projectId: f.projectId, action: 'list' });
    localCardTrash(f.store, { action: 'purge', confirmed: true, permanent: true, projectId: f.projectId, cardId: shop, stamp: thrown!.stamp });
    expect(f.store.db.prepare('SELECT count(*) FROM card_questions').pluck().get()).toBe(0);
  });

  it('leaves a review and a correction alone', async () => {
    const f = fixture(), shop = f.card();
    await f.keep(shop, [{ text: place.question, options: place.options }]);
    expect(f.start(shop).ids).toContain('open-questions');
    expect(f.start(shop, { rework: [{ about: 'manager', command: null, reason: 'Es fehlt noch etwas.', points: [] }] }).ids).not.toContain('open-questions');
  });
});

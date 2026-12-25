import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { answerCardQuestion, cardQuestions } from '../../src/main/card-questions';
import { cardCriteria, createCardCriterion } from '../../src/main/card-acceptance';
import { localCardTrash } from '../../src/main/card-trash';
import { acceptCriteria, criteriaOverview, dismissCriteria, proposeCriteria } from '../../src/main/criteria-proposals';
import { requireProjectRecipient, projectChatSettings } from '../../src/main/project-chat-recipient';
import { StudioStore } from '../../src/main/store';
import { trashRequest } from '../../src/shared/card-trash';
import { recipientChanged } from '../../src/shared/project-chat';

type Row = { id: string; points: string[]; missing?: string; options?: string[] };

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-criteria-proposals-'));
  const file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const project = store.createProject({ name: 'Synthetic bakery', path: root });
  const agent = store.saveAgent({ name: 'Nora', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: null });
  const column = (name: string) => store.snapshot(project.id).columns.find(item => item.name === name)!;
  const card = (title: string, description = '', columnName = 'To Do') => store.createCard({ projectId: project.id, columnId: column(columnName).id, title, description });
  const prompts: string[] = [];
  const propose = (answers: (Row[] | string)[], cardIds?: string[]) => proposeCriteria(store, { projectId: project.id, cardIds, recipientKey: projectChatSettings(store).recipient!.key, language: 'de' }, async call => {
    const next = answers[prompts.push(call.stdin!) - 1];
    if (next === undefined) throw new Error('Unexpected model call');
    writeFileSync(call.outputPath, typeof next === 'string' ? next : JSON.stringify({ cards: next.map(row => ({ missing: '', ...row })) }));
  });
  return { get store() { return store; }, reopen: () => { store.close(); store = new StudioStore(file); }, project, agent, column, card, prompts, propose,
    accept: (cards: { cardId: string; points: string[] }[]) => acceptCriteria(store, { projectId: project.id, cards }),
    overview: (cardIds?: string[]) => criteriaOverview(store, { projectId: project.id, cardIds }) };
}

describe('proposed acceptance criteria', () => {
  it('keeps a proposal apart from the card until a person takes it, also after a restart', async () => {
    const f = fixture(), oven = f.card('Ofen zeigt Temperatur', 'Anzeige von 0 bis 300 Grad.');
    const { proposals } = await f.propose([[{ id: 'C1', points: ['Die Anzeige zeigt 0 bis 300 Grad.', ' Unter 0 Grad steht dort 0. '] }]]);
    expect(proposals).toMatchObject([{ cardId: oven.id, title: 'Ofen zeigt Temperatur', points: ['Die Anzeige zeigt 0 bis 300 Grad.', 'Unter 0 Grad steht dort 0.'], missing: '', outdated: false }]);
    expect(cardCriteria(f.store, oven.id)).toEqual([]);
    f.reopen();
    expect(f.overview().proposals).toEqual(proposals);

    f.accept([{ cardId: oven.id, points: ['Die Anzeige zeigt 0 bis 300 Grad.'] }]);
    expect(cardCriteria(f.store, oven.id).map(item => item.text)).toEqual(['Die Anzeige zeigt 0 bis 300 Grad.']);
    expect(f.overview()).toEqual({ open: [], proposals: [], asking: false });
  });

  it('asks only about free cards in To Do without criteria', async () => {
    const f = fixture(), open = f.card('Offene Karte'), done = f.card('Fertige Karte', '', 'Done'), known = f.card('Karte mit Kriterium');
    createCardCriterion(f.store, { cardId: known.id, text: 'Schon beschrieben' });
    f.store.setCardArchived({ id: f.card('Archivierte Karte').id, archived: true });
    expect(f.overview().open).toEqual([{ id: open.id, title: 'Offene Karte' }]);
    await f.propose([[{ id: 'C1', points: ['Geht'] }]]);
    expect(f.prompts[0]).toContain('Offene Karte');
    for (const title of [done.title, known.title, 'Archivierte Karte']) expect(f.prompts[0]).not.toContain(title);
  });

  it('puts its open question at the card, takes the answer into the next proposal and never asks it twice', async () => {
    const f = fixture(), page = f.card('Seite verbessern'), oven = f.card('Ofen verbessern');
    const { proposals } = await f.propose([[{ id: 'C1', points: [], missing: 'Welche Seite ist gemeint?', options: ['Die Startseite', 'Der Warenkorb'] }, { id: 'C2', points: ['Er zeigt Grad.'], options: ['a', 'b'] }]]);
    const [asked] = cardQuestions(f.store, page.id).questions;
    expect(asked).toMatchObject({ text: 'Welche Seite ist gemeint?', options: ['Die Startseite', 'Der Warenkorb'] });
    expect(proposals.map(item => [item.cardId, item.question])).toEqual([[page.id, asked], [oven.id, undefined]]);
    // Somebody has looked at both, so the start asks nobody again.
    expect([page, oven].map(card => cardQuestions(f.store, card.id).unsure)).toEqual([false, false]);

    answerCardQuestion(f.store, { cardId: page.id, id: asked!.id, answer: 'Der Warenkorb' });
    expect(f.overview().proposals[0]!.question).toMatchObject({ answer: 'Der Warenkorb' });
    await f.propose([[], [{ id: 'C1', points: ['Der Warenkorb zeigt die Summe.'] }]], [page.id]);
    expect(f.prompts[1]).toContain('"answered":[{"question":"Welche Seite ist gemeint?","answer":"Der Warenkorb"}]');
  });

  it('takes the cards a person names, wherever they lie, but none of another project', async () => {
    const f = fixture(), review = f.card('Karte im Review', '', 'Review');
    const path = join(f.project.path, 'other');
    mkdirSync(path);
    const other = f.store.createProject({ name: 'Other', path });
    const foreign = f.store.createCard({ projectId: other.id, columnId: f.store.snapshot(other.id).columns[0]!.id, title: 'Fremde Karte' });
    expect(f.overview([review.id]).open).toEqual([{ id: review.id, title: 'Karte im Review' }]);
    await expect(f.propose([], [foreign.id])).rejects.toThrow('Card belongs to another project.');
    expect(f.prompts).toEqual([]);
  });

  it('holds back a card with a secret and says so', async () => {
    const f = fixture(), secret = f.card('Zugang', 'Schlüssel ghp_' + 'X'.repeat(30)), plain = f.card('Brotliste');
    const reply = await f.propose([[{ id: 'C1', points: ['Die Liste zeigt alle Brote.'] }]]);
    expect(reply.withheld).toEqual([{ id: secret.id, title: 'Zugang' }]);
    expect(reply.proposals.map(item => item.cardId)).toEqual([plain.id]);
    expect(f.prompts[0]).not.toMatch(/ghp_|Zugang/);
    expect(await f.propose([], [secret.id])).toMatchObject({ withheld: [{ id: secret.id }], proposals: [] });
    expect(f.prompts).toHaveLength(1);
  });

  it('keeps what a card does not say instead of invented points', async () => {
    const f = fixture(), vague = f.card('Schöner machen');
    const { proposals } = await f.propose([[{ id: 'C1', points: [], missing: 'Welche Seite ist gemeint?' }]]);
    expect(proposals).toMatchObject([{ cardId: vague.id, points: [], missing: 'Welche Seite ist gemeint?' }]);
    expect(() => f.accept([{ cardId: vague.id, points: [] }])).toThrow('Choose at least one criterion.');
  });

  it('lets the agent repair an unusable answer once', async () => {
    const f = fixture(), card = f.card('Teig kneten');
    const { proposals } = await f.propose([[{ id: 'C9', points: ['Etwas'] }], [{ id: 'C1', points: ['Der Teig ist geknetet.'] }]]);
    expect(f.prompts[1]).toContain('C9');
    expect(f.prompts[1]).toContain('Give the whole answer again in the same form');
    expect(proposals).toMatchObject([{ cardId: card.id, points: ['Der Teig ist geknetet.'] }]);
    await expect(f.propose(['', '', 'nonsense', 'nonsense'])).rejects.toThrow();
    expect(f.overview().proposals).toHaveLength(1);
  });

  it.each([
    ['too many points', { id: 'C1', points: Array.from({ length: 7 }, (_, index) => `Punkt ${index}`) }],
    ['a point that is too long', { id: 'C1', points: ['x'.repeat(301)] }],
    ['neither a point nor a question', { id: 'C1', points: [] }],
  ])('refuses %s', async (_name, row) => {
    const f = fixture();
    f.card('Teig kneten');
    await expect(f.propose([[row], [row]])).rejects.toThrow('The project agent returned an invalid answer');
    expect(f.overview().proposals).toEqual([]);
  });

  it('marks a proposal whose card has changed, but not after a mere move', async () => {
    const f = fixture(), card = f.card('Brot backen', 'Mit Roggen');
    await f.propose([[{ id: 'C1', points: ['Brot ist da.'] }]]);
    f.store.moveCard({ id: card.id, columnId: f.column('Planning').id });
    expect(f.overview([card.id]).proposals[0]!.outdated).toBe(false);
    f.store.updateCard({ id: card.id, description: 'Mit Weizen' });
    expect(f.overview([card.id]).proposals[0]!.outdated).toBe(true);
  });

  it('asks nobody but the agent that was shown', async () => {
    const f = fixture();
    f.card('Brot backen');
    const key = projectChatSettings(f.store).recipient!.key;
    f.store.saveWorkflowAgentSettings({ agentId: f.agent.id, model: 'another-model', effort: null });
    await expect(proposeCriteria(f.store, { projectId: f.project.id, recipientKey: key, language: 'de' }, async () => { throw new Error('Unexpected model call'); })).rejects.toThrow(recipientChanged);
    expect(requireProjectRecipient(f.store, projectChatSettings(f.store).recipient!.key).agent.name).toBe('Nora');
  });

  it('takes all cards or none, adds nothing twice and forgets a dismissed proposal', async () => {
    const f = fixture(), one = f.card('Eins'), two = f.card('Zwei');
    await f.propose([[{ id: 'C1', points: ['A'] }, { id: 'C2', points: ['B'] }]]);
    expect(() => f.accept([{ cardId: one.id, points: ['A'] }, { cardId: two.id, points: ['x'.repeat(501)] }])).toThrow();
    expect(cardCriteria(f.store, one.id)).toEqual([]);
    // Written by hand in the meantime.
    createCardCriterion(f.store, { cardId: one.id, text: 'A' });
    f.accept([{ cardId: one.id, points: ['A', 'C', 'C'] }]);
    expect(cardCriteria(f.store, one.id).map(item => item.text)).toEqual(['A', 'C']);
    dismissCriteria(f.store, { projectId: f.project.id, cardIds: [two.id] });
    expect(f.overview()).toMatchObject({ proposals: [], open: [{ id: two.id }] });
    expect(() => f.accept([{ cardId: two.id, points: ['B'] }])).toThrow('This proposal is no longer open.');
  });

  it('runs one question per project and shows that it is on its way', async () => {
    const f = fixture();
    f.card('Brot backen');
    let answer = () => {};
    const running = proposeCriteria(f.store, { projectId: f.project.id, language: 'de' }, call => new Promise<void>(resolve => {
      answer = () => { writeFileSync(call.outputPath, JSON.stringify({ cards: [{ id: 'C1', points: ['Brot ist da.'], missing: '' }] })); resolve(); };
    }));
    expect(f.overview().asking).toBe(true);
    await expect(f.propose([])).rejects.toThrow('The agent is already reading these cards.');
    answer();
    expect(await running).toMatchObject({ asking: false, proposals: [{ points: ['Brot ist da.'] }] });
    await expect(f.propose(['x', 'x'])).rejects.toThrow();
    expect(f.overview().asking).toBe(false);
  });

  it('does not keep a card from being deleted for good', async () => {
    const f = fixture(), card = f.card('Weg damit');
    await f.propose([[{ id: 'C1', points: ['A'] }]]);
    localCardTrash(f.store, trashRequest(f.store.card(card.id)));
    const { stamp } = localCardTrash(f.store, { projectId: f.project.id, action: 'list' }).items[0]!;
    localCardTrash(f.store, { projectId: f.project.id, action: 'purge', confirmed: true, permanent: true, cardId: card.id, stamp });
    expect(f.store.db.prepare('SELECT COUNT(*) FROM card_criteria_proposals').pluck().get()).toBe(0);
  });
});

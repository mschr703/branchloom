import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { requestTeamManagerReply } from '../../src/main/team-manager-replies';
import { saveTeamManagerSettings } from '../../src/main/team-manager-settings';
import { postTeamProjectMessage } from '../../src/main/team-project-discussion';
import { createTeamWorkspace } from '../../src/main/team-workspace';

type Change = { cards?: { id: string; quote: string }[]; descriptions?: boolean; topicCardId?: string; sourceMessageId?: string; meanwhile?: () => void };

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-manager-conversation-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const project = store.createProject({ name: 'Synthetic harbour', path: root });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const agent = store.saveAgent({ name: 'Synthetic Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  saveTeamManagerSettings(store, { credential: owner.credential, agentId: agent.id, model: null, effort: null,
    initiative: 'attentive', expectedRevision: 0 });
  const card = (title: string, description = '', column = 0) => store.createCard({ projectId: project.id,
    columnId: store.snapshot(project.id).columns[column]!.id, title, description });
  const say = (body: string, topicCardId: string | null = null) => postTeamProjectMessage(store, { credential: owner.credential,
    projectId: project.id, mutationId: randomUUID(), body, topicCardId }).message;
  /** Runs the real request path. Only the external CLI process is replaced. */
  const ask = async (question: string, answer: string, { cards = [], descriptions = false, topicCardId, sourceMessageId, meanwhile }: Change = {}) => {
    const source = sourceMessageId ?? say(question, topicCardId).id;
    let prompt = '';
    const { reply } = await requestTeamManagerReply(store, { credential: owner.credential, projectId: project.id,
      sourceMessageId: source, question, mutationId: randomUUID(), includeDescriptions: descriptions }, async call => {
      prompt = call.stdin!;
      meanwhile?.();
      writeFileSync(call.outputPath, JSON.stringify({ answer, citedMessageIds: [source],
        ...(descriptions ? { citedCards: cards } : { citedCardIds: cards.map(({ id }) => id) }) }));
    });
    const part = (name: string) => JSON.parse(new RegExp(`\n${name}[^\n]*?: (\\[.*\\])(?:\n|$)`).exec(prompt)?.[1] ?? '[]') as
      { id: string; question: string; answer: string; citedCardIds: string[] }[];
    return { reply, prompt, cards: part('Project cards').map(({ id }) => id), earlier: part('Earlier manager replies') };
  };
  return { store, card, say, ask };
}

it.each(['Was ist eine gute Roadmap für ein kleines Spiel?', 'Erklär mir allgemein, was ein Projektplan ist.', 'What is a good plan for learning to draw?'])
('answers the general question "%s" without demanding a project card', async question => {
  const f = fixture();
  f.card('Steg');
  const { reply, prompt } = await f.ask(question, 'Allgemein gilt: Fang klein an.');
  expect(reply).toMatchObject({ body: 'Allgemein gilt: Fang klein an.', citedCards: [] });
  expect(prompt).not.toContain('complete compact inventory');
});

it('tells the manager to use the language of the question instead of always German', async () => {
  const { prompt } = await fixture().ask('How does an inventory work?', 'In general, it stores items.');
  expect(prompt).not.toContain('Reply in German');
  expect(prompt).toContain('in the language of the team question');
});

it.each([true, false])('gives a follow-up question the earlier answer and the card behind it (descriptions: %s)', async descriptions => {
  const f = fixture();
  f.card('Steg', 'Das Geländer wird später gestrichen.', 1);
  const right = f.card('Steg', 'Für den Belag sind sechs Bohlen eingeplant.');
  const first = 'Es sind sechs Bohlen eingeplant.';
  await f.ask('Wie viele Bohlen braucht der Steg?', first, { descriptions, cards: [{ id: right.id, quote: '' }] });
  const next = await f.ask('Und bis wann?', 'Ein Termin fehlt noch.', { descriptions });
  expect(next.earlier).toEqual([expect.objectContaining({ question: 'Wie viele Bohlen braucht der Steg?', answer: first, citedCardIds: [right.id] })]);
  expect(next.cards).toContain(right.id);
});

it('never hands an answer from descriptions to a request that everybody can read', async () => {
  const f = fixture();
  const card = f.card('Steg', 'Für den Belag sind sechs Bohlen eingeplant.');
  await f.ask('Wie viele Bohlen braucht der Steg?', 'Es sind sechs Bohlen.', { descriptions: true, cards: [{ id: card.id, quote: 'sechs Bohlen' }] });
  const open = await f.ask('Und bis wann?', 'Ein Termin fehlt noch.');
  expect(open.earlier).toEqual([]);
  expect(open.prompt).not.toMatch(/sechs|Beschreibungen/);
  expect(open.cards).toEqual([]);
});

it('keeps answers of another topic and answers to later messages out', async () => {
  const f = fixture();
  const card = f.card('Steg');
  const early = f.say('Wann bauen wir?');
  await f.ask('Wer streicht den Steg?', 'Das steht noch nicht fest.');
  await f.ask('Reicht das Holz?', 'Das weiß ich nicht.', { topicCardId: card.id });
  expect((await f.ask('Wann bauen wir?', 'Im Frühling.', { sourceMessageId: early.id })).earlier).toEqual([]);
});

it('remembers only the last three answers, oldest first', async () => {
  const f = fixture();
  for (const number of ['eins', 'zwei', 'drei', 'vier']) await f.ask(`Frage ${number}?`, `Antwort ${number}.`);
  expect((await f.ask('Und dann?', 'Weiter so.')).earlier.map(({ answer }) => answer)).toEqual(['Antwort zwei.', 'Antwort drei.', 'Antwort vier.']);
});

it('is told to name the column first when somebody asks where something is, and to admit plainly what it does not know', async () => {
  const f = fixture(), steg = f.card('Steg');
  const { prompt } = await f.ask('Wo liegt der Fehler mit dem Steg gerade?', 'In To Do.', { cards: [{ id: steg.id, quote: '' }] });
  expect(prompt).toContain('begin with the column of its card');
  expect(prompt).toContain('What you do not know, say in short everyday words');
});

it('is told where a card with an open decision belongs, and that the current column is no answer', async () => {
  const f = fixture(), steg = f.card('Steg');
  const { prompt } = await f.ask('In welche Spalte gehört der Steg?', 'In To Do.', { cards: [{ id: steg.id, quote: '' }] });
  expect(prompt).toContain('do not settle for the one where it lies');
  expect(prompt).toContain('A card that still needs a decision fits a column for planning, unless a purpose says otherwise.');
});

it('knows the day, so that it can tell what is overdue and what is finished', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 23, 12) });
  onTestFinished(() => { vi.useRealTimers(); });
  const f = fixture(), steg = f.card('Steg'), boje = f.card('Boje');
  f.store.updateCard({ id: steg.id, plannedDueDate: '2026-12-21' });
  f.store.setCardCompleted({ id: boje.id, completed: true });
  const { prompt } = await f.ask('Ist etwas überfällig?', 'Ja, der Steg.', { cards: [{ id: steg.id, quote: '' }] });
  expect(prompt).toContain('Today is Wednesday, 2026-12-23.');
  const { cards } = JSON.parse(/^Board: (.*)$/mu.exec(prompt)![1]!) as { cards: { title: string }[] };
  expect(cards.find(card => card.title === 'Steg')).toMatchObject({ due: '2026-12-21' });
  expect(cards.find(card => card.title === 'Boje')).toMatchObject({ done: '2026-12-23' });
});

it('knows the day and the finished cards in an overview of all cards too', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 23, 12) });
  onTestFinished(() => { vi.useRealTimers(); });
  const f = fixture(), boje = f.card('Boje');
  f.card('Steg');
  f.store.setCardCompleted({ id: boje.id, completed: true });
  const { prompt } = await f.ask('Welche Karten sind im Projekt geplant?', 'Der Steg.', { cards: [{ id: boje.id, quote: '' }] });
  expect(prompt).toContain('complete compact inventory');
  expect(prompt).toContain('Today is Wednesday, 2026-12-23.');
  const cards = JSON.parse(/^Project cards .*?: (.*)$/mu.exec(prompt)![1]!) as { title: string; done?: string }[];
  expect(cards.map(card => [card.title, card.done]).sort()).toEqual([['Boje', '2026-12-23'], ['Steg', undefined]]);
});

it('looks again when somebody finishes the named card while the manager answers', async () => {
  const f = fixture(), { id } = f.card('Steg');
  const meanwhile = vi.fn().mockImplementationOnce(() => f.store.setCardCompleted({ id, completed: true }));
  const { prompt } = await f.ask('Ist der Steg fertig?', 'Der Stand steht auf der Karte.', { cards: [{ id, quote: '' }], meanwhile });
  expect(meanwhile).toHaveBeenCalledTimes(2);
  expect(prompt).toMatch(/"title":"Steg"[^}]*"done":"/u);
});

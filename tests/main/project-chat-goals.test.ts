import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { cardQuestions } from '../../src/main/card-questions';
import { createCardCriterion } from '../../src/main/card-acceptance';
import { markCardReferences } from '../../src/main/card-reference';
import { discussProject } from '../../src/main/project-chat';
import { ProjectGoals } from '../../src/main/project-goals';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import type { ProjectChatInput } from '../../src/shared/project-chat';

interface Part { card?: string | null; title?: string; description?: string; points?: string[]; after?: number[]; signs?: number[]; questions?: { question: string; options: string[] }[] }
interface Reply { answer?: string; basis?: string; kind?: string; title?: string; body?: string; goalId?: string; signs?: string[]; parts?: Part[] }
const wish = 'Kunden sollen Termine buchen können.', signs = ['Man sieht freie Zeiten.', 'Der Termin steht im Kalender.'];
const parts: Part[] = [{ card: 'Kalender', signs: [2] }, { title: 'Zeiten zeigen', description: 'Freie Zeiten stehen in einer Liste.', points: ['Eine freie Zeit ist zu sehen.'], signs: [1] },
  { title: 'Zeit buchen', description: 'Die Zeit ist danach belegt.', points: ['Der Termin bleibt stehen.'], after: [1, 2], signs: [1, 2] }];

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-chat-goals-')), store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); removeFolder(root); });
  const project = store.createProject({ name: 'Synthetic booking site', path: root }), projectId = project.id;
  const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: null });
  const { columns } = store.snapshot(projectId), place = (name: string) => columns.find(column => column.name === name)!.id;
  const calendar = store.createCard({ projectId, columnId: place('Done'), title: 'Kalender', description: 'Tage und Wochen.' });
  /** `card` names a title, which becomes its short number on the supplied board. */
  async function ask(input: string | Partial<ProjectChatInput>, ...answers: Reply[]) {
    const prompts: string[] = [];
    let schema: { required: string[]; properties: Record<string, { enum?: string[] }> } | undefined;
    const reply = await discussProject(store, { projectId, language: 'de', turns: [{ role: 'user', text: wish }], ...(typeof input === 'string' ? { turns: [{ role: 'user', text: input }] } : input) }, async call => {
      const next = answers[prompts.push(call.stdin!) - 1];
      if (!next) throw Error('Unexpected model call');
      schema = JSON.parse(readFileSync(call.args[call.args.indexOf('--output-schema') + 1]!, 'utf8'));
      const board = JSON.parse(/^Board: (.*)$/mu.exec(call.stdin!)?.[1] ?? '{"cards":[]}') as { cards: { id: string; title: string }[] };
      writeFileSync(call.outputPath, JSON.stringify({ answer: next.answer ?? 'Zuerst das Zeigen, dann das Buchen.', basis: next.basis ?? 'general', citedSourceIds: [], organizeGoal: '',
        suggestionKind: next.kind ?? 'goal', suggestionTitle: next.title ?? 'Termine buchen', suggestionBody: next.body ?? 'Kunden suchen sich eine freie Zeit aus.', suggestionSteps: [], suggestionBoxes: [], suggestionLines: [],
        goalId: next.goalId ?? '', goalSigns: next.signs ?? signs, goalParts: (next.parts ?? parts).map(part => ({ card: board.cards.find(card => card.title === part.card)?.id ?? part.card ?? null, title: part.title ?? '',
          description: part.description ?? '', points: part.points ?? [], after: part.after ?? [], signs: part.signs ?? [], questions: part.questions ?? [] })) }));
    });
    return { ...reply, prompts, schema: schema!, goalLine: prompts.length ? JSON.parse(/^Goals: (.*)$/mu.exec(prompts[0]!)?.[1] ?? 'null') as Record<string, unknown>[] | null : null };
  }
  const goals = new ProjectGoals(store, () => undefined);
  return { store, projectId, calendar, place, ask, goals };
}

describe('a goal in the private project chat', () => {
  it('becomes a draft of cards in their order and writes nothing', async () => {
    const f = fixture(), before = f.store.snapshot(f.projectId).cards;
    const { suggestion, sources, unproven, prompts, schema, goalLine } = await f.ask(wish, {});
    expect(suggestion).toEqual({ kind: 'goal', title: 'Termine buchen', body: 'Kunden suchen sich eine freie Zeit aus.', steps: ['Kalender', 'Zeiten zeigen', 'Zeit buchen'], goal: { proposal: { title: 'Termine buchen', text: 'Kunden suchen sich eine freie Zeit aus.', signs,
      parts: [{ key: f.calendar.id, cardId: f.calendar.id, title: 'Kalender', description: '', points: [], after: [], signs: [1] },
        { key: 'p2', title: 'Zeiten zeigen', description: 'Freie Zeiten stehen in einer Liste.', points: ['Eine freie Zeit ist zu sehen.'], after: [], signs: [0] },
        { key: 'p3', title: 'Zeit buchen', description: 'Die Zeit ist danach belegt.', points: ['Der Termin bleibt stehen.'], after: [f.calendar.id, 'p2'], signs: [0, 1] }] } } });
    // The card on the board supports the answer, although the agent did not cite it.
    expect(sources.map(hit => hit.title)).toEqual(['Kalender']);
    expect({ unproven, calls: prompts.length, goalLine }).toEqual({ unproven: undefined, calls: 1, goalLine: null });
    expect(f.store.snapshot(f.projectId).cards).toEqual(before);
    expect(schema.properties.suggestionKind!.enum).toContain('goal');
    expect(schema.required).toEqual(expect.arrayContaining(['goalId', 'goalSigns', 'goalParts']));
    expect(prompts[0]).toContain('no agent starts on its own because of it');
  });

  it.each([
    ['a sign that no card brings about', { parts: parts.slice(1, 2) }, 'left goalSigns without a part'],
    ['a card that does not exist', { parts: [{ card: 'C9', signs: [1, 2] }, ...parts] }, 'names a card that is not on the board'],
    ['a part that waits for a later one', { parts: [{ ...parts[1], after: [2] }, parts[2]!, parts[0]!] }, 'waits for something that is not an earlier part'],
    ['a goal nobody supplied', { goalId: 'G4' }, 'gave a goalId that was not supplied'],
    ['too many parts', { parts: Array.from({ length: 13 }, (_, index) => ({ title: `Teil ${index}`, signs: [1, 2] })) }, 'or 12 goalParts'],
    ['no part at all', { parts: [] }, 'gave a goal without goalParts'],
  ] as [string, Reply, string][])('asks once more about %s', async (_, wrong, problem) => {
    const f = fixture(), { suggestion, prompts } = await f.ask(wish, wrong, {});
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain(problem);
    expect(suggestion!.goal!.proposal.parts).toHaveLength(3);
  });

  it('uses the card that already has this title, and never one that is kept as information', async () => {
    const f = fixture(), info = f.store.createCard({ projectId: f.projectId, columnId: f.place('To Do'), title: 'Regeln' });
    markCardReferences(f.store, [info.id]);
    const same = await f.ask(wish, { parts: [{ title: ' kalender ', description: 'Noch einmal', signs: [1, 2] }] });
    expect(same.suggestion!.goal!.proposal.parts).toMatchObject([{ cardId: f.calendar.id, description: '' }]);
    const { prompts, suggestion } = await f.ask(wish, { parts: [{ card: 'Regeln', signs: [1, 2] }, ...parts] }, { parts: [{ card: 'Regeln', signs: [1, 2] }, ...parts] });
    expect(prompts[1]).toContain('keeps as information and not as work');
    expect(suggestion!.steps).toEqual(['Kalender', 'Zeiten zeigen', 'Zeit buchen']);
  });

  it('knows what a goal has and proposes only the missing cards', async () => {
    const f = fixture(), first = (await f.ask(wish, {})).suggestion!.goal!.proposal;
    const { goalId } = f.goals.handle({ projectId: f.projectId, action: 'propose', proposal: first });
    f.goals.handle({ projectId: f.projectId, action: 'create', goalId: goalId!, proposal: first });
    const times = f.store.snapshot(f.projectId).cards.find(card => card.title === 'Zeiten zeigen')!;
    createCardCriterion(f.store, { cardId: times.id, text: 'Sie ist auch abends zu sehen.' });
    const { goalLine, suggestion, prompts } = await f.ask({ goalId: goalId!, turns: [{ role: 'user', text: 'Was fehlt noch?' }] },
      { goalId: 'G1', signs: [...signs, 'Man bekommt Geld dafür.'], parts: [{ card: 'Zeit buchen', signs: [2] }, { title: 'Bezahlung', description: 'Geld nach dem Termin.', after: [1], signs: [3] }] });
    expect(goalLine).toEqual([{ id: 'G1', title: 'Termine buchen', text: 'Kunden suchen sich eine freie Zeit aus.', signs, cards: [{ card: expect.stringMatching(/^C\d$/u), signs: [2], state: 'finished' },
      { card: expect.stringMatching(/^C\d$/u), signs: [1], state: 'open', points: 2 }, { card: expect.stringMatching(/^C\d$/u), signs: [1, 2], state: 'open', points: 1 }] }]);
    expect(prompts[0]).toContain('The last message is about G1.');
    const book = f.store.snapshot(f.projectId).cards.find(card => card.title === 'Zeit buchen')!;
    expect(suggestion!.goal).toEqual({ goalId, proposal: { title: 'Termine buchen', text: 'Kunden suchen sich eine freie Zeit aus.', signs: [...signs, 'Man bekommt Geld dafür.'],
      parts: [{ key: 'p2', title: 'Bezahlung', description: 'Geld nach dem Termin.', points: [], after: [book.id], signs: [2] }] } });
  });

  it('sees the open draft with the changes of the person', async () => {
    const f = fixture(), proposal = (await f.ask(wish, {})).suggestion!.goal!.proposal;
    const { goalId } = f.goals.handle({ projectId: f.projectId, action: 'propose', proposal: { ...proposal, parts: proposal.parts.map((part, index) => index === 1 ? { ...part, out: true as const } : part) } });
    const { goalLine, prompts } = await f.ask({ goalId: goalId!, turns: [{ role: 'user', text: 'Ohne Zeiten, nur Tage.' }] }, { kind: 'none', title: '', body: '', signs: [], parts: [] });
    expect(goalLine![0]!.draft).toMatchObject({ signs, parts: [{ card: expect.stringMatching(/^C\d$/u) }, { title: 'Zeiten zeigen', leftOut: true }, { title: 'Zeit buchen', after: [1, 2], signs: [1, 2] }] });
    expect(prompts[0]).toContain('G1 is the open draft of this conversation.');
    // Another conversation only knows that something is open.
    expect((await f.ask('Was steht an?', { kind: 'none', title: '', body: '', signs: [], parts: [] })).goalLine![0]!.draft).toEqual({ cards: 3 });
  });

  it('asks at most two things about the whole goal and never loses an answer to them', async () => {
    const f = fixture(), ask = (question: string) => ({ question, options: ['Als Liste', 'Als Woche'] }), times = parts[1]!, book = parts[2]!;
    const { suggestion } = await f.ask(wish, { parts: [{ ...parts[0]!, questions: [ask('Bleibt der Kalender?')] }, { ...times, questions: [ask('Wie zeigt man Zeiten?')] }, { ...book, questions: [ask('Wie lange dauert ein Termin?'), ask('Und eine Pause?')] }] });
    const { proposal } = suggestion!.goal!, known = (part: { questions?: { text: string; answer?: string }[] }) => part.questions?.map(({ text, answer }) => [text, answer]);
    // The card on the board stays as it is, so nobody asks about it.
    expect(proposal.parts.map(known)).toEqual([undefined, [['Wie zeigt man Zeiten?', undefined]], [['Wie lange dauert ein Termin?', undefined]]]);

    const answered = { ...proposal, parts: proposal.parts.map((part, index) => index === 1 ? { ...part, questions: [{ ...part.questions![0]!, answer: 'Nur sieben Tage' }] } : part) };
    const { goalId } = f.goals.handle({ projectId: f.projectId, action: 'propose', proposal: answered });
    const next = await f.ask({ goalId: goalId!, turns: [{ role: 'user', text: 'Nimm Pausen dazu.' }] }, { goalId: 'G1', parts: [parts[0]!, times, { ...book, questions: [ask('Wie zeigt man Zeiten?'), ask('Wie viele auf einmal?')] }] });
    expect(next.goalLine![0]!.draft).toMatchObject({ parts: [{}, { questions: [{ question: 'Wie zeigt man Zeiten?', answer: 'Nur sieben Tage' }] }, {}] });
    const parts2 = next.suggestion!.goal!.proposal.parts;
    expect(known(parts2[1]!)).toEqual([['Wie zeigt man Zeiten?', 'Nur sieben Tage']]);
    expect(known(parts2[2]!)).toContainEqual(['Wie viele auf einmal?', undefined]);

    // A card with a new name is still the same card. One that is really gone takes its answer along.
    const revise = async (...changed: Part[]) => (await f.ask({ goalId: goalId!, turns: [{ role: 'user', text: 'Anders bitte.' }] }, { goalId: 'G1', parts: changed })).suggestion!.goal!.proposal.parts;
    expect((await revise(parts[0]!, { ...times, title: 'Tage zeigen' }, book)).map(known)).toEqual([undefined, [['Wie zeigt man Zeiten?', 'Nur sieben Tage']], undefined]);
    expect((await revise(parts[0]!, { ...book, after: [1] })).map(known)).toEqual([undefined, undefined]);

    f.goals.handle({ projectId: f.projectId, action: 'create', goalId: goalId!, proposal: next.suggestion!.goal!.proposal });
    const board = f.store.snapshot(f.projectId), made = (title: string) => board.cards.find(card => card.title === title)!;
    expect(board.cardQuestions).toEqual({ [made('Zeit buchen').id]: 1 });
    expect(cardQuestions(f.store, made('Zeiten zeigen').id)).toMatchObject({ unsure: false, questions: [{ answer: 'Nur sieben Tage' }] });
  });

  it('does not exist in a project that other people read', async () => {
    const f = fixture();
    createTeamWorkspace(f.store.db, { workspaceName: 'Synthetic team', projectId: f.projectId, ownerName: 'Owner' });
    const { suggestion, prompts } = await f.ask(wish, {});
    expect(suggestion).toBeNull();
    expect(prompts[0]).toContain('Never use suggestionKind goal.');
  });
});

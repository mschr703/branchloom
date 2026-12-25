import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { createCardCriterion } from '../../src/main/card-acceptance';
import { markCardReferences } from '../../src/main/card-reference';
import { discussProject } from '../../src/main/project-chat';
import { ProjectGoals } from '../../src/main/project-goals';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import type { ProjectChatInput } from '../../src/shared/project-chat';

interface Part { card?: string | null; title?: string; description?: string; points?: string[]; after?: number[]; signs?: number[] }
interface Reply { answer?: string; basis?: string; kind?: string; title?: string; body?: string; goalId?: string; signs?: string[]; parts?: Part[] }
const wish = 'Spieler sollen Züge beladen können.', signs = ['Man kann Kisten tragen.', 'Der Zug fährt mit der Ware los.'];
const parts: Part[] = [{ card: 'Bahnhof', signs: [2] }, { title: 'Kisten tragen', description: 'Kisten lassen sich anheben.', points: ['Eine Kiste lässt sich anheben.'], signs: [1] },
  { title: 'Zug beladen', description: 'Kisten bleiben im Zug.', points: ['Die Kiste fährt mit.'], after: [1, 2], signs: [1, 2] }];

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-chat-goals-')), store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); removeFolder(root); });
  const project = store.createProject({ name: 'Synthetic train game', path: root }), projectId = project.id;
  const agent = store.saveAgent({ name: 'Codex', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: null });
  const { columns } = store.snapshot(projectId), place = (name: string) => columns.find(column => column.name === name)!.id;
  const station = store.createCard({ projectId, columnId: place('Done'), title: 'Bahnhof', description: 'Gleis und Bahnsteig.' });
  /** `card` names a title, which becomes its short number on the supplied board. */
  async function ask(input: string | Partial<ProjectChatInput>, ...answers: Reply[]) {
    const prompts: string[] = [];
    let schema: { required: string[]; properties: Record<string, { enum?: string[] }> } | undefined;
    const reply = await discussProject(store, { projectId, language: 'de', turns: [{ role: 'user', text: wish }], ...(typeof input === 'string' ? { turns: [{ role: 'user', text: input }] } : input) }, async call => {
      const next = answers[prompts.push(call.stdin!) - 1];
      if (!next) throw Error('Unexpected model call');
      schema = JSON.parse(readFileSync(call.args[call.args.indexOf('--output-schema') + 1]!, 'utf8'));
      const board = JSON.parse(/^Board: (.*)$/mu.exec(call.stdin!)?.[1] ?? '{"cards":[]}') as { cards: { id: string; title: string }[] };
      writeFileSync(call.outputPath, JSON.stringify({ answer: next.answer ?? 'Zuerst das Tragen, dann das Beladen.', basis: next.basis ?? 'general', citedSourceIds: [], organizeGoal: '',
        suggestionKind: next.kind ?? 'goal', suggestionTitle: next.title ?? 'Züge beladen', suggestionBody: next.body ?? 'Spieler bringen Ware in den Zug.', suggestionSteps: [], suggestionBoxes: [], suggestionLines: [],
        goalId: next.goalId ?? '', goalSigns: next.signs ?? signs, goalParts: (next.parts ?? parts).map(part => ({ card: board.cards.find(card => card.title === part.card)?.id ?? part.card ?? null, title: part.title ?? '',
          description: part.description ?? '', points: part.points ?? [], after: part.after ?? [], signs: part.signs ?? [] })) }));
    });
    return { ...reply, prompts, schema: schema!, goalLine: prompts.length ? JSON.parse(/^Goals: (.*)$/mu.exec(prompts[0]!)?.[1] ?? 'null') as Record<string, unknown>[] | null : null };
  }
  const goals = new ProjectGoals(store, () => undefined);
  return { store, projectId, station, place, ask, goals };
}

describe('a goal in the private project chat', () => {
  it('becomes a draft of cards in their order and writes nothing', async () => {
    const f = fixture(), before = f.store.snapshot(f.projectId).cards;
    const { suggestion, sources, unproven, prompts, schema, goalLine } = await f.ask(wish, {});
    expect(suggestion).toEqual({ kind: 'goal', title: 'Züge beladen', body: 'Spieler bringen Ware in den Zug.', steps: ['Bahnhof', 'Kisten tragen', 'Zug beladen'], goal: { proposal: { title: 'Züge beladen', text: 'Spieler bringen Ware in den Zug.', signs,
      parts: [{ key: f.station.id, cardId: f.station.id, title: 'Bahnhof', description: '', points: [], after: [], signs: [1] },
        { key: 'p2', title: 'Kisten tragen', description: 'Kisten lassen sich anheben.', points: ['Eine Kiste lässt sich anheben.'], after: [], signs: [0] },
        { key: 'p3', title: 'Zug beladen', description: 'Kisten bleiben im Zug.', points: ['Die Kiste fährt mit.'], after: [f.station.id, 'p2'], signs: [0, 1] }] } } });
    // The card on the board supports the answer, although the agent did not cite it.
    expect(sources.map(hit => hit.title)).toEqual(['Bahnhof']);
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
    const same = await f.ask(wish, { parts: [{ title: ' bahnhof ', description: 'Noch einmal', signs: [1, 2] }] });
    expect(same.suggestion!.goal!.proposal.parts).toMatchObject([{ cardId: f.station.id, description: '' }]);
    const { prompts, suggestion } = await f.ask(wish, { parts: [{ card: 'Regeln', signs: [1, 2] }, ...parts] }, { parts: [{ card: 'Regeln', signs: [1, 2] }, ...parts] });
    expect(prompts[1]).toContain('keeps as information and not as work');
    expect(suggestion!.steps).toEqual(['Bahnhof', 'Kisten tragen', 'Zug beladen']);
  });

  it('knows what a goal has and proposes only the missing cards', async () => {
    const f = fixture(), first = (await f.ask(wish, {})).suggestion!.goal!.proposal;
    const { goalId } = f.goals.handle({ projectId: f.projectId, action: 'propose', proposal: first });
    f.goals.handle({ projectId: f.projectId, action: 'create', goalId: goalId!, proposal: first });
    const carry = f.store.snapshot(f.projectId).cards.find(card => card.title === 'Kisten tragen')!;
    createCardCriterion(f.store, { cardId: carry.id, text: 'Sie fällt nicht durch den Boden.' });
    const { goalLine, suggestion, prompts } = await f.ask({ goalId: goalId!, turns: [{ role: 'user', text: 'Was fehlt noch?' }] },
      { goalId: 'G1', signs: [...signs, 'Man bekommt Geld dafür.'], parts: [{ card: 'Zug beladen', signs: [2] }, { title: 'Bezahlung', description: 'Geld nach der Fahrt.', after: [1], signs: [3] }] });
    expect(goalLine).toEqual([{ id: 'G1', title: 'Züge beladen', text: 'Spieler bringen Ware in den Zug.', signs, cards: [{ card: expect.stringMatching(/^C\d$/u), signs: [2], state: 'finished' },
      { card: expect.stringMatching(/^C\d$/u), signs: [1], state: 'open', points: 2 }, { card: expect.stringMatching(/^C\d$/u), signs: [1, 2], state: 'open', points: 1 }] }]);
    expect(prompts[0]).toContain('The last message is about G1.');
    const load = f.store.snapshot(f.projectId).cards.find(card => card.title === 'Zug beladen')!;
    expect(suggestion!.goal).toEqual({ goalId, proposal: { title: 'Züge beladen', text: 'Spieler bringen Ware in den Zug.', signs: [...signs, 'Man bekommt Geld dafür.'],
      parts: [{ key: 'p2', title: 'Bezahlung', description: 'Geld nach der Fahrt.', points: [], after: [load.id], signs: [2] }] } });
  });

  it('sees the open draft with the changes of the person', async () => {
    const f = fixture(), proposal = (await f.ask(wish, {})).suggestion!.goal!.proposal;
    const { goalId } = f.goals.handle({ projectId: f.projectId, action: 'propose', proposal: { ...proposal, parts: proposal.parts.map((part, index) => index === 1 ? { ...part, out: true as const } : part) } });
    const { goalLine, prompts } = await f.ask({ goalId: goalId!, turns: [{ role: 'user', text: 'Ohne Kisten, nur Säcke.' }] }, { kind: 'none', title: '', body: '', signs: [], parts: [] });
    expect(goalLine![0]!.draft).toMatchObject({ signs, parts: [{ card: expect.stringMatching(/^C\d$/u) }, { title: 'Kisten tragen', leftOut: true }, { title: 'Zug beladen', after: [1, 2], signs: [1, 2] }] });
    expect(prompts[0]).toContain('G1 is the open draft of this conversation.');
    // Another conversation only knows that something is open.
    expect((await f.ask('Was steht an?', { kind: 'none', title: '', body: '', signs: [], parts: [] })).goalLine![0]!.draft).toEqual({ cards: 3 });
  });

  it('does not exist in a project that other people read', async () => {
    const f = fixture();
    createTeamWorkspace(f.store.db, { workspaceName: 'Synthetic team', projectId: f.projectId, ownerName: 'Owner' });
    const { suggestion, prompts } = await f.ask(wish, {});
    expect(suggestion).toBeNull();
    expect(prompts[0]).toContain('Never use suggestionKind goal.');
  });
});

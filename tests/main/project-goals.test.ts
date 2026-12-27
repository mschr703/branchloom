import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { cardCriteria } from '../../src/main/card-acceptance';
import { isHeldCard } from '../../src/main/manager-action-store';
import { cardRunDependencies } from '../../src/main/parallel-runs';
import { ProjectGoals } from '../../src/main/project-goals';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { chosenParts, GOAL_LIMITS, joinSigns, readProposal, uncoveredSigns, type GoalPart, type GoalProposal } from '../../src/shared/project-goal';

const part = (key: string, more: Partial<GoalPart> = {}): GoalPart => ({ key, title: `Karte ${key}`, description: `Text ${key}`, points: [`Punkt ${key}`], after: [], signs: [0], ...more });
const booking: GoalProposal = { title: 'Termine buchen', text: 'Kunden suchen sich eine freie Zeit aus.', signs: ['Man sieht freie Zeiten.', 'Der Termin steht im Kalender.'],
  parts: [part('p1'), part('p2', { after: ['p1'], signs: [0, 1] }), part('p3', { after: ['p2'], signs: [1] })] };

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-goals-')), file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); removeFolder(root); });
  const project = store.createProject({ name: 'Synthetic booking site', path: root }), projectId = project.id, boardChanged = vi.fn();
  let goals = new ProjectGoals(store, boardChanged);
  const board = () => store.snapshot(projectId).cards, card = (title: string) => board().find(item => item.title === title)!;
  return { get store() { return store; }, get goals() { return goals; }, projectId, boardChanged, board, card,
    first: (title: string) => cardRunDependencies(store, card(title).id).items.map(item => item.prerequisiteTitle).sort(),
    propose: (proposal = booking, goalId?: string) => goals.handle({ projectId, action: 'propose', proposal, ...(goalId && { goalId }) }).goalId!,
    reopen() { store.close(); store = new StudioStore(file); goals = new ProjectGoals(store, boardChanged); } };
}

describe('what a proposal may hold', () => {
  it('drops what does not fit and lets the rest point to the right place', () => {
    const read = readProposal({ title: ' Termine \n buchen ', text: 'a\0b', signs: ['', ' Man  sieht es ', 3, 'Es fährt'], parts: [
      { key: 'a', title: 'A', points: ['ja', 5, ''], signs: [1, 3, 9], after: ['b', 'a', 'card-1'] }, { key: 'a', title: 'twice' }, { title: 'no key' }, null,
      { key: 'b', title: 'B', signs: [3, 3], after: ['a', 'a'], cardId: 'card-2', description: 'stays on the card' }, { key: 'c', title: 'C', cardId: 'card-2' }] });
    expect(read).toEqual({ title: 'Termine buchen', text: 'ab', signs: ['Man sieht es', 'Es fährt'], parts: [
      { key: 'a', title: 'A', description: '', points: ['ja'], signs: [0, 1], after: ['card-1'] },
      { key: 'b', title: 'B', description: '', points: [], signs: [1], after: [], cardId: 'card-2' }] });
    expect(readProposal(null)).toEqual({ title: '', text: '', signs: [], parts: [] });
    expect(readProposal({ ...booking, parts: Array.from({ length: 30 }, (_, index) => part(`p${index}`)) }).parts).toHaveLength(GOAL_LIMITS.parts);
  });

  it('keeps the order around a card that was left out, and names signs without a card', () => {
    const without = chosenParts({ parts: booking.parts.map(item => item.key === 'p2' ? { ...item, out: true as const } : item) });
    expect(without.map(({ key, after }) => [key, after])).toEqual([['p1', []], ['p3', ['p1']]]);
    expect(uncoveredSigns(['a', 'b', 'c'], [{ signs: [1] }, { signs: [] }])).toEqual([0, 2]);
  });

  it('never moves the signs that existing cards point to', () => {
    const joined = joinSigns(booking.signs, { ...booking, signs: ['der termin steht im kalender.', 'Man bekommt Geld.'], parts: [part('n1', { signs: [0] }), part('n2', { signs: [1] })] });
    expect(joined.signs).toEqual([...booking.signs, 'Man bekommt Geld.']);
    expect(joined.parts.map(item => item.signs)).toEqual([[1], [2]]);
  });
});

describe('goals of an own project', () => {
  it('stay a draft without any card until the person creates them, also after a restart', () => {
    const f = fixture(), id = f.propose();
    expect(f.board()).toEqual([]);
    f.reopen();
    expect(f.goals.handle({ projectId: f.projectId, action: 'propose', goalId: id, proposal: { ...booking, title: 'Termine online buchen' } }).goals)
      .toMatchObject([{ id, title: 'Termine online buchen', cards: [], draft: { parts: [{ key: 'p1' }, { key: 'p2' }, { key: 'p3' }] } }]);
    expect(f.goals.handle({ projectId: f.projectId, action: 'discard', goalId: id }).goals).toEqual([]);
    expect(f.boardChanged).not.toHaveBeenCalled();
  });

  it('create the cards with their points and their order, and start nothing', () => {
    const f = fixture(), id = f.propose(), answer = f.goals.handle({ projectId: f.projectId, action: 'create', goalId: id, proposal: booking });
    expect(answer).toMatchObject({ goalId: id, created: 3, goals: [{ title: 'Termine buchen', signs: booking.signs }] });
    expect(answer.createdCardIds).toEqual(['Karte p1', 'Karte p2', 'Karte p3'].map(title => f.card(title).id));
    expect(answer.goals[0]!.draft).toBeUndefined();
    expect(answer.goals[0]!.cards.map(({ cardId, signs }) => [f.store.card(cardId).title, signs])).toEqual([['Karte p1', [0]], ['Karte p2', [0, 1]], ['Karte p3', [1]]]);
    expect(f.board().map(item => [item.title, item.description, f.store.column(item.columnId).name])).toEqual([['Karte p1', 'Text p1', 'To Do'], ['Karte p2', 'Text p2', 'To Do'], ['Karte p3', 'Text p3', 'To Do']]);
    expect(cardCriteria(f.store, f.card('Karte p2').id).map(item => item.text)).toEqual(['Punkt p2']);
    expect([f.first('Karte p1'), f.first('Karte p2'), f.first('Karte p3')]).toEqual([[], ['Karte p1'], ['Karte p2']]);
    expect(f.board().some(item => isHeldCard(f.store.db, item.id) || f.store.latestSession(item.id))).toBe(false);
    expect(f.boardChanged).toHaveBeenCalledExactlyOnceWith(f.projectId);
  });

  it('take in a card of the board as it is and let new ones wait for it', () => {
    const f = fixture(), columnId = f.store.snapshot(f.projectId).columns[1]!.id;
    const old = f.store.createCard({ projectId: f.projectId, columnId, title: 'Kalender', description: 'Alt' }), other = f.store.createCard({ projectId: f.projectId, columnId, title: 'Öffnungszeiten' });
    const proposal = { ...booking, parts: [part(old.id, { cardId: old.id, title: 'Anders', after: ['x'] }), part('p1', { after: [old.id, other.id, 'gone'] })] }, id = f.propose(proposal);
    const result = f.goals.handle({ projectId: f.projectId, action: 'create', goalId: id, proposal });
    expect(result.created).toBe(1);
    expect(result.createdCardIds).toEqual([f.card('Karte p1').id]);
    expect(f.store.card(old.id)).toEqual(old);
    expect(f.first('Karte p1')).toEqual(['Kalender', 'Öffnungszeiten']);
    expect(f.first('Kalender')).toEqual([]);
  });

  it('do not let a new card wait for one that somebody finished by hand', () => {
    const f = fixture(), { columns } = f.store.snapshot(f.projectId), done = columns.find(column => column.name === 'Done')!.id;
    const old = f.store.createCard({ projectId: f.projectId, columnId: done, title: 'Kalender' }), open = f.store.createCard({ projectId: f.projectId, columnId: columns[0]!.id, title: 'Öffnungszeiten' });
    const proposal = { ...booking, parts: [part('p1', { after: [old.id, open.id] })] };
    f.goals.handle({ projectId: f.projectId, action: 'create', goalId: f.propose(proposal), proposal });
    expect(f.first('Karte p1')).toEqual(['Öffnungszeiten']);
  });

  it('create all cards or none', () => {
    const f = fixture(), old = f.store.createCard({ projectId: f.projectId, columnId: f.store.snapshot(f.projectId).columns[0]!.id, title: 'Kalender' });
    const proposal = { ...booking, parts: [part('p1'), part(old.id, { cardId: old.id, title: 'Kalender' })] }, id = f.propose(proposal);
    f.store.setCardArchived({ id: old.id, archived: true });
    const create = (value: GoalProposal) => () => f.goals.handle({ projectId: f.projectId, action: 'create', goalId: id, proposal: value });
    expect(create(proposal)).toThrow('„Kalender“ liegt nicht mehr am Board');
    expect(create({ ...booking, parts: [part('p1'), part('p2', { title: '  ' })] })).toThrow('Jede Karte braucht einen Titel.');
    expect(create({ ...booking, parts: booking.parts.map(item => ({ ...item, out: true as const })) })).toThrow('Wähle mindestens eine Karte aus.');
    expect(create({ ...booking, title: ' ' })).toThrow('unvollständig');
    expect(f.board().map(item => item.title)).toEqual(['Kalender']);
    expect(f.goals.handle({ projectId: f.projectId, action: 'reopen', goalId: id }).goals[0]!.draft!.parts).toHaveLength(2);
  });

  it('get further cards later without mixing up the signs', () => {
    const f = fixture(), id = f.propose();
    f.goals.handle({ projectId: f.projectId, action: 'create', goalId: id, proposal: { ...booking, parts: [part('p1')] } });
    const first = f.card('Karte p1').id, more: GoalProposal = { ...booking, signs: [booking.signs[1]!, 'Man bekommt Geld.'], parts: [part('n1', { signs: [0, 1], after: [first] })] };
    f.propose(more, id);
    // A goal that has cards already stays when a draft for more of them goes.
    expect(f.goals.handle({ projectId: f.projectId, action: 'discard', goalId: id }).goals).toMatchObject([{ cards: [{ cardId: first }] }]);
    const [goal] = f.goals.handle({ projectId: f.projectId, action: 'create', goalId: id, proposal: more }).goals;
    expect(goal!.signs).toEqual([...booking.signs, 'Man bekommt Geld.']);
    expect(goal!.cards.map(item => item.signs)).toEqual([[0], [1, 2]]);
    expect(f.first('Karte n1')).toEqual(['Karte p1']);
  });

  it('keep new cards away from a running queue when the person wants to let each one go', () => {
    const f = fixture(), id = f.propose();
    f.goals.handle({ projectId: f.projectId, action: 'create', goalId: id, proposal: booking, hold: true });
    expect(f.board().every(item => isHeldCard(f.store.db, item.id))).toBe(true);
    f.goals.handle({ projectId: f.projectId, action: 'release', goalId: id });
    expect(f.board().some(item => isHeldCard(f.store.db, item.id))).toBe(false);
  });

  it('are only reached when the person says so, and leave their cards on the board when they go', () => {
    const f = fixture(), id = f.propose();
    f.goals.handle({ projectId: f.projectId, action: 'create', goalId: id, proposal: booking });
    expect(f.goals.handle({ projectId: f.projectId, action: 'reach', goalId: id }).goals[0]!.reachedAt).toBeTruthy();
    expect(f.goals.handle({ projectId: f.projectId, action: 'reopen', goalId: id }).goals[0]!.reachedAt).toBeUndefined();
    expect(f.goals.handle({ projectId: f.projectId, action: 'leave', goalId: id, cardId: f.card('Karte p1').id }).goals[0]!.cards).toHaveLength(2);
    expect(f.goals.handle({ projectId: f.projectId, action: 'remove', goalId: id }).goals).toEqual([]);
    expect(f.board()).toHaveLength(3);
    expect(() => f.goals.handle({ projectId: f.projectId, action: 'reach', goalId: id })).toThrow('Dieses Ziel gibt es nicht mehr.');
  });

  it('stay out of a project that other people read', () => {
    const f = fixture();
    createTeamWorkspace(f.store.db, { workspaceName: 'Synthetic team', projectId: f.projectId, ownerName: 'Owner' });
    expect(() => f.propose()).toThrow('Ziele gibt es nur in Projekten, die du nicht teilst.');
  });
});

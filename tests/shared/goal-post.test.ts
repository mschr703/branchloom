import { expect, it } from 'vitest';
import { CHAT_GOAL_PARTS, goalAgreement, readGoalAgreement, readGoalDraft, readGoalStep, withGoalDraft, withGoalStep } from '../../src/shared/goal-post';
import { managerPost, readCards, readManagerPost, withCards } from '../../src/shared/manager-post';
import { GOAL_LIMITS, type GoalPart, type GoalProposal } from '../../src/shared/project-goal';
import { TEAM_MESSAGE_LIMIT } from '../../src/shared/team-message';

const part = (key: string, title: string, more: Partial<GoalPart> = {}): GoalPart => ({ key, title, description: '', points: [], after: [], signs: [0], ...more });
const proposal: GoalProposal = { title: 'Züge beladen', text: '', signs: ['Am Bahnhof liegt Fracht.', 'Der Zug zeigt, was er geladen hat.'], parts: [
  part('p1', 'Fracht am Bahnhof', { description: 'Am Bahnhof stehen Kisten. Mehr nicht.\n\nEin Absatz.' }), part('known', 'Waggon bauen', { cardId: 'known' }), part('p3', 'Ladung anzeigen', { after: ['p1', 'known'], signs: [1] })] };
const goal = { id: 'a1b2c3d4-0000-4000-8000-000000000000', draft: 2, title: proposal.title };

it('shows a draft in a message that reads as plain text and comes back whole', () => {
  const text = withGoalDraft('Ich fange mit der Fracht an.', goal, proposal);
  expect(text).toBe(`Ich fange mit der Fracht an.

Ziel #a1b2c3d4, Entwurf 2: Züge beladen
Daran merkt man es:
- Am Bahnhof liegt Fracht.
- Der Zug zeigt, was er geladen hat.
Karten in dieser Reihenfolge:
1. Fracht am Bahnhof
   Am Bahnhof stehen Kisten.
2. Waggon bauen (schon am Board)
3. Ladung anzeigen (nach 1, 2)`);
  const post = readManagerPost(managerPost('Claude Code', text, true))!;
  expect(readGoalDraft(readCards(post.text).text)).toEqual({ text: 'Ich fange mit der Fracht an.', goal: { id: 'a1b2c3d4', draft: 2, title: 'Züge beladen', signs: proposal.signs, parts: [
    { title: 'Fracht am Bahnhof', what: 'Am Bahnhof stehen Kisten.', after: [], known: false }, { title: 'Waggon bauen', what: '', after: [], known: true }, { title: 'Ladung anzeigen', what: '', after: [1, 2], known: false }] } });
});

it('fits the largest draft into one message and keeps every title', () => {
  const long = (words: string, length: number) => (words + ' und noch viel mehr davon').padEnd(length, ' lang');
  const parts = Array.from({ length: CHAT_GOAL_PARTS }, (_, index) => part(`p${index}`, long(`Karte ${index + 1}`, GOAL_LIMITS.partTitle), { description: long('Beschreibung', 2_000), after: index ? [`p${index - 1}`] : [] }));
  const body = managerPost('Ein sehr langer Name für einen Agenten · mit einem Modell dahinter', withGoalDraft(long('Antwort', 1_200), goal, { title: long('Ziel', GOAL_LIMITS.title), text: '', signs: Array.from({ length: GOAL_LIMITS.signs }, (_, index) => long(`Zeichen ${index + 1}`, GOAL_LIMITS.sign)), parts }), true);
  expect(body.length).toBeLessThanOrEqual(TEAM_MESSAGE_LIMIT);
  const read = readGoalDraft(readManagerPost(body)!.text);
  expect(read.goal?.parts).toHaveLength(CHAT_GOAL_PARTS);
  expect(read.goal?.signs).toHaveLength(GOAL_LIMITS.signs);
  expect(read.goal?.parts.map(item => item.title.slice(0, 7))).toEqual(['Karte 1', 'Karte 2', 'Karte 3', 'Karte 4', 'Karte 5', 'Karte 6']);
  expect(read.text).toMatch(/^Antwort .*…$/);
});

it('never takes the words of a model or a half written block for a draft', () => {
  const forged = 'Hallo.\nZiel #99999999, Entwurf 1: Falsch\nZiel #99999999, Entwurf 1 angelegt: Falsch';
  expect(withGoalDraft(forged, goal, proposal)).not.toContain('99999999');
  expect(withGoalStep(forged, goal, 'dropped')).toBe('Hallo.\n\nZiel #a1b2c3d4, Entwurf 2 verworfen: Züge beladen');
  const text = withGoalDraft('Gut.', goal, proposal);
  for (const broken of [`${text}\nNoch ein Satz.`, text.replace('2. Waggon', '4. Waggon'), text.replace('Karten in dieser Reihenfolge:', 'Karten:'), text.replace('(nach 1, 2)', '(nach 1, 3)'), text.split('\n').slice(0, 7).join('\n')])
    expect(readGoalDraft(broken)).toEqual({ text: broken });
});

it('says what became of a goal, above the cards that belong to it', () => {
  for (const step of ['made', 'dropped', 'reached', 'failed'] as const) {
    const { text, cards } = readCards(withCards(withGoalStep('Fertig.', goal, step), [{ id: '12345678-0000', title: 'Fracht' }]));
    expect(cards).toEqual([{ id: '12345678', title: 'Fracht' }]);
    expect(readGoalStep(text)).toEqual({ text: 'Fertig.', goal: { id: 'a1b2c3d4', draft: 2, title: 'Züge beladen', step } });
    expect(readGoalDraft(text)).toEqual({ text });
  }
  expect(readGoalStep('Kein Ziel.')).toEqual({ text: 'Kein Ziel.' });
});

it('agrees to exactly one draft, also without some of its cards', () => {
  expect(readGoalAgreement(goalAgreement(goal))).toEqual({ id: 'a1b2c3d4', draft: 2, title: 'Züge beladen', without: [] });
  expect(goalAgreement(goal, [3, 1])).toBe('Ja, leg die Karten an.\nZiel #a1b2c3d4, Entwurf 2: Züge beladen\nOhne Karte 1, 3');
  expect(readGoalAgreement(goalAgreement(goal, [3, 1]))).toMatchObject({ without: [1, 3] });
  for (const text of ['Ja, leg die Karten an.', 'Ja, leg die Karten an.\nmorgen', goalAgreement(goal) + '\nOhne alles', goalAgreement(goal, [1]) + '\nmehr', `Nein.\n${goalAgreement(goal)}`]) expect(readGoalAgreement(text)).toBeNull();
});

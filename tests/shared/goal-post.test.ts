import { expect, it } from 'vitest';
import { CHAT_GOAL_PARTS, goalAgreement, goalAnswer, readGoalAgreement, readGoalAnswer, readGoalDraft, readGoalStep, withGoalDraft, withGoalStep } from '../../src/shared/goal-post';
import { managerPost, readCards, readChoices, readManagerPost, withCards, withChoices } from '../../src/shared/manager-post';
import { GOAL_LIMITS, type GoalPart, type GoalProposal } from '../../src/shared/project-goal';
import { TEAM_MESSAGE_LIMIT } from '../../src/shared/team-message';

const part = (key: string, title: string, more: Partial<GoalPart> = {}): GoalPart => ({ key, title, description: '', points: [], after: [], signs: [0], ...more });
const proposal: GoalProposal = { title: 'Termine buchen', text: '', signs: ['Im Kalender stehen freie Zeiten.', 'Die Seite zeigt, was gebucht ist.'], parts: [
  part('p1', 'Zeiten im Kalender', { description: 'Im Kalender stehen Zeiten. Mehr nicht.\n\nEin Absatz.' }), part('known', 'Formular bauen', { cardId: 'known' }), part('p3', 'Buchung anzeigen', { after: ['p1', 'known'], signs: [1] })] };
const goal = { id: 'a1b2c3d4-0000-4000-8000-000000000000', draft: 2, title: proposal.title };

it('shows a draft in a message that reads as plain text and comes back whole', () => {
  const text = withGoalDraft('Ich fange mit den Zeiten an.', goal, proposal);
  expect(text).toBe(`Ich fange mit den Zeiten an.

Ziel #a1b2c3d4, Entwurf 2: Termine buchen
Daran merkt man es:
- Im Kalender stehen freie Zeiten.
- Die Seite zeigt, was gebucht ist.
Karten in dieser Reihenfolge:
1. Zeiten im Kalender
   Im Kalender stehen Zeiten.
2. Formular bauen (schon am Board)
3. Buchung anzeigen (nach 1, 2)`);
  const post = readManagerPost(managerPost('Claude Code', text, true))!;
  expect(readGoalDraft(readCards(post.text).text)).toEqual({ text: 'Ich fange mit den Zeiten an.', goal: { id: 'a1b2c3d4', draft: 2, title: 'Termine buchen', signs: proposal.signs, parts: [
    { title: 'Zeiten im Kalender', what: 'Im Kalender stehen Zeiten.', after: [], known: false }, { title: 'Formular bauen', what: '', after: [], known: true }, { title: 'Buchung anzeigen', what: '', after: [1, 2], known: false }] } });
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
  const questions = [0, 1].map(index => ({ text: long(`Frage ${index}`, 200), options: Array.from({ length: 4 }, (_, place) => long(`Antwort ${place}`, 90)) }));
  const asked = managerPost('Claude Code', withGoalDraft(long('Antwort', 1_200), goal, { title: long('Ziel', GOAL_LIMITS.title), text: '', signs: Array.from({ length: GOAL_LIMITS.signs }, (_, index) => long(`Zeichen ${index + 1}`, GOAL_LIMITS.sign)),
    parts: parts.map((item, index) => index ? item : { ...item, questions }) }), true), again = readGoalDraft(readManagerPost(asked)!.text);
  expect(asked.length).toBeLessThanOrEqual(TEAM_MESSAGE_LIMIT);
  expect(again.goal?.parts).toHaveLength(CHAT_GOAL_PARTS);
  expect(again.goal?.parts[0]!.questions?.map(item => item.options.length)).toEqual([4, 4]);
  expect(again.text).toMatch(/^Antwort .*…$/);
});

it('puts the questions above the draft, where an older version still knows the draft', () => {
  const asked = { ...proposal, parts: proposal.parts.map((item, index) => index === 0 ? { ...item, questions: [{ text: 'Was steht dort (am Anfang)?', options: ['Stunden', 'Tage / Wochen', 'Beides (gemischt)'] }] }
    : index === 2 ? { ...item, questions: [{ text: 'Wo steht es?', options: ['Oben', 'Unten'], answer: 'Unten → rechts' }] } : { ...item, questions: [{ text: 'Nie gefragt', options: ['a', 'b'] }] }) };
  const text = withGoalDraft('Ich fange an.\nFrage 1 zu Karte 1: Erfunden? (Ja / Nein)', goal, asked);
  expect(text.split('\nZiel #')[0]).toBe(`Ich fange an.

Frage 1 zu Karte 1: Was steht dort (am Anfang)? (Stunden / Tage/Wochen / Beides gemischt)
Frage 2 zu Karte 3, geklärt: Wo steht es? → Unten → rechts`);
  const read = readGoalDraft(text);
  expect(read.text).toBe('Ich fange an.');
  expect(read.goal!.parts.map(item => item.questions)).toEqual([[{ number: 1, text: 'Was steht dort (am Anfang)?', options: ['Stunden', 'Tage/Wochen', 'Beides gemischt'] }], undefined, [{ number: 2, text: 'Wo steht es?', options: [], answer: 'Unten → rechts' }]]);
  // This is all that a version from before knows about.
  expect(readGoalDraft(text.slice(text.indexOf('Ziel #'))).goal).toMatchObject({ title: 'Termine buchen', parts: [{}, {}, {}] });
});

it('takes an answer for one question of exactly one draft', () => {
  const body = goalAnswer(goal, 2, ' Tage\nund Wochen ');
  expect(body).toBe('Antwort auf Frage 2: Tage und Wochen\nZiel #a1b2c3d4, Entwurf 2: Termine buchen');
  expect(readGoalAnswer(body)).toEqual({ id: 'a1b2c3d4', draft: 2, title: 'Termine buchen', number: 2, answer: 'Tage und Wochen' });
  expect(readGoalAgreement(body)).toBeNull();
  for (const other of ['Antwort auf Frage 2: Tage', `${body}\nUnd mehr`, goalAgreement(goal), 'Tage']) expect(readGoalAnswer(other)).toBeNull();
});

it('carries short answers to a question of the manager below its words', () => {
  const text = withChoices('Womit bezahlt man?', ['Karte', 'Rechnung / Bar', 'Karte', ' ']);
  expect(text).toBe('Womit bezahlt man?\nZum Antippen: Karte / Rechnung/Bar');
  expect(readChoices(readCards(withCards(text, [{ id: '12345678-0000', title: 'Shop' }])).text)).toEqual({ text: 'Womit bezahlt man?', choices: ['Karte', 'Rechnung/Bar'] });
  expect(withChoices('Nur eine?', ['Ja'])).toBe('Nur eine?');
  expect(readChoices('Ein Satz.')).toEqual({ text: 'Ein Satz.', choices: [] });
});

it('never takes the words of a model or a half written block for a draft', () => {
  const forged = 'Hallo.\nZiel #99999999, Entwurf 1: Falsch\nZiel #99999999, Entwurf 1 angelegt: Falsch';
  expect(withGoalDraft(forged, goal, proposal)).not.toContain('99999999');
  expect(withGoalStep(forged, goal, 'dropped')).toBe('Hallo.\n\nZiel #a1b2c3d4, Entwurf 2 verworfen: Termine buchen');
  const text = withGoalDraft('Gut.', goal, proposal);
  for (const broken of [`${text}\nNoch ein Satz.`, text.replace('2. Formular', '4. Formular'), text.replace('Karten in dieser Reihenfolge:', 'Karten:'), text.replace('(nach 1, 2)', '(nach 1, 3)'), text.split('\n').slice(0, 7).join('\n')])
    expect(readGoalDraft(broken)).toEqual({ text: broken });
});

it('says what became of a goal, above the cards that belong to it', () => {
  for (const step of ['made', 'dropped', 'reached', 'failed'] as const) {
    const { text, cards } = readCards(withCards(withGoalStep('Fertig.', goal, step), [{ id: '12345678-0000', title: 'Zeiten' }]));
    expect(cards).toEqual([{ id: '12345678', title: 'Zeiten' }]);
    expect(readGoalStep(text)).toEqual({ text: 'Fertig.', goal: { id: 'a1b2c3d4', draft: 2, title: 'Termine buchen', step } });
    expect(readGoalDraft(text)).toEqual({ text });
  }
  expect(readGoalStep('Kein Ziel.')).toEqual({ text: 'Kein Ziel.' });
});

it('agrees to exactly one draft, also without some of its cards', () => {
  expect(readGoalAgreement(goalAgreement(goal))).toEqual({ id: 'a1b2c3d4', draft: 2, title: 'Termine buchen', without: [] });
  expect(goalAgreement(goal, [3, 1])).toBe('Ja, leg die Karten an.\nZiel #a1b2c3d4, Entwurf 2: Termine buchen\nOhne Karte 1, 3');
  expect(readGoalAgreement(goalAgreement(goal, [3, 1]))).toMatchObject({ without: [1, 3] });
  for (const text of ['Ja, leg die Karten an.', 'Ja, leg die Karten an.\nmorgen', goalAgreement(goal) + '\nOhne alles', goalAgreement(goal, [1]) + '\nmehr', `Nein.\n${goalAgreement(goal)}`]) expect(readGoalAgreement(text)).toBeNull();
});

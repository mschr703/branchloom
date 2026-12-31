import { expect, it } from 'vitest';
import { draftTasks } from '../../src/main/idea-task-plan';
import type { PlannerRunner } from '../../src/main/project-planning-model';
import type { AgentPreset } from '../../src/shared/types';

const agent: AgentPreset = { id: 'manager', name: 'Manager', kind: 'codex', command: 'codex', args: [], model: null, enabled: true };
const outline = { concept: 'Museum', question: '', stage: 'Exhibition', gaps: [], assumptions: [] };
const card = (key: string, title: string, after: string[] = []) => ({ key, title, result: title + ' is visible.',
  test: 'Open the exhibition and look.', role: 'code', after, priority: 'medium', later: false });
const cards = (name: string, count: number) =>
  Array.from({ length: count }, (_, i) => card(`${name}-${i + 1}`, `${name} ${i + 1}`));

/** The answer passes the real check of a whole project. Only the program itself is left out. */
const draft = (groups: { name: string; cards: ReturnType<typeof card>[] }[], next: string[] = []) => {
  const run: PlannerRunner = async (_agent, _signal, _schema, _prompt, parse) => parse({ ...outline, next, groups });
  return draftTasks(run, new AbortController().signal, 'Test', agent, undefined, 'full');
};

it('keeps a whole draft when one of its groups came back empty', async () => {
  const plan = await draft([{ name: 'Rooms', cards: cards('Room', 38) }, { name: 'Tickets', cards: [] }, { name: '', cards: [] }]);
  expect(plan.tasks).toHaveLength(38);
});

it('tells tasks with the same title apart by their group', async () => {
  const plan = await draft([{ name: 'Preview', cards: [card('look', 'Load the picture')] },
    { name: 'Printing', cards: [card('print', 'load the picture ', ['look']), card('size', 'Choose a size', ['print'])] },
    { name: 'Preview', cards: [card('again', 'Load the picture'), card('more', 'Load the picture')] }]);
  expect(plan.tasks.map(({ key, title, after }) => ({ key, title, after }))).toEqual([
    { key: 'look', title: 'Load the picture', after: [] },
    { key: 'again', title: 'Load the picture (Preview)', after: [] },
    { key: 'more', title: 'Load the picture (2)', after: [] },
    { key: 'print', title: 'load the picture (Printing)', after: ['look'] },
    { key: 'size', title: 'Choose a size', after: ['print'] },
  ]);
});

it('fills one stage and names what is left over as the next ones, in order', async () => {
  const plan = await draft([{ name: 'Rooms', cards: cards('Room', 40) }, { name: 'Tickets', cards: cards('Ticket', 26) },
    { name: 'Shop', cards: cards('Shelf', 1) }], ['Open a second museum']);
  expect(plan.tasks).toHaveLength(64);
  expect(plan.tasks.at(-1)!.title).toBe('Ticket 24');
  expect(plan.next).toEqual(['Tickets: Ticket 25, Ticket 26', 'Shop: Shelf 1', 'Open a second museum']);
});

it('continues a long remainder on another line and refuses one that no list can hold', async () => {
  const long = (count: number) => Array.from({ length: count }, (_, i) => card('long-' + i, `${i} `.padEnd(100, 'x')));
  const plan = await draft([{ name: 'Rooms', cards: cards('Room', 64) }, { name: 'Tickets', cards: long(3) }]);
  expect(plan.next!.map(line => line.length)).toEqual([211, 109]);
  await expect(draft([{ name: 'Rooms', cards: cards('Room', 64) }, { name: 'Tickets', cards: long(33) }])).rejects.toThrow('Invalid task stage');
});

it('keeps what a plan says about a password and leaves out what could be one', async () => {
  const told = (result: string) => draft([{ name: 'Sign-in', cards: [{ ...card('sign-in', 'Sign in'), result }] }]);
  for (const sentence of ['When the password is incorrect, an error appears.', 'If the token is expired, ask for a new sign-in.',
    'The API key is not stored in the browser.', 'Das Passwort ist falsch. Eine Meldung erscheint.', 'Der Token ist noch nicht eingesammelt.',
    'Das Testpasswort ist ersetzt, alle Termine bleiben.', 'Das Passwort ist zu kurz und wird abgelehnt.', 'Das Passwort ist neu gesetzt.'])
    expect((await told(sentence)).tasks[0]!.result).toBe(sentence);
  for (const [answer, kept] of [
    ['Das Passwort ist Sonnenblume.', 'Das Passwort […]'], ['Das Passwort ist jetzt Sonnenblume.', 'Das Passwort […]'],
    ['The password is correcthorse.', 'The password […]'], ['The password is wrong: hunter2', 'The password […]'],
    ['The password is set to hunter2.', 'The password is set […]'], ['Das Passwort ist ersetzt durch Sonnenblume.', 'Das Passwort ist ersetzt […]'],
    ['Falsch: Meldung. Mit richtigem Passwort: Bereich erscheint. Neu laden: Abfrage.', 'Falsch: Meldung. Mit richtigem […] Neu laden: Abfrage.'],
    ['Open https://shop.test/join?code=ABCD and look.', 'Open […]'], ['Save it to C:\\Users\\kim\\shop.', 'Save it to […]'],
  ]) expect((await told(answer!)).tasks[0]!.result).toBe(kept);
  const plan = await draft([{ name: 'Sign-in', cards: [card('door', 'Zugang mit Passwort: Tür öffnen'), card('hall', 'Halle', ['door'])] }]);
  expect(plan.tasks.map(({ title, after }) => ({ title, after }))).toEqual([{ title: 'Zugang mit […]', after: [] }, { title: 'Halle', after: ['door'] }]);
});

it('refuses a left over task without a title', async () => {
  const nameless = { ...card('last', ''), title: undefined as unknown as string };
  await expect(draft([{ name: 'Rooms', cards: [...cards('Room', 64), nameless] }])).rejects.toThrow('title');
});

it('refuses a stage whose task waits for one that is left over', async () => {
  const waiting = [card('first', 'Hang the picture', ['Room-64']), ...cards('Room', 64)];
  await expect(draft([{ name: 'Rooms', cards: waiting }])).rejects.toThrow('prerequisite');
});

it.each([['high', 5], ['xhigh', 10]] as const)('gives a whole project more time than a short advice (%s, %s minutes)', async (effort, minutes) => {
  let limit: number | undefined;
  const run: PlannerRunner = async (_agent, _signal, _schema, _prompt, parse, _usage, _started, _effort, given) => {
    limit = given;
    return parse({ ...outline, next: [], groups: [{ name: 'Rooms', cards: cards('Room', 1) }] });
  };
  await draftTasks(run, new AbortController().signal, 'Test', agent,
    { key: 'choice', agentId: agent.id, model: null, effort, origin: 'saved' }, 'full');
  expect(limit).toBe(minutes * 60_000);
});

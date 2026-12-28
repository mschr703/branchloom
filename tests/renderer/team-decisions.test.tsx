// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { decisionRowText } from '../../src/renderer/components/decision-row-language';
import { TeamDecisionDrafts, TeamDecisionList, TeamDecisionMessage } from '../../src/renderer/components/TeamDecisions';
import { DecisionParts } from '../../src/renderer/components/DecisionParts';
import type { DecideForTeam, TeamDecision, TeamDecisionDraft, TeamDecisions } from '../../src/shared/team-decision';
import { clearShown, leftInGerman, show } from './shown-language';

const at = '2026-12-25T12:00:00.000Z', scope = { workspaceId: 'w1', projectId: 'garden', memberId: 'mara' };
const kept = (id: string, what: string, more: Partial<TeamDecision> = {}): TeamDecision => ({ id, what, why: '', cards: [], by: 'Mara', byId: 'mara', at, ...more });
const draft = (id: string, more: Partial<TeamDecisionDraft> = {}): TeamDecisionDraft => ({ id, what: 'Im Shop zahlt man mit Coins.', why: '', words: 'Nimm Coins, das ist fairer', replaces: [], cards: [], at, answer: 'a1', ...more });
let known: TeamDecisions;
const api = {
  teamDecisions: vi.fn(async () => known),
  decideForTeam: vi.fn(async (input: DecideForTeam) => { if (input.action === 'draft') known = { ...known, drafts: known.drafts.filter(({ id }) => id !== input.id) }; return known; }),
};
beforeEach(() => { known = { current: [], replaced: [], drafts: [] }; for (const call of Object.values(api)) call.mockClear(); });
afterEach(clearShown);

const named = (host: HTMLElement, name: string) => { const found = [...host.querySelectorAll('button')].find(button => button.textContent!.trim() === name); if (!found) throw new Error(`Kein Knopf „${name}“: ${host.textContent}`); return found; };
const press = (button: HTMLElement) => act(async () => { button.focus(); button.click(); });
const write = (host: HTMLElement, field: string, value: string) => act(async () => {
  const input = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(field)!;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});

it('shows a draft with who said it, and keeps, changes or drops it for the team', async () => {
  known.drafts = [draft('d1', { author: 'Nino', replaces: [{ id: 'old', what: 'Im Shop zahlt man mit Robux.' }] }), draft('d2', { what: 'Es gibt zwei Tore.', words: 'zwei Tore', answer: 'a2' })];
  const host = await show('de', api, <TeamDecisionDrafts scope={scope} />);
  expect(host.querySelector('li')!.textContent).toContain('Nino im Team-Chat: Nimm Coins, das ist fairer');
  expect(host.querySelector('li s')!.textContent).toBe('Im Shop zahlt man mit Robux.');
  expect(host.querySelectorAll('li')[1]!.textContent).toContain('Du im Team-Chat: zwei Tore');
  await press(named(host, 'Merken'));
  expect(api.decideForTeam).toHaveBeenLastCalledWith({ ...scope, action: 'draft', id: 'd1', keep: true });
  await press(named(host, 'Ändern'));
  await write(host, 'textarea', 'Es gibt drei Tore.');
  await press(named(host, 'Merken'));
  expect(api.decideForTeam).toHaveBeenLastCalledWith({ ...scope, action: 'draft', id: 'd2', keep: true, what: 'Es gibt drei Tore.' });
  await clearShown();
  known.drafts = [draft('d3'), draft('d4', { what: 'Anderes.', answer: 'a2' })];
  const below = await show('de', api, <TeamDecisionDrafts scope={scope} answer="a1" />);
  expect(below.querySelectorAll('li')).toHaveLength(1);
  await press(named(below, 'Nicht merken'));
  expect(api.decideForTeam).toHaveBeenLastCalledWith({ ...scope, action: 'draft', id: 'd3', keep: false });
});

it('lists what the team decided with who, why and what it replaced', async () => {
  known.current = [kept('n', 'Im Shop zahlt man mit Coins.', { why: 'Kinder sollen kein Geld ausgeben.', said: { by: 'Nino', words: 'nimm Coins' } }), kept('m', 'Es gibt zwei Tore.', { by: 'Nino', byId: 'nino', said: { by: 'Vera', words: 'zwei Tore reichen' } })];
  known.replaced = [kept('o', 'Im Shop zahlt man mit Robux.', { replaced: { by: 'Nino', at, now: { id: 'n', what: 'Im Shop zahlt man mit Coins.' } } }), kept('p', 'Die Musik ist laut.', { replaced: { by: 'Nino', at } })];
  const host = await show('de', api, <TeamDecisionList scope={scope} canDecide={false} />), rows = [...host.querySelectorAll('.team-decisions > ul > li')];
  expect(rows.map(row => row.querySelector('strong')!.textContent)).toEqual(['Im Shop zahlt man mit Coins.', 'Es gibt zwei Tore.']);
  expect(rows[0]!.textContent).toContain('Kinder sollen kein Geld ausgeben.');
  expect(rows[0]!.textContent).toContain('Du · 25.12.2026');
  // The reason says more than the words it rests on.
  expect(rows[0]!.querySelector('q')).toBeNull();
  expect(rows[1]!.textContent).toContain('Vera im Team-Chat: zwei Tore reichen');
  expect(rows[1]!.textContent).toContain('Nino · ');
  const old = [...host.querySelectorAll('details li')];
  expect(host.querySelector('summary')!.textContent).toBe('2 frühere');
  expect(old[0]!.textContent).toContain('Jetzt: Im Shop zahlt man mit Coins.');
  expect(old[1]!.textContent).toContain('Zurückgenommen von Nino');
  // Whoever may not decide only reads.
  expect(host.querySelectorAll('button')).toHaveLength(0);
});

it('lets owner and admins record, take back and bring back a decision, and says what went wrong', async () => {
  known.current = [kept('n', 'Im Shop zahlt man mit Robux.')]; known.replaced = [kept('o', 'Es gibt zwei Tore.', { replaced: { by: 'Nino', at } })];
  const host = await show('de', api, <TeamDecisionList scope={scope} canDecide />);
  await press(named(host, 'Entscheidung festhalten'));
  expect(document.activeElement).toBe(host.querySelector('.own-decision input'));
  expect(host.querySelector('.own-decision p')!.textContent).toContain('Steht danach für alle im Team-Chat.');
  expect(host.querySelector<HTMLTextAreaElement>('.own-decision textarea')!.maxLength).toBe(400);
  await write(host, '.own-decision input', ' Im Shop zahlt man mit Coins. ');
  await write(host, '.own-decision textarea', 'Fairer.');
  await press(host.querySelector<HTMLElement>('.own-decision input[type=checkbox]')!);
  api.decideForTeam.mockRejectedValueOnce(new Error("Error invoking remote method 'studio': Error: Nur Owner und Admins können für das Team entscheiden."));
  await press(host.querySelector<HTMLElement>('.own-decision button[type=submit]')!);
  expect(host.querySelector('[role=alert]')!.textContent).toBe('Nur Owner und Admins können für das Team entscheiden.');
  expect(host.querySelector<HTMLInputElement>('.own-decision input')!.value).toBe(' Im Shop zahlt man mit Coins. ');
  await press(host.querySelector<HTMLElement>('.own-decision button[type=submit]')!);
  expect(api.decideForTeam).toHaveBeenLastCalledWith({ ...scope, action: 'keep', what: 'Im Shop zahlt man mit Coins.', why: 'Fairer.', replaces: ['n'] });
  expect(host.querySelector('.own-decision')).toBeNull(); expect(host.querySelector('[role=alert]')).toBeNull();
  expect(host.querySelector('[role=status]')!.textContent).toBe('Festgehalten: Im Shop zahlt man mit Coins.');
  await press(named(host, 'Entscheidung festhalten'));
  api.decideForTeam.mockRejectedValueOnce(new Error('Diese Entscheidung gilt nicht mehr. Sieh dir die aktuellen noch einmal an.'));
  await press(named(host, 'Gilt nicht mehr'));
  // It says so next to the list, not inside the open form.
  expect(host.querySelector('[role=alert]')!.closest('form')).toBeNull();
  await press(named(host, 'Abbrechen')); expect(host.querySelector('[role=alert]')).toBeNull();
  await press(named(host, 'Gilt nicht mehr'));
  expect(api.decideForTeam).toHaveBeenLastCalledWith({ ...scope, action: 'withdraw', id: 'n' });
  await press(named(host, 'Gilt wieder'));
  expect(api.decideForTeam).toHaveBeenLastCalledWith({ ...scope, action: 'restore', id: 'o' });
});

it('says what a decision does while there is none, and shows members nothing then', async () => {
  const host = await show('de', api, <TeamDecisionList scope={scope} canDecide />);
  expect(host.textContent).toContain('Der Manager fragt dann nicht noch einmal, und passende Karten bekommen sie beim Start mit.');
  await clearShown();
  expect((await show('de', api, <TeamDecisionList scope={scope} canDecide={false} />)).textContent).toBe('');
  await clearShown();
  // An app part from before does not know them.
  expect((await show('de', {}, <TeamDecisionList scope={scope} canDecide />)).textContent).toBe('');
});

it('asks the server once for drafts and list together, and again after a decision', async () => {
  known.drafts = [draft('d1')];
  const host = await show('de', api, <><TeamDecisionDrafts scope={scope} /><TeamDecisionList scope={scope} canDecide /></>);
  expect(api.teamDecisions).toHaveBeenCalledExactlyOnceWith(scope);
  known.current = [kept('n', 'Im Shop zahlt man mit Coins.')];
  await press(named(host, 'Merken'));
  expect(api.teamDecisions).toHaveBeenCalledTimes(2);
  expect(host.querySelector('.team-decisions strong')!.textContent).toBe('Im Shop zahlt man mit Coins.');
});

it('does not claim the inbox is empty while the first read is pending or unavailable and offers a retry', async () => {
  let reject!: () => void;
  api.teamDecisions.mockReturnValueOnce(new Promise((_, fail) => { reject = () => fail(Error('offline')); }));
  const host = await show('de', api, <DecisionParts><TeamDecisionList scope={scope} canDecide={false} /></DecisionParts>);
  expect(host.querySelector('.decision-wait')).not.toBeNull();
  expect(host.querySelector('.decision-quiet')).toBeNull();
  await act(async () => reject());
  expect(host.querySelector('[role=alert]')?.textContent).toContain('nicht geladen');
  expect(host.querySelector('.decision-quiet')).toBeNull();
  await press(named(host, 'Erneut laden'));
  expect(host.querySelector('[role=alert]')).toBeNull();
  expect(host.querySelector('.decision-quiet')).not.toBeNull();
});

it('keeps what is on screen when the server does not answer', async () => {
  known.current = [kept('n', 'Im Shop zahlt man mit Coins.')];
  const host = await show('de', api, <TeamDecisionList scope={scope} canDecide={false} />);
  api.teamDecisions.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(api.teamDecisions).toHaveBeenCalledTimes(2);
  expect(host.querySelector('strong')!.textContent).toBe('Im Shop zahlt man mit Coins.');
});

const members = [
  { id: 'mara', displayName: 'Mara', roleRevision: 0, canEditDraft: true, role: 'owner' as const },
  { id: 'lee', displayName: 'Lee', roleRevision: 3, canEditDraft: true, role: 'developer' as const },
  { id: 'ada', displayName: 'Ada', roleRevision: 1, canEditDraft: false, role: 'viewer' as const },
];
const rule = { id: 'r', topic: '', members: ['mara', 'lee'] };
const question = { id: 'q', topic: 'Shop', question: 'Payment?', options: ['Coins', 'Stars'] as [string, string], rule: 'r', decision: null, replaces: null };

it('lets the lead set a shared default and asks for a decision with an explicit topic and two options', async () => {
  known.topics = { rules: [], questions: [], bound: [] };
  const host = await show('de', api, <TeamDecisionList scope={scope} canDecide members={members} />);
  await press(host.querySelector('summary')!);
  await press(named(host, 'Zuständigkeit festlegen'));
  const people = host.querySelectorAll<HTMLInputElement>('input[type=checkbox]');
  expect(people).toHaveLength(2);
  await press(people[0]!); await press(people[1]!);
  known.topics.rules = [rule];
  await press(named(host, 'Zuständigkeit speichern'));
  expect(api.decideForTeam).toHaveBeenLastCalledWith({ ...scope, action: 'topic', change: { kind: 'assign', topic: '', previous: null,
    members: [{ id: 'mara', roleRevision: 0 }, { id: 'lee', roleRevision: 3 }] } });
  await press(named(host, 'Frage vorlegen'));
  for (const [index, value] of ['Shop', 'Payment?', 'Coins', 'Stars'].entries()) {
    const field = host.querySelectorAll<HTMLInputElement>('form input')[index]!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true })); });
  }
  await press(named(host, 'Frage vorlegen'));
  expect(api.decideForTeam).toHaveBeenLastCalledWith({ ...scope, action: 'topic', change: { kind: 'ask', topic: 'Shop',
    rule: 'r', question: 'Payment?', options: ['Coins', 'Stars'], previous: null } });
});

it('shows members the other winner on a race and never offers unassigned or stale decision controls', async () => {
  known.topics = { rules: [rule], questions: [question], bound: [] };
  const lee = { ...scope, memberId: 'lee' };
  const host = await show('de', api, <TeamDecisionList scope={lee} canDecide={false} members={members} />);
  expect(host.textContent).toContain('Mara · Lee');
  expect(host.textContent).toContain('Planübernahmen');
  expect(host.querySelector('summary')).toBeNull();
  expect(named(host, 'Verbindlich entscheiden').disabled).toBe(true);
  await press(host.querySelectorAll<HTMLInputElement>('input[type=radio]')[1]!);
  expect(api.decideForTeam).not.toHaveBeenCalled();
  const winner = kept('n', 'Shop · Payment? — Coins');
  known = { ...known, current: [winner], outcome: winner, topics: { rules: [rule], questions: [{ ...question, decision: 'n' }], bound: ['n'] } };
  await press(named(host, 'Verbindlich entscheiden'));
  expect(api.decideForTeam).toHaveBeenCalledWith({ ...lee, action: 'topic', change: { kind: 'answer', id: 'q', option: 1 } });
  expect(host.querySelector('[role=status]')?.textContent).toContain('Mara · Shop · Payment? — Coins');
  expect(host.querySelector('button')).toBeNull();
  const earlier = known;
  known = { ...known, current: [kept('new', 'Shop · Payment? — Stars')], outcome: undefined };
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.textContent).not.toContain('Coins');
  expect(host.textContent).toContain('Stars');
  known = earlier;
  await clearShown();
  const owner = await show('de', api, <TeamDecisionList scope={scope} canDecide members={members} />);
  expect(owner.textContent).not.toContain('Gilt nicht mehr');
  await press(named(owner, 'Erneut vorlegen'));
  expect(owner.textContent).toContain('Der bisherige Beschluss gilt');
  await clearShown();
  known = { drafts: [], current: [], replaced: [], topics: { rules: [{ ...rule, id: 'new' }], questions: [question], bound: [] } };
  const stale = await show('de', api, <TeamDecisionList scope={lee} canDecide={false} members={members} />);
  expect(stale.querySelector('button')).toBeNull();
  expect(stale.textContent).toContain('Zuständigkeit klären');
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('presents the assigned question in %s', async language => {
  known.topics = { rules: [rule], questions: [question], bound: [] };
  const host = await show(language, api, <TeamDecisionList scope={scope} canDecide members={members} />);
  expect(host.querySelectorAll('input[type=radio]')).toHaveLength(2);
  expect(leftInGerman(host, language, decisionRowText, ['Mara', 'Lee'])).toEqual([]);
});

it('shows a message that decides something as a decision', async () => {
  const host = await show('de', {}, <><TeamDecisionMessage post={{ kind: 'decided', what: 'Mit Coins.', why: 'Fairer.', said: { by: 'Nino', words: 'nimm Coins' }, replaces: [{ id: 'o', what: 'Mit Robux.' }], cards: [{ id: 'c1', title: 'Shop bauen' }] }} />
    <TeamDecisionMessage post={{ kind: 'decided', what: 'Zwei Tore.', why: '', replaces: [], cards: [] }} replaced={{ by: 'Nino', at, now: { id: 'n', what: 'Drei Tore.' } }} />
    <TeamDecisionMessage post={{ kind: 'withdrawn', old: { id: 'x', what: 'Die Musik ist laut.' } }} /></>), [first, second, third] = [...host.querySelectorAll<HTMLElement>('.chat-decision')];
  expect(first!.querySelector('strong')!.textContent).toBe('Mit Coins.');
  for (const text of ['Entschieden', 'Fairer.', 'Nino im Team-Chat: nimm Coins', 'Ersetzt: Mit Robux.', 'Für: Shop bauen']) expect(first!.textContent).toContain(text);
  expect(second!.querySelector('s')!.textContent).toBe('Zwei Tore.'); expect(second!.textContent).toContain('Jetzt: Drei Tore.');
  expect(third!.textContent).toBe('Gilt nicht mehrDie Musik ist laut.'); expect(third!.querySelector('s')).not.toBeNull();
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('speaks %s', async language => {
  known = { drafts: [draft('d', { what: 'X', why: 'Y', words: 'Z', author: 'A', replaces: [{ id: 'old', what: 'W' }], cards: [{ id: 'c', title: 'V' }] }), draft('e', { what: 'Q', words: 'Z' })],
    current: [kept('n', 'shop N', { by: 'B', byId: 'b', said: { by: 'B', words: 'Z' } }), kept('k', 'K')], replaced: [kept('o', 'O', { replaced: { by: 'B', at, now: { id: 'n', what: 'N' } } }), kept('p', 'P', { replaced: { by: 'B', at } })] };
  const host = await show(language, api, <><TeamDecisionDrafts scope={scope} /><TeamDecisionList scope={scope} canDecide />
    <TeamDecisionMessage post={{ kind: 'decided', what: 'M', why: 'Y', replaces: [{ id: 'o', what: 'O' }], cards: [{ id: 'c1', title: 'V' }] }} replaced={{ by: 'B', at }} /><TeamDecisionMessage post={{ kind: 'withdrawn', old: { id: 'x', what: 'X' } }} /></>);
  await press(host.querySelector<HTMLElement>('.team-decisions .secondary-button')!);
  await write(host, '.own-decision input', 'shop');
  expect(leftInGerman(host, language, decisionRowText, ['A', 'B'])).toEqual([]);
  api.decideForTeam.mockRejectedValueOnce(new Error('Diese Entscheidung nennt vielleicht Zugangsdaten oder private Pfade. Das ganze Team könnte sie lesen.'));
  await press(host.querySelector<HTMLElement>('.own-decision button[type=submit]')!);
  expect(host.querySelector('[role=alert]')!.textContent).not.toMatch(/Entscheidung|Zugangsdaten/);
  await press(host.querySelector<HTMLElement>('.own-decision button[type=submit]')!);
  expect(leftInGerman(host, language, decisionRowText, ['A', 'B'])).toEqual([]);
});

// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { CardReleaseStrip, CardWaitsField, CardWaitsLine } from '../../src/renderer/components/CardWaits';
import { jointText } from '../../src/renderer/components/joint-phrases-language';
import { useTeamCardWaits } from '../../src/renderer/team-card-waits';
import { TEAM_RELEASE_AGREEMENT, TEAM_RELEASE_BUSY, TEAM_RELEASE_CHANGED, TEAM_RELEASE_DENIED, TEAM_RELEASE_INVALID, TEAM_RELEASE_OPEN,
  TEAM_RELEASE_UNSUPPORTED } from '../../src/shared/team-card-releases';
import { TEAM_ORDER_CHANGED, TEAM_ORDER_CYCLE, TEAM_ORDER_DENIED, TEAM_ORDER_LOCKED } from '../../src/shared/team-run-order';
import { TEAM_RUN_READY, TEAM_RUN_WAITING, type TeamRunDependency } from '../../src/shared/team-run-gate';

type TeamCard = CollaborativeTeamBoard['cards'][number];
type Options = Parameters<typeof useTeamCardWaits>[0];
const stamp = '2026-03-04T10:00:00.000Z';
const link = (prerequisiteCardId: string, more: Partial<TeamRunDependency> = {}): TeamRunDependency =>
  ({ prerequisiteCardId, source: 'manual', status: 'blocked', detail: TEAM_RUN_WAITING.missing, runId: null, ...more });
const byHand = (cardId: string, more: object = {}) => link(cardId, { hand: { releasedAt: null, ...more } });
const released = (cardId: string, more: object = {}) => link(cardId, { status: 'released', detail: TEAM_RUN_READY.released, waits: TEAM_RUN_WAITING.missing,
  hand: { releasedAt: '2026-03-05T09:30:00.000Z', by: 'ben', ...more } });
const card = (id: string, title: string, dependencies: TeamRunDependency[] = [], more: Partial<TeamCard> = {}): TeamCard => ({ id, title, columnId: 'plan', priority: 'none', runningSince: null,
  revision: 3, assigneeMemberId: null, plannedDueDate: null, completedAt: null, planningArea: null, nextStep: null, memberRun: null,
  ...(dependencies.length ? { runGate: { cardId: id, canStart: dependencies.every(item => item.status !== 'blocked'), dependencies } } : {}), ...more });
const team = (cards: TeamCard[], more: Partial<CollaborativeTeamBoard> = {}): CollaborativeTeamBoard => ({ projectName: 'Beispielprojekt', observedAt: stamp, queueState: 'off',
  projectPauseState: 'active', truncated: false, supportsCardReleases: true, recentMemberRuns: [], cards,
  columns: [{ id: 'plan', name: 'Geplant', startsAgent: false }, { id: 'done', name: 'Erledigt', startsAgent: false }], ...more });
const menu = card('menu', 'Speisekarte', [], { completedAt: stamp, columnId: 'done', revision: 7 });
const pay = card('pay', 'Bezahlung');

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let project = 0;
const changeTeamRunOrder = vi.fn(), releaseTeamCards = vi.fn(), reload = vi.fn(), onOpenCard = vi.fn();
beforeEach(() => {
  project++;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  for (const mock of [changeTeamRunOrder, releaseTeamCards, reload, onOpenCard]) mock.mockReset().mockResolvedValue({});
  vi.stubGlobal('studio', { changeTeamRunOrder, releaseTeamCards });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const nobody: ReadonlySet<string> = new Set();
const people = { ada: 'Ada', ben: 'Ben' };
type View = Partial<Options> & { card?: string; language?: 'de' | 'en' | 'fr' | 'zh-CN' | 'ru' };
function Places({ card: shown = 'order', language = 'de', ...options }: View) {
  const waits = useTeamCardWaits({ workspaceId: 'w', projectId: 'p' + project, memberId: 'ada', board: null, references: nobody, names: people,
    offline: false, canDecide: true, reload, ...options });
  if (!waits) return null;
  const open = waits.snapshot.cards.find(item => item.id === shown)!;
  return <><CardReleaseStrip language={language} {...waits} onOpenCard={onOpenCard} />
    <CardWaitsLine language={language} snapshot={waits.snapshot} card={open} />
    <CardWaitsField language={language} {...waits} card={open} onOpenCard={onOpenCard} /></>;
}
const show = (cards: TeamCard[], { more, ...view }: View & { more?: Partial<CollaborativeTeamBoard> } = {}) => act(async () => root.render(<Places board={team(cards, more)} {...view} />));
const field = () => host.querySelector<HTMLElement>('.card-waits')!, line = () => host.querySelector('.card-waits-line')?.textContent ?? null, strip = () => host.querySelector('[role=status]')!.textContent;
const rows = () => [...field().querySelectorAll('.card-waits-list li')].map(item => item.querySelector('div')!.textContent);
const button = (label: string, within: HTMLElement = field()) => [...within.querySelectorAll('button')].find(item => item.textContent === label || item.getAttribute('aria-label') === label);
const click = (target: HTMLElement | undefined) => act(async () => target!.click());
const search = () => field().querySelector<HTMLInputElement>('input[role=combobox]');
const type = (text: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search(), text);
  search()!.dispatchEvent(new Event('input', { bubbles: true }));
});
const enter = () => act(async () => { search()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });

it('has the field on every team card, also on one that waits for nothing', async () => {
  await show([card('order', 'Bestellung'), pay]);
  expect(field().querySelector('h3')!.textContent).toBe('Wartet auf');
  expect(field().querySelector('p')).toBeNull();
  expect(search()).not.toBeNull();
  expect(line()).toBeNull();
});

it('sets a link in both revisions the person sees and reads the board again', async () => {
  await show([card('order', 'Bestellung', [], { revision: 5 }), pay]);
  await type('beza'); await enter();
  expect(changeTeamRunOrder).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'w', projectId: 'p' + project, expectedMemberId: 'ada', action: 'add', confirmed: true,
    childCardId: 'order', prerequisiteCardId: 'pay', expectedChildRevision: 5, expectedPrerequisiteRevision: 3, mutationId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
  expect(reload).toHaveBeenCalledOnce();
});

it('takes back only a link that was set on the card itself', async () => {
  await show([card('order', 'Bestellung', [link('pay'), link('sign', { source: 'whiteboard' })]), pay, card('sign', 'Türschild')]);
  expect(rows()).toEqual(['BezahlungNoch offen · Geplant', 'TürschildNoch offen · Geplant · im Whiteboard festgelegt']);
  expect(button('Nicht mehr auf „Türschild“ warten')).toBeUndefined();
  await click(button('Nicht mehr auf „Bezahlung“ warten'));
  expect(changeTeamRunOrder.mock.lastCall![0]).toMatchObject({ action: 'remove', childCardId: 'order', prerequisiteCardId: 'pay' });
});

it('releases the next card behind one that was finished by hand, in the revision the person sees', async () => {
  await show([card('order', 'Bestellung', [byHand('menu')]), menu]);
  expect(line()).toBe('Freigabe offen: „Speisekarte“ ist erledigt');
  expect(rows()).toEqual(['SpeisekarteErledigt, Freigabe fehlt noch']);
  await click(button('Freigeben'));
  expect(releaseTeamCards).toHaveBeenCalledExactlyOnceWith({ workspaceId: 'w', projectId: 'p' + project, expectedMemberId: 'ada', cardId: 'menu', expectedRevision: 7, cardIds: ['order'], released: true });
  expect(reload).toHaveBeenCalledOnce();
});

it('names who released a card and when, and takes it back', async () => {
  await show([card('order', 'Bestellung', [released('menu')]), menu]);
  expect(rows()[0]).toMatch(/^SpeisekarteFreigegeben am 05\.03\.2026, \d\d:\d\d von Ben$/u);
  expect(line()).toBe('Frei, Vorgänger erledigt');
  await click(button('Zurücknehmen'));
  expect(releaseTeamCards.mock.lastCall![0]).toMatchObject({ cardId: 'menu', cardIds: ['order'], released: false });
  // Someone who left the team has no name here any more.
  await show([card('order', 'Bestellung', [released('menu', { by: 'gone' })]), menu]);
  expect(rows()[0]).toMatch(/^SpeisekarteFreigegeben am 05\.03\.2026, \d\d:\d\d$/u);
});

it('asks above the board for all waiting cards together', async () => {
  await show([card('order', 'Bestellung', [byHand('menu')]), card('pay', 'Bezahlung', [byHand('menu'), link('sign')]), menu, card('sign', 'Türschild')]);
  expect(strip()).toContain('„Speisekarte“ ist erledigt. Darauf warten „Bestellung“ und „Bezahlung“.');
  await click(button('Alle 2 freigeben', host));
  expect(releaseTeamCards.mock.lastCall![0]).toMatchObject({ cardId: 'menu', expectedRevision: 7, cardIds: ['order', 'pay'], released: true });
});

it('shows somebody who cannot change it only what there is to read', async () => {
  const cards = [card('order', 'Bestellung', [link('pay')]), menu, pay];
  await show(cards, { canDecide: false, card: 'menu' });
  expect(field()).toBeNull();
  await show(cards, { canDecide: false, card: 'pay' });
  expect(field().textContent).toContain('Bestellung');
});

it('lets everybody see what a card waits for, but only those who accept plans decide', async () => {
  const cards = [card('order', 'Bestellung', [byHand('menu'), link('pay')]), menu, pay];
  await show(cards, { canDecide: false });
  expect(rows()).toEqual(['SpeisekarteErledigt, Freigabe fehlt noch', 'BezahlungNoch offen · Geplant']);
  expect(line()).toBe('Wartet auf „Bezahlung“ +1');
  expect(search()).toBeNull();
  expect(field().querySelectorAll('.card-waits-list li > button')).toHaveLength(0);
  expect(field().textContent).toContain('Owner und Admins mit Planfreigabe legen fest, worauf eine Karte wartet.');
  expect(field().textContent).not.toContain('Freigeben allein startet nichts.');
  expect(strip()).toBe('');
});

it('tells everybody on the open board as soon as a card waits for nothing any more', async () => {
  await show([card('order', 'Bestellung', [byHand('menu')]), menu], { canDecide: false });
  await show([card('order', 'Bestellung', [released('menu')]), menu], { canDecide: false });
  expect(strip()).toBe('„Bestellung“ ist jetzt frei.');
  // A run of a member says more than that.
  await show([card('order', 'Bestellung', [released('menu')], { memberRun: { runId: 'r', actorId: 'ben', actorName: 'Ben', state: 'running', updatedAt: stamp, stopRequestedAt: null } }), menu], { canDecide: false });
  expect(strip()).toBe('');
  expect(line()).toBeNull();
  // So does a run of the device with the project.
  await show([card('order', 'Bestellung', [released('menu')], { runningSince: stamp }), menu], { canDecide: false });
  expect(line()).toBeNull();
});

it('keeps the answer of one account out of the view of the next', async () => {
  const cards = [card('order', 'Bestellung', [byHand('menu')]), menu];
  await show(cards);
  await click(button('Später', host));
  expect(strip()).toBe('');
  await show(cards, { memberId: 'ben' });
  expect(strip()).toContain('„Speisekarte“ ist erledigt.');
  // Nobody can decide anything before the account is known.
  await show(cards, { memberId: null });
  expect([strip(), search()]).toEqual(['', null]);
});

it('keeps silent on the front once a run of the card ended', async () => {
  await show([card('order', 'Bestellung', [released('menu')]), menu],
    { more: { recentMemberRuns: [{ runId: 'r', cardId: 'order', actorId: 'ben', actorName: 'Ben', state: 'succeeded', updatedAt: stamp, exitCode: 0 }] } });
  expect(line()).toBeNull();
});

it('says what else is missing and where a run stands behind a card', async () => {
  await show([card('order', 'Bestellung', [link('menu', { detail: TEAM_RUN_WAITING.proof }), link('pay', { detail: TEAM_RUN_WAITING.question }),
    link('sign', { status: 'member', detail: TEAM_RUN_READY.member, runId: '12345678-0000-4000-8000-000000000000' }), byHand('late')]), menu, pay, card('sign', 'Türschild'), card('late', 'Öffnungszeiten', [], { completedAt: stamp })]);
  expect(rows()).toEqual(['SpeisekarteNoch offen · Erledigt' + TEAM_RUN_WAITING.proof, 'BezahlungNoch offen · Geplant' + TEAM_RUN_WAITING.question,
    'TürschildErgebnis belegt · Lauf #12345678' + TEAM_RUN_READY.member, 'ÖffnungszeitenErledigt, Freigabe fehlt noch']);
  // A failed run is worth knowing before anyone answers for the card.
  await show([card('order', 'Bestellung', [link('menu', { detail: TEAM_RUN_WAITING.failed, hand: { releasedAt: null, again: true } })]), menu]);
  expect(rows()).toEqual(['SpeisekarteErledigt, seit der Freigabe geändert' + TEAM_RUN_WAITING.failed]);
});

it('opens a withdrawn prerequisite without offering a manual release', async () => {
  const edge = link('menu', { detail: TEAM_RUN_WAITING.supplement, withdrawn: true });
  const cards = [card('order', 'Bestellung', [edge]), menu];
  const reason = 'Die frühere Freigabe gilt nicht mehr. Lass eine andere Person die QA „Funktion“ auf der Vorgängerkarte neu bestätigen. Danach wählt der Owner auf der Folgekarte „Aktuellen Stand prüfen“.';
  for (const language of ['en', 'fr', 'zh-CN', 'ru', 'de'] as const) {
    await show(cards, { language });
    const text = jointText.message(language, reason);
    if (language !== 'de') expect(text).not.toBe(reason);
    expect(rows()[0]).toContain(text);
    expect(text).not.toMatch(/Starte die Vorgängerkarte|Run the prerequisite card again|Relancez la carte/i);
    if (language === 'fr') expect(text).toContain('Demandez à une autre personne');
    expect(field().querySelector('[data-state=confirm]')).toBeNull();
    expect(strip()).toBe('');
  }
  expect(button('Freigeben')).toBeUndefined();
  await click(button('Speisekarte'));
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('menu');
  expect(releaseTeamCards).not.toHaveBeenCalled();
});

it('points to an overlapping prerequisite without offering a manual release', async () => {
  const overlap = link('menu', { detail: TEAM_RUN_WAITING.supplement, overlap: true });
  const cards = [card('order', 'Bestellung', [overlap]), menu];
  const reason = 'Prüfe die Vorgängerkarte erneut, weil eine spätere Übernahme dieselben Dateien betrifft.';
  for (const language of ['de', 'en', 'fr', 'zh-CN', 'ru'] as const) {
    await show(cards, { language });
    const text = jointText.message(language, reason);
    if (language !== 'de') expect(text).not.toBe(reason);
    expect(rows()[0]).toContain(text);
    expect(field().querySelector('[data-state=confirm]')).toBeNull();
    expect(strip()).toBe('');
  }
  await show(cards);
  expect(button('Freigeben')).toBeUndefined();
  await click(button('Speisekarte'));
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('menu');
  expect(releaseTeamCards).not.toHaveBeenCalled();
  await show([card('order', 'Bestellung', [link('menu', { detail: TEAM_RUN_WAITING.supplement }),
    link('pay', { detail: TEAM_RUN_WAITING.question, overlap: true })]), menu, pay]);
  expect(rows()[0]).toContain(TEAM_RUN_WAITING.supplement);
  expect(rows()[1]).toContain(TEAM_RUN_WAITING.question);
});

it('names a card that is not on the loaded board as well as it can', async () => {
  const waits = [link('a1b2c3d4'), link('ffff0000', { detail: TEAM_RUN_WAITING.archived })];
  await show([card('order', 'Bestellung', waits)]);
  expect(rows()).toEqual(['#a1b2c3Noch offen · Im Papierkorb', '#ffff00Noch offen · Im Archiv']);
  expect(field().textContent).not.toContain('Zur Auswahl stehen');
  await show([card('order', 'Bestellung', waits), pay], { more: { truncated: true } });
  expect(rows()).toEqual(['#a1b2c3Noch offen · Nicht unter den geladenen Karten', '#ffff00Noch offen · Im Archiv']);
  expect(field().textContent).toContain('Zur Auswahl stehen die geladenen Karten des Boards.');
  await show([card('order', 'Bestellung', waits), pay], { more: { truncated: true }, canDecide: false });
  expect(field().textContent).not.toContain('Zur Auswahl stehen');
});

it('does not ask to release a card whose revision is unknown here', async () => {
  await show([card('order', 'Bestellung', [byHand('menu')])], { more: { truncated: true } });
  expect(rows()).toEqual(['#menuErledigt, Freigabe fehlt noch']);
  expect(button('Freigeben')).toBeUndefined();
  expect(strip()).toBe('');
  await show([card('order', 'Bestellung', [released('menu')])], { more: { truncated: true } });
  expect(rows()[0]).toContain('Freigegeben am');
  expect(button('Zurücknehmen')).toBeUndefined();
});

it('says that an older team server cannot release yet, and asks nobody to do it', async () => {
  await show([card('order', 'Bestellung', [link('menu'), link('pay')]), menu, pay], { more: { supportsCardReleases: undefined } });
  expect(rows()).toEqual(['SpeisekarteNoch offen · ErledigtDieser Teamserver kann von Hand erledigte Karten noch nicht freigeben. Bitte den Teamserver aktualisieren.', 'BezahlungNoch offen · Geplant']);
  expect(button('Freigeben')).toBeUndefined();
  expect(field().textContent).not.toContain('Freigeben allein startet nichts.');
});

it('names the real reason where a release would not help', async () => {
  const state = 'SpeisekarteNoch offen · Erledigt', older = { more: { supportsCardReleases: undefined } };
  const waits = (more: Partial<TeamRunDependency>) => [card('order', 'Bestellung', [link('menu', more)]), menu];
  // Neither an update of the server nor a person answers an open question.
  await show(waits({ detail: TEAM_RUN_WAITING.question }), older);
  expect(rows()).toEqual([state + TEAM_RUN_WAITING.question]);
  // A finished card that still blocks says what is missing. The state alone would look like a mistake.
  for (const source of ['plan', 'manual'] as const) {
    await show(waits({ source }));
    expect(rows()[0]).toContain(TEAM_RUN_WAITING.missing);
  }
  // A reference delivers nothing, so nobody has to update anything for it.
  await show(waits({}), { ...older, references: new Set(['menu']) });
  expect(rows()).toEqual(['SpeisekarteReferenz, wird nicht erledigt']);
  await show(waits({ status: 'workflow', detail: TEAM_RUN_READY.workflow }));
  expect(rows()).toEqual(['SpeisekarteErgebnis belegt']);
});

it.each([
  ['a paused project', { more: { projectPauseState: 'paused' as const } }, {}],
  ['a running queue', { more: { queueState: 'running' as const } }, {}],
  ['a run of the project device', {}, { runningSince: stamp }],
  ['a run of a member', {}, { memberRun: { runId: 'r', actorId: 'ben', actorName: 'Ben', state: 'running' as const, updatedAt: stamp, stopRequestedAt: null } }],
])('keeps the links as they are during %s and says when they can change', async (_, view, more) => {
  await show([card('order', 'Bestellung', [link('pay')], more), pay], view);
  expect(search()).toBeNull();
  expect(button('Nicht mehr auf „Bezahlung“ warten')).toBeUndefined();
  expect(field().textContent).toContain('Änderbar, sobald kein Agent an der Karte arbeitet und das Projekt aktiv ist.');
});

it('shows the last known state without a connection and changes nothing', async () => {
  await show([card('order', 'Bestellung', [byHand('menu')]), menu], { offline: true });
  expect(rows()).toEqual(['SpeisekarteErledigt, Freigabe fehlt noch']);
  expect(search()).toBeNull();
  expect(button('Freigeben')).toBeUndefined();
  expect(field().textContent).toContain('Letzter bekannter Stand. Ohne Verbindung lässt sich nichts ändern.');
  expect(strip()).toBe('');
});

it('says in every language why the team refused, and reads the board again', async () => {
  const cards = [card('order', 'Bestellung', [byHand('menu')]), menu, pay];
  const problem = () => field().querySelector('[role=alert]')!.textContent!;
  const texts = new Set<string>();
  const refusals = [TEAM_RELEASE_INVALID, TEAM_RELEASE_DENIED, TEAM_RELEASE_CHANGED, TEAM_RELEASE_OPEN, TEAM_RELEASE_BUSY, TEAM_RELEASE_AGREEMENT, TEAM_RELEASE_UNSUPPORTED];
  for (const language of ['de', 'en', 'fr', 'zh-CN', 'ru'] as const) for (const refusal of refusals) {
    await show(cards, { language });
    releaseTeamCards.mockRejectedValueOnce(new Error("Error invoking remote method 'releaseTeamCards': Error: " + refusal));
    await click(field().querySelector<HTMLElement>('.card-waits-list li > .secondary-button')!);
    if (language !== 'en') expect(problem(), language).not.toBe(refusal);
    expect(problem()).not.toMatch(/undefined|Error/u);
    texts.add(problem());
  }
  expect(texts.size).toBe(5 * refusals.length);
  expect(reload).toHaveBeenCalledTimes(5 * refusals.length);
});

it('says in every language why a link was not saved', async () => {
  const texts = new Set<string>();
  const refusals = [TEAM_ORDER_DENIED, TEAM_ORDER_CHANGED, TEAM_ORDER_LOCKED, TEAM_ORDER_CYCLE];
  for (const language of ['de', 'en', 'fr', 'zh-CN', 'ru'] as const) for (const refusal of refusals) {
    await show([card('order', 'Bestellung'), pay], { language });
    changeTeamRunOrder.mockRejectedValueOnce(new Error("Error invoking remote method 'changeTeamRunOrder': Error: " + refusal));
    await type('beza'); await enter();
    const problem = field().querySelector('[role=alert]')!.textContent!;
    if (language !== 'en') expect(problem, language).not.toBe(refusal);
    texts.add(problem);
  }
  expect(texts.size).toBe(5 * refusals.length);
});

it('speaks every language about the state of a team card', async () => {
  const waits = [...Object.values(TEAM_RUN_WAITING)].slice(0, 8).map((detail, index) => link('x' + index, { detail }));
  const rest = [...Object.values(TEAM_RUN_WAITING)].slice(8).map((detail, index) => link('y' + index, { detail }));
  const extra = (list: TeamRunDependency[]) => list.map(item => card(item.prerequisiteCardId, 'T', [], { completedAt: stamp }));
  for (const list of [waits, rest, [released('x1'), link('x2', { status: 'approved', detail: TEAM_RUN_READY.approved }), link('x3', { status: 'member', detail: TEAM_RUN_READY.member, runId: 'abcdefgh' })]])
    for (const language of ['en', 'fr', 'zh-CN', 'ru'] as const) for (const view of [{}, { canDecide: false }, { offline: true }, { more: { projectPauseState: 'paused' as const } }, { more: { truncated: true } }]) {
      await show([card('order', 'T', list), ...extra(list)], { language, ...view });
      expect(field().textContent, language).not.toMatch(/Vorgänger|Karte|Lauf|Freigegeben|Owner und|Letzter|Änderbar|Auswahl|Absprache|Datei/u);
    }
});

it('explains a release in every language wherever the team shows its order', () => {
  for (const language of ['en', 'fr', 'zh-CN', 'ru'] as const) for (const text of Object.values(TEAM_RUN_READY)) expect(jointText.message(language, text), language).not.toBe(text);
});

it('stays readable when reading the board again fails', async () => {
  reload.mockRejectedValue(new Error('Coordinator is unavailable.'));
  await show([card('order', 'Bestellung', [byHand('menu')]), menu]);
  await click(button('Freigeben'));
  expect(field().querySelector('[role=alert]')).toBeNull();
  expect(button('Freigeben')!.disabled).toBe(false);
});

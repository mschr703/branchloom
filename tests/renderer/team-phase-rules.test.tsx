// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { TeamPhaseNotice, TeamPhaseRulesSettings } from '../../src/renderer/components/TeamPhaseRules';
import { teamApproval } from '../../src/renderer/team-phase-view';
import { TEAM_RULE_REFUSED, type TeamPhaseRules } from '../../src/shared/team-phase-rules';

type Lane = CollaborativeTeamBoard['columns'][number];
type Item = CollaborativeTeamBoard['cards'][number];
const plain: TeamPhaseRules = { start: 'none', access: 'profile', next: 'project', nextColumnId: null };
const lane = (id: string, name: string, more: Partial<Lane> = {}, rules: Partial<TeamPhaseRules> = {}): Lane => ({ id, name, startsAgent: false, revision: 3, tint: 'default', ...more, rules: { ...plain, ...rules } });
const item = (id: string, columnId: string, title: string, more: Partial<Item> = {}) => ({ id, columnId, title, revision: 4, memberRun: null, runningSince: null, completedAt: null, ...more }) as Item;
const codex = { kind: 'codex', model: 'gpt-5.5', effort: null } as const;
const lanes = (rules: Partial<TeamPhaseRules> = {}, more: Partial<Lane> = { agent: codex }) => [lane('todo', 'To Do'), lane('plan', 'Planung', more, rules), lane('build', 'Umsetzung'), lane('done', 'Done')];
const cards = [item('c1', 'todo', 'Startseite'), item('c2', 'plan', 'Suche')];

let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
const save = vi.fn(), reload = vi.fn(), approve = vi.fn(), start = vi.fn();
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  save.mockReset().mockImplementation(async ({ rules, columnId }) => ({ columnId, revision: 4, rules }));
  reload.mockReset().mockResolvedValue(undefined);
  approve.mockReset(); start.mockReset();
  vi.stubGlobal('studio', { setTeamPhaseRules: save, codexModels: async () => [{ id: 'gpt-5.5', efforts: ['high'] }] });
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const scope = { workspaceId: 'w', projectId: 'p', expectedMemberId: 'm' };
const show = (columns = lanes(), { canEdit = true, shared = false, id = 'plan' } = {}) => act(async () => root.render(
  <TeamPhaseRulesSettings language="de" scope={scope} columns={columns} cards={cards} column={columns.find(entry => entry.id === id)!} teamAgents={shared} canEdit={canEdit} reload={reload} />));
const select = (label: string) => host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
const option = (label: string, value: string) => [...select(label).options].find(entry => entry.value === value);
const pick = (label: string, value: string) => act(async () => { const target = select(label); target.value = value; target.dispatchEvent(new Event('change', { bubbles: true })); });
const button = (text: string) => [...host.querySelectorAll('button')].find(entry => entry.textContent!.includes(text));
const steps = () => [...host.querySelectorAll('.phase-rules-steps dd')].map(entry => entry.textContent);

it('saves one rule against the version on screen and loads the board again', async () => {
  await show();
  await pick('Wie es danach weitergeht', 'approval');
  expect(save).toHaveBeenCalledExactlyOnceWith({ ...scope, columnId: 'plan', expectedRevision: 3, rules: { ...plain, next: 'approval', nextColumnId: 'build' } });
  expect(reload).toHaveBeenCalledOnce();
});

it('saves the first rule of a column that nobody has changed yet', async () => {
  await show(lanes({}, { agent: codex, revision: 0 }));
  await pick('Wie es danach weitergeht', 'stay');
  expect(save).toHaveBeenCalledExactlyOnceWith({ ...scope, columnId: 'plan', expectedRevision: 0, rules: { ...plain, next: 'stay' } });
});

it('sends only the rule and never what the board says about it', async () => {
  await show(lanes({ next: 'move', nextColumnId: 'build', by: 'Mira', resting: true }));
  expect(host.textContent).toContain('Festgelegt von Mira.');
  expect(host.textContent).toContain('ruht');
  await act(async () => button('Regel weiter gelten lassen')!.click());
  expect(save).toHaveBeenCalledWith({ ...scope, columnId: 'plan', expectedRevision: 3, rules: { ...plain, next: 'move', nextColumnId: 'build' } });
});

it('leaves what concerns the device of the owner to the owner', async () => {
  await show(lanes({ access: 'read-only' }));
  expect(option('Wenn eine Karte hier ankommt', 'auto')!.disabled).toBe(true);
  expect(option('Rechte des Agenten', 'profile')!.disabled).toBe(true);
  expect(host.textContent).toContain('Sofort starten und mehr Rechte schaltet nur der Owner');
  // What already applies can still be read and taken back.
  await show(lanes({ start: 'auto' }, { agent: codex, startsAgent: true }));
  expect(option('Wenn eine Karte hier ankommt', 'auto')!.disabled).toBe(false);
  expect(option('Wenn eine Karte hier ankommt', 'none')!.disabled).toBe(false);
  await show(lanes({}, {}));
  expect(option('Wenn eine Karte hier ankommt', 'ask')!.disabled).toBe(true);
  expect(host.textContent).toContain('Der Owner wählt ihn in seiner App.');
});

it('offers only later columns, and by itself only one where nothing starts and nothing ends', async () => {
  const columns = [lane('todo', 'To Do'), lane('plan', 'Planung', {}, { next: 'move', nextColumnId: 'review' }), lane('run', 'Umsetzung', { startsAgent: true }), lane('review', 'Prüfung'), lane('done', 'Done')];
  await show(columns);
  expect([...select('Nächste Spalte').options].map(entry => entry.value)).toEqual(['review']);
  await show(columns.map(entry => entry.id === 'plan' ? { ...entry, rules: { ...plain, next: 'approval' as const, nextColumnId: 'review' } } : entry));
  expect([...select('Nächste Spalte').options].map(entry => entry.value)).toEqual(['run', 'review', 'done']);
});

it('tells what happens to a card on arrival, after a run and when it leaves', async () => {
  await show(lanes({ start: 'ask', access: 'read-only', next: 'approval', nextColumnId: 'build' }));
  expect(steps()[0]).toContain('Codex startet erst, wenn jemand den Start freigibt');
  expect(steps()[0]).toContain('gpt-5.5');
  expect(steps()[1]).toContain('wartet auf eine Freigabe');
  expect(steps()[2]).toContain('„Umsetzung“');
  await pick('Beispielkarte', 'c2');
  expect(steps()[0]).toContain('liegt schon hier');
  await show(lanes({ follows: 'build' }));
  expect(steps()[1]).toContain('nach „Umsetzung“');
  // A rule that rests moves nothing, so the preview does not promise it.
  await show(lanes({ next: 'move', nextColumnId: 'build', resting: true }));
  expect(steps()[1]).toContain('bleibt hier');
});

it('shows the rules without any field to somebody who may not change them', async () => {
  await show(lanes({ start: 'ask', next: 'approval', nextColumnId: 'build', by: 'Mira' }), { canEdit: false });
  expect([...host.querySelectorAll('select')].map(entry => entry.getAttribute('aria-label'))).toEqual(['Beispielkarte']);
  expect(host.textContent).toContain('Start anbieten, jemand gibt ihn frei');
  expect(host.textContent).toContain('Nur mit Freigabe weiter');
  expect(host.textContent).toContain('Ändern können das nur der Owner und Admins.');
});

it('lets the team name the agent where no device runs the project, and never an immediate start', async () => {
  await show(lanes({}, {}), { shared: true });
  expect(option('Wenn eine Karte hier ankommt', 'auto')).toBeUndefined();
  await pick('Agent dieser Spalte', 'claude');
  expect(save).toHaveBeenLastCalledWith({ ...scope, columnId: 'plan', expectedRevision: 3, rules: plain, agent: { kind: 'claude', model: null, effort: null } });
  await show(lanes({ start: 'ask' }, { agent: codex, revision: 5 }), { shared: true });
  await pick('Agent dieser Spalte', '');
  expect(save).toHaveBeenLastCalledWith({ ...scope, columnId: 'plan', expectedRevision: 5, rules: plain, agent: null });
});

it('keeps a second choice made while the first is being saved and builds on its result', async () => {
  let finish = () => {};
  save.mockImplementationOnce(({ rules, columnId }) => new Promise(done => { finish = () => done({ columnId, revision: 4, rules }); }));
  await show(lanes({}, {}), { shared: true });
  await pick('Agent dieser Spalte', 'claude');
  await pick('Wenn eine Karte hier ankommt', 'ask');
  expect(save).toHaveBeenCalledOnce();
  await act(async () => finish());
  expect(save).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenLastCalledWith({ ...scope, columnId: 'plan', expectedRevision: 4, rules: { ...plain, start: 'ask' } });
});

it('sends a typed model once its field is left and holds a level that nobody has confirmed', async () => {
  await show(lanes({}, { agent: codex }), { shared: true });
  const model = host.querySelector('input')!;
  const type = (text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(model, text); model.dispatchEvent(new Event('input', { bubbles: true })); });
  await type('gpt-5.6');
  expect(save).not.toHaveBeenCalled();
  await act(async () => { model.focus(); model.blur(); });
  expect(save).toHaveBeenCalledExactlyOnceWith({ ...scope, columnId: 'plan', expectedRevision: 3, rules: plain, agent: { kind: 'codex', model: 'gpt-5.6', effort: null } });
});

it('says in the language of the reader why the server refused a rule', async () => {
  save.mockRejectedValueOnce(Error(TEAM_RULE_REFUSED.unsafe));
  await show();
  await pick('Wie es danach weitergeht', 'move');
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('letzte Spalte');
  expect(reload).toHaveBeenCalledOnce();
});

const notice = (columns: Lane[], card: Item, more: { approve?: (to: string) => void; start?: () => void; reference?: boolean } = { approve, start }) => act(async () => root.render(
  <TeamPhaseNotice language="de" columns={columns} card={card} {...more} />));

it('shows on the card what waits and offers only what this person may do', async () => {
  const waiting = item('c2', 'plan', 'Suche', { phase: { wait: 'start', since: '2026-12-23T10:00:00.000Z', runId: null } });
  await notice(lanes({ start: 'ask' }), waiting);
  expect(host.textContent).toContain('wartet auf einen Start');
  await act(async () => button('Start vorbereiten')!.click());
  expect(start).toHaveBeenCalledOnce();
  await notice(lanes({ start: 'ask' }), waiting, {});
  expect(host.querySelector('button')).toBeNull();

  const ended = item('c2', 'plan', 'Suche', { phase: { wait: 'leave', since: '2026-12-23T10:00:00.000Z', runId: 'r1' } });
  const rules = lanes({ next: 'approval', nextColumnId: 'build', access: 'read-only' });
  await notice(rules, ended);
  expect(host.textContent).toContain('Der Lauf ist beendet.');
  expect(host.textContent).toContain('Diese Spalte erlaubt nur Lesen.');
  await act(async () => button('Freigeben und nach „Umsetzung“ verschieben')!.click());
  expect(approve).toHaveBeenCalledExactlyOnceWith('build');
  await notice(rules, ended, {});
  expect(host.querySelector('button')).toBeNull();
  // Nobody approves what is still being worked on, or a step that the device of the owner would refuse.
  await notice(rules, item('c2', 'plan', 'Suche', { runningSince: '2026-12-23T10:00:00.000Z' }));
  expect(host.querySelector('button')).toBeNull();
  const refused = { agent: { ...codex, hostReady: false } } as Partial<Item>;
  await notice(rules.map(entry => entry.id === 'build' ? { ...entry, startsAgent: true } : entry), { ...ended, ...refused });
  expect(host.querySelector('button')).toBeNull();
  await notice(lanes(), item('c2', 'plan', 'Suche'));
  expect(host.textContent).toBe('');
});

it('asks for an approval only on the way to the right and names the run that was seen', () => {
  const columns = lanes({ next: 'approval', nextColumnId: 'build' }), card = item('c2', 'plan', 'Suche', { phase: { runId: 'r1' } });
  expect(teamApproval(columns, card, 'done')).toEqual({ runId: 'r1' });
  expect(teamApproval(columns, item('c2', 'plan', 'Suche'), 'build')).toEqual({ runId: null });
  expect(teamApproval(columns, card, 'todo')).toBeUndefined();
  expect(teamApproval(lanes(), card, 'build')).toBeUndefined();
});

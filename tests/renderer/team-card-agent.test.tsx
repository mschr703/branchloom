// @vitest-environment jsdom
import { act } from 'react';
import { chooseEffort, effortSlider } from './effort-slider';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TeamCardAgentControl } from '../../src/renderer/components/TeamCardAgentControl';
import { TeamCardColumnControl } from '../../src/renderer/components/TeamCardColumnControl';
import { useTeamBoardMoves } from '../../src/renderer/components/TeamBoardMoves';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { memberStart, teamAgentOf } from '../../src/renderer/team-card-agent-view';
import type { AgentPreset } from '../../src/shared/types';

const columns = [{ id: 'plan', name: 'Planung' }, { id: 'build', name: 'Umsetzung', agent: { kind: 'codex' as const, model: null, effort: 'high' as const } }];
const fixed = { kind: 'claude' as const, model: 'opus', effort: 'low' as const, by: 'm2', at: '2028-01-01T00:00:00.000Z', hostReady: true };
const card = (more: object = {}) => ({ id: 'c1', columnId: 'build', revision: 4, memberRun: null, runningSince: null, ...more });
const members = [{ id: 'm1', displayName: 'Anna' }, { id: 'm2', displayName: 'Mia' }];
const studio: Record<string, ReturnType<typeof vi.fn>> = {};
let host: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  studio.setTeamCardAgent = vi.fn().mockResolvedValue({ revision: 5 });
  studio.codexModels = vi.fn().mockResolvedValue([{ id: 'gpt-example', efforts: ['low', 'high'] }]);
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); Reflect.deleteProperty(window, 'studio'); vi.unstubAllGlobals(); });

const show = (value: object, canManageTask = true) => act(async () => root.render(<TeamCardAgentControl language="de" workspaceId="w1" projectId="p1" expectedMemberId="m1"
  card={value as never} columns={columns as never} members={members as never} canManageTask={canManageTask} onReload={async () => {}} />));
const radio = (label: string) => [...host.querySelectorAll('label')].find(item => item.textContent === label)!.querySelector('input')!;
const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent === label);
const change = (label: string, value: string) => act(async () => {
  const target = [...host.querySelectorAll('label')].find(item => item.firstChild?.textContent === label)!.querySelector<HTMLInputElement | HTMLSelectElement>('input, select')!;
  if (target instanceof HTMLInputElement && target.type === 'range') return chooseEffort(target, value);
  Object.getOwnPropertyDescriptor(target instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(target, value);
  target.dispatchEvent(new Event(target instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
});
const sent = () => studio.setTeamCardAgent!.mock.calls.map(([input]) => input);

it('shows what the card uses now and where that comes from', async () => {
  await show(card(), false);
  expect(host.textContent).toContain('Folgt Umsetzung · Codex · High');
  expect(host.querySelector('input, select')).toBeNull();
  await show(card({ columnId: 'plan' }), false);
  expect(host.textContent).toContain('Diese Spalte gibt keinen Agenten vor');
  await show(card({ agent: fixed }), false);
  expect(host.textContent).toContain('Fest an dieser Karte · Claude Code · opus · Low');
  expect(host.textContent).toContain('Festgelegt von Mia.');
  expect(host.textContent).toContain('Ersetzt Codex · High aus „Umsetzung“.');
});

it('keeps the executing device apart from the assignee', async () => {
  await show(card({ assigneeMemberId: 'm1' }), false);
  expect(host.textContent).toContain('Ausführendes GerätGerade keines');
  await show(card({ assigneeMemberId: 'm1', memberRun: { actorId: 'm2', actorName: 'Mia', agent: { kind: 'gemini', model: null, effort: null } } }), false);
  expect(host.textContent).toContain('Ausführendes GerätGerät von Mia · Gemini CLI');
  await show(card({ runningSince: '2028-01-01T00:00:00.000Z' }), false);
  expect(host.textContent).toContain('Ausführendes GerätGerät des Team-Owners');
});

it('fixes a program with model and level for the whole team only after saving', async () => {
  await show(card());
  await act(async () => radio('Agent festlegen').click());
  expect(button('Speichern')!.disabled).toBe(true);
  await change('Agent', 'claude');
  await change('Modell', ' opus ');
  await change('Denkstufe', 'max');
  expect(sent()).toEqual([]);
  await act(async () => button('Speichern')!.click());
  expect(sent()).toEqual([{ workspaceId: 'w1', projectId: 'p1', cardId: 'c1', expectedMemberId: 'm1', expectedRevision: 4,
    mutationId: expect.any(String), agent: { kind: 'claude', model: 'opus', effort: 'max' } }]);
});

it('goes back to the column and says that nothing starts on the host for an agent it has not released', async () => {
  await show(card({ agent: { ...fixed, hostReady: false } }));
  expect(host.textContent).toContain('Gerät des Team-Owners noch nicht freigegeben');
  await act(async () => radio('Nach Spalte').click());
  await act(async () => button('Speichern')!.click());
  expect(sent()).toMatchObject([{ agent: null, expectedRevision: 4 }]);
});

it('keeps an own choice when somebody else changed the card', async () => {
  studio.setTeamCardAgent!.mockRejectedValue(new Error('Card changed. Reload before applying this team action.'));
  await show(card({ agent: fixed }));
  await change('Denkstufe', 'high');
  await act(async () => button('Speichern')!.click());
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('inzwischen geändert');
  await show(card({ agent: { ...fixed, model: 'sonnet' }, revision: 5 }));
  expect(host.textContent).toContain('Fest an dieser Karte · Claude Code · sonnet · Low');
  expect(effortSlider(host).getAttribute('aria-valuetext')).toBe('High');
});

const profile = (id: string, kind: AgentPreset['kind'], more: Partial<AgentPreset> = {}): AgentPreset => ({ id, name: id, kind, command: kind, args: [], model: null, enabled: true, ...more });
const shared = (more: object = {}, columnId?: string) => teamAgentOf({ columns } as never, card(more) as never, columnId);

it('suggests the own profile that fits and never puts another program in its place', () => {
  const agents = [profile('codex-a', 'codex'), profile('claude-a', 'claude')];
  // The column only recommends, so the own habit stays.
  expect(memberStart(agents, 'claude-a', null, shared())).toMatchObject({ profile: { id: 'claude-a' }, missing: null, differs: false, model: '', effort: '' });
  expect(memberStart(agents, null, null, shared())).toMatchObject({ profile: { id: 'codex-a' }, effort: 'high' });
  // A fixed agent comes first. Model and level come with it.
  expect(memberStart(agents, 'codex-a', null, shared({ agent: fixed }))).toMatchObject({ profile: { id: 'claude-a' }, model: 'opus', effort: 'low', differs: false });
  expect(memberStart([agents[0]!], 'codex-a', null, shared({ agent: fixed }))).toMatchObject({ profile: undefined, missing: 'claude', several: null });
  expect(memberStart([...agents, profile('claude-b', 'claude')], 'codex-a', null, shared({ agent: fixed }))).toMatchObject({ profile: undefined, missing: null, several: 'claude' });
  // Another program is possible, but only as a deliberate choice for this card.
  expect(memberStart(agents, 'claude-a', 'codex-a', shared({ agent: fixed }))).toMatchObject({ profile: { id: 'codex-a' }, differs: true, model: '', effort: '' });
  expect(memberStart(agents, null, null, null)).toMatchObject({ profile: undefined, missing: null });
});

it('says before a move which agent the fixed one replaces and blocks a start the owner has not released', async () => {
  const lanes = [...columns, { id: 'auto', name: 'Automatik', startsAgent: true, agent: { kind: 'codex' as const, model: null, effort: null } }];
  const render = (hostReady: boolean) => act(async () => root.render(<UiLanguageContext.Provider value="de"><TeamCardColumnControl expectedMemberId="m1" workspaceId="w1" projectId="p1"
    card={card({ columnId: 'plan', agent: { ...fixed, hostReady } }) as never} columns={lanes as never} canStartAgent onReload={async () => {}} /></UiLanguageContext.Provider>));
  await render(true);
  await change('Spalte', 'build');
  expect(host.textContent).toContain('Claude Code · opus · Low ist fest gewählt und ersetzt Codex · High aus „Umsetzung“.');
  expect(button('Verschieben')!.disabled).toBe(false);
  await render(false);
  await change('Spalte', 'auto');
  expect(host.textContent).toContain('Claude Code · opus · Low ist auf dem Gerät des Team-Owners noch nicht freigegeben.');
  expect(button('Verschieben')!.disabled).toBe(true);
});

it('says after a move that the fixed agent went along', async () => {
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.open = false; };
  studio.moveTeamCard = vi.fn().mockResolvedValue({ agentLaunch: null });
  const board = { columns, cards: [card({ columnId: 'plan', title: 'Karte', agent: fixed })], queueState: 'off' } as never;
  let moves!: ReturnType<typeof useTeamBoardMoves>;
  function Fixture() {
    moves = useTeamBoardMoves({ board, workspaceId: 'w1', projectId: 'p1', memberId: 'm1', enabled: true, canStart: true, busyCardIds: [], language: 'de',
      reload: async () => {}, onSending: () => {} });
    return <>{moves.feedback}{moves.control}</>;
  }
  await act(async () => root.render(<Fixture />));
  await act(async () => moves.openMove(card({ columnId: 'plan', title: 'Karte', agent: fixed }) as never));
  await act(async () => {
    const select = document.querySelector<HTMLSelectElement>('.team-move-choice select')!;
    select.value = 'build'; select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(document.querySelector('.team-move-choice')!.textContent).toContain('ersetzt Codex · High aus „Umsetzung“');
  await act(async () => document.querySelector<HTMLFormElement>('.team-move-choice form')!.requestSubmit());
  expect(host.querySelector('.inline-note')!.textContent).toContain('behält Claude Code · opus · Low. Das ersetzt Codex · High aus „Umsetzung“.');
});

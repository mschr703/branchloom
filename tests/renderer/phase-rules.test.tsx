// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PhaseMoveHint, PhaseRulesSettings, PhaseStartNotice } from '../../src/renderer/components/PhaseRules';
import { phaseRulesCopy } from '../../src/renderer/components/phase-rules-language';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';
import type { PhasePreview, PhaseRules } from '../../src/shared/phase-rules';
import type { AgentPreset, Card, Column, ProjectSnapshot } from '../../src/shared/types';

const agent = { id: 'a1', name: 'Planer', kind: 'codex', enabled: true, model: null } as AgentPreset;
const column = (id: string, name: string, position: number, more: Partial<Column> = {}) => ({ id, projectId: 'p1', name, position, agentId: null, model: null, effort: null, autoStart: false, ...more }) as Column;
const card = (id: string, columnId: string, title: string, more: Partial<Card> = {}) => ({ id, projectId: 'p1', columnId, title, position: 0, archivedAt: null, completedAt: null, ...more }) as Card;
const snapshot = (more: Partial<ProjectSnapshot> = {}) => ({ project: { id: 'p1', name: 'Beispielprojekt' }, agents: [agent], sessions: [], workflows: [],
  columns: [column('todo', 'To Do', 0), column('plan', 'Planung', 1, { agentId: 'a1' }), column('build', 'Umsetzung', 2)],
  cards: [card('c1', 'todo', 'Getränkeautomat'), card('c2', 'plan', 'Speisewagen'), card('old', 'todo', 'Archiv', { archivedAt: 'x' })], ...more }) as unknown as ProjectSnapshot;
const seen = (entry: Partial<PhasePreview['entry']> = {}, more: Partial<PhasePreview> = {}): PhasePreview => ({ turnEnd: { outcome: 'stays' }, leave: { outcome: 'free' }, ...more,
  entry: { outcome: 'nothing', agent: { id: 'a1', name: 'Planer', model: 'gpt-6', effort: 'high' }, fixed: false, own: false, blockers: [], ...entry } });

let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
const preview = vi.fn<(input: { projectId: string; columnId: string; cardId: string | null }) => Promise<PhasePreview>>(), save = vi.fn(), approve = vi.fn();
const mutate = async <T,>(action: () => Promise<T>) => action();
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  preview.mockReset().mockResolvedValue(seen());
  save.mockReset().mockImplementation(async ({ rules }: { rules: PhaseRules }) => rules);
  approve.mockReset().mockResolvedValue({ id: 's1' });
  vi.stubGlobal('studio', { phasePreview: preview, setPhaseRules: save, approvePhaseStart: approve });
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const show = (state = snapshot(), id = 'plan') => act(async () => root.render(<PhaseRulesSettings language="de" column={state.columns.find(item => item.id === id)!} snapshot={state} mutate={mutate} />));
const select = (label: string) => host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
const pick = (label: string, value: string) => act(async () => { const target = select(label); target.value = value; target.dispatchEvent(new Event('change', { bubbles: true })); });

it('shows the saved rules and what they do with a card of the column before', async () => {
  preview.mockResolvedValue(seen({ outcome: 'asks', own: true }));
  await show(snapshot({ phaseRules: { plan: { start: 'ask', access: 'read-only' } } }));
  expect(select('Wenn eine Karte hier ankommt').value).toBe('ask');
  expect(select('Rechte des Agenten').value).toBe('read-only');
  expect(preview).toHaveBeenLastCalledWith({ projectId: 'p1', columnId: 'plan', cardId: 'c1' });
  expect(select('Beispielkarte').selectedOptions[0]!.textContent).toBe('Getränkeautomat');
  expect([...select('Beispielkarte').options].map(item => item.value)).toEqual(['c1', 'c2']);
  expect([...host.querySelectorAll('dt')].map(item => item.textContent)).toEqual(['Eintritt', 'Ende eines Agentenzugs', 'Austritt']);
  expect(host.querySelector('dd')!.textContent).toContain('Planer startet erst, wenn du es an der Karte freigibst');
  expect(host.querySelector('dd')!.textContent).toContain('gpt-6 · High · Eigener Ordner · Nur lesen');
});

it('saves a choice against the state on screen and starts nothing', async () => {
  await show();
  await pick('Wenn eine Karte hier ankommt', 'auto');
  expect(save).toHaveBeenCalledWith({ projectId: 'p1', columnId: 'plan', rules: { start: 'auto', access: 'profile' }, expected: { start: 'none', access: 'profile' } });
  expect(approve).not.toHaveBeenCalled();
  expect(select('Wenn eine Karte hier ankommt').disabled).toBe(false);
});

it('looks again when the rules or the example change', async () => {
  await show();
  await show(snapshot({ phaseRules: { plan: { start: 'ask', access: 'profile' } } }));
  expect(preview).toHaveBeenCalledTimes(2);
  await pick('Beispielkarte', 'c2');
  expect(preview).toHaveBeenLastCalledWith({ projectId: 'p1', columnId: 'plan', cardId: 'c2' });
});

it('names what would stop the start', async () => {
  preview.mockResolvedValue(seen({ outcome: 'starts', blockers: ['Karte wartet auf Getränke.'] }, { turnEnd: { outcome: 'moves', column: { id: 'r', name: 'Prüfung' } }, leave: { outcome: 'reviewed', open: 2 } }));
  await show();
  expect(host.querySelector('li')!.textContent).toBe('Karte wartet auf Getränke.');
  expect(host.textContent).toContain('„Prüfung“');
  expect(host.textContent).toContain('2');
});

it('needs an agent for a start and a program that can be kept from writing', async () => {
  await show(snapshot(), 'build');
  const option = (label: string, value: string) => [...select(label).options].find(item => item.value === value)!;
  expect(option('Wenn eine Karte hier ankommt', 'auto').disabled).toBe(true);
  expect(option('Wenn eine Karte hier ankommt', 'ask').disabled).toBe(true);
  expect(host.textContent).toContain('Wähle oben zuerst einen Agenten');
  await show(snapshot({ agents: [{ ...agent, kind: 'gemini' }] }));
  expect(option('Rechte des Agenten', 'read-only').disabled).toBe(true);
  expect(host.textContent).toContain('nur bei Codex und Claude');
});

it('offers no approval in a team project', async () => {
  await show(snapshot({ team: { workspaceId: 'w' } } as never));
  expect([...select('Wenn eine Karte hier ankommt').options].map(item => item.value)).toEqual(['none', 'auto']);
});

it('says so when the preview cannot be read', async () => {
  preview.mockRejectedValueOnce(new Error('x'));
  await show();
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('ließ sich nicht lesen');
  await act(async () => host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('starts one approved run from the card and only while it waits', async () => {
  const waiting = snapshot({ phaseWaits: { c2: { kind: 'start', columnId: 'plan', entry: 'e1', since: '2026-12-22T10:00:00.000Z', agentId: 'a1' } }, phaseRules: { plan: { start: 'ask', access: 'read-only' } } });
  let done!: () => void;
  approve.mockReturnValueOnce(new Promise(resolve => { done = () => resolve({ id: 's1' }); }));
  await act(async () => root.render(<PhaseStartNotice language="de" snapshot={waiting} card={waiting.cards[1]!} blocked={false} mutate={mutate} />));
  expect(host.textContent).toContain('Diese Spalte erlaubt nur Lesen.');
  const button = host.querySelector('button')!;
  await act(async () => { button.click(); button.click(); });
  expect(approve).toHaveBeenCalledTimes(1);
  expect(approve).toHaveBeenCalledWith({ projectId: 'p1', cardId: 'c2', entry: 'e1' });
  await act(async () => done());
  await act(async () => root.render(<PhaseStartNotice language="de" snapshot={waiting} card={waiting.cards[1]!} blocked mutate={mutate} />));
  expect(host.querySelector('button')!.disabled).toBe(true);
  await act(async () => root.render(<PhaseStartNotice language="de" snapshot={snapshot()} card={waiting.cards[1]!} blocked={false} mutate={mutate} />));
  expect(host.textContent).toBe('');
});

it('says before a move what the target does', async () => {
  const state = snapshot({ phaseRules: { plan: { start: 'ask', access: 'read-only' } } });
  await act(async () => root.render(<PhaseMoveHint language="de" snapshot={state} column={state.columns[1]!} />));
  expect(host.textContent).toContain('wartet dort auf deine Freigabe');
  expect(host.textContent).toContain('nur lesen');
  await act(async () => root.render(<PhaseMoveHint language="de" snapshot={state} column={state.columns[2]!} />));
  expect(host.textContent).toBe('');
});

it('has a text for every language', () => {
  for (const { value } of LANGUAGE_OPTIONS) {
    const t = phaseRulesCopy(value);
    expect(t('entry')).toBeTruthy();
    expect(t('moves', { column: 'X' })).toContain('X');
  }
  expect(phaseRulesCopy('ru')('asks', { agent: 'A' })).not.toBe(phaseRulesCopy('en')('asks', { agent: 'A' }));
});

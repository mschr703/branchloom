// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { projectAgentAssignments } from '../../src/renderer/components/AgentAssignments';
import { CardAgentSettings, FixedCardAgents, FixedAgentMoved } from '../../src/renderer/components/CardAgentChoice';
import { cardAgentCopy } from '../../src/renderer/components/card-agent-language';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { AgentPreset, Card, Column, ProjectSnapshot, Workflow } from '../../src/shared/types';

const agent = (id: string, name: string, more: Partial<AgentPreset> = {}): AgentPreset => ({ id, name, kind: 'codex', command: 'codex', args: [], model: null, enabled: true, ...more });
const agents = [agent('codex', 'Codex'), agent('claude', 'Claude', { kind: 'claude', model: 'opus' }), agent('off', 'Alt', { enabled: false }), agent('reviewer', 'Prüfer')];
const column = (id: string, name: string, more: Partial<Column> = {}): Column => ({ id, projectId: 'p1', name, position: 0, autoStart: false, agentId: null, model: null, effort: null, ...more });
const columns = [column('plan', 'Planung'), column('build', 'Umsetzung', { agentId: 'codex', effort: 'high' }), column('check', 'Prüfung', { agentId: 'reviewer' })];
const card = { id: 'c1', projectId: 'p1', columnId: 'build', title: 'Getränkemaschine', archivedAt: null } as Card;
const board = (more: Partial<ProjectSnapshot> = {}) => ({ project: { id: 'p1' }, columns, cards: [card], agents, workflows: [], sessions: [], ...more }) as unknown as ProjectSnapshot;

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const setCardAgentChoice = vi.fn();
const codexModels = vi.fn();
const mutate = async <T,>(action: () => Promise<T>) => action();
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  setCardAgentChoice.mockReset().mockImplementation(async ({ choice }) => choice);
  codexModels.mockReset().mockResolvedValue([{ id: 'model-a', efforts: ['low', 'high', 'xhigh'] }]);
  vi.stubGlobal('studio', { setCardAgentChoice, codexModels });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const show = (snapshot: ProjectSnapshot, running = false) => act(async () => root.render(<CardAgentSettings language="de" snapshot={snapshot} card={card} running={running} mutate={mutate} />));
const field = <T extends HTMLElement>(label: string) => (host.querySelector<T>(`[aria-label="${label}"]`)
  ?? [...host.querySelectorAll('label')].find(item => item.firstChild?.textContent === label)?.querySelector<T>('input, select') ?? null)!;
const levels = () => [...field<HTMLSelectElement>('Denkstufe').options].filter(item => item.value && !item.disabled).map(item => item.text);
const radio = (label: string) => [...host.querySelectorAll('label')].find(item => item.textContent === label)!.querySelector('input')!;
const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent === label);
const change = (label: string, value: string) => act(async () => {
  const target = field<HTMLSelectElement | HTMLInputElement>(label);
  Object.getOwnPropertyDescriptor(target instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(target, value);
  target.dispatchEvent(new Event(target instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
});

it('names the agent of the column with its origin', async () => {
  await show(board());
  expect(host.querySelector('.card-agent-now')!.textContent).toBe('Folgt Umsetzung · Codex · High');
  expect(radio('Nach Spalte').checked).toBe(true);
  expect(field('Agent')).toBeNull();
});

it('fixes an agent only after saving, with the fields that this agent supports', async () => {
  await show(board());
  await act(async () => radio('Agent festlegen').click());
  expect(setCardAgentChoice).not.toHaveBeenCalled();
  expect([...field<HTMLSelectElement>('Agent').options].map(item => item.value)).toEqual(['', 'codex', 'claude', 'reviewer']);
  expect(button('Festlegen')!.disabled).toBe(true);
  await change('Agent', 'claude');
  expect(field<HTMLInputElement>('Modell').placeholder).toBe('opus (Profil)');
  await change('Agent', 'reviewer');
  await change('Modell', ' gpt-6 ');
  await change('Denkstufe', 'low');
  await act(async () => button('Festlegen')!.click());
  expect(setCardAgentChoice).toHaveBeenCalledWith({ projectId: 'p1', cardId: 'c1', choice: { agentId: 'reviewer', model: 'gpt-6', effort: 'low' } });
});

it('offers the levels of the chosen program and says what an unconfirmed one means', async () => {
  await show(board());
  await act(async () => radio('Agent festlegen').click());
  expect(codexModels).not.toHaveBeenCalled();
  await change('Agent', 'claude');
  expect(codexModels).not.toHaveBeenCalled();
  expect(levels()).toEqual(['Low', 'Medium', 'High', 'Extra High', 'Max']);
  await change('Denkstufe', 'xhigh');
  expect(host.querySelector('.agent-setup-hint')!.textContent).toContain('Claude Code meldet nicht, welche Stufen ein Modell kann.');
  await act(async () => button('Festlegen')!.click());
  expect(setCardAgentChoice).toHaveBeenCalledWith({ projectId: 'p1', cardId: 'c1', choice: { agentId: 'claude', model: null, effort: 'xhigh' } });
});

it('saves no new level that Codex does not report for the model', async () => {
  await show(board());
  await act(async () => radio('Agent festlegen').click());
  await change('Agent', 'codex');
  expect(codexModels).toHaveBeenCalledTimes(1);
  await change('Denkstufe', 'max');
  await change('Modell', 'model-a');
  expect(levels()).toEqual(['Low', 'High', 'Extra High']);
  expect(host.querySelector('.agent-setup-hint')!.textContent).toContain('nicht bestätigt');
  expect(button('Festlegen')!.disabled).toBe(true);
  await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(setCardAgentChoice).not.toHaveBeenCalled();
  await change('Denkstufe', 'xhigh');
  await act(async () => button('Festlegen')!.click());
  expect(setCardAgentChoice).toHaveBeenCalledWith({ projectId: 'p1', cardId: 'c1', choice: { agentId: 'codex', model: 'model-a', effort: 'xhigh' } });
});

it('keeps a saved combination that the catalog no longer lists', async () => {
  await show(board({ cardAgents: { c1: { agentId: 'codex', model: 'model-a', effort: 'max' } } }));
  expect(host.querySelector('.card-agent-now')!.textContent).toBe('Fest an dieser Karte · Codex · model-a · Max');
  expect(field<HTMLSelectElement>('Denkstufe').value).toBe('max');
  expect(host.querySelector('.agent-setup-hint')!.textContent).toContain('nicht bestätigt');
  expect(setCardAgentChoice).not.toHaveBeenCalled();
});

it('clears with the next save what the changed program of a profile cannot take', async () => {
  await show(board({ agents: [...agents, agent('own', 'Eigenes', { kind: 'custom' })], cardAgents: { c1: { agentId: 'own', model: 'opus', effort: 'high' } } }));
  expect(field<HTMLInputElement>('Modell')).toMatchObject({ value: '', disabled: true });
  expect(field<HTMLSelectElement>('Denkstufe')).toMatchObject({ value: '', disabled: true });
  await act(async () => button('Änderung speichern')!.click());
  expect(setCardAgentChoice).toHaveBeenCalledWith({ projectId: 'p1', cardId: 'c1', choice: { agentId: 'own', model: null, effort: null } });
});

it('saves nothing for an agent that is switched off', async () => {
  await show(board({ cardAgents: { c1: { agentId: 'off', model: null, effort: null } } }));
  await change('Modell', 'model-b');
  expect(button('Änderung speichern')!.disabled).toBe(true);
});

it('locks every field while it saves', async () => {
  let done!: () => void;
  setCardAgentChoice.mockReturnValueOnce(new Promise<void>(resolve => { done = resolve; }));
  await show(board());
  await act(async () => radio('Agent festlegen').click());
  await change('Agent', 'claude');
  await act(async () => button('Festlegen')!.click());
  for (const label of ['Agent', 'Modell', 'Denkstufe']) expect(field<HTMLInputElement>(label).disabled).toBe(true);
  await act(async () => done());
  for (const label of ['Agent', 'Modell', 'Denkstufe']) expect(field<HTMLInputElement>(label).disabled).toBe(false);
});

it('names a level in the language of the app', async () => {
  await act(async () => root.render(<UiLanguageContext.Provider value="fr"><CardAgentSettings language="fr" snapshot={board({ cardAgents: { c1: { agentId: 'codex', model: 'model-a', effort: 'xhigh' } } })} card={card} running={false} mutate={mutate} /></UiLanguageContext.Provider>));
  expect(host.querySelector('.card-agent-now')!.textContent).toContain('Codex · model-a · Très élevé');
  expect([...host.querySelectorAll('.agent-setup-level option')].map(item => item.textContent)).toContain('Très élevé');
});

it('keeps the focus in the choice after saving, so that the keyboard still reaches the card', async () => {
  await show(board());
  await act(async () => radio('Agent festlegen').click());
  await change('Agent', 'codex');
  button('Festlegen')!.focus();
  await act(async () => button('Festlegen')!.click());
  expect(document.activeElement).toBe(radio('Agent festlegen'));
});

it('shows what the fixed agent replaces and leads back to the column', async () => {
  await show(board({ cardAgents: { c1: { agentId: 'claude', model: null, effort: null } } }), true);
  expect(host.querySelector('.card-agent-now')!.textContent).toBe('Fest an dieser Karte · Claude · opus');
  expect(host.textContent).toContain('Ersetzt Codex · High aus „Umsetzung“.');
  expect(host.textContent).toContain('Die Wahl gilt ab dem nächsten Lauf.');
  await act(async () => radio('Nach Spalte').click());
  expect(setCardAgentChoice).toHaveBeenCalledWith({ projectId: 'p1', cardId: 'c1', choice: null });
});

it.each([['off', 'Alt ist abgeschaltet.'], ['gone', 'nicht mehr eingerichtet']])('says why a fixed agent cannot start: %s', async (agentId, reason) => {
  await show(board({ cardAgents: { c1: { agentId, model: null, effort: null } } }));
  expect(host.querySelector('[role="alert"]')!.textContent).toContain(reason);
  expect(host.querySelector('[role="alert"]')!.textContent).toContain('springt ein');
});

it('names a workflow step that keeps its own agent', async () => {
  const flow = { id: 'f1', projectId: 'p1', name: 'Beispielprojekt', cardIds: ['c1'], state: 'paused', currentStep: 0,
    steps: [{ id: 's1', columnId: 'build', agentId: 'codex', requireApproval: false }, { id: 's2', columnId: 'plan', agentId: 'reviewer', requireApproval: false }] } as unknown as Workflow;
  const fixed = { c1: { agentId: 'claude', model: null, effort: null } };
  await show(board({ cardAgents: fixed, workflows: [flow] }));
  expect(host.textContent).not.toContain('eigenen Agenten: Codex');
  expect(host.textContent).toContain('Im Ablauf „Beispielprojekt“ hat „Planung“ einen eigenen Agenten: Prüfer.');
  await act(async () => root.render(<FixedCardAgents language="de" snapshot={board({ cardAgents: fixed })} workflow={flow} />));
  expect(host.textContent).toBe('In Schritt 1 arbeitet der feste Agent der Karte: Getränkemaschine · Claude · opus');
  await act(async () => root.render(<FixedCardAgents language="de" snapshot={board({ cardAgents: fixed })} workflow={{ ...flow, state: 'done' }} />));
  expect(host.textContent).toBe('');
});

it('says in a team project that the card follows its column', async () => {
  await show(board({ team: { workspaceId: 'w1', revisions: {} }, cardAgents: { c1: { agentId: 'claude', model: null, effort: null } } }));
  expect(host.querySelector('.card-agent-now')!.textContent).toBe('Folgt Umsetzung · Codex · High');
  expect(host.textContent).toContain('In Teamprojekten folgt die Karte noch ihrer Spalte.');
  expect(host.querySelector('input[type="radio"]')).toBeNull();
});

it('offers the way back right after a move', async () => {
  const onClose = vi.fn();
  const fixed = board({ cardAgents: { c1: { agentId: 'claude', model: null, effort: null } } });
  await act(async () => root.render(<FixedAgentMoved language="de" snapshot={fixed} cardId="c1" mutate={mutate} onClose={onClose} />));
  expect(host.textContent).toContain('„Getränkemaschine“ behält Claude · opus. Das ersetzt Codex · High aus „Umsetzung“.');
  await act(async () => button('Nach Spalte')!.click());
  expect(setCardAgentChoice).toHaveBeenCalledWith({ projectId: 'p1', cardId: 'c1', choice: null });
  expect(onClose).toHaveBeenCalled();
});

it('names the level of a fixed card in the agent view as everywhere else', () => {
  const shown = projectAgentAssignments(board({ cardAgents: { c1: { agentId: 'claude', model: null, effort: 'xhigh' } } })).get('claude')!;
  expect(shown.map(item => item.detail)).toEqual(['Getränkemaschine · Extra High']);
});

it('has every text in every language', () => {
  for (const { value } of LANGUAGE_OPTIONS) {
    const t = cardAgentCopy(value);
    for (const key of ['follows', 'replaces', 'moved', 'willReplace', 'step', 'disabled'] as const) {
      const all = { column: 'A', agent: 'B', other: 'C', card: 'D', flow: 'E' };
      expect(t(key, all)).not.toMatch(/[{}]/);
      expect(t(key, all).length).toBeGreaterThan(3);
    }
  }
});

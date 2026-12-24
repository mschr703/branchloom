// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { WorkflowPlanner } from '../../src/renderer/components/WorkflowPlanner';
import type { AgentPreset, ProjectSnapshot, WorkflowAgentSettings } from '../../src/shared/types';

const agent = (id: string, model: string | null): AgentPreset => ({ id, name: id, kind: 'codex', command: 'codex', args: [], model, enabled: true });
const snapshot = { project: { id: 'p', name: 'Synthetic project', path: '/synthetic', createdAt: '' }, columns: [], cards: [],
  agents: [agent('Nora', 'model-a'), agent('Ida', null), { ...agent('Mila', null), kind: 'claude', command: 'claude' },
    { ...agent('Gem', null), kind: 'gemini', command: 'gemini' }], sessions: [], workflows: [], notes: [] } as ProjectSnapshot;

async function planner(saved: WorkflowAgentSettings, models: unknown = [{ id: 'model-a', efforts: ['low', 'high', 'xhigh', 'max', 'ultra'] }]) {
  const save = vi.fn(async (input: WorkflowAgentSettings) => input);
  const locateAgents = vi.fn(async () => [{ kind: 'claude', command: 'claude', profileId: 'Mila', available: false, status: 'missing' }]);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { workflowAgentSettings: async () => saved, saveWorkflowAgentSettings: save, codexModels: async () => models, locateAgents, reviewedPlans: async () => [], reviewRules: async () => [] });
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<WorkflowPlanner snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} />));
  const area = host.querySelector<HTMLElement>('.planner-settings')!;
  const [who, level] = area.querySelectorAll('select') as unknown as [HTMLSelectElement, HTMLSelectElement];
  const model = area.querySelector('input')!, button = area.querySelector<HTMLButtonElement>('.secondary-button')!;
  const pick = (field: HTMLSelectElement, value: string) => act(async () => { field.value = value; field.dispatchEvent(new Event('change', { bubbles: true })); });
  const type = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(model, value);
    model.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return { host, locateAgents, save, who, level, model, button, pick, type, offered: () => [...level.options].filter(item => !item.disabled).map(item => item.value) };
}

it('offers what the model of the profile can do and saves Extra High without copying the model', async () => {
  const ui = await planner({ agentId: 'Nora', model: null, effort: null });
  expect(ui.model.placeholder).toBe('model-a (Profil)');
  expect(ui.offered()).toEqual(['', 'low', 'high', 'xhigh']);
  await ui.pick(ui.level, 'xhigh');
  await act(async () => ui.button.click());
  expect(ui.save).toHaveBeenCalledExactlyOnceWith({ agentId: 'Nora', model: null, effort: 'xhigh' });
  // What was just saved is now the state to come back to.
  await ui.pick(ui.who, 'Ida');
  await ui.pick(ui.who, 'Nora');
  expect(ui.level.value).toBe('xhigh');
  await ui.type('model-unknown');
  expect(ui.button.disabled).toBe(true);
});

it('leaves a saved level alone without a catalog, and never takes it along to another agent', async () => {
  const saved: WorkflowAgentSettings = { agentId: 'Nora', model: 'model-old', effort: 'medium' };
  const ui = await planner(saved, []);
  expect([ui.level.value, ui.button.disabled]).toEqual(['medium', false]);
  await ui.pick(ui.who, 'Ida');
  expect([ui.model.value, ui.level.value, ui.button.disabled]).toEqual(['', '', false]);
  await ui.pick(ui.who, 'Nora');
  expect([ui.model.value, ui.level.value]).toEqual(['model-old', 'medium']);
  await act(async () => ui.button.click());
  expect(ui.save).toHaveBeenCalledExactlyOnceWith(saved);
});

it('plans with Claude Code too, checks whether it is there and names other programs as not possible', async () => {
  const ui = await planner({ agentId: 'Mila', model: null, effort: null });
  expect(ui.locateAgents).toHaveBeenCalledExactlyOnceWith({ profileIds: ['Nora', 'Ida', 'Mila'] });
  expect(ui.offered()).toEqual(['', 'low', 'medium', 'high', 'xhigh']);
  expect([...ui.host.querySelectorAll('[role=alert]')].map(item => item.textContent)).toEqual([expect.stringContaining('ist auf diesem Gerät nicht installiert')]);
  await ui.pick(ui.who, 'Gem');
  expect(ui.host.querySelector('[role=alert]')?.textContent).toContain('nur mit Codex CLI und Claude Code');
});

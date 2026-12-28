// @vitest-environment jsdom
import { chooseEffort, effortSlider, effortStops } from './effort-slider';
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
  const who = area.querySelector('select')!, level = effortSlider(area);
  const model = area.querySelector('input')!, button = area.querySelector<HTMLButtonElement>('.secondary-button')!;
  const pick = (field: HTMLSelectElement | HTMLInputElement, value: string) => act(async () => {
    if (field instanceof HTMLInputElement) return chooseEffort(field, value);
    field.value = value; field.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const type = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(model, value);
    model.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return { host, locateAgents, save, who, level, model, button, pick, type, offered: () => effortStops(level).map(item => item.dataset.level) };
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
  expect(ui.level.getAttribute('aria-valuetext')).toBe('Extra High');
  await ui.type('model-unknown');
  expect(ui.level.disabled).toBe(true);
  expect(ui.level.getAttribute('aria-valuetext')).toBe('CLI-Standard');
});

it('leaves a saved level alone without a catalog, and never takes it along to another agent', async () => {
  const saved: WorkflowAgentSettings = { agentId: 'Nora', model: 'model-old', effort: 'medium' };
  const ui = await planner(saved, []);
  expect([ui.level.getAttribute('aria-valuetext'), ui.button.disabled]).toEqual(['Medium · nicht bestätigt', false]);
  await ui.pick(ui.who, 'Ida');
  expect([ui.model.value, ui.level.value, ui.button.disabled]).toEqual(['', '0', false]);
  await ui.pick(ui.who, 'Nora');
  expect([ui.model.value, ui.level.getAttribute('aria-valuetext')]).toEqual(['model-old', 'Medium · nicht bestätigt']);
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

// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AgentView } from '../../src/renderer/components/AgentView';
import { AgentSettings } from '../../src/renderer/components/AgentSettings';
import { DeviceRunLimitSettings } from '../../src/renderer/components/DeviceRunLimit';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';
import type { AgentPreset, ProjectSnapshot } from '../../src/shared/types';

const profile = (id: string, name: string, extra: Partial<AgentPreset> = {}): AgentPreset =>
  ({ id, name, kind: 'codex', command: 'codex', args: [], model: null, enabled: true, ...extra });
const snapshot = (agents: AgentPreset[]) => ({
  project: { id: 'p1', name: 'Musterprojekt', path: '/tmp/p1' }, agents, cards: [], columns: [], sessions: [], comments: [], workflows: [],
}) as unknown as ProjectSnapshot;
const studio = { removeAgent: vi.fn(), restoreAgent: vi.fn(), 
  agentCardMetadataEnabled: async () => false, agentCardMetadataAvailable: async () => false, agentCardMetadataAudit: async () => [],
  agentCapabilityEvidence: async () => [], locateAgents: async () => [], detectAgents: async () => [], apiContractOverview: async () => ({ versions: [] }),
  deviceRuns: vi.fn(), agents: vi.fn(), saveAgent: vi.fn(), setKeepAwake: vi.fn(), onSessionEvent: () => () => undefined };
/** The app reports a failure and answers with nothing. */
const mutate = vi.fn(async (action: () => Promise<unknown>) => { try { return await action(); } catch { return undefined; } });
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let restore: Array<() => void>;
const show = (agents: AgentPreset[], language: 'de' | 'en' | 'fr' | 'zh-CN' | 'ru' = 'de') => act(async () => root.render(
  <UiLanguageContext.Provider value={language}><AgentView snapshot={snapshot(agents)} mutate={mutate as never} /></UiLanguageContext.Provider>));
const button = (label: string) => [...host.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent)!.includes(label))!;
const click = (label: string) => act(async () => button(label).click());

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  vi.stubGlobal('studio', studio);
  restore = (['showModal', 'close'] as const).map(method => {
    const saved = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, method);
    Object.defineProperty(HTMLDialogElement.prototype, method, { configurable: true, value() { this.open = method === 'showModal'; } });
    return () => saved ? Object.defineProperty(HTMLDialogElement.prototype, method, saved) : Reflect.deleteProperty(HTMLDialogElement.prototype, method);
  });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); restore.forEach(run => run()); vi.unstubAllGlobals(); });

it('deletes a profile and offers it again in the list of deleted ones', async () => {
  studio.removeAgent.mockResolvedValue({ removed: true, uses: [] });
  await show([profile('a', 'Planer'), profile('b', 'Prüfer')]);
  expect(host.querySelector<HTMLElement>('.agent-removed')!.hidden).toBe(true);
  await click('Planer');
  await click('Profil löschen');
  expect(studio.removeAgent).toHaveBeenCalledWith({ id: 'a' });
  await show([profile('a', 'Planer', { removed: true }), profile('b', 'Prüfer')]);
  const removed = host.querySelector<HTMLDetailsElement>('.agent-removed')!;
  expect([removed.hidden, removed.open]).toEqual([false, true]);
  expect(removed.textContent).toContain('Planer');
  expect(host.querySelector('.agent-profile-list, .agent-overview ul')!.textContent).not.toContain('Planer');
  expect([...host.querySelectorAll('[role="status"]')].map(node => node.textContent)).toContain('„Planer“ wurde gelöscht.');
  await click('Zurückholen: Planer');
  expect(studio.restoreAgent).toHaveBeenCalledWith({ id: 'a' });
});

it('keeps a profile that is still needed and names every place', async () => {
  studio.removeAgent.mockResolvedValue({ removed: false, uses: [
    { kind: 'run', project: 'Musterprojekt', name: 'Kasse bauen' }, { kind: 'column', project: 'Webshop', name: 'In Arbeit' }, { kind: 'workflow', project: 'Webshop', name: 'Prüflauf' }] });
  await show([profile('a', 'Planer')]);
  await click('Planer');
  await click('Profil löschen');
  expect([...host.querySelectorAll('.agent-uses li')].map(node => node.textContent)).toEqual([
    'Läuft gerade: Kasse bauen · Musterprojekt', 'Spalte: In Arbeit · Webshop', 'Workflow: Prüflauf · Webshop']);
  expect(host.querySelector('form.dialog')).not.toBeNull();
});

it('leaves everything as it was when deleting fails', async () => {
  studio.removeAgent.mockRejectedValue(new Error('busy'));
  await show([profile('a', 'Planer')]);
  await click('Planer');
  await click('Profil löschen');
  expect(host.querySelector('form.dialog')).not.toBeNull();
  expect(host.querySelector('.agent-uses')).toBeNull();
  expect(host.querySelector<HTMLElement>('.agent-removed')!.hidden).toBe(true);
});

it('explains the deleted profiles in all five languages', async () => {
  const texts = new Set<string>();
  for (const { value } of LANGUAGE_OPTIONS) {
    await show([profile('a', 'Planer', { removed: true })], value);
    texts.add(host.querySelector('.agent-removed')!.textContent!);
  }
  expect(texts.size).toBe(LANGUAGE_OPTIONS.length);
});

it('goes back to the saved choice when staying awake cannot be saved', async () => {
  const overview = { observedAt: '2026-01-01T10:00:00.000Z', limit: null, answerPauseMinutes: null, keepAwake: false, occupied: 0, running: [], waiting: [], paused: [], leftovers: [], morePaused: 0, projects: [] };
  studio.deviceRuns.mockResolvedValue(overview);
  await act(async () => root.render(<DeviceRunLimitSettings language="de" />));
  const awake = () => [...host.querySelectorAll('label')].find(label => /wach/i.test(label.textContent!))!.querySelector<HTMLInputElement>('input')!;
  studio.setKeepAwake.mockRejectedValueOnce(new Error('denied'));
  await act(async () => awake().click());
  expect(awake().checked).toBe(false);
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  studio.setKeepAwake.mockResolvedValue({ ...overview, keepAwake: true });
  await act(async () => awake().click());
  expect(studio.setKeepAwake).toHaveBeenLastCalledWith({ enabled: true });
  expect(awake().checked).toBe(true);
  expect(host.querySelector('[role="alert"]')).toBeNull();
});

it('switches a profile on and off in the settings and keeps the old choice after a failure', async () => {
  const planner = profile('a', 'Planer', { args: ['--quiet'] }), changed = vi.fn();
  studio.agents.mockResolvedValue([planner, profile('b', 'Alt', { removed: true })]);
  studio.saveAgent.mockImplementationOnce(async (agent: AgentPreset) => agent).mockRejectedValueOnce(new Error('denied'));
  await act(async () => root.render(<AgentSettings language="de" onChanged={changed} />));
  const [box, more] = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
  expect([box!.checked, more]).toEqual([true, undefined]);
  await act(async () => box!.click());
  expect(studio.saveAgent).toHaveBeenCalledWith({ ...planner, enabled: false });
  expect([box!.checked, changed.mock.calls.length]).toEqual([false, 1]);
  await act(async () => box!.click());
  expect(box!.checked).toBe(false);
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
});

it('reads the profiles again after a failure', async () => {
  studio.agents.mockRejectedValueOnce(new Error('locked')).mockResolvedValue([]);
  await act(async () => root.render(<AgentSettings language="de" />));
  await act(async () => host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
  expect(host.textContent).toContain('Noch kein Profil angelegt.');
});

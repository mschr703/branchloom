// @vitest-environment jsdom
import { chooseEffort, effortSlider, effortStops } from './effort-slider';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { TeamManagerSettingsPanel } from '../../src/renderer/components/TeamManagerSettingsPanel';

const previousStudio = Object.getOwnPropertyDescriptor(window, 'studio');
const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
afterEach(() => {
  if (previousStudio) Object.defineProperty(window, 'studio', previousStudio);
  else Reflect.deleteProperty(window, 'studio');
  if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
  else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

it('does not present profiles from this computer as manager choices for a remote team', async () => {
  const agents = vi.fn().mockResolvedValue([]);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    agents, teamManagerSettings: vi.fn().mockResolvedValue({ workspaceId: 'remote', agentId: null,
      initiative: 'attentive', revision: 0, repliesSupported: false }),
  } });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerSettingsPanel workspaceId="remote" isOwner localOwner={false} />); });
    expect(agents).not.toHaveBeenCalled();
    expect(host.querySelector('.team-manager-fields')).toBeNull();
    expect(host.textContent).toContain('Auf diesem Teamserver ist kein Agent für Antworten eingerichtet');
  } finally { await act(async () => { root.unmount(); }); }
});

it.each([
  [{ agentEnabled: false }, 'Der Team-Manager Nora ist ausgeschaltet.'],
  [{ agentKind: 'gemini' }, 'Nora (Gemini CLI) kann das hier noch nicht übernehmen.'],
  [{ agentId: null, agentName: null }, 'Noch kein Team-Manager gewählt. Der Team-Owner legt ihn auf seinem Gerät fest.'],
  [{}, 'Mitglieder mit Planungsrecht dürfen den Manager befragen.'],
])('does not promise members a manager that cannot answer (%o)', async (state, expected) => {
  Object.defineProperty(window, 'studio', { configurable: true, value: { agents: vi.fn(),
    teamManagerSettings: vi.fn().mockResolvedValue({ workspaceId: 'team', agentId: 'nora', agentName: 'Nora', agentKind: 'codex',
      agentEnabled: true, memberQuestionsEnabled: true, repliesSupported: true, model: null, effort: null,
      initiative: 'attentive', revision: 1, updatedAt: null, ...state }) } });
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerSettingsPanel workspaceId="team" isOwner={false} />); });
    expect(host.textContent).toContain(expected);
    expect(host.textContent!.includes('dürfen den Manager befragen')).toBe(!Object.keys(state).length);
  } finally { await act(async () => { root.unmount(); }); }
});

it.each(['codex', 'claude'])('marks a saved manager with another program as unavailable and allows %s as replacement', async kind => {
  const saved = { workspaceId: 'workspace', agentId: 'gemini', agentName: 'Gem', model: null,
    effort: null, initiative: 'balanced', revision: 1, updatedAt: null };
  const saveTeamManagerSettings = vi.fn().mockResolvedValue({ ...saved, agentId: kind, agentName: kind });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings: vi.fn().mockResolvedValue(saved), saveTeamManagerSettings,
    agents: vi.fn().mockResolvedValue([
      { id: 'gemini', name: 'Gem', kind: 'gemini', command: 'gemini', args: [], model: null, enabled: true },
      { id: 'claude', name: 'Claude', kind: 'claude', command: 'claude', args: [], model: null, enabled: true },
      { id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true },
    ]),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerSettingsPanel workspaceId="workspace" isOwner />); });
    const select = host.querySelector<HTMLSelectElement>('.team-manager-fields select')!;
    const button = [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent === 'Auswahl speichern')!;
    expect([...select.options].map(option => [option.value, option.disabled]))
      .toEqual([['', false], ['gemini', true], ['claude', false], ['codex', false]]);
    expect(select.options[1]!.textContent).toContain('· geht nur mit Codex oder Claude Code');
    expect(button.disabled).toBe(true);
    expect(host.querySelector('.manager-gap')?.textContent)
      .toBe('Gem (Gemini CLI) kann das hier noch nicht übernehmen. Bisher geht es nur mit Codex CLI und Claude Code. Wähle einen anderen Agenten. Von selbst springt keiner ein.');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, kind);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(button.disabled).toBe(false);
    await act(async () => { button.click(); });
    expect(saveTeamManagerSettings).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'workspace',
      expectedRevision: 1, agentId: kind }));
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('keeps member questions off until the owner explicitly saves the grant', async () => {
  const saved = { workspaceId: 'workspace', agentId: 'codex', agentName: 'Codex', model: null,
    effort: null, initiative: 'attentive', memberQuestionsEnabled: false, revision: 3, updatedAt: null };
  const saveTeamManagerSettings = vi.fn().mockResolvedValue({ ...saved, memberQuestionsEnabled: true, revision: 4 });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings: vi.fn().mockResolvedValue(saved), saveTeamManagerSettings,
    agents: vi.fn().mockResolvedValue([
      { id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true },
    ]),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerSettingsPanel workspaceId="workspace" isOwner />); });
    const checkbox = host.querySelector<HTMLInputElement>('.team-manager-member-questions input')!;
    expect(checkbox.checked).toBe(false);
    expect(host.textContent).toContain('höchstens 20 gestartete Versuche je 24 Stunden');
    expect(host.textContent).toContain('auch fehlgeschlagene Versuche zählen');
    expect(host.textContent).toContain('Modellkosten verursachen');
    expect(host.textContent).toContain('lokale Dateien lesen');
    await act(async () => { checkbox.click(); });
    expect(checkbox.checked).toBe(true);
    expect(saveTeamManagerSettings).not.toHaveBeenCalled();
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((item) => item.textContent === 'Auswahl speichern')!.click(); });
    expect(saveTeamManagerSettings).toHaveBeenCalledWith(expect.objectContaining({
      workspaceId: 'workspace', expectedRevision: 3, agentId: 'codex', memberQuestionsEnabled: true,
    }));
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('keeps the newly opened team settings after an older team save completes late', async () => {
  const first = { workspaceId: 'first', agentId: 'codex', agentName: 'First manager', model: null,
    effort: null, initiative: 'attentive', memberQuestionsEnabled: false, revision: 1, updatedAt: null };
  const second = { ...first, workspaceId: 'second', agentName: 'Second manager', initiative: 'quiet', revision: 7 };
  let finishFirst!: (value: typeof first) => void;
  const pendingFirst = new Promise<typeof first>((resolve) => { finishFirst = resolve; });
  const saveTeamManagerSettings = vi.fn(() => pendingFirst);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings: vi.fn(async (workspaceId: string) => workspaceId === 'first' ? first : second),
    saveTeamManagerSettings,
    agents: vi.fn().mockResolvedValue([{ id: 'codex', name: 'Codex', kind: 'codex',
      command: 'codex', args: [], model: null, enabled: true }]),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const saveButton = () => [...host.querySelectorAll<HTMLButtonElement>('button')]
    .find((button) => button.textContent === 'Auswahl speichern');
  try {
    await act(async () => { root.render(<TeamManagerSettingsPanel workspaceId="first" isOwner />); });
    await act(async () => { saveButton()!.click(); });
    expect(saveTeamManagerSettings).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'first', expectedRevision: 1 }));
    await act(async () => { root.render(<TeamManagerSettingsPanel workspaceId="second" isOwner />); });
    expect(host.querySelector('summary')?.textContent).toContain('Second manager');
    expect(saveButton()?.disabled).toBe(false);
    await act(async () => { finishFirst({ ...first, revision: 2 }); });
    expect(host.querySelector('summary')?.textContent).toContain('Second manager');
    expect(host.textContent).not.toContain('First manager');
    expect(host.textContent).not.toContain('Auswahl gespeichert');
    expect(saveButton()?.disabled).toBe(false);
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it.each(['codex', 'claude'] as const)('preselects a proposed %s profile without saving or carrying over team-wide member access', async kind => {
  const agent = { id: 'next', name: 'New profile', kind, model: 'new-model', command: kind, args: [], enabled: true };
  const saveTeamManagerSettings = vi.fn();
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings: async () => ({ workspaceId: 'ws', agentId: 'previous', agentName: 'Existing', revision: 3,
      memberQuestionsEnabled: true, model: 'old-model', initiative: 'balanced', effort: 'high' }),
    saveTeamManagerSettings,
  } });
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => root.render(<TeamManagerSettingsPanel workspaceId="ws" isOwner profiles={[agent]} suggestedAgent={agent} />));
    expect(host.querySelector<HTMLSelectElement>('.team-manager-fields select')?.value).toBe('next');
    // The team keeps following the profile's model. The old team choice does not carry over.
    expect(host.querySelector<HTMLInputElement>('.team-manager-fields input')?.value).toBe('');
    expect(host.querySelector<HTMLInputElement>('.team-manager-fields input')?.placeholder).toBe('new-model (Profil)');
    expect(host.querySelector<HTMLInputElement>('input[type=checkbox]')?.checked).toBe(false);
    expect(saveTeamManagerSettings).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); }
});

async function levelSetup(saved: Record<string, unknown>, codexModels = vi.fn().mockResolvedValue([
  { id: 'model-a', efforts: ['low', 'high', 'xhigh'] },
  { id: 'model-b', efforts: ['low'] },
  { id: 'model-old', efforts: ['low'], hidden: true },
])) {
  const settings = { workspaceId: 'workspace', agentId: 'nora', agentName: 'Nora', agentKind: 'codex', agentEnabled: true,
    model: null, effort: null, initiative: 'balanced', memberQuestionsEnabled: false, revision: 1, updatedAt: null, ...saved };
  const saveTeamManagerSettings = vi.fn(async (input: object) => ({ ...settings, ...input, revision: 2 }));
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings: vi.fn().mockResolvedValue(settings), saveTeamManagerSettings, codexModels,
    agents: vi.fn().mockResolvedValue([
      { id: 'nora', name: 'Nora', kind: 'codex', command: 'codex', args: [], model: 'model-a', enabled: true },
      { id: 'ida', name: 'Ida', kind: 'codex', command: 'codex', args: [], model: null, enabled: true },
      { id: 'mila', name: 'Mila', kind: 'claude', command: 'claude', args: [], model: null, enabled: true },
    ]),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => { root.unmount(); }); host.remove(); });
  await act(async () => { root.render(<TeamManagerSettingsPanel workspaceId="workspace" isOwner />); });
  const field = <T extends HTMLElement>(label: string) => [...host.querySelectorAll('.team-manager-fields label')]
    .find(item => item.textContent?.startsWith(label))!.querySelector<T>('input, select')!;
  const set = (label: string, value: string) => act(async () => {
    const target = field<HTMLInputElement | HTMLSelectElement>(label);
    if (target instanceof HTMLInputElement && target.type === 'range') return chooseEffort(target, value);
    const type = target instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(type.prototype, 'value')!.set!.call(target, value);
    target.dispatchEvent(new Event(target instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
  const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent === name)!;
  const levels = () => effortStops(effortSlider(host)).map(option => option.dataset.level);
  return { host, field, set, button, levels, codexModels, saveTeamManagerSettings };
}

it('offers only the levels verified for the inherited or chosen model and saves them', async () => {
  const { host, field, set, button, levels, saveTeamManagerSettings } = await levelSetup({});
  expect(field<HTMLInputElement>('Modell').placeholder).toBe('model-a (Profil)');
  expect([...host.querySelectorAll('.team-manager-fields > datalist option')].map(item => item.getAttribute('value'))).toEqual(['model-a', 'model-b']);
  expect(levels()).toEqual(['', 'low', 'high', 'xhigh']);
  expect(effortStops(effortSlider(host)).map(option => option.label))
    .toEqual(['CLI-Standard', 'Low', 'High', 'Extra High']);
  await set('Denkstufe', 'xhigh');
  await act(async () => { button('Auswahl speichern').click(); });
  // The profile keeps deciding about the model.
  expect(saveTeamManagerSettings).toHaveBeenLastCalledWith(expect.objectContaining({ agentId: 'nora', model: null, effort: 'xhigh' }));
  await set('Modell', 'model-b');
  expect(effortSlider(host).getAttribute('aria-valuetext')).toBe('CLI-Standard');
  expect(host.querySelector('.agent-setup-hint')?.textContent).toContain('für dieses Modell nicht bestätigt');
  expect(button('Auswahl speichern').disabled).toBe(false);
  await set('Denkstufe', 'low');
  expect(host.querySelector('.agent-setup-hint')).toBeNull();
  await act(async () => { button('Auswahl speichern').click(); });
  expect(saveTeamManagerSettings).toHaveBeenLastCalledWith(expect.objectContaining({ model: 'model-b', effort: 'low' }));
});

it('does not copy the profile model into the team choice when the agent changes', async () => {
  const { host, field, set, button, levels, saveTeamManagerSettings } = await levelSetup({ agentId: 'ida', agentName: 'Ida' });
  expect(levels()).toEqual(['']);
  expect(host.querySelector('.agent-setup-hint')?.textContent).toContain('Wähle zuerst ein Modell');
  await set('Festes Agentenprofil', 'nora');
  expect(field<HTMLInputElement>('Modell').value).toBe('');
  expect(field<HTMLInputElement>('Modell').placeholder).toBe('model-a (Profil)');
  await act(async () => { button('Auswahl speichern').click(); });
  expect(saveTeamManagerSettings).toHaveBeenLastCalledWith(expect.objectContaining({ agentId: 'nora', model: null, effort: null }));
});

it('keeps a saved level visible without a current catalog, does not block other changes and checks again', async () => {
  const codexModels = vi.fn().mockRejectedValueOnce(new Error('internal path')).mockResolvedValue([{ id: 'model-a', efforts: ['high'] }]);
  const { host, field, set, button, levels, saveTeamManagerSettings } = await levelSetup({ effort: 'high' }, codexModels);
  expect(host.textContent).not.toContain('internal path');
  expect(field<HTMLInputElement>('Denkstufe').getAttribute('aria-valuetext')).toBe('High · nicht bestätigt');
  await set('Aufmerksamkeit', 'quiet');
  await act(async () => { button('Auswahl speichern').click(); });
  expect(saveTeamManagerSettings).toHaveBeenLastCalledWith(expect.objectContaining({ initiative: 'quiet', effort: 'high' }));
  await act(async () => { button('Erneut prüfen').click(); });
  expect(codexModels).toHaveBeenCalledTimes(2);
  expect(levels()).toEqual(['', 'high']);
  expect(host.querySelector('.agent-setup-hint')).toBeNull();
});

it('names a manager that was switched off and can use it again after switching it on', async () => {
  const saved = { workspaceId: 'workspace', agentId: 'nora', agentName: 'Nora', agentKind: 'codex', agentEnabled: false, model: null,
    effort: null, initiative: 'balanced', revision: 3, updatedAt: null };
  let agents = [{ id: 'nora', name: 'Nora', kind: 'codex', command: 'codex', args: [], model: null, enabled: false }];
  const saveTeamManagerSettings = vi.fn();
  const saveAgent = vi.fn(async (input: typeof agents[number]) => { agents = [input]; return input; });
  Object.defineProperty(window, 'studio', { configurable: true, value: { teamManagerSettings: vi.fn(async () => saved),
    saveTeamManagerSettings, saveAgent, agents: vi.fn(async () => agents) } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<TeamManagerSettingsPanel workspaceId="workspace" isOwner />); });
    expect(host.querySelector('.manager-gap')?.textContent).toContain('Nora ist unter „Agenten“ ausgeschaltet.');
    expect(host.querySelector('summary')?.textContent).toContain('deaktiviert');
    const announced = vi.fn();
    window.addEventListener('branchloom:team-manager-settings-changed', announced, { once: true });
    await act(async () => { host.querySelector<HTMLButtonElement>('.manager-gap button')!.click(); });
    expect(announced).toHaveBeenCalledOnce();
    expect(host.querySelector('summary')?.textContent).not.toContain('deaktiviert');
    expect(saveAgent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'nora', enabled: true }));
    expect(host.querySelector('.manager-gap')).toBeNull();
    const select = host.querySelector<HTMLSelectElement>('.team-manager-fields select')!;
    expect(select.value).toBe('nora');
    expect(select.selectedOptions[0]!.disabled).toBe(false);
    expect(saveTeamManagerSettings).not.toHaveBeenCalled();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('offers every level Claude Code has, with or without a model, and saves the choice', async () => {
  const { host, set, levels, button, codexModels, saveTeamManagerSettings } = await levelSetup({});
  codexModels.mockClear();
  await set('Festes Agentenprofil', 'mila');
  expect(levels()).toEqual(['', 'low', 'medium', 'high', 'xhigh', 'max']);
  await set('Modell', 'sonnet');
  expect(levels()).toEqual(['', 'low', 'medium', 'high', 'xhigh', 'max']);
  await set('Denkstufe', 'max');
  expect(host.querySelector('[role=alert]')).toBeNull();
  await act(async () => button('Auswahl speichern').click());
  expect(saveTeamManagerSettings).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ agentId: 'mila', model: 'sonnet', effort: 'max' }));
});

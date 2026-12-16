// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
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

it('marks a saved non-Codex manager as unavailable and only allows an executable replacement', async () => {
  const saved = { workspaceId: 'workspace', agentId: 'claude', agentName: 'Claude', model: null,
    effort: null, initiative: 'balanced', revision: 1, updatedAt: null };
  const saveTeamManagerSettings = vi.fn().mockResolvedValue({ ...saved, agentId: 'codex', agentName: 'Codex' });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamManagerSettings: vi.fn().mockResolvedValue(saved), saveTeamManagerSettings,
    agents: vi.fn().mockResolvedValue([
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
    expect(select.querySelector<HTMLOptionElement>('option[value="claude"]')?.disabled).toBe(true);
    expect(button.disabled).toBe(true);
    expect(host.textContent).toContain('Dieses Manager-Profil kann nicht starten');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'codex');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(button.disabled).toBe(false);
    await act(async () => { button.click(); });
    expect(saveTeamManagerSettings).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'workspace',
      expectedRevision: 1, agentId: 'codex' }));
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

it('preselects a proposed profile without saving or carrying over team-wide member access', async () => {
  const agent = { id: 'next', name: 'New profile', kind: 'codex' as const, model: 'new-model', command: 'codex', args: [], enabled: true };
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
    expect(host.querySelector<HTMLInputElement>('.team-manager-fields input')?.value).toBe('new-model');
    expect(host.querySelector<HTMLInputElement>('input[type=checkbox]')?.checked).toBe(false);
    expect(saveTeamManagerSettings).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); }
});

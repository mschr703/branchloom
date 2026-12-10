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

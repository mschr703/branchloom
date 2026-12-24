// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectAgentRights } from '../../src/renderer/components/ProjectAgentRights';
import type { CodexWorkflowAccessMode } from '../../src/shared/project-agent-rights';

let host: HTMLDivElement, root: Root, save: ReturnType<typeof vi.fn>, openAgents: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  save = vi.fn(async ({ projectId, mode }: { projectId: string; mode: CodexWorkflowAccessMode }) => ({ projectId, mode }));
  openAgents = vi.fn();
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const render = (mode: CodexWorkflowAccessMode) => {
  vi.stubGlobal('studio', { projectCodexWorkflowAccess: async (projectId: string) => ({ projectId, mode }), setProjectCodexWorkflowAccess: save });
  return act(async () => root.render(<ProjectAgentRights projectId="synthetic" onOpenAgents={openAgents} />));
};
const choice = (mode: CodexWorkflowAccessMode) => host.querySelector<HTMLInputElement>(`input[type=radio][value=${mode}]`)!;
const button = (name: string) => [...host.querySelectorAll('button')].find(item => item.textContent!.trim() === name);
const click = (item: HTMLElement) => act(async () => item.click());

describe('project Codex access settings', () => {
  it('requires a deliberate acknowledgement before persisting full access', async () => {
    await render('workspace');
    expect(choice('workspace').checked).toBe(true);
    await click(choice('full'));
    expect(host.textContent).toContain('Er kann auch außerhalb des Projektordners Dateien');
    expect(button('Vollen Zugriff einschalten')!.disabled).toBe(true);
    expect(save).not.toHaveBeenCalled();
    await click(host.querySelector<HTMLInputElement>('input[type=checkbox]')!);
    await click(button('Vollen Zugriff einschalten')!);
    expect(save).toHaveBeenCalledWith({ projectId: 'synthetic', mode: 'full', acknowledgeFullAccess: true });
    expect(choice('full').checked).toBe(true);
    expect(host.querySelector('form')).toBeNull();
    expect(host.querySelector('[role=status]')!.textContent).toBe('Gespeichert');
  });

  it('forgets a choice that was called off, together with the acknowledgement', async () => {
    await render('workspace');
    await click(choice('full'));
    await click(host.querySelector<HTMLInputElement>('input[type=checkbox]')!);
    await click(button('Abbrechen')!);
    expect(choice('workspace').checked).toBe(true);
    await click(choice('full'));
    expect(host.querySelector<HTMLInputElement>('input[type=checkbox]')!.checked).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });

  it('takes full access back with one click, and keeps it when that is refused', async () => {
    await render('full');
    save.mockRejectedValueOnce(new Error('Pause the project queue before changing Codex workflow access.'));
    await click(choice('workspace'));
    expect(host.querySelector('[role=alert]')!.textContent).toBe('Pausiere die Projekt-Queue, bevor du den Zugriff für Codex-Workflows änderst.');
    expect(choice('full').checked).toBe(true);
    await click(choice('workspace'));
    expect(save).toHaveBeenLastCalledWith({ projectId: 'synthetic', mode: 'workspace', acknowledgeFullAccess: false });
    expect(choice('workspace').checked).toBe(true);
    expect(host.querySelector('[role=alert]')).toBeNull();
  });

  it('leads to the profiles for what other agents may do', async () => {
    await render('workspace');
    expect(host.textContent).toContain('Was sie dürfen, steht in ihrem Profil.');
    await click(button('Agenten öffnen')!);
    expect(openAgents).toHaveBeenCalledOnce();
  });
});

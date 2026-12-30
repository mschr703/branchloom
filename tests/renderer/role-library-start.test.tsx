// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { RoleLibraryPanel } from '../../src/renderer/components/RoleLibraryPanel';
import type { RoleLibrary, RoleRequest } from '../../src/shared/custom-roles';

const agents: RoleLibrary['agents'] = [{ id: 'one', name: 'Synthetic Codex', kind: 'codex', model: null }, { id: 'two', name: 'Synthetic Claude', kind: 'claude', model: null }];
type Props = Parameters<typeof RoleLibraryPanel>[0];

function panel(start: Partial<RoleLibrary> = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let library: RoleLibrary = { revision: 1, roles: [], agents, available: [], ...start };
  const customRoles = vi.fn(async (request: RoleRequest): Promise<RoleLibrary> => {
    if (request.action === 'save') library = { ...library, revision: library.revision + 1, roles: [...library.roles, { ...request.role, id: 'saved' }] };
    return library;
  });
  vi.stubGlobal('studio', { customRoles, codexModels: async () => [
    { id: 'precise', efforts:['low','high'] }, { id: 'quick', efforts:['low'] },
  ] });
  const host = document.createElement('div');
  document.body.append(host);
  let root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === label);
  return { host, customRoles, button,
    show: (reveal?: Props['reveal'], props: Partial<Props> = {}) =>
      act(async () => root.render(<RoleLibraryPanel projectId="island" reload={0} reveal={reveal} {...props} />)),
    restart: async () => { await act(async () => root.unmount()); root = createRoot(host); },
    click: (label: string) => act(async () => button(label)!.click()),
    name: () => host.querySelector<HTMLInputElement>('form input')?.value,
    agent: () => host.querySelector<HTMLSelectElement>('form select')! };
}

it('clears incompatible levels and limits a saved model to the chosen local reviewer', async () => {
  const { host, customRoles, show, click, agent } = panel({ agents:[{ ...agents[0]!, canConsult:true }, agents[1]!] });
  await show({ panel:'roles', start:'verifier' });
  const choose = (value: string) => act(async () => {
    agent().value = value;
    agent().dispatchEvent(new Event('change', { bubbles:true }));
  });
  const change = (input: HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles:true }));
  });
  const model = () => host.querySelector<HTMLInputElement>('.agent-setup-model input')!;
  const slider = () => host.querySelector<HTMLInputElement>('input[type=range]')!;
  await choose('one');
  await change(model(), 'precise');
  await change(slider(), '2');
  expect(slider().value).toBe('2');
  await change(model(), 'quick');
  expect(slider().value).toBe('0');
  await choose('two');
  expect(model()).toBeNull();
  expect(host.textContent).toContain('keine Einschätzung am Board');
  await choose('one');
  expect(model().value).toBe('');
  await change(model(), 'precise');
  await change(slider(), '2');
  await click('Speichern');
  expect(customRoles).toHaveBeenLastCalledWith(expect.objectContaining({ action:'save', role:expect.objectContaining({
    agentId:'one', level:{ model:'precise', effort:'high' },
  }) }));
  expect(host.querySelector('.role-line')?.textContent).toContain('precise');
  await show({ panel:'roles', start:'user' }, { team:{ workspaceId:'team', expectedMemberId:'me' }, owner:true });
  expect(model()).toBeNull();
});

it('fills in a ready-made role and saves it only after the person did', async () => {
  const { host, customRoles, show, restart, click, name, agent, button } = panel({ agents: agents.slice(0, 1) });
  const reveal = { panel: 'roles', start: 'user' } as const;
  await show(reveal);
  expect(name()).toBe('Nutzertester');
  expect(agent().value).toBe('one');
  expect(host.querySelector('textarea')!.value).toContain('aus Sicht eines Erstnutzers');
  expect(document.activeElement).toBe(host.querySelector('form input'));
  await click('Abbrechen');
  expect(host.querySelector('form')).toBeNull();
  expect(customRoles.mock.calls.map(([request]) => request.action)).toEqual(['list']);
  await show({ ...reveal });
  await click('Speichern');
  expect(customRoles).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'save', revision: 1,
    role: expect.objectContaining({ name: 'Nutzertester', agentId: 'one', mode: 'manual', tools: ['replay'] }) }));
  await restart();
  await show(reveal);
  expect(host.querySelector('form')).toBeNull();
  expect(host.textContent).toContain('Nutzertester');
  // The only agent has a role now, so the page says why there is nothing to create.
  expect(button('Rolle erstellen')).toBeUndefined();
  expect(host.textContent).toContain('Dafür fehlt ein freier Agent.');
});

it('starts at the one missing choice when several agents are free', async () => {
  const { host, customRoles, show, agent, button } = panel();
  await show({ panel: 'roles', start: 'verifier' }, { team: { workspaceId: 'ws', expectedMemberId: 'owner' }, owner: true });
  expect(agent().value).toBe('');
  expect(document.activeElement).toBe(agent());
  // The browser itself points at the empty choice.
  expect(button('Speichern')!.disabled).toBe(false);
  expect(host.querySelector('form')!.checkValidity()).toBe(false);
  expect(customRoles.mock.calls.map(([request]) => request.action)).toEqual(['list']);
});

it('opens an empty form for an own role and the plain list without a wish', async () => {
  const { host, show, name } = panel();
  await show({ panel: 'roles' });
  expect(host.querySelector('form')).toBeNull();
  await show({ panel: 'roles', start: 'own' });
  expect(name()).toBe('');
  expect(document.activeElement).toBe(host.querySelector('form input'));
});

it('keeps the wish when the first read fails', async () => {
  const { host, customRoles, show, click, name } = panel();
  customRoles.mockRejectedValueOnce(Error('timeout'));
  await show({ panel: 'roles', start: 'verifier' });
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Rollen konnten nicht aktualisiert werden.');
  await click('Neu laden');
  expect(name()).toBe('Prüfer');
});

it('says which card still needs a role that cannot be deleted', async () => {
  const { host, customRoles, show, click } = panel({ roles: [{ id: 'mine', name: 'Freigabe', mission: 'Aufgabe', agentId: 'one', mode: 'manual', skills: [], tools: [], advisor: null }] });
  const alert = () => host.querySelector('[role=alert]')?.textContent;
  await show({ panel: 'roles' });
  await act(async () => host.querySelector<HTMLButtonElement>('.role-line')!.click());
  customRoles.mockRejectedValueOnce(Error("Error invoking remote method 'studio:customRoles': Error: The card “Menü” still has this role as a reviewer. Remove it there first."));
  await click('Entfernen');
  expect(alert()).toContain('Bei der Karte „Menü“ ist diese Rolle noch als Prüfer eingetragen. Entferne sie dort zuerst.');
  expect(alert()).not.toContain('Rollen konnten nicht aktualisiert werden.');
  customRoles.mockRejectedValueOnce(Error('Stale roles'));
  await click('Entfernen');
  expect(alert()).toContain('Rollen konnten nicht aktualisiert werden.');
  await click('Neu laden');
  expect(alert()).toBeUndefined();
});

it('explains why nothing can be created while every agent is taken', async () => {
  const taken = agents.map((agent, index) => ({ id: 'role' + index, name: 'Rolle ' + index, mission: 'Aufgabe', agentId: agent.id, mode: 'manual' as const, skills: [], tools: [], advisor: null }));
  const { host, show } = panel({ roles: taken });
  await show({ panel: 'roles', start: 'user' });
  expect(host.querySelector('form')).toBeNull();
  expect(host.textContent).toContain('Jeder Agent kann in einem Projekt nur eine Rolle haben.');
});

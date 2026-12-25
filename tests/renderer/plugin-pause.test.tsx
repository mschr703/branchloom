// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { descriptors, type ExtensionState } from '../../src/shared/extensions';
import type { PluginDuty, TeamExtensionResult } from '../../src/shared/team-extensions';
import { PluginPause } from '../../src/renderer/components/PluginPause';
import { useTeamExtensions } from '../../src/renderer/team-extensions';

let count = 0;
/** A member whose project requires a plugin. The answer of the team server follows what this device allows. */
async function mount(options: { version?: string; exempt?: boolean; plugins?: Partial<ExtensionState>; leave?: () => Promise<never>; here?: boolean } = {}) {
  // Every test is a project of its own, because the window opens by itself only once for each.
  const scope = { workspaceId: 'team', projectId: 'project-' + ++count, expectedMemberId: 'member' }, version = options.version ?? '1.0.0';
  let plugins: ExtensionState[] = descriptors.map(entry => ({ ...entry, installed: !!options.here, enabled: !!options.here, review: false, ...options.plugins })), required = true;
  const allowed = () => plugins.some(plugin => plugin.id === 'repository-report' && plugin.enabled);
  const duty = (): PluginDuty | undefined => required ? { exempt: options.exempt ?? false, plugins: [{ id: 'repository-report', version, given: allowed(), here: allowed(), waiting: [] }] } : undefined;
  const api = {
    extensionCatalog: vi.fn(async () => plugins),
    changeExtension: vi.fn(async ({ id }: { id: string }) => plugins = plugins.map(plugin => plugin.id === id ? { ...plugin, installed: true, enabled: true } : plugin)),
    teamExtensions: vi.fn(async (): Promise<TeamExtensionResult> => ({ hidden: 0, skills: [], ...(duty() && { duty: duty()! }), list: { ...scope, canAdd: false, entries: [{ stamp: 'one', addedBy: 'Mira', updatedAt: 1, canEdit: false,
      item: { kind: 'plugin', id: 'repository-report', name: 'Repository Report', version, ...(required && { required: true as const }) } }] } })),
    leaveTeam: vi.fn(options.leave ?? (async () => undefined)),
  };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const proto = HTMLDialogElement.prototype;
  const restore = (['showModal', 'close'] as const).map(method => {
    const saved = Object.getOwnPropertyDescriptor(proto, method);
    Object.defineProperty(proto, method, { configurable: true, value(this: HTMLDialogElement) { this.toggleAttribute('open', method === 'showModal'); } });
    return () => saved ? Object.defineProperty(proto, method, saved) : Reflect.deleteProperty(proto, method);
  });
  const host = document.createElement('div'), root = createRoot(host), onLeft = vi.fn();
  document.body.append(host);
  onTestFinished(() => { act(() => root.unmount()); host.remove(); restore.forEach(undo => undo()); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  function Page() {
    const shared = useTeamExtensions(scope, undefined, false);
    return <PluginPause language="de" scope={scope} team="Testteam" shared={shared} onLeft={onLeft} />;
  }
  await act(async () => root.render(<Page />));
  const click = (name: string) => act(async () => {
    const found = [...host.querySelectorAll('button')].find(item => item.textContent === name);
    if (!found) throw Error('Missing button: ' + name);
    found.click();
  });
  return { api, host, click, onLeft, scope, dialog: () => host.querySelector('dialog'), line: () => host.querySelector('.signed-out-notice'),
    again: async () => { act(() => root.render(null)); await act(async () => root.render(<Page />)); },
    takeBack: () => { required = false; } };
}

it('tells a member once by itself that the project pauses them and keeps a line afterwards', async () => {
  const { host, click, dialog, line, again } = await mount();
  expect(dialog()!.textContent).toContain('Lesen, Karten bearbeiten und chatten kannst du weiter.');
  expect(dialog()!.textContent).toContain('Dateinamen im lokalen Git-Stand lesen');
  expect([...dialog()!.querySelectorAll('footer button')].map(item => item.textContent)).toEqual(['Zulassen und installieren', 'Team verlassen', 'Später']);
  await click('Später');
  expect(dialog()).toBeNull();
  // Only starting agents is held back, and the line says so.
  expect(line()!.querySelector('strong')!.textContent).toBe('Du kannst hier gerade keine Agenten starten');
  expect(line()!.textContent).toContain('Das Projekt verlangt ein Plugin: Repository Report. Erlaube es, dann geht es wieder. Alles andere kannst du weiter nutzen.');
  await again();
  expect(host.querySelector('dialog')).toBeNull();
  await click('Ansehen');
  expect(dialog()).toBeTruthy();
});

it('goes on right after the member allowed it', async () => {
  const { api, click, dialog, line } = await mount();
  await click('Zulassen und installieren');
  expect(api.changeExtension).toHaveBeenCalledExactlyOnceWith({ id: 'repository-report', version: '1.0.0', action: 'install' });
  expect(dialog()).toBeNull();
  expect(line()).toBeNull();
});

it('leaves the team only after a question and says so', async () => {
  const { api, click, dialog, onLeft, scope } = await mount();
  const ask = vi.fn(() => false);
  vi.stubGlobal('confirm', ask);
  window.confirm = ask;
  await click('Team verlassen');
  expect(ask).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Team „Testteam“ verlassen?'));
  expect(api.leaveTeam).not.toHaveBeenCalled();
  expect(dialog()).toBeTruthy();
  ask.mockReturnValue(true);
  await click('Team verlassen');
  expect(api.leaveTeam).toHaveBeenCalledExactlyOnceWith({ workspaceId: scope.workspaceId, expectedMemberId: scope.expectedMemberId });
  expect(onLeft).toHaveBeenCalledExactlyOnceWith('Du hast das Team „Testteam“ verlassen.');
});

it('stays when the team server did not confirm that somebody left', async () => {
  const { click, dialog, onLeft } = await mount({ leave: async () => { throw Error('offline'); } });
  window.confirm = () => true;
  await click('Team verlassen');
  expect(dialog()!.querySelector('[role=alert]')!.textContent).toContain('Der Teamserver hat das nicht bestätigt.');
  expect(onLeft).not.toHaveBeenCalled();
});

it('ends by itself soon after the owner took the duty back', async () => {
  vi.useFakeTimers();
  onTestFinished(() => { vi.useRealTimers(); });
  const { line, dialog, takeBack } = await mount();
  expect(line()).toBeTruthy();
  takeBack();
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
  expect(line()).toBeNull();
  expect(dialog()).toBeNull();
});

it.each([['the owner', { exempt: true }], ['somebody who already allowed it', { here: true }]])('never pauses %s', async (_, options) => {
  const { dialog, line } = await mount(options);
  expect(dialog()).toBeNull();
  expect(line()).toBeNull();
});

it.each([['needs a newer app', { version: '2.0.0' }, 'Verlangt wird Version 2.0.0.'], ['was withdrawn', { plugins: { blocked: true } }, 'Diese Version wurde zurückgezogen.']])(
  'does not offer to allow a plugin that %s', async (_, options, text) => {
  const { dialog } = await mount(options);
  expect(dialog()!.textContent).toContain(text);
  expect([...dialog()!.querySelectorAll('footer button')].map(item => item.textContent)).toEqual(['Team verlassen', 'Später']);
});

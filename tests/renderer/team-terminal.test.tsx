// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { TeamTerminalEvent } from '../../src/shared/team-terminal';
import { TeamTerminalView } from '../../src/renderer/components/TeamTerminalView';

vi.mock('../../src/renderer/components/SessionTerminal', () => ({
  SessionTerminal: ({ session, onInput, onResize }: {
    session: { id: string; output: string };
    onInput: (id: string, data: string) => Promise<void>;
    onResize: (id: string, cols: number, rows: number) => Promise<void>;
  }) => <div data-terminal={session.id}>
    <output>{session.output}</output>
    <button id="input" type="button" onClick={() => void onInput(session.id, 'sample')}>Write</button>
    <button id="resize" type="button" onClick={() => void onResize(session.id, 100, 30)}>Resize</button>
  </div>,
}));

const scope = { projectId: 'project', workspaceId: 'team', expectedMemberId: 'member' };
const target = { ...scope, terminalId: 'console' };
const preview = { ...target, checkoutPath: 'synthetic/checkout', localCommit: 'a'.repeat(40), baseCommit: 'b'.repeat(40) };
const find = (selector: string) => document.querySelector<HTMLElement>(selector)!;
const click = (selector: string) => act(async () => { find(selector).click(); });
const text = () => document.body.textContent ?? '';
const confirm = () => click('input[type=checkbox]');
const start = async () => {
  await click('.primary-button');
  await act(async () => { await vi.dynamicImportSettled(); });
};

function studio() {
  let listener: (event: TeamTerminalEvent) => void = () => {};
  const unsubscribe = vi.fn();
  return {
    teamWorkspace: vi.fn().mockResolvedValue({ member: { id: 'member', workspaceId: 'team' },
      projects: [{ id: 'project', canStartAgent: true }] }),
    previewTeamTerminal: vi.fn().mockResolvedValue(preview), startTeamTerminal: vi.fn().mockResolvedValue(undefined),
    stopTeamTerminal: vi.fn().mockResolvedValue(undefined), writeTeamTerminal: vi.fn().mockResolvedValue(undefined),
    resizeTeamTerminal: vi.fn().mockResolvedValue(undefined),
    onTeamTerminalEvent: vi.fn((onEvent: typeof listener) => { listener = onEvent; return unsubscribe; }),
    emit: (event: TeamTerminalEvent) => act(() => listener(event)), unsubscribe,
    commandTerminals: vi.fn(), startCommandTerminal: vi.fn(), writeSessionInput: vi.fn(), resizeSession: vi.fn(),
  };
}

async function mount(api = studio(), initial: Partial<typeof scope> = {}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  const onOpenAgents = vi.fn();
  const onOpenTeam = vi.fn();
  let guard!: () => boolean;
  const remove = vi.fn();
  const register = (callback: () => boolean) => { guard = callback; return remove; };
  const render = (next: Partial<typeof scope> = {}) => act(async () => {
    root.render(<TeamTerminalView {...scope} {...next} onOpenTeam={onOpenTeam} onOpenAgents={onOpenAgents} registerLeaveGuard={register} />);
  });
  const unmount = () => act(() => root.render(null));
  onTestFinished(() => {
    act(() => root.unmount());
    el.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  });
  await render(initial);
  return { api, render, unmount, remove, guard: () => guard(), onOpenAgents, onOpenTeam };
}

it('previews the device path, requires specific shell confirmation and uses only transient team I/O', async () => {
  const { api, guard, unmount, remove } = await mount(studio(), { expectedMemberId: undefined });
  expect(api.teamWorkspace).toHaveBeenCalledWith(scope.workspaceId);
  expect(api.previewTeamTerminal).toHaveBeenCalledExactlyOnceWith(scope);
  expect(text()).toContain(preview.checkoutPath);
  expect(text()).toContain('Abweichende Teambasis');
  expect(api.startTeamTerminal).not.toHaveBeenCalled();
  expect((find('.primary-button') as HTMLButtonElement).disabled).toBe(true);
  expect(guard()).toBe(true);
  await confirm();
  act(() => {
    const select = find('select') as HTMLSelectElement;
    select.value = 'cmd'; select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect((find('.primary-button') as HTMLButtonElement).disabled).toBe(true);
  await confirm();
  await start();
  expect(api.startTeamTerminal).toHaveBeenCalledExactlyOnceWith({ ...target, shell: 'cmd', confirmed: true });
  expect(api.writeTeamTerminal).not.toHaveBeenCalled();
  await click('#input'); await click('#resize');
  expect(api.writeTeamTerminal).toHaveBeenCalledExactlyOnceWith({ ...target, data: 'sample' });
  expect(api.resizeTeamTerminal).toHaveBeenCalledExactlyOnceWith({ ...target, cols: 100, rows: 30 });
  for (const call of [api.commandTerminals, api.startCommandTerminal, api.writeSessionInput, api.resizeSession])
    expect(call).not.toHaveBeenCalled();
  vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  expect(guard()).toBe(false);
  expect(api.stopTeamTerminal).not.toHaveBeenCalled();
  expect(guard()).toBe(true);
  unmount();
  expect(api.stopTeamTerminal).toHaveBeenCalledExactlyOnceWith(target);
  expect(api.unsubscribe).toHaveBeenCalledOnce();
  expect(remove).toHaveBeenCalledOnce();
});

it('ignores mismatched events and forgets the private display on revocation without auto-restarting', async () => {
  const { api, guard } = await mount();
  await confirm(); await start();
  for (const key of Object.keys(target)) {
    api.emit({ ...target, [key]: 'other', type: 'output', data: 'ignored' });
  }
  expect(text()).not.toContain('ignored');
  api.emit({ ...target, type: 'output', data: 'x'.repeat(120_000) + 'private' });
  expect(find('output').textContent).toHaveLength(100_000);
  expect(text()).toContain('private');
  api.emit({ ...target, type: 'ended', reason: 'revoked', exitCode: null });
  api.emit({ ...target, type: 'output', data: 'late' });
  expect(text()).not.toMatch(/private|late|synthetic\/checkout/);
  expect(find('[role=alert]').textContent).toContain('Berechtigung');
  expect(guard()).toBe(true);
  expect(api.startTeamTerminal).toHaveBeenCalledOnce();
});

it('cancels a pending start while switching accounts and never renders the old shell on a late success', async () => {
  const { api, render } = await mount();
  let resolve!: () => void;
  api.startTeamTerminal.mockImplementationOnce(() => new Promise(done => { resolve = () => done(undefined); }));
  await confirm(); await start();
  expect(text()).toContain('Abbrechen');
  api.previewTeamTerminal.mockResolvedValueOnce({ ...preview, expectedMemberId: 'other', terminalId: 'next', checkoutPath: 'different' });
  await render({ expectedMemberId: 'other' });
  expect(api.stopTeamTerminal).toHaveBeenCalledWith(target);
  await act(async () => resolve());
  api.emit({ ...target, type: 'output', data: 'old output' });
  expect(text()).toContain('different');
  expect(text()).not.toMatch(/old output|synthetic\/checkout/);
  expect(find('output')).toBeNull();
  expect((find('.primary-button') as HTMLButtonElement).disabled).toBe(true);
});

it('releases a delayed preview after leaving and never displays unknown IPC error details', async () => {
  const api = studio();
  let resolve!: (p: typeof preview) => void;
  api.previewTeamTerminal.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  const { render, onOpenAgents } = await mount(api);
  api.previewTeamTerminal.mockRejectedValueOnce(Error('unrelated internal detail'));
  await render({ projectId: 'other' });
  await act(async () => resolve(preview));
  expect(api.stopTeamTerminal).toHaveBeenCalledExactlyOnceWith(target);
  expect(api.startTeamTerminal).not.toHaveBeenCalled();
  expect(text()).not.toMatch(/internal detail|synthetic\/checkout/);
  await click('.team-terminal-actions .text-button');
  expect(onOpenAgents).toHaveBeenCalledOnce();
});

it('uses an explicit stop, clears output and requires a fresh confirmation for a later start', async () => {
  const { api } = await mount();
  await confirm(); await start();
  api.emit({ ...target, type: 'output', data: 'previous output' });
  await click('.command-terminal-screen-header button');
  expect(api.stopTeamTerminal).toHaveBeenCalledExactlyOnceWith(target);
  expect(text()).not.toContain('previous output');
  expect(text()).toContain('gestoppt');
  await click('.team-terminal-actions .secondary-button');
  expect(api.previewTeamTerminal).toHaveBeenCalledTimes(2);
  expect((find('.primary-button') as HTMLButtonElement).disabled).toBe(true);
});

it('distinguishes a confirmed missing grant from an unverified connection without starting a shell', async () => {
  const api = studio();
  api.teamWorkspace.mockResolvedValue({ member: { id: 'member', workspaceId: 'team' },
    projects: [{ id: 'project', canStartAgent: false }] });
  api.previewTeamTerminal.mockRejectedValue(Error('Der Teamzugriff und die Berechtigung zum Agentenstart müssen bestätigt sein.'));
  const { onOpenTeam } = await mount(api);
  expect(text()).toContain('Freigabe „Agenten starten“');
  expect(find('[role=alert]')).toBeNull();
  expect(find('input[type=checkbox]')).toBeNull();
  await click('.team-terminal-actions .text-button');
  expect(onOpenTeam).toHaveBeenCalledOnce();
  api.teamWorkspace.mockRejectedValueOnce(Error('Coordinator is unavailable.'));
  await click('.team-terminal-actions .secondary-button');
  expect(find('[role=alert]')).toBeTruthy();
  expect(text()).not.toContain('Team öffnen');
  expect(api.startTeamTerminal).not.toHaveBeenCalled();
});

it('releases the exact capability after an ambiguous launch failure', async () => {
  const { api } = await mount();
  api.startTeamTerminal.mockRejectedValueOnce(Error('unexpected launch details'));
  await confirm(); await start();
  expect(api.stopTeamTerminal).toHaveBeenCalledExactlyOnceWith(target);
  expect(text()).not.toContain('unexpected launch details');
  expect(find('output')).toBeNull();
});

// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { TeamTerminalEvent } from '../../src/shared/team-terminal';
import { TeamTerminalView } from '../../src/renderer/components/TeamTerminalView';
import { currentTeamTerminal } from '../../src/renderer/team-terminal-session';
import { forgetOutput, rememberOutput, shownOutput } from '../../src/renderer/terminal-replay';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';

/** Every console output that was drawn, including a frame that is replaced right away. */
const drawn = vi.hoisted(() => [] as string[]);
vi.mock('../../src/renderer/components/SessionTerminal', () => ({
  SessionTerminal: ({ session, onInput, onResize }: {
    session: { id: string; output: string };
    onInput: (id: string, data: string) => Promise<void>;
    onResize: (id: string, cols: number, rows: number) => Promise<void>;
  }) => <div data-terminal={session.id}>
    <output>{drawn.push(session.output) && session.output}</output>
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
    teamConnections: vi.fn().mockResolvedValue([{ workspaceId: 'other-team', memberId: 'member' }, { workspaceId: 'team', memberId: 'member' }]),
    commandTerminals: vi.fn(), startCommandTerminal: vi.fn(), writeSessionInput: vi.fn(), resizeSession: vi.fn(),
  };
}

async function mount(api = studio(), initial: Partial<typeof scope> = {}, language: LanguagePreference = 'de') {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', api);
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  const onOpenAgents = vi.fn();
  const onOpenTeam = vi.fn();
  const onOpenProject = vi.fn();
  const render = (next: Partial<typeof scope> = {}) => act(async () => {
    root.render(<UiLanguageContext.Provider value={language}><TeamTerminalView {...scope} {...next} onOpenTeam={onOpenTeam} onOpenAgents={onOpenAgents}
      projects={[{ workspaceId: 'team', projectId: 'project', projectName: 'Synthetic Island' }]} onOpenProject={onOpenProject} /></UiLanguageContext.Provider>);
  });
  const unmount = () => act(() => root.render(null));
  onTestFinished(() => {
    // The session outlives the view on purpose. Its process ends here like any other.
    api.emit({ ...target, type: 'ended', reason: 'stopped', exitCode: null });
    act(() => root.unmount());
    el.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals();
  });
  await render(initial);
  return { api, render, unmount, onOpenAgents, onOpenTeam, onOpenProject };
}

it('previews the device path, requires specific shell confirmation and uses only transient team I/O', async () => {
  const { api } = await mount(studio(), { expectedMemberId: undefined });
  expect(api.teamWorkspace).toHaveBeenCalledWith(scope.workspaceId);
  expect(api.previewTeamTerminal).toHaveBeenCalledExactlyOnceWith(scope);
  expect(text()).toContain(preview.checkoutPath);
  expect(text()).toContain('Abweichende Teambasis');
  expect(api.startTeamTerminal).not.toHaveBeenCalled();
  expect((find('.primary-button') as HTMLButtonElement).disabled).toBe(true);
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
});

it('keeps the running console while another view is open and shows what happened in the meantime', async () => {
  const { api, render, unmount } = await mount();
  await confirm(); await start();
  expect(document.querySelector('.command-terminal-screen > [role="separator"]')?.getAttribute('aria-label')).toBe('Höhe des Terminals');
  api.emit({ ...target, type: 'output', data: 'before ' });
  const ask = vi.spyOn(window, 'confirm');
  unmount();
  api.emit({ ...target, type: 'output', data: 'meanwhile ' });
  expect(ask).not.toHaveBeenCalled();
  expect(api.stopTeamTerminal).not.toHaveBeenCalled();
  await render();
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(find('output').textContent).toBe('before meanwhile ');
  expect(api.previewTeamTerminal).toHaveBeenCalledOnce();
  expect(api.startTeamTerminal).toHaveBeenCalledOnce();
  api.emit({ ...target, type: 'output', data: 'after' });
  expect(find('output').textContent).toBe('before meanwhile after');
  await click('#input');
  expect(api.writeTeamTerminal).toHaveBeenCalledExactlyOnceWith({ ...target, data: 'sample' });
  await click('.command-terminal-screen-header button');
  expect(api.stopTeamTerminal).toHaveBeenCalledExactlyOnceWith(target);
  expect(find('output')).toBeNull();
});

it('finishes a confirmed start even if the view closes while the folder is checked again', async () => {
  const { api, render, unmount } = await mount();
  let resolve!: () => void;
  api.startTeamTerminal.mockImplementationOnce(() => new Promise(done => { resolve = () => done(undefined); }));
  await confirm(); await start();
  unmount();
  await act(async () => resolve());
  expect(api.stopTeamTerminal).not.toHaveBeenCalled();
  await render();
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(find('[data-terminal=console]')).toBeTruthy();
});

it('says once why the console ended in the meantime and offers a fresh check without starting anything', async () => {
  const { api, render, unmount } = await mount();
  await confirm(); await start();
  api.emit({ ...target, type: 'output', data: 'private' });
  unmount();
  api.emit({ ...target, type: 'ended', reason: 'exited', exitCode: 0 });
  await render();
  expect(text()).toContain('Die Shell wurde beendet. · Exit-Code 0');
  expect(text()).not.toContain('private');
  expect(api.previewTeamTerminal).toHaveBeenCalledTimes(2);
  expect((find('.primary-button') as HTMLButtonElement).disabled).toBe(true);
  expect(api.startTeamTerminal).toHaveBeenCalledOnce();
  unmount(); await render();
  expect(text()).not.toContain('Die Shell wurde beendet');
});

it('names the project of a console that runs elsewhere instead of starting a second one', async () => {
  const { api, render, onOpenProject } = await mount();
  await confirm(); await start();
  api.emit({ ...target, type: 'output', data: 'private' });
  api.previewTeamTerminal.mockResolvedValue({ ...preview, projectId: 'other', terminalId: 'next', checkoutPath: 'second/checkout' });
  await render({ projectId: 'other' });
  expect(api.stopTeamTerminal).not.toHaveBeenCalled();
  expect(api.previewTeamTerminal).toHaveBeenCalledOnce();
  expect(text()).toContain('Synthetic Island');
  expect(text()).toContain(preview.checkoutPath);
  expect(text()).not.toContain('private');
  await click('.team-terminal-elsewhere .secondary-button');
  expect(onOpenProject).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ workspaceId: 'team', projectId: 'project' }));
  await click('.team-terminal-elsewhere .text-button');
  expect(api.stopTeamTerminal).toHaveBeenCalledExactlyOnceWith(target);
  expect(text()).toContain('second/checkout');
  expect(text()).not.toContain('Das Terminal wurde gestoppt');
});

it('releases a preview that never started when the view closes', async () => {
  const { api, unmount } = await mount();
  unmount();
  expect(api.stopTeamTerminal).toHaveBeenCalledExactlyOnceWith(target);
  expect(api.unsubscribe).toHaveBeenCalled();
});

it.each([['en', 'Local working copy', 'Start terminal'], ['fr', 'Copie de travail locale', 'Ouvrir le terminal'],
  ['zh-CN', '本地工作副本', '启动终端'], ['ru', 'Локальная рабочая копия', 'Запустить терминал']] as const)('shows the console in %s without German text', async (language, folder, launch) => {
  const { api, render } = await mount(studio(), {}, language);
  expect(text()).toContain(folder);
  expect(find('.primary-button').textContent).toBe(launch);
  await confirm(); await start();
  await click('.command-terminal-screen-header button');
  api.previewTeamTerminal.mockRejectedValueOnce(Error("Error invoking remote method 'studio:x': Error: Wähle unter Agenten eine lokale Git-Arbeitskopie für dieses Teamprojekt."));
  await click('.team-terminal-actions .secondary-button');
  expect(find('[role=alert]').textContent).not.toMatch(/Wähle|remote method/);
  expect(document.body.innerHTML).not.toMatch(/[äöüß]|Agenten|Arbeitskopie|Erneut|gestoppt/);
  await render();
});

it('ignores mismatched events and forgets the private display on revocation without auto-restarting', async () => {
  const { api } = await mount();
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

it.each([
  ['signing out', 'revoked'], ['losing access', 'revoked'], ['the shell closing', 'exited'], ['a crash', 'failed'],
] as const)('keeps nothing of the output anywhere in the window after %s', async (_cause, reason) => {
  const { api, render, unmount } = await mount();
  await confirm(); await start();
  api.emit({ ...target, type: 'output', data: 'private' });
  rememberOutput(target.terminalId, 'private');
  rememberOutput('another-terminal', 'still running');
  unmount();
  expect(shownOutput(target.terminalId)).toBe('private');
  api.emit({ ...target, type: 'ended', reason, exitCode: null });
  expect(shownOutput(target.terminalId)).toBe('');
  expect(shownOutput('another-terminal')).toBe('still running');
  forgetOutput('another-terminal');
  expect(currentTeamTerminal()).toBeNull();
  await render();
  expect(document.body.innerHTML).not.toContain('private');
});

it('never draws the output of the previous account, not even for one moment', async () => {
  const { api, render, unmount } = await mount();
  await confirm(); await start();
  api.emit({ ...target, type: 'output', data: 'private' });
  unmount();
  drawn.length = 0;
  api.previewTeamTerminal.mockResolvedValue({ ...preview, expectedMemberId: 'other', terminalId: 'next', checkoutPath: 'different' });
  await render({ expectedMemberId: 'other' });
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(drawn).toEqual([]);
  expect(api.stopTeamTerminal).toHaveBeenCalledExactlyOnceWith(target);
  expect(text()).toContain('different');
});

it('asks this device who is signed in before it shows a running console of an unnamed account', async () => {
  const { api, render, unmount } = await mount();
  await confirm(); await start();
  api.emit({ ...target, type: 'output', data: 'private' });
  unmount();
  drawn.length = 0;
  let answer!: (rows: { workspaceId: string; memberId: string }[]) => void;
  api.teamConnections.mockReturnValueOnce(new Promise(done => { answer = done; }));
  await render({ expectedMemberId: undefined });
  expect(text()).not.toMatch(/private|synthetic\/checkout/);
  expect(text()).toContain('geprüft');
  await act(async () => answer([{ workspaceId: 'team', memberId: 'member' }]));
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(find('output').textContent).toBe('private');
  expect(api.stopTeamTerminal).not.toHaveBeenCalled();
});

it.each([['another account', [{ workspaceId: 'team', memberId: 'other' }]], ['nobody', []]] as const)(
  'ends the console instead of showing it when %s is signed in now', async (_who, rows) => {
    const { api, render, unmount } = await mount();
    await confirm(); await start();
    api.emit({ ...target, type: 'output', data: 'private' });
    unmount();
    drawn.length = 0;
    api.teamConnections.mockResolvedValue([...rows]);
    api.teamWorkspace.mockRejectedValue(Error('denied'));
    await render({ expectedMemberId: undefined });
    expect(drawn).toEqual([]);
    expect(api.stopTeamTerminal).toHaveBeenCalledExactlyOnceWith(target);
    expect(currentTeamTerminal()).toBeNull();
    expect(text()).not.toMatch(/private|synthetic\/checkout/);
  });

it('does not show the console if this device cannot say who is signed in, but still lets the person stop it', async () => {
  const { api, render, unmount } = await mount();
  await confirm(); await start();
  api.emit({ ...target, type: 'output', data: 'private' });
  unmount();
  drawn.length = 0;
  api.teamConnections.mockRejectedValue(Error('locked'));
  await render({ expectedMemberId: undefined });
  expect(drawn).toEqual([]);
  expect(find('[role=alert]')).toBeTruthy();
  expect(api.stopTeamTerminal).not.toHaveBeenCalled();
  expect(currentTeamTerminal()).not.toBeNull();
  await click('.team-terminal-actions .text-button');
  expect(api.stopTeamTerminal).toHaveBeenCalledExactlyOnceWith(target);
});

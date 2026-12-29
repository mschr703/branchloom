// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CommandTerminalEvent } from '../../src/shared/types';
import type { TeamTerminalEvent } from '../../src/shared/team-terminal';
import { TerminalLauncher } from '../../src/renderer/components/TerminalLauncher';
import { startTeamTerminal } from '../../src/renderer/team-terminal-session';

type Props = Parameters<typeof TerminalLauncher>[0];
async function mount(studio: object, props: Partial<Props>) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', studio);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onOpen = vi.fn();
  onTestFinished(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const render = (next: Partial<Props>) => act(async () => root.render(
    <TerminalLauncher language="de" projectId={null} shared={null} current={false} disabled={false} onOpen={onOpen} {...next} />));
  await render(props);
  return { render, onOpen, button: () => host.querySelector<HTMLButtonElement>('.project-terminal-launcher')! };
}

it('shows a running project terminal until its process ends, also after visiting another project', async () => {
  const listeners = new Set<(event: CommandTerminalEvent) => void>();
  const rows: Record<string, { id: string; state: string }[]> = { island: [{ id: 'one', state: 'running' }, { id: 'old', state: 'exited' }], other: [] };
  const { render, button, onOpen } = await mount({
    commandTerminals: async (project: string) => rows[project],
    onCommandTerminalEvent: (listener: (event: CommandTerminalEvent) => void) => { listeners.add(listener); return () => listeners.delete(listener); },
  }, { projectId: 'island' });
  const emit = (event: CommandTerminalEvent) => act(async () => listeners.forEach(listener => listener(event)));
  expect(button().getAttribute('aria-label')).toBe('Projekt-Terminal, läuft');
  expect(button().title).toBe('Projekt-Terminal, läuft');
  expect(button().querySelector('.terminal-running')).toBeTruthy();
  button().click();
  expect(onOpen).toHaveBeenCalledOnce();

  await render({ projectId: 'other' });
  expect(button().getAttribute('aria-label')).toBe('Projekt-Terminal');
  await emit({ terminalId: 'one', projectId: 'island', type: 'output', data: 'still working' });
  expect(button().querySelector('.terminal-running')).toBeNull();
  await render({ projectId: 'island', language: 'en' });
  expect(button().getAttribute('aria-label')).toBe('Project terminal, running');

  await emit({ terminalId: 'one', projectId: 'other', type: 'state', data: '', state: 'exited' });
  expect(button().querySelector('.terminal-running')).toBeTruthy();
  await emit({ terminalId: 'one', projectId: 'island', type: 'state', data: '', state: 'exited' });
  expect(button().querySelector('.terminal-running')).toBeNull();
  await emit({ terminalId: 'two', projectId: 'island', type: 'state', data: '', state: 'running' });
  expect(button().querySelector('.terminal-running')).toBeTruthy();
});

it('keeps the running marker when the previous folder finishes closing', async () => {
  let listener!: (event: CommandTerminalEvent) => void;
  const { button } = await mount({
    commandTerminals: async () => [{ id: 'one', state: 'running' }],
    onCommandTerminalEvent: (next: typeof listener) => { listener = next; return () => {}; },
  }, { projectId: 'island', language: 'en' });
  const stop = (exitPending: boolean) => act(() => listener({ terminalId: 'one', projectId: 'island',
    type: 'state', data: '', state: 'stopped', exitPending }));
  stop(true);
  expect(button().title).toContain('Ending terminal');
  expect(button().querySelector('.terminal-running')).toBeNull();
  act(() => listener({ terminalId: 'two', projectId: 'island', type: 'state', data: '', state: 'running' }));
  stop(false);
  expect(button().getAttribute('aria-label')).toBe('Project terminal, running');
  expect(button().querySelector('.terminal-running')).toBeTruthy();
});

it('does not let a slow first answer replace a newer event', async () => {
  let answer!: (rows: { id: string; state: string }[]) => void;
  let listener!: (event: CommandTerminalEvent) => void;
  const { button } = await mount({
    commandTerminals: () => new Promise(done => { answer = done; }),
    onCommandTerminalEvent: (next: typeof listener) => { listener = next; return () => {}; },
  }, { projectId: 'island' });
  await act(async () => listener({ terminalId: 'one', projectId: 'island', type: 'state', data: '', state: 'exited' }));
  await act(async () => answer([{ id: 'one', state: 'running' }]));
  expect(button().querySelector('.terminal-running')).toBeNull();
});

it('marks only the shared project whose console runs on this device', async () => {
  let listener!: (event: TeamTerminalEvent) => void;
  const target = { workspaceId: 'team', projectId: 'island', expectedMemberId: 'member', terminalId: 'console' };
  const { render, button } = await mount({
    onTeamTerminalEvent: (next: typeof listener) => { listener = next; return () => {}; },
    startTeamTerminal: async () => undefined, stopTeamTerminal: async () => undefined,
  }, { shared: { workspaceId: 'team', projectId: 'island' } });
  expect(button().querySelector('.terminal-running')).toBeNull();
  await act(() => startTeamTerminal({ ...target, checkoutPath: 'synthetic', localCommit: 'a', baseCommit: null }, 'cmd'));
  expect(button().getAttribute('aria-label')).toBe('Projekt-Terminal, läuft');
  await render({ shared: { workspaceId: 'team', projectId: 'other' } });
  expect(button().querySelector('.terminal-running')).toBeNull();
  await render({ shared: { workspaceId: 'team', projectId: 'island' }, current: true });
  expect(button().getAttribute('aria-current')).toBe('page');
  await act(async () => listener({ ...target, type: 'ended', reason: 'exited', exitCode: 0 }));
  expect(button().querySelector('.terminal-running')).toBeNull();
});

it('stays a plain button if the state cannot be read', async () => {
  const { button } = await mount({ commandTerminals: async () => { throw Error('unavailable'); }, onCommandTerminalEvent: () => () => {} }, { projectId: 'island', disabled: true });
  expect(button().getAttribute('aria-label')).toBe('Projekt-Terminal');
  expect(button().disabled).toBe(true);
});

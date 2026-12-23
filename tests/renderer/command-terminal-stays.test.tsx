// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CommandTerminal, CommandTerminalEvent } from '../../src/shared/types';
import { CommandTerminalView } from '../../src/renderer/components/CommandTerminalView';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';

vi.mock('../../src/renderer/components/SessionTerminal', () => ({
  SessionTerminal: ({ session, onInput }: { session: CommandTerminal; onInput: (id: string, data: string) => Promise<void> }) =>
    <button data-terminal={session.id} type="button" onClick={() => void onInput(session.id, 'sample')}>{session.output}</button>,
}));

const terminal = (values: Partial<CommandTerminal>): CommandTerminal => ({ id: 'one', projectId: 'island', shell: 'powershell', state: 'running',
  startedAt: '2026-01-01T10:00:00.000Z', endedAt: null, exitCode: null, output: '', cardId: null, worktreePath: null, ...values });

/** Stands for the main process, which keeps the shell and its output. */
function device(rows: CommandTerminal[]) {
  const listeners = new Set<(event: CommandTerminalEvent) => void>();
  return {
    commandTerminals: vi.fn(async (project: string) => rows.filter(row => row.projectId === project).map(row => ({ ...row }))),
    commandTerminalTargets: async () => [], previewOutputErrors: () => new Promise(() => {}), startCommandTerminal: vi.fn(), stopCommandTerminal: vi.fn(), writeCommandTerminal: vi.fn(async () => undefined),
    onCommandTerminalEvent: (listener: (event: CommandTerminalEvent) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    print(id: string, data: string) {
      const row = rows.find(item => item.id === id)!;
      row.output += data;
      return act(async () => listeners.forEach(listener => listener({ terminalId: id, projectId: row.projectId, type: 'output', data })));
    },
  };
}

async function mount(studio: object) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', studio);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  const open = async (projectId: string, language: LanguagePreference = 'de') => {
    await act(async () => root.render(<UiLanguageContext.Provider value={language}>
      <CommandTerminalView key={projectId} projectId={projectId} columns={[]} onOpenCard={() => undefined} /></UiLanguageContext.Provider>));
    await act(async () => { await vi.dynamicImportSettled(); });
  };
  return { host, open, leave: () => act(async () => root.render(null)) };
}

it('returns to the same running shell after another view and another project', async () => {
  const studio = device([terminal({ output: 'before ' }), terminal({ id: 'two', projectId: 'other', output: 'second' })]);
  const { host, open, leave } = await mount(studio);
  await open('island');
  await studio.print('one', 'visible ');
  await leave();
  await studio.print('one', 'meanwhile ');
  await open('other');
  expect(host.querySelector('[data-terminal]')?.textContent).toBe('second');
  await studio.print('one', 'elsewhere ');
  expect(host.textContent).not.toContain('elsewhere');
  await open('island');
  expect(host.querySelector('[data-terminal=one]')?.textContent).toBe('before visible meanwhile elsewhere ');
  expect(host.querySelector('.command-terminal-screen > [role="separator"]')?.getAttribute('aria-label')).toBe('Höhe des Terminals');
  await act(async () => host.querySelector<HTMLButtonElement>('[data-terminal=one]')!.click());
  expect(studio.writeCommandTerminal).toHaveBeenCalledExactlyOnceWith({ terminalId: 'one', data: 'sample' });
  expect(studio.stopCommandTerminal).not.toHaveBeenCalled();
  expect(studio.startCommandTerminal).not.toHaveBeenCalled();
});

it.each([['de', 'Zum laufenden Terminal', 'Pausiere'], ['en', 'Go to the running terminal', 'Pause the project queue'],
  ['fr', 'Aller au terminal en cours', 'Suspendez la file'], ['zh-CN', '前往正在运行的终端', '请先暂停项目队列'],
  ['ru', 'К работающему терминалу', 'приостановите очередь']] as const)('keeps its way back and its problems in %s', async (language, back, problem) => {
  const studio = device([terminal({}), terminal({ id: 'old', state: 'failed', exitCode: 3, output: 'old' })]);
  const { host, open, leave } = await mount(studio);
  await open('island', language);
  await act(async () => host.querySelectorAll<HTMLButtonElement>('.command-terminal-history-item')[1]!.click());
  const button = [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === back)!;
  expect(host.querySelector('.command-terminal-screen-header')?.textContent).toContain(language === 'de' ? 'Exit-Code 3' : '3');
  await act(async () => button.click());
  expect(host.querySelector('[data-terminal=one]')).toBeTruthy();
  if (language !== 'de') expect(host.textContent).not.toMatch(/Exit-Code|Zum laufenden|erneut/);
  await leave();
  const empty = device([]);
  empty.startCommandTerminal.mockRejectedValue(Error("Error invoking remote method 'studio:startCommandTerminal': Error: Projektwarteschlange zuerst pausieren, bevor das Befehlsterminal startet."));
  vi.stubGlobal('studio', empty);
  await open('island', language);
  await act(async () => host.querySelector<HTMLButtonElement>('.command-terminal-start .primary-button')!.click());
  const alert = host.querySelector('[role=alert]')!.textContent!;
  expect(alert).not.toContain('remote method');
  expect(alert).toContain(language === 'de' ? 'Projektwarteschlange zuerst pausieren' : problem);
});

// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { CommandTerminalView } from '../../src/renderer/components/CommandTerminalView';

it('previews the target without launching a shell or running the example', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const start = vi.fn(async () => ({ id: 'terminal' }));
  const write = vi.fn();
  const unsubscribe = vi.fn();
  vi.stubGlobal('studio', { commandTerminals: async () => [], onCommandTerminalEvent: () => unsubscribe,
    commandTerminalTargets: async () => [{ cardId: 'one', cardTitle: 'Review', branch: 'topic', path: 'fixture/topic' }],
    startCommandTerminal: start, writeCommandTerminal: write });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<CommandTerminalView projectId="p" projectPath="fixture" columns={[]} onOpenCard={() => undefined} />));
    const select = (name: string, value: string) => {
      const field = host.querySelector<HTMLSelectElement>('select[aria-label="' + name + '"]')!;
      field.value = value;
      field.dispatchEvent(new Event('change', { bubbles: true }));
    };
    expect(host.querySelector('.command-terminal-cwd')?.textContent).toBe('fixture');
    await act(async () => { select('Shell auswählen', 'cmd'); select('Terminal-Arbeitsordner auswählen', 'one'); });
    expect(host.querySelector('.command-terminal-cwd')?.textContent).toBe('fixture/topic');
    expect(host.querySelector('.command-terminal-intro')?.textContent).toContain('Eingabeaufforderung');
    expect(start).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLButtonElement>('.command-terminal-start button')!.click());
    expect(start).toHaveBeenCalledWith({ projectId: 'p', shell: 'cmd', cardId: 'one' });
    expect(write).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
  expect(unsubscribe).toHaveBeenCalled();
});

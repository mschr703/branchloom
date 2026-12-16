// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';

const loadReplay = vi.hoisted(() => vi.fn());

vi.mock('../../src/renderer/components/SessionTerminal', async () => {
  loadReplay();
  const { createElement, useEffect } = await import('react');
  return { SessionTerminal: ({ onRenderedText }: { onRenderedText?: (text: string) => void }) => {
    useEffect(() => { onRenderedText?.('Geprüfter Terminalstand\nNächster Schritt'); }, []);
    return createElement('div', { 'data-testid': 'terminal-replay' }, 'Gerenderter Terminalstand');
  } };
});

const stamp = '2026-12-12T01:00:00.000Z';
const snapshot = {
  project: { id: 'p', name: 'Synthetisch', path: 'C:\\synthetisch', createdAt: stamp },
  columns: [], cards: [{ id: 'c', projectId: 'p', columnId: 'column', title: 'Testkarte', description: '', priority: 'none', labels: [], position: 0, createdAt: stamp, updatedAt: stamp, archivedAt: null }],
  agents: [{ id: 'a', name: 'Codex CLI', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [{ id: 's', projectId: 'p', cardId: 'c', agentId: 'a', state: 'exited', startedAt: stamp, endedAt: stamp, exitCode: 0, output: '\x1b[?1049h\x1b[HAlter Text\x1b[2JNeuer Text' }],
  workflows: [], notes: [],
} as ProjectSnapshot;

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

describe('interactive agent transcript', () => {
  it('shows a terminal replay and copies its labeled screen text instead of stripped redraw bytes', async () => {
    const { ActivityView } = await import('../../src/renderer/components/ActivityView');
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const save = vi.fn().mockResolvedValue(undefined);
    try {
      const props = { snapshot, onOpenCard: () => undefined, onOpenWorkflow: () => undefined, onSaveSessionAsNote: save };
      await act(async () => { root.render(createElement(ActivityView, props)); });
      expect(loadReplay).not.toHaveBeenCalled();
      await act(async () => { root.render(createElement(ActivityView, { ...props, openSession: { id: 's', token: 1 } })); });
      await act(async () => { await vi.dynamicImportSettled(); });
      expect(loadReplay).toHaveBeenCalledOnce();
      expect(host.querySelector('[data-testid="terminal-replay"]')).not.toBeNull();
      expect(host.textContent).toContain('Interaktiver Terminalstand');
      expect(host.textContent).not.toContain('Codex-Rohereignisse');
      expect(host.querySelector('.activity-transcript-switch')).toBeNull();
      const saveButton = [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.includes('In Memory speichern'))!;
      await act(async () => { saveButton.click(); });
      expect(save).toHaveBeenCalledOnce();
      expect(save.mock.calls[0]?.[0].output).toContain('Gespeicherter Terminalausschnitt');
      expect(save.mock.calls[0]?.[0].output).toContain('Geprüfter Terminalstand\nNächster Schritt');
      expect(save.mock.calls[0]?.[0].output).not.toContain('Alter Text');
    } finally {
      await act(async () => { root.unmount(); });
      host.remove();
    }
  });
});

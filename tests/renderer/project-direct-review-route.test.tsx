// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectDirectReviewRoute } from '../../src/renderer/components/ProjectDirectReviewRoute';
import type { ProjectSnapshot } from '../../src/shared/types';

const snapshot = { columns: [
  { id: 'execute', projectId: 'project', name: 'Executing', position: 2, autoStart: false },
  { id: 'review', projectId: 'project', name: 'Review', position: 3, autoStart: false },
  { id: 'automatic', projectId: 'project', name: 'Automatic', position: 4, autoStart: true },
  { id: 'done', projectId: 'project', name: 'Done', position: 5, autoStart: false },
] } as ProjectSnapshot;

afterEach(() => vi.unstubAllGlobals());

it('keeps auto Review off until the person selects a non-autostart column and saves it', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const saved = { projectId: 'project', enabled: false, targetColumnId: null, revision: 0, updatedAt: null };
  const calls: unknown[] = [];
  vi.stubGlobal('studio', {
    directReviewRoute: async () => saved,
    snapshot: async () => snapshot,
    setDirectReviewRoute: async (input: unknown) => { calls.push(input); return { ...saved, enabled: true, targetColumnId: 'review', revision: 1, updatedAt: '2026-12-12T12:00:00Z' }; },
  });
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<ProjectDirectReviewRoute projectId="project" language="de" />); });
    const select = host.querySelector<HTMLSelectElement>('select')!;
    const checkbox = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    const save = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(checkbox.checked).toBe(false);
    expect(save.disabled).toBe(true);
    expect([...select.options].map((option) => option.value)).toEqual(['', 'execute', 'review']);
    await act(async () => { checkbox.click(); });
    expect(save.disabled).toBe(true);
    await act(async () => { select.value = 'review'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(save.disabled).toBe(false);
    await act(async () => { host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(calls).toEqual([{ projectId: 'project', enabled: true, targetColumnId: 'review', expectedRevision: 0 }]);
    expect(save.disabled).toBe(true);
    expect(host.textContent).toContain('nur zur Prüfung verschoben');
    expect(host.textContent).toContain('letzte Spalte und Abschluss-Spalten');
  } finally { await act(async () => { root.unmount(); }); }
});

it('shows a visible warning when the saved Review destination was deleted', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    directReviewRoute: async () => ({ projectId: 'project', enabled: true, targetColumnId: null, revision: 1, updatedAt: '2026-12-12T12:00:00Z' }),
    snapshot: async () => snapshot,
  });
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<ProjectDirectReviewRoute projectId="project" language="de" />); });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Review-Ziel wurde gelöscht');
  } finally { await act(async () => { root.unmount(); }); }
});

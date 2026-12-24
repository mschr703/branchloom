// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProjectDirectReviewRoute } from '../../src/renderer/components/ProjectDirectReviewRoute';
import type { DirectReviewRoute } from '../../src/shared/direct-auto-review';
import type { ProjectSnapshot } from '../../src/shared/types';

const snapshot = { columns: [
  { id: 'execute', projectId: 'project', name: 'Executing', position: 2, autoStart: false },
  { id: 'review', projectId: 'project', name: 'Review', position: 3, autoStart: false },
  { id: 'automatic', projectId: 'project', name: 'Automatic', position: 4, autoStart: true },
  { id: 'done', projectId: 'project', name: 'Done', position: 5, autoStart: false },
  { id: 'foreign', projectId: 'other', name: 'Foreign', position: 1, autoStart: false },
] } as ProjectSnapshot;
const route = (change: Partial<DirectReviewRoute> = {}): DirectReviewRoute => ({ projectId: 'project', enabled: false, targetColumnId: null, revision: 0, updatedAt: null, ...change });

let host: HTMLDivElement, root: Root, read: ReturnType<typeof vi.fn>, write: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  read = vi.fn(async () => route());
  write = vi.fn(async ({ enabled, targetColumnId, expectedRevision }) => route({ enabled, targetColumnId, revision: expectedRevision + 1 }));
  vi.stubGlobal('studio', { directReviewRoute: read, setDirectReviewRoute: write, snapshot: async () => snapshot });
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const render = () => act(async () => root.render(<ProjectDirectReviewRoute projectId="project" language="de" />));
const select = () => host.querySelector('select')!;
const choose = (value: string) => act(async () => { select().value = value; select().dispatchEvent(new Event('change', { bubbles: true })); });

it('moves nothing until somebody chooses a column, and leaves out the ones that start agents or end the work', async () => {
  await render();
  expect(select().value).toBe('');
  expect([...select().options].map(option => option.textContent)).toEqual(['Nicht verschieben', 'Executing', 'Review']);
  await choose('review');
  expect(write).toHaveBeenCalledWith({ projectId: 'project', enabled: true, targetColumnId: 'review', expectedRevision: 0 });
  expect(select().value).toBe('review');
  expect(host.querySelector('[role=status]')!.textContent).toBe('Gespeichert');
  await choose('');
  expect(write).toHaveBeenLastCalledWith({ projectId: 'project', enabled: false, targetColumnId: null, expectedRevision: 1 });
});

it('warns when the chosen column was deleted, and can be switched off from there', async () => {
  read.mockResolvedValue(route({ enabled: true, revision: 1 }));
  await render();
  expect(host.querySelector('[role=alert]')!.textContent).toBe('Die gewählte Spalte wurde gelöscht. Wähle eine neue.');
  expect(select().selectedOptions[0]!.textContent).toBe('Bisherige Spalte');
  await choose('');
  expect(write).toHaveBeenCalledWith({ projectId: 'project', enabled: false, targetColumnId: null, expectedRevision: 1 });
  expect(host.querySelector('[role=alert]')).toBeNull();
});

it('names a chosen column that can no longer be the destination', async () => {
  read.mockResolvedValue(route({ enabled: true, targetColumnId: 'automatic', revision: 1 }));
  await render();
  expect(select().selectedOptions[0]!.textContent).toBe('Automatic');
  expect(host.querySelector('[role=alert]')!.textContent).toBe('Diese Spalte geht nicht mehr. Wähle eine andere.');
});

it('continues from the newest version after somebody else saved', async () => {
  await render();
  write.mockRejectedValueOnce(new Error('Review-Route wurde inzwischen geändert. Lade die Einstellungen neu.'));
  read.mockResolvedValue(route({ enabled: true, targetColumnId: 'execute', revision: 4 }));
  await choose('review');
  expect(host.querySelector('[role=alert]')).not.toBeNull();
  expect(select().value).toBe('execute');
  await choose('review');
  expect(write).toHaveBeenLastCalledWith({ projectId: 'project', enabled: true, targetColumnId: 'review', expectedRevision: 4 });
});

// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TeamDescriptionHistory } from '../../src/renderer/components/TeamDescriptionHistory';

const scope = { workspaceId: 'ws', projectId: 'p', expectedMemberId: 'm', cardId: 'c' };
const answer = { ...scope, revision: 3, draftRevision: 7, current: 'Now', proposed: 'Now', authors: [], locked: false, mayAccept: false,
  versions: [{ id: 'v2', actorName: 'Mia', createdAt: '2026-12-22T10:00:00.000Z' }, { id: 'v1', actorName: 'Ben', createdAt: '2026-12-21T10:00:00.000Z' }] };
let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
const read = vi.fn(), version = vi.fn();
const render = (props: { active?: boolean; revision?: number } = {}) => act(async () =>
  root.render(<TeamDescriptionHistory scope={scope} revision={3} active language="de" {...props} />));
const buttons = () => [...host.querySelectorAll('button')];
const click = (index: number) => act(async () => buttons()[index]!.click());

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  read.mockReset().mockResolvedValue(answer);
  version.mockReset().mockImplementation(async input => ({ ...input, text: input.versionId === 'v2' ? 'Before Mia' : '' }));
  Object.assign(window, { studio: { teamCardDescription: read, teamCardDescriptionVersion: version } });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it('reads the versions only once the history is open and again after a new revision', async () => {
  await render({ active: false });
  expect(read).not.toHaveBeenCalled();
  await render();
  expect(read).toHaveBeenCalledExactlyOnceWith(scope);
  expect(host.textContent).toContain('Mia hat die Beschreibung übernommen');
  await render({ active: false }); await render();
  expect(read).toHaveBeenCalledOnce();
  await render({ revision: 4 });
  expect(read).toHaveBeenCalledTimes(2);
});

it('loads an earlier text on request and says when there was none', async () => {
  await render(); await click(0);
  expect(version).toHaveBeenCalledExactlyOnceWith({ ...scope, versionId: 'v2' });
  expect(host.textContent).toContain('Before Mia');
  expect(buttons()[0]!.getAttribute('aria-expanded')).toBe('true');
  await click(0);
  expect(host.textContent).not.toContain('Before Mia');
  await click(0);
  expect(version).toHaveBeenCalledOnce();
  await click(1);
  expect(host.textContent).toContain('Davor gab es keine Beschreibung.');
});

it('explains a protected text, a missing right, an outage and an empty history', async () => {
  version.mockResolvedValue({ ...scope, versionId: 'v2', text: null });
  await render(); await click(0);
  expect(host.textContent).toContain('Geschützte Inhalte ausgeblendet.');
  read.mockRejectedValue(new Error('Team action is not permitted'));
  await render({ revision: 4 });
  expect(host.textContent).toContain('sehen nur Mitglieder, die Agenten starten dürfen');
  expect(host.textContent).not.toContain('Mia');
  read.mockRejectedValue(new Error('Coordinator is unavailable.'));
  await render({ revision: 5 });
  expect(host.textContent).toContain('derzeit nicht verfügbar');
  read.mockResolvedValue({ ...answer, versions: [] });
  await click(0);
  expect(host.textContent).toContain('noch nicht ersetzt');
});

// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { TeamMemberReviewRoute, TeamMemberReviewScope } from '../../src/shared/team-member-review-route';
import { TeamMemberReviewRoutePanel } from '../../src/renderer/components/TeamMemberReviewRoutePanel';

const scope = { projectId: 'project', workspaceId: 'team', memberId: 'owner' };
const columns = { sourceColumnId: 'executing', targetColumnId: 'review' };
const saved = { ...scope, enabled: true, revision: 1, columns };
const initial = { ...scope, enabled: false, revision: 0, columns };

function setup() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const read = vi.fn(async (_input: TeamMemberReviewScope): Promise<TeamMemberReviewRoute> => initial);
  const save = vi.fn(async (): Promise<TeamMemberReviewRoute> => saved);
  vi.stubGlobal('studio', { teamMemberReviewRoute: read, saveTeamMemberReviewRoute: save });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  const render = (next: TeamMemberReviewScope & { offline?: boolean } = scope) => act(async () => {
    root.render(<TeamMemberReviewRoutePanel {...next} />);
  });
  const button = (text: string) => [...host.querySelectorAll('button')].find(item => item.textContent?.includes(text));
  const click = (text: string) => act(async () => { button(text)!.click(); });
  return { host, read, save, render, click, button };
}

it('explains who can move cards, then explicitly enables and disables the exact saved rule', async () => {
  const ui = setup();
  await ui.render();
  expect(ui.read).toHaveBeenCalledExactlyOnceWith(scope);
  expect(ui.save).not.toHaveBeenCalled();
  expect(ui.host.querySelector('summary')?.textContent).toContain('Executing');
  const linkedText = document.getElementById(ui.button('einschalten')!.getAttribute('aria-describedby')!)!.textContent;
  expect(linkedText).toContain('Aufgabensteuerung');
  expect(linkedText).toContain('Feldprüfung');
  expect(linkedText).toContain('Abnahme und Zusammenführen bleiben manuell');
  await ui.click('einschalten');
  expect(ui.save).toHaveBeenCalledExactlyOnceWith({ ...scope, expectedRevision: 0, enabled: true, columns });
  expect(ui.host.querySelector('[role=status]')?.textContent).toBe('Aktiv');
  ui.save.mockResolvedValueOnce({ ...initial, revision: 2 });
  await ui.click('ausschalten');
  expect(ui.save).toHaveBeenLastCalledWith({ ...scope, expectedRevision: 1, enabled: false, columns: null });
  expect(ui.host.querySelector('[role=status]')?.textContent).toBe('Aus');
});

it('offers only a fresh read after an unconfirmed write and allows disabling a broken route', async () => {
  const ui = setup();
  await ui.render();
  ui.save.mockRejectedValueOnce(new Error('private-error'));
  await ui.click('einschalten');
  expect(ui.host.querySelector('[role=alert]')?.textContent).toContain('nicht bestätigt');
  expect(ui.host.textContent).not.toContain('private-error');
  expect(ui.button('einschalten')).toBeUndefined();
  ui.read.mockResolvedValueOnce({ ...saved, columns: null });
  await ui.click('neu laden');
  expect(ui.host.querySelector('[role=status]')?.textContent).toBe('Blockiert');
  expect(ui.button('ausschalten')).toBeDefined();
  expect(ui.save).toHaveBeenCalledOnce();
});

it('drops late replies on account or project switches and never enables a move while offline', async () => {
  const ui = setup();
  let resolve!: (value: TeamMemberReviewRoute) => void;
  ui.read.mockReturnValueOnce(new Promise(done => { resolve = done; }));
  await ui.render();
  await ui.render({ ...scope, offline: true });
  expect(ui.read).toHaveBeenCalledOnce();
  expect(ui.host.querySelector('button')).toBeNull();
  const other = { ...scope, projectId: 'other', memberId: 'other-owner' };
  ui.read.mockResolvedValueOnce({ ...initial, ...other, columns: null });
  await ui.render(other);
  await act(async () => { resolve(saved); });
  expect(ui.button('einschalten')).toBeUndefined();
  expect(ui.button('ausschalten')).toBeUndefined();
  expect(ui.host.querySelector('[role=alert]')?.textContent).toContain('Spalten');
  expect(ui.save).not.toHaveBeenCalled();
});

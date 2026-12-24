// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TeamRunHandoff } from '../../src/renderer/components/TeamRunHandoff';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { TeamEarlierRun } from '../../src/shared/team-earlier-run';

const scope = { workspaceId: 'crew', projectId: 'garden', expectedMemberId: 'mia' };
const left = (more: Partial<TeamEarlierRun> = {}): TeamEarlierRun => ({ runId: 'run-1', startedAt: '2026-12-23T09:00:00Z', endedAt: '2026-12-23T09:20:00Z', finished: true, edited: false,
  notes: { new: 'Beds show their harvest day', use: '', checked: '14 tests passed', open: '' },
  git: { head: 'abcdef1234567890', committed: false, dirty: true, files: ['src/bed.ts'], fileCount: 1 }, ...more });
let host: HTMLElement, root: Root, saved: TeamEarlierRun | null;
const read = vi.fn(async (_input: object) => saved);
const remove = vi.fn(async (_input: object) => { saved = saved && { ...saved, notes: null }; });
const show = (props: Partial<Parameters<typeof TeamRunHandoff>[0]> = {}, language: LanguagePreference = 'de') => act(async () => root.render(
  <UiLanguageContext.Provider value={language}><TeamRunHandoff scope={scope} cardId="bed" cardRevision={4} revision="1" canDelete={() => true} {...props} /></UiLanguageContext.Provider>));
const button = (name: string) => [...host.querySelectorAll('button')].find((item) => item.textContent === name);

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { teamRunHandoff: read, deleteTeamRunHandoff: remove });
  vi.stubGlobal('confirm', vi.fn(() => true));
  for (const call of [read, remove]) call.mockClear();
  saved = left();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it('shows what the last run left, apart from what Git says', async () => {
  await show();
  expect(read).toHaveBeenCalledExactlyOnceWith({ ...scope, cardId: 'bed', expectedRevision: 4 });
  expect(host.querySelector('summary')!.textContent).toContain('Übergabe');
  expect(host.textContent).toContain('Beds show their harvest day');
  expect(host.textContent).toContain('Kein neuer Commit · Änderungen ohne Commit · 1 Datei geändert');
  expect(host.textContent).toContain('Der nächste Lauf dieser Karte bekommt diese Übergabe als ungeprüfte Angabe mit.');
  await show({ revision: '2' });
  expect(read).toHaveBeenCalledTimes(2);
});

it('stays away if nobody left anything, the team server is older or the app cannot ask', async () => {
  saved = null;
  await show();
  expect(host.innerHTML).toBe('');
  read.mockRejectedValueOnce(new Error('Team server is older'));
  await show({ revision: '2' });
  expect(host.innerHTML).toBe('');
  vi.stubGlobal('studio', {});
  await show({ revision: '3' });
  expect(host.innerHTML).toBe('');
});

it('deletes the words only after a confirmation and only for those who may', async () => {
  await show({ canDelete: (runId) => runId !== 'run-1' });
  expect(button('Löschen')).toBeUndefined();
  await show();
  vi.mocked(window.confirm).mockReturnValueOnce(false);
  await act(async () => button('Löschen')!.click());
  expect(remove).not.toHaveBeenCalled();
  await act(async () => button('Löschen')!.click());
  expect(remove).toHaveBeenCalledExactlyOnceWith({ ...scope, runId: 'run-1' });
  expect(host.textContent).not.toContain('harvest day');
  expect(host.textContent).toContain('Kein Bericht vom Agenten');
  expect(button('Löschen')).toBeUndefined();
});

it('keeps the words and says why if they could not be deleted', async () => {
  remove.mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
  await show();
  await act(async () => button('Löschen')!.click());
  expect(host.textContent).toContain('Beds show their harvest day');
  expect(host.querySelector('[role="alert"]')!.textContent).toBeTruthy();
});

it('says when the run was one of the device with the project, which nobody deletes from here', async () => {
  saved = left({ onHost: true });
  await show();
  expect(host.querySelector('summary')!.textContent).toContain('Gerät mit dem Projekt');
  expect(host.textContent).toContain('Beds show their harvest day');
  expect(button('Löschen')).toBeUndefined();
});

it('says when the owner made the run before the project moved, and lets the people who manage it delete the words', async () => {
  saved = left({ moved: true });
  await show();
  expect(host.querySelector('summary')!.textContent).toContain('Vor dem Umzug auf dem Gerät des Owners');
  await act(async () => button('Löschen')!.click());
  expect(remove).toHaveBeenCalledExactlyOnceWith({ ...scope, runId: 'run-1' });
});

it('names a run that did not finish and words that a person changed, in the language of the app', async () => {
  saved = left({ finished: false, edited: true });
  await show({}, 'en');
  expect(host.querySelector('summary')!.textContent).toMatch(/Handoff.*Not finished.*Changed by a person/);
});

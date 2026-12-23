// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TeamCardStart } from '../../src/renderer/components/TeamCardStart';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { MemberStartRequest, MissingPredecessorCode, StartPackagePreview } from '../../src/shared/start-package';

const request: MemberStartRequest = { workspaceId: 'w', projectId: 'p', cardId: 'fares', expectedMemberId: 'm', expectedRevision: 1, agentId: 'a' };
let host: HTMLElement, root: Root, missingCode: MissingPredecessorCode[];
const preview = vi.fn(async (_input: MemberStartRequest): Promise<StartPackagePreview> => ({ text: 'Task: Tarife', characters: 12, surplus: 0, attachments: 0, left: [],
  parts: [{ id: 'title', characters: 12 }, { id: 'predecessors', characters: 90, count: 1 }], missingCode }));
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(600); });
const show = async (language: LanguagePreference = 'de') => {
  await act(async () => root.render(<UiLanguageContext.Provider value={language}><TeamCardStart request={request} revision="" language={language} disabled={false} agreement={false} fallback="Der Agent bekommt die Karte.">
    {({ blocked }) => <button type="button" disabled={blocked}>Start</button>}</TeamCardStart></UiLanguageContext.Provider>));
  await settle();
};
const note = () => host.querySelector<HTMLElement>('.missing-code');

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { previewTeamMemberStart: preview });
  missingCode = [{ cardId: 'route', title: 'Route', reason: 'apart', accepted: false }];
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('says right before the button that the code of the card before is missing, and leaves the decision to the person', async () => {
  await show();
  expect(note()!.textContent).toBe('Code der Vorgängerkarte fehlt„Route“ ist noch nicht ins Projekt übernommen.Startest du trotzdem, erfährt der Agent, dass dieser Code fehlt.');
  const start = host.querySelector('button')!;
  expect(start.disabled).toBe(false);
  expect(note()!.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(host.querySelector('.card-start-preview summary')!.textContent).toContain('1 Vorgängerkarte');
});

it('says so in the language of the app and names every card', async () => {
  missingCode.push({ cardId: 'zones', title: 'Zonen', reason: 'unknown', accepted: false });
  await show('en');
  expect(note()!.querySelector('strong')!.textContent).toBe('Code of 2 prerequisite cards is missing');
  expect([...note()!.querySelectorAll('li')].map((item) => item.textContent)).toEqual(['“Route” has not been merged into the project yet.', 'Git could not check whether the code of “Zonen” is already there.']);
});

it('stays quiet once the code is there', async () => {
  missingCode = [];
  await show();
  expect(note()).toBeNull();
});

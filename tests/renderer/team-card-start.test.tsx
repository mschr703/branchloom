// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TeamCardStart } from '../../src/renderer/components/TeamCardStart';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { MemberStartRequest, MissingPredecessorCode, StartPackagePreview } from '../../src/shared/start-package';

const request: MemberStartRequest = { workspaceId: 'w', projectId: 'p', cardId: 'fares', expectedMemberId: 'm', expectedRevision: 1, agentId: 'a' };
let host: HTMLElement, root: Root, missingCode: MissingPredecessorCode[], owner: string | null, fixed: boolean, here: boolean;
const openCard = vi.fn();
const preview = vi.fn(async (_input: MemberStartRequest): Promise<StartPackagePreview> => ({ text: 'Task: Tarife', characters: 12, surplus: 0, attachments: 0, left: [],
  parts: [{ id: 'title', characters: 12 }, { id: 'predecessors', characters: 90, count: 1 }], missingCode }));
const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(600); });
const show = async (language: LanguagePreference = 'de', revision = '') => {
  await act(async () => root.render(<UiLanguageContext.Provider value={language}><TeamCardStart request={request} revision={revision} language={language} disabled={false} agreement={false} fallback="Der Agent bekommt die Karte." code={{ owner, fixed, here, onOpen: openCard }}>
    {({ blocked }) => <button type="button" disabled={blocked}>Start</button>}</TeamCardStart></UiLanguageContext.Provider>));
  await settle();
};
const button = (name: string) => [...host.querySelectorAll('button')].find((item) => item.textContent!.trim() === name);
const note = () => host.querySelector<HTMLElement>('.missing-code');

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { previewTeamMemberStart: preview });
  missingCode = [{ cardId: 'route', title: 'Route', reason: 'apart', accepted: false }]; owner = null; fixed = false; here = true; openCard.mockClear();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it('says right before the button that the code of the card before is missing, and leaves the decision to the person', async () => {
  await show();
  expect(note()!.textContent).toBe('Code der Vorgängerkarte fehlt„Route“ ist noch nicht ins Projekt übernommen.Startest du trotzdem, erfährt der Agent, dass dieser Code fehlt.Karte öffnen');
  const start = button('Start')!;
  expect(start.disabled).toBe(false);
  expect(note()!.compareDocumentPosition(start) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(host.querySelector('.card-start-preview summary')!.textContent).toContain('1 Vorgängerkarte');
});

it('tells the owner of a result that is taken over but not released, and leads to where that happens', async () => {
  missingCode = [{ cardId: 'route', title: 'Route', reason: 'held', accepted: false }];
  await show();
  expect(note()!.querySelector('li')!.textContent).toBe('„Route“ ist übernommen, aber noch nicht für alle freigegeben. Neue Läufe starten noch vom alten Stand.');
  expect(note()!.textContent).toContain('Öffne die Karte und klick auf „Für alle freigeben“.');
  await act(async () => button('Karte öffnen')!.click());
  expect(openCard).toHaveBeenCalledExactlyOnceWith('route');
  // A card with a state of its own keeps it, whatever is released.
  fixed = true;
  await show();
  expect(note()!.querySelector('li')!.textContent).toBe('„Route“ ist im Projekt, aber diese Karte startet von einem älteren, festen Stand.');
  expect(note()!.querySelector('button')).toBeNull();
});

it.each(['apart', 'held'] as const)('says to everybody else who can bring the code in (%s)', async (reason) => {
  missingCode = [{ cardId: 'route', title: 'Route', reason, accepted: false }]; owner = 'Mara';
  await show();
  expect(note()!.textContent).toBe('Code der Vorgängerkarte fehltDer Code von „Route“ ist noch nicht im gemeinsamen Projektstand.Mara kann das Ergebnis übernehmen und für alle freigeben.Startest du trotzdem, erfährt der Agent, dass dieser Code fehlt.');
});

it('does not claim that code is missing when nobody can tell', async () => {
  missingCode = [{ cardId: 'route', title: 'Route', reason: 'unknown', accepted: false }]; owner = 'Mara';
  await show();
  expect(note()!.textContent).toBe('Vielleicht fehlt Code der VorgängerkarteOb der Code von „Route“ im gemeinsamen Projektstand ist, lässt sich hier nicht feststellen.Mara weiß, ob das Ergebnis schon übernommen und für alle freigegeben ist.Startest du trotzdem, erfährt der Agent, dass dieser Code fehlen kann.');
  owner = null;
  await show();
  await act(async () => button('Karte öffnen')!.click());
  expect(openCard).toHaveBeenCalledExactlyOnceWith('route');
});

it('does not guess before this device has the state the run starts from', async () => {
  here = false;
  missingCode = [{ cardId: 'zones', title: 'Zonen', reason: 'unknown', accepted: false }];
  await show();
  expect(note()).toBeNull();
  // What the team server knows for sure counts anyway.
  missingCode = [...missingCode, { cardId: 'route', title: 'Route', reason: 'apart', accepted: false }];
  await show('de', 'later');
  expect(note()!.querySelectorAll('li')).toHaveLength(1);
  expect(note()!.textContent).toContain('„Route“ ist noch nicht ins Projekt übernommen.');
});

it('says so in the language of the app and names every card', async () => {
  missingCode.push({ cardId: 'zones', title: 'Zonen', reason: 'unknown', accepted: false });
  await show('en');
  expect(note()!.querySelector('strong')!.textContent).toBe('Code of 2 prerequisite cards is missing');
  expect([...note()!.querySelectorAll('li')].map((item) => item.textContent)).toEqual(['“Route” has not been merged into the project yet.', 'It cannot be determined here whether the code of “Zonen” is in the shared project state.']);
});

it('stays quiet once the code is there', async () => {
  missingCode = [];
  await show();
  expect(note()).toBeNull();
});

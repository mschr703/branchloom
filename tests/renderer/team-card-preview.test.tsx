// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { browserOwnerKey, teamCardKey, type BrowserOwner } from '../../src/shared/browser-space';
import type { PageMark } from '../../src/shared/page-mark';
import type { BrowserState } from '../../src/shared/types';

const uuid = (end: number) => `00000000-0000-4000-8000-${String(end).padStart(12, '0')}`;
const projectId = uuid(1), workspaceId = uuid(2), columnId = uuid(3), cardId = uuid(4), secondId = uuid(5), memberId = uuid(97);
const team = { kind: 'team', workspaceId, projectId, memberId } as const, key = teamCardKey(team, cardId), url = 'http://localhost:5173/konto';
const card = (id: string, title: string) => ({ id, columnId, title, priority: 'none', runningSince: null, revision: 0, assigneeMemberId: null });
const board = { projectName: 'Synthetic app', observedAt: '2026-11-29T10:30:30.000Z', queueState: 'off', projectPauseState: 'active', truncated: false, columns: [{ id: columnId, name: 'To Do', startsAgent: false }], cards: [card(cardId, 'Kasse prüfen'), card(secondId, 'Suche bauen')] };
const showing = (owner: BrowserOwner = team, id = key, change: object = {}): BrowserState => ({ tabs: [{ id: 'tab', url, title: 'Konto', loading: false, canGoBack: false, canGoForward: false, error: null, card: { id, title: 'Kasse prüfen' }, ...change }], activeTabId: 'tab', url, title: 'Konto', loading: false, canGoBack: false, canGoForward: false, error: null, diagnostics: [], space: { key: browserOwnerKey(owner), showsEarlier: false, earlier: null } });
const nothing: BrowserState = { ...showing(), tabs: [], activeTabId: null, url: '' };
const known = (source: string, address: string | null, home: string | null = null) => ({ next: { source, url: address }, run: null, canStart: false, home });
const mark: PageMark = { cardId: key, url, element: { kind: 'button', name: 'Jetzt kaufen', selector: 'main > button' }, width: 851, height: 782, version: null };
let mount: HTMLDivElement, root: ReturnType<typeof createRoot>, browser: BrowserState, emit: (state: BrowserState) => void, rights: Record<string, boolean>;
const onOpenChat = vi.fn(), onOpenBrowser = vi.fn(), confirm = vi.fn(), copy = vi.fn();
const api = { teamBoard: vi.fn(), teamWorkspace: vi.fn(), cardPage: vi.fn(), openCardPage: vi.fn(), browserState: vi.fn(async () => browser), markCardPage: vi.fn(), cardPageWindow: vi.fn(), setProjectStartPage: vi.fn(), cancelPageMark: vi.fn(async () => undefined), browserSetVisible: vi.fn(async () => undefined), browserSetBounds: vi.fn(async () => undefined), devEnvironmentProfile: vi.fn() };
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  HTMLDialogElement.prototype.showModal = function () { this.open = true; }; HTMLDialogElement.prototype.close = function () { this.open = false; };
  for (const call of [...Object.values(api), onOpenChat, onOpenBrowser, confirm, copy]) call.mockClear();
  browser = nothing; rights = { canEditDraft: true, canManageTask: false, canStartAgent: false, canShareResult: false, canProposePlan: false, canAcceptPlan: false };
  api.teamBoard.mockResolvedValue(board); api.teamWorkspace.mockImplementation(async () => ({ member: { id: memberId, workspaceId, displayName: 'Ada', role: 'editor' }, projects: [{ id: projectId, name: 'Synthetic app', ...rights }] }));
  api.cardPage.mockResolvedValue(known('none', null)); api.openCardPage.mockImplementation(async () => { browser = showing(); emit(browser); return known('card', url); }); api.markCardPage.mockResolvedValue(mark);
  api.setProjectStartPage.mockImplementation(async ({ address }: { address: string | null }) => address); api.cardPageWindow.mockImplementation(async () => browser);
  confirm.mockReturnValue(true); vi.stubGlobal('confirm', confirm); copy.mockResolvedValue(undefined); Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } });
  const calls: Record<string, unknown> = { ...api, onBrowserState: (callback: typeof emit) => { emit = callback; return () => undefined; }, teamMemberRunEvents: async () => ({ events: [], hasMore: false }), localTeamMemberActivity: async () => ({}), teamProjectMembers: async () => [], teamConnections: async () => [], agents: async () => [], teamMemberRunForCard: async () => null, pendingTeamMemberReportForCard: async () => null };
  vi.stubGlobal('studio', new Proxy({}, { get: (_target, name) => calls[String(name)] ?? (String(name).startsWith('on') ? () => () => undefined : () => new Promise(() => undefined)) }));
  document.elementFromPoint = () => null; mount = document.body.appendChild(document.createElement('div')); root = createRoot(mount);
});
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); Reflect.deleteProperty(navigator, 'clipboard'); document.body.replaceChildren(); });
const render = (language: 'de' | 'en' = 'de') => act(async () => { root.render(<UiLanguageContext.Provider value={language}><RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" language={language} onTeam={() => undefined} onOpenChat={onOpenChat} onOpenBrowser={onOpenBrowser} /></UiLanguageContext.Provider>); });
const button = (name: string) => [...mount.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent!.trim()) === name)!;
const click = (name: string) => act(async () => { button(name).click(); });
const select = (title: string) => act(async () => { [...mount.querySelectorAll<HTMLElement>('.task-card')].find(item => item.textContent!.includes(title))!.click(); });
const pane = () => mount.querySelector<HTMLElement>('.card-preview-pane'), sheet = () => mount.querySelector<HTMLElement>('.remote-team-card-detail'), sent = () => mount.querySelector('.card-mark pre')!.textContent!;
const type = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value); field.dispatchEvent(new Event('input', { bubbles: true })); });
const open = async (title = 'Kasse prüfen') => { await render(); await select(title); await click('Vorschau'); };
const visit = async (address = 'localhost:5173/konto') => { await type(mount.querySelector<HTMLInputElement>('#card-preview-address')!, address); await click('Öffnen'); };
const note = async (value: string) => { await click('Stelle markieren'); await type(mount.querySelector<HTMLTextAreaElement>('.card-mark textarea')!, value); };

it('offers the page next to a shared card, opens nothing by itself and says whose device localhost is', async () => {
  await render(); await select('Kasse prüfen');
  expect(button('Vorschau').closest('header')).not.toBeNull(); expect(button('Vorschau').getAttribute('aria-pressed')).toBe('false'); expect(pane()).toBeNull(); expect(api.cardPage).not.toHaveBeenCalled();
  await click('Vorschau');
  expect(pane()!.closest('dialog')).toBe(sheet()!.closest('dialog')); expect(pane()!.nextElementSibling).toBe(sheet());
  expect(api.cardPage).toHaveBeenCalledWith(key); expect(api.openCardPage).not.toHaveBeenCalled(); expect(api.devEnvironmentProfile).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(mount.querySelector('#card-preview-address'));
  expect(pane()!.textContent).toContain('„localhost“ meint immer dein Gerät. Den Server dort startest du selbst.'); expect(pane()!.textContent).not.toContain('Vorschau dieser Karte starten');
  await visit(); expect(api.openCardPage).toHaveBeenCalledWith({ cardId: key, address: 'localhost:5173/konto', title: 'Kasse prüfen' });
  expect(mount.querySelector<HTMLInputElement>('#card-preview-address')!.value).toBe(url); expect(pane()!.textContent).toContain('Eigene Sitzung dieser Karte');
});

it('comes back to the last page, keeps the start page for this member and leads to the large web preview', async () => {
  api.cardPage.mockResolvedValue(known('card', url)); await open();
  expect(api.openCardPage).toHaveBeenCalledWith({ cardId: key, address: null, title: 'Kasse prüfen' });
  await click('Diese Seite als Startseite merken'); expect(api.setProjectStartPage).toHaveBeenLastCalledWith({ projectId, address: url, team: { workspaceId, memberId } });
  await click('Startseite entfernen'); expect(api.setProjectStartPage).toHaveBeenLastCalledWith({ projectId, address: null, team: { workspaceId, memberId } });
  await click('In eigenem Fenster öffnen'); expect(api.cardPageWindow).toHaveBeenCalledWith({ cardId: key, action: 'open' });
  await click('In der Webvorschau öffnen'); expect(onOpenBrowser).toHaveBeenCalledOnce();
});

it('names the window of a card with a hidden title in the language of the person', async () => {
  api.teamBoard.mockResolvedValue({ ...board, cards: [card(cardId, '[Sensitive title hidden]')] });
  await open('Vertraulicher Titel ausgeblendet'); await visit();
  expect(api.openCardPage).toHaveBeenCalledWith({ cardId: key, address: 'localhost:5173/konto', title: '[Vertraulicher Titel ausgeblendet]' });
});

it('never shows the page of a local card with the same ID or of another member', async () => {
  api.cardPage.mockResolvedValue(known('none', null)); await open();
  for (const [owner, id] of [[{ kind: 'project', projectId }, cardId], [team, cardId], [{ ...team, memberId: uuid(98) }, teamCardKey({ ...team, memberId: uuid(98) }, cardId)], [team, teamCardKey(team, secondId)]] as const) {
    await act(async () => { emit(showing(owner, id)); });
    expect(mount.querySelector<HTMLInputElement>('#card-preview-address')!.value).toBe(''); expect(pane()!.textContent).toContain('Was soll neben der Karte stehen?'); expect(api.browserSetVisible).not.toHaveBeenCalledWith(true);
  }
});

it('hands a note to the conversation of the card as a draft, and sends nothing itself', async () => {
  await open(); await visit(); await note('Der Knopf ist zu klein.');
  expect(api.markCardPage).toHaveBeenCalledWith({ cardId: key, whole: false }); expect(onOpenChat).not.toHaveBeenCalled();
  expect(pane()!.textContent).toContain('Empfänger: das Projektteam, im Gespräch zu dieser Karte. Abgeschickt wird erst dort, von dir.');
  expect(sent()).toContain('Der Knopf ist zu klein.'); expect(sent()).toContain('Getestete Version: nicht bekannt'); expect(button('In den Auftrag übernehmen')).toBeUndefined();
  const text = sent(); await click('Ins Kartengespräch übernehmen');
  expect(onOpenChat.mock.calls).toEqual([[cardId, text]]); expect(pane()!.textContent).toContain('Als Entwurf ins Gespräch der Karte übernommen. Senden musst du ihn dort selbst.'); expect(copy).not.toHaveBeenCalled();
});

it('says when the note is too long for the conversation', async () => {
  await open(); await visit(); await note('a'.repeat(1990));
  expect(button('Ins Kartengespräch übernehmen').disabled).toBe(true); expect(mount.querySelector('.card-mark [role=alert]')!.textContent).toMatch(/^Der Text ist um \d+ Zeichen zu lang\. Kürze deine Notiz\.$/u);
  await type(mount.querySelector<HTMLTextAreaElement>('.card-mark textarea')!, 'a'.repeat(500)); expect(button('Ins Kartengespräch übernehmen').disabled).toBe(false); expect(mount.querySelector('.card-mark [role=alert]')).toBeNull();
});

it('lets a member who may not write only copy the text, and keeps the note if that fails', async () => {
  rights = { ...rights, canEditDraft: false }; await open(); await visit(); await note('Zu klein.');
  expect(pane()!.textContent).toContain('Du kannst im Gespräch dieser Karte nicht schreiben.'); expect(button('Ins Kartengespräch übernehmen')).toBeUndefined();
  const text = sent(); copy.mockRejectedValueOnce(new Error('denied')); await click('Text kopieren');
  expect(mount.querySelector('.card-mark [role=alert]')!.textContent).toBe('Der Text ließ sich nicht übernehmen. Deine Notiz ist noch da.'); expect(sent()).toBe(text);
  await click('Text kopieren'); expect(copy).toHaveBeenLastCalledWith(text); expect(pane()!.textContent).toContain('In die Zwischenablage kopiert.'); expect(onOpenChat).not.toHaveBeenCalled();
});

it('asks before an unsent note is lost with the card, and closes the preview with it', async () => {
  await open(); await visit(); await note('Zu klein.');
  confirm.mockReturnValueOnce(false); await click('Karte schließen'); expect(confirm).toHaveBeenLastCalledWith('Deine Notiz zur Vorschau ist noch nicht gesendet. Trotzdem schließen?'); expect(sheet()).not.toBeNull(); expect(sent()).toContain('Zu klein.');
  await click('Karte schließen'); expect(sheet()).toBeNull(); expect(pane()).toBeNull();
  await select('Suche bauen'); expect(pane()).toBeNull(); expect(button('Vorschau').getAttribute('aria-pressed')).toBe('false'); confirm.mockClear(); await click('Karte schließen'); expect(confirm).not.toHaveBeenCalled();
});

it('goes back step by step with Escape and leaves the card open', async () => {
  await open(); await visit(); await click('Vergrößern'); expect(pane()!.classList.contains('enlarged')).toBe(true);
  const press = async () => { const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }); await act(async () => { pane()!.dispatchEvent(event); }); return event.defaultPrevented; };
  // A dialog closes by itself unless the key was taken.
  expect(await press()).toBe(true); expect(pane()!.classList.contains('enlarged')).toBe(false);
  expect(await press()).toBe(true); expect(pane()).toBeNull(); expect(sheet()).not.toBeNull(); expect(document.activeElement).toBe(button('Vorschau'));
});

it('says why a page is missing or refused', async () => {
  await open(); api.openCardPage.mockRejectedValueOnce(new Error("Error invoking remote method 'openCardPage': Error: Diese Adresse gehört zur Vorschau einer anderen Karte.")); await visit('localhost:4310');
  expect(pane()!.querySelector('[role=alert]')!.textContent).toBe('Diese Adresse gehört zur Vorschau einer anderen Karte.');
  await act(async () => { emit(showing(team, key, { error: 'ERR_CONNECTION_REFUSED (-102)' })); }); expect(pane()!.textContent).toContain(`Unter ${url} antwortet gerade nichts.`);
});

it('stays usable without a connection, but then the note can only be copied', async () => {
  vi.useFakeTimers(); await open(); await visit(); api.teamBoard.mockRejectedValue(new Error('Coordinator is unavailable.')); await act(async () => { await vi.advanceTimersByTimeAsync(3_100); });
  expect(pane()).not.toBeNull(); await note('Zu klein.'); expect(button('Text kopieren')).toBeDefined(); expect(button('Ins Kartengespräch übernehmen')).toBeUndefined();
});

it('closes at once when the access to the project is gone', async () => {
  vi.useFakeTimers(); await open(); await visit(); api.teamBoard.mockRejectedValue(new Error('Team access was revoked or is unavailable.')); await act(async () => { await vi.advanceTimersByTimeAsync(3_100); });
  expect(pane()).toBeNull(); expect(sheet()).toBeNull(); expect(api.browserSetVisible).toHaveBeenLastCalledWith(false);
});

it('speaks the language of the app', async () => {
  await render('en'); await select('Kasse prüfen'); await click('Preview'); expect(pane()!.textContent).toContain('“localhost” always means your device.');
});

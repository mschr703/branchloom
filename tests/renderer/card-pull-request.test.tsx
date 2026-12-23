// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CardPullRequest } from '../../src/renderer/components/CardPullRequest';
import { PrDraftPanel } from '../../src/renderer/components/PrDraftPanel';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { CardPullRequest as Card, CardPullRequestReading, LinkCardPullRequest, PullRequestHeadline, PullRequestStatus } from '../../src/shared/card-pull-request';

const card = (change: Partial<Card> = {}): Card => ({ cardId: 'c1', repository: 'example/shop', branch: 'jarvis/card-c1', linked: null, refresh: false, ...change });
const status = (change: Partial<PullRequestStatus> = {}): PullRequestStatus => ({ number: 7, title: 'Synthetic change', author: 'author', branch: 'feature', base: 'main', fork: null, headline: 'reviewMissing', approvals: [], changesRequested: [], required: 1,
  latestMissing: false, checks: { passed: 9, running: [], failed: [], optionalFailed: [] }, exception: null, account: null, local: null, unsaved: false, readAt: '2026-03-01T10:00:00.000Z', ...change });
const here = vi.fn<(cardId: string) => Promise<Card>>(), read = vi.fn<(cardId: string) => Promise<CardPullRequestReading>>();
const link = vi.fn<(input: LinkCardPullRequest) => Promise<CardPullRequestReading>>(), openPull = vi.fn<(input: { cardId: string; repository: string; number: number }) => Promise<void>>();
let host: HTMLDivElement, root: ReturnType<typeof createRoot>, visible: DocumentVisibilityState;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  visible = 'visible'; vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visible);
  here.mockReset().mockResolvedValue(card()); read.mockReset().mockResolvedValue({ card: card(), status: status() });
  link.mockReset().mockResolvedValue({ card: card({ linked: 7 }), status: status() }); openPull.mockReset().mockResolvedValue();
  Object.assign(window, { studio: { cardPullRequest: here, readCardPullRequest: read, linkCardPullRequest: link, openCardPullRequest: openPull } });
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); vi.restoreAllMocks(); });

const render = (language: LanguagePreference = 'de', cardId = 'c1') => act(async () => root.render(<UiLanguageContext.Provider value={language}><CardPullRequest key={cardId} cardId={cardId} /></UiLanguageContext.Provider>));
const button = (name: string) => [...host.querySelectorAll('button')].find(item => item.textContent === name)!;
const click = (name: string) => act(async () => button(name).click());
const headline = () => host.querySelector('.card-pull-request-headline')?.textContent ?? null;
const type = (text: string) => act(async () => {
  const field = host.querySelector('input')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text); field.dispatchEvent(new Event('input', { bubbles: true }));
});

describe('the pull request of a card', () => {
  it('asks GitHub only when the person wants it and says what is missing', async () => {
    await render();
    expect(read).not.toHaveBeenCalled();
    await click('Stand abrufen');
    expect(headline()).toBe('Review fehlt');
    expect(host.textContent).toContain('0 von 1 nötigen Zustimmungen liegen vor.');
    expect(host.textContent).not.toMatch(/Ausnahme/);
    expect([...host.querySelectorAll('button')].map(item => item.textContent)).toEqual(['Neu abrufen', 'Auf GitHub öffnen', 'Pull Request zuordnen']);
    await click('Auf GitHub öffnen');
    expect(openPull).toHaveBeenCalledExactlyOnceWith({ cardId: 'c1', repository: 'example/shop', number: 7 });
  });

  it('shows the exception only below the unchanged headline', async () => {
    read.mockResolvedValue({ card: card(), status: status({ exception: 'possible', account: 'me' }) });
    await render(); await click('Stand abrufen');
    expect(headline()).toBe('Review fehlt');
    expect(host.querySelector('.card-pull-request-exception')!.textContent).toBe('Für mich mit Ausnahme möglich me darf die fehlende Zustimmung auf GitHub übergehen. Das ersetzt kein Review.');
    read.mockResolvedValue({ card: card(), status: status({ exception: 'no', account: 'me' }) });
    await click('Neu abrufen');
    expect(host.textContent).not.toContain('Für mich mit Ausnahme möglich');
    expect(host.textContent).toContain('Für me lässt GitHub hier keine Ausnahme zu.');
  });

  it('goes on without a new visit once the base branch of the card is there again', async () => {
    here.mockRejectedValue(new Error('Den Basisbranch „partner/main“ gibt es nicht mehr. Bitte an der Karte neu wählen.'));
    await render();
    expect(host.querySelector('[role=alert]')!.textContent).toContain('an der Karte neu wählen');
    await click('Neu abrufen');
    expect(headline()).toBe('Review fehlt');
    expect(host.querySelector('[role=alert]')).toBeNull();
  });

  it('leaves no old state standing when GitHub does not answer', async () => {
    read.mockResolvedValueOnce({ card: card(), status: status({ exception: 'possible', account: 'me' }) });
    await render(); await click('Stand abrufen');
    read.mockRejectedValueOnce(new Error("Error invoking remote method 'studio:readCardPullRequest': Error: Bitte zuerst bei GitHub anmelden."));
    await click('Neu abrufen');
    expect(host.querySelector('[role=alert]')!.textContent).toBe('Bitte zuerst bei GitHub anmelden.');
    expect(headline()).toBeNull();
    expect(host.textContent).not.toContain('Ausnahme');
  });

  it('assigns one by hand, keeps the text after a mistake and lets go of it again', async () => {
    here.mockResolvedValue(card({ branch: null }));
    await render();
    expect(host.textContent).toContain('Diese Karte hat noch keinen eigenen Branch.');
    await click('Pull Request zuordnen'); await type('99');
    link.mockRejectedValueOnce(new Error('Error: Der Pull Request wurde dort nicht gefunden.'));
    await click('Zuordnen');
    expect(host.querySelector('[role=alert]')!.textContent).toContain('nicht gefunden');
    expect(host.querySelector('input')!.value).toBe('99');
    await type('7'); await click('Zuordnen');
    expect(link).toHaveBeenLastCalledWith({ cardId: 'c1', pull: '7' });
    expect(headline()).toBe('Review fehlt');
    link.mockResolvedValue({ card: card({ branch: null }), status: null });
    await click('Zuordnung lösen');
    expect(link).toHaveBeenLastCalledWith({ cardId: 'c1', pull: null });
    expect(headline()).toBeNull();
  });

  it('names the assigned one before anything is read, and Escape leaves only the field', async () => {
    here.mockResolvedValue(card({ linked: 13 }));
    await render();
    expect(host.textContent).toContain('Zugeordnet ist #13.');
    expect(read).not.toHaveBeenCalled();
    await click('Stand abrufen');
    expect(host.textContent).not.toContain('Zugeordnet ist');
    const outside = vi.fn(); document.body.addEventListener('keydown', outside);
    await click('Pull Request zuordnen'); await type('7');
    await act(async () => { host.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    document.body.removeEventListener('keydown', outside);
    expect(host.querySelector('input')).toBeNull();
    expect(outside).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button('Pull Request zuordnen'));
    expect(link).not.toHaveBeenCalled();
  });

  it('keeps the keyboard focus in its place while and after it reads', async () => {
    here.mockResolvedValue(card({ branch: null, linked: 7 }));
    let answer!: (reading: CardPullRequestReading) => void;
    read.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    await render();
    button('Stand abrufen').focus(); await click('Stand abrufen');
    const waiting = button('Rufe ab…');
    expect(document.activeElement).toBe(waiting);
    expect(waiting.disabled).toBe(false);
    expect(waiting.getAttribute('aria-disabled')).toBe('true');
    await click('Rufe ab…'); await click('Zuordnung lösen');
    expect([read.mock.calls.length, link.mock.calls.length]).toEqual([1, 0]);
    // The repository changed, so the assignment and with it this button are gone.
    await act(async () => answer({ card: card({ branch: null, repository: 'partner/shop' }), status: null }));
    expect(host.querySelector('section')!.contains(document.activeElement)).toBe(true);
  });

  it('refreshes by itself only if that is on, the page is visible and two minutes passed', async () => {
    vi.useFakeTimers();
    here.mockResolvedValue(card({ refresh: true })); read.mockResolvedValue({ card: card({ refresh: true }), status: status() });
    await render();
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(110_000); });
    expect(read).toHaveBeenCalledTimes(1);
    visible = 'hidden';
    await act(async () => { await vi.advanceTimersByTimeAsync(300_000); });
    expect(read).toHaveBeenCalledTimes(1);
    visible = 'visible';
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(read).toHaveBeenCalledTimes(2);
    act(() => root.unmount()); root = createRoot(host);
    await act(async () => { await vi.advanceTimersByTimeAsync(300_000); });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('does not refresh while someone writes', async () => {
    vi.useFakeTimers();
    here.mockResolvedValue(card({ refresh: true })); read.mockResolvedValue({ card: card({ refresh: true }), status: status() });
    await render(); await click('Pull Request zuordnen'); await type('7');
    await act(async () => { await vi.advanceTimersByTimeAsync(300_000); });
    expect(host.querySelector('input')?.value).toBe('7');
    expect(read).toHaveBeenCalledTimes(1);
    await click('Abbrechen');
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('never shows the answer for one card on another', async () => {
    let answer!: (reading: CardPullRequestReading) => void;
    read.mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    // The panel around it stays while the card changes.
    const show = (cardId: string) => act(async () => root.render(<PrDraftPanel cardId={cardId} />));
    await show('c1'); await click('Stand abrufen');
    here.mockResolvedValue(card({ cardId: 'c2' }));
    await show('c2');
    await act(async () => answer({ card: card(), status: status() }));
    expect(headline()).toBeNull();
    expect(button('Stand abrufen').getAttribute('aria-disabled')).toBeNull();
    await click('Stand abrufen');
    expect(read).toHaveBeenLastCalledWith('c2');
    expect(headline()).toBe('Review fehlt');
    await show('c3');
    expect(headline()).toBeNull();
  });

  it('says so if the project has no repository on GitHub', async () => {
    here.mockResolvedValue(card({ repository: null }));
    await render();
    expect(host.textContent).toContain('kein eindeutiges Repository auf GitHub');
    expect(host.querySelectorAll('button')).toHaveLength(0);
  });

  it('tells where the card folder stands and shortens long lists', async () => {
    read.mockResolvedValue({ card: card(), status: status({ headline: 'checksFailed', local: 'ahead', unsaved: true, fork: 'guest/shop', checks: { passed: 1, running: [], failed: ['a', 'b', 'c', 'd', 'e', 'f', 'g'], optionalFailed: ['lint'] } }) });
    await render(); await click('Stand abrufen');
    for (const part of ['Prüfung fehlgeschlagen', 'Betroffen: a, b, c, d, e und 2 weitere', 'Commits, die der Pull Request noch nicht hat', 'noch nicht committet', 'Kommt aus guest/shop', 'nicht verlangt: lint']) expect(host.textContent).toContain(part);
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('has no German left in %s', async language => {
    await render(language);
    const all: PullRequestHeadline[] = ['merged', 'closed', 'conflict', 'checksFailed', 'changesRequested', 'draft', 'reviewMissing', 'checksRunning', 'checking', 'behind', 'blocked', 'ready'];
    for (const [index, item] of all.entries()) {
      read.mockResolvedValueOnce({ card: card(), status: status({ headline: item, fork: 'guest/shop', approvals: ['friend'], changesRequested: ['second'], exception: (['possible', 'no', 'unknown'] as const)[index % 3]!, account: 'me', required: [1, 0, null][index % 3]!, unsaved: true,
        local: (['same', 'ahead', 'behind', 'different', 'unknown'] as const)[index % 5]!, checks: { passed: 1, running: ['x'], failed: ['y'], optionalFailed: ['lint'] } }) });
      await act(async () => host.querySelector<HTMLButtonElement>('button')!.click());
      expect(headline()).toBeTruthy();
      expect(host.textContent).not.toMatch(/\b(?:der|die|das|noch|nicht|fehlt|Prüfung|Zustimmung|Ausnahme|Arbeitsordner|Abgerufen|und)\b|\{\d\}|undefined/);
    }
  });
});

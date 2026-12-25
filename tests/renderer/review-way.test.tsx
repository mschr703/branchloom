// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { otherReviewed, pendingReview } from '../../src/main/board-reviews';
import { AdoptionBar } from '../../src/renderer/components/AdoptionBar';
import { BoardReviews } from '../../src/renderer/components/BoardReviews';
import { useBoardReviewData } from '../../src/renderer/components/useBoardReviewData';
import { TeamResultAdoption } from '../../src/renderer/components/TeamResultAdoption';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { obstacleOf, type useAdoption } from '../../src/renderer/use-adoption';
import type { BoardReview, BoardReviewRequest, BoardReviewState } from '../../src/shared/board-reviews';
import type { DesignReviewMark } from '../../src/shared/design-review';
import type { TeamResultLook } from '../../src/shared/team-result-adoption';

const id = (end: number) => `00000000-0000-4000-8000-${String(end).padStart(12, '0')}`, commit = (letter: string) => letter.repeat(40), cardId = id(3), stamp = '2026-12-25T10:00:00Z';
const target = { workspaceId: id(1), projectId: id(2), cardId, expectedMemberId: id(5), transferId: id(9) };
const review = (role: string, change: Partial<BoardReview> = {}): BoardReview => ({ cardId, role, id: 'review-' + role, status: 'ready', required: true, instruction: '', version: 'first', canSign: true, ...change });
const cards = [{ id: cardId, title: 'Jump', columnId: 'col', completedAt: null, archivedAt: null, updatedAt: stamp }];

let host: HTMLElement, root: Root, state: BoardReviewState, marks: DesignReviewMark[], reason: string | null, studio: Record<string, ReturnType<typeof vi.fn>>;
/** Like the main process: a result is free once every required review has its approval. */
const look = (): TeamResultLook => { const waits = reason ?? (state.reviews.some(item => item.required && item.status !== 'approved') ? pendingReview : null);
  return { scope: 'base', ignoreWhitespace: false, from: commit('a'), head: { commit: commit('b'), subject: 'work', at: stamp }, fingerprint: 'f', files: [], token: 'one', adopted: false, branch: 'main', joined: false,
    conflicts: [], blocker: waits ? { reason: waits, files: [] } : null, test: { script: 'test', changed: null, state: 'open', output: '' } }; };
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  state = { revision: 1, canEdit: true, opinions: [], agents: [], suggestions: [], reviews: [review('design'), review('security'), review('qa', { required: false })],
    reviewers: [{ id: 'design', name: 'Design', kind: 'design' }, { id: 'security', name: 'Sicherheit', kind: 'security' }, { id: 'qa', name: 'Funktion', kind: 'qa' }] };
  marks = []; reason = null;
  studio = { openTeamResult: vi.fn(async () => look()), teamResults: vi.fn(async () => []), designCheck: vi.fn(async (input: { action: string }) => input.action === 'reviews' ? marks : new Promise(() => undefined)),
    boardReviews: vi.fn(async (request: BoardReviewRequest) => {
      if (request.action === 'sign') state = { ...state, revision: state.revision + 1, reviews: state.reviews.map(item => item.id === request.id ? { ...item, status: 'approved', canSign: false, approvedAt: stamp } : item) };
      return state;
    }) };
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); Reflect.deleteProperty(window, 'studio'); document.body.replaceChildren(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function Board({ language, updatedAt, children }: { language: LanguagePreference; updatedAt?: string; children: React.ReactNode }) {
  const shown = updatedAt ? cards.map(card => ({ ...card, updatedAt })) : cards, model = useBoardReviewData({ projectId: target.projectId }, shown, language, false);
  return <BoardReviews model={model} cards={shown} visible={shown} columns={[]} preferenceId={target.projectId} blocked={false}>{children}</BoardReviews>;
}
const show = (language: LanguagePreference = 'de', updatedAt?: string) => act(async () => root.render(<UiLanguageContext value={language}><Board language={language} updatedAt={updatedAt}>
  <TeamResultAdoption target={target} name="Nino" declined={false} active offline={false} /></Board></UiLanguageContext>));
const said = () => host.querySelector('.adoption-bar > p')?.textContent;
const buttons = (within: ParentNode | null = host.querySelector('.adoption-bar')) => [...within?.querySelectorAll('button') ?? []].map(item => item.textContent);
const press = (text: string, within: ParentNode = document) => act(async () => [...within.querySelectorAll('button')].find(item => item.textContent === text)!.click());
const dialog = () => document.querySelector<HTMLElement>('.review-drawer');
const approve = async () => { for (const record of document.querySelectorAll('.review-record')) if (buttons(record).includes('Manuell freigeben') && record.querySelector<HTMLInputElement>('.review-gate input')!.checked) return press('Manuell freigeben', record); };

it('names the reviews that a result still needs, leads there, and goes on by itself once they are done', async () => {
  await show();
  expect(said()).toBe('Vorher noch zu prüfen: Design, Sicherheit.Das macht ein Mensch: Sieh dir das Ergebnis an und gib es bei den Prüfern frei.');
  expect(buttons()).toEqual(['Prüfung öffnen', 'Nicht übernehmen']);
  await press('Prüfung öffnen');
  expect(dialog()!.querySelector('h2')!.textContent).toBe('Jump');
  await approve();
  expect(said()).toContain('Vorher noch zu prüfen: Sicherheit.');
  await approve();
  // The way goes on once the window is closed.
  expect(studio.openTeamResult).toHaveBeenCalledOnce(); expect(said()).toBe('Alles ist freigegeben.');
  await act(async () => dialog()!.querySelector<HTMLElement>('.review-top button')!.click());
  expect(dialog()).toBeNull();
  await vi.waitFor(async () => { await act(async () => undefined); expect(said()).toContain('Noch nicht im Projekt'); });
  expect(studio.openTeamResult).toHaveBeenCalledTimes(2); expect(buttons()).toContain('Übernehmen');
  expect(host.querySelector('.adoption-bar')!.contains(document.activeElement)).toBe(true);
});

it('looks again without a click when somebody else approved it', async () => {
  await show();
  state = { ...state, revision: 9, reviews: state.reviews.map(item => ({ ...item, status: 'approved', canSign: false })) };
  await show('de', '2026-12-25T11:00:00Z');
  await vi.waitFor(async () => { await act(async () => undefined); expect(said()).toContain('Noch nicht im Projekt'); });
  expect(studio.openTeamResult).toHaveBeenCalledTimes(2);
});

it('knows at once that a package has just arrived, so nobody has to approve twice', async () => {
  const waiting = review('design', { status: 'stale', version: 'second' });
  state = { ...state, reviews: [review('design', { status: 'approved', canSign: false })] };
  // The board has read its reviews before the member handed over, and reads them again only every few seconds.
  studio.openTeamResult.mockImplementationOnce(async () => { state = { ...state, reviews: [waiting] }; return look(); });
  await show();
  expect(said()).toContain('Vorher noch zu prüfen: Design.');
  await press('Prüfung öffnen'); await approve();
  expect(studio.boardReviews).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'sign', version: 'second' }));
});

it('says what an agent is doing or has found, and that a person decides', async () => {
  const mark: DesignReviewMark = { cardId, kind: 'design', state: 'running', verdict: null, points: 0 };
  marks = [mark]; await show();
  expect(said()).toContain('Ein Agent prüft gerade. Freigeben musst danach du.');
  marks = [{ ...mark, state: 'done', verdict: 'improve', points: 2 }]; await show('de', '2026-12-25T11:00:00Z');
  expect(said()).toContain('Der Agent sagt zu Design: „Nachbessern“. Freigeben musst du selbst.');
  // The word of an agent about a review that nobody asks for does not belong here.
  marks = [{ ...mark, kind: 'test', state: 'done', verdict: 'fits' }]; await show('de', '2026-12-25T12:00:00Z');
  expect(said()).toContain('Das macht ein Mensch');
});

it('says when an approval is out of date, when it cannot be given yet, and to whom it is up', async () => {
  state = { ...state, reviews: [review('design', { status: 'stale' })] }; await show();
  expect(said()).toBe('Vorher noch zu prüfen: Design.Seit der Freigabe hat sich der Stand geändert. Das macht ein Mensch: Sieh dir das Ergebnis an und gib es bei den Prüfern frei.');
  state = { ...state, reviews: [review('design', { status: 'stale', canSign: false })] }; await show('de', '2026-12-25T11:00:00Z');
  expect(said()).toContain('Freigeben geht erst, wenn der letzte Lauf an dieser Karte erfolgreich beendet ist.'); expect(said()).not.toContain('Sieh dir');
  state = { ...state, canEdit: false, reviews: [review('design')] }; await show('de', '2026-12-25T12:00:00Z');
  expect(said()).toContain('Nur Leserechte für Prüfungen.'); expect(said()).not.toContain('Sieh dir');
});

it('keeps the plain reason where the approval belongs to other work, and where nobody knows the reviews', async () => {
  reason = otherReviewed; await show();
  expect(said()).toBe('Eine Pflichtprüfung ist noch offen. Freigegeben ist eine neuere Arbeit an dieser Karte, nicht dieses Ergebnis.');
  expect(buttons()).toEqual(['Erneut prüfen', 'Nicht übernehmen']);
  reason = null; await act(async () => root.render(<UiLanguageContext value="de"><TeamResultAdoption key="alone" target={target} name="Nino" declined={false} active offline={false} /></UiLanguageContext>));
  expect(said()).toBe('Eine Pflichtprüfung ist noch offen. Öffne die Prüfer der Karte und gib den aktuellen Stand frei.');
  expect(buttons()).toEqual(['Erneut prüfen', 'Nicht übernehmen']);
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('says all of it in the language of the person (%s)', async language => {
  await show(language);
  expect(host.querySelector('.adoption-bar')!.textContent).not.toMatch(/Vorher|Mensch|Prüfung|Pflicht/);
  reason = otherReviewed; await act(async () => root.render(null)); await show(language);
  expect(host.querySelector('.adoption-bar')!.textContent).not.toMatch(/Freigegeben|neuere|Pflicht/);
});

it('names the open reviews before the last question, not after somebody said yes to it', async () => {
  const check = vi.fn(), adopt = vi.fn();
  const own = (step: object = { kind: 'confirm', branch: 'main' }) => act(async () => root.render(<UiLanguageContext value="de"><Board language="de"><AdoptionBar language="de" branch="main" onShowAll={vi.fn()}
    adoption={{ step, cardId, projectId: target.projectId, complete: true, inLine: false, check, adopt } as unknown as ReturnType<typeof useAdoption>} /></Board></UiLanguageContext>));
  await own();
  expect(said()).toContain('Vorher noch zu prüfen: Design, Sicherheit.'); expect(buttons()).toEqual(['Prüfung öffnen']);
  // Something else is in the way first. The reviews come later.
  await own({ kind: 'stuck', obstacle: 'agent', reason: 'Auf dieser Karte oder im Ziel-Checkout läuft noch ein Agent.' });
  expect(said()).not.toContain('Vorher noch zu prüfen'); expect(buttons()).toEqual(['Erneut prüfen']);
  await act(async () => root.render(null));
  state = { ...state, reviews: state.reviews.map(item => ({ ...item, status: 'approved', canSign: false })) };
  await own({ kind: 'open' });
  // Branchloom saved the open files on the way, and the approval was for what lay there before.
  const approved = state;
  state = { ...state, reviews: state.reviews.map(item => ({ ...item, status: 'stale', canSign: true })) };
  await own();
  expect(said()).toContain('Vorher noch zu prüfen: Design, Sicherheit.Seit der Freigabe hat sich der Stand geändert.');
  await act(async () => root.render(null)); state = approved;
  await own();
  expect(said()).toContain('Alles geprüft?');
  // The button waits a moment, so that nobody hits it by a double click.
  await vi.waitFor(async () => { await act(async () => undefined); expect(host.querySelector('.adoption-bar .primary-button:enabled')).not.toBeNull(); });
  await press('Geprüft, jetzt übernehmen');
  expect(adopt).toHaveBeenCalledOnce(); expect(check).not.toHaveBeenCalled();
});

it('leads there from an own card too, and from a page without the reviewers to the card', async () => {
  expect(obstacleOf(pendingReview)).toBe('review'); expect(obstacleOf(otherReviewed)).toBe('other');
  const check = vi.fn(), keep = vi.fn(), onCard = vi.fn();
  const adoption = { step: { kind: 'stuck', reason: pendingReview, obstacle: 'review' }, cardId, projectId: target.projectId, complete: true, inLine: false, check, keep } as unknown as ReturnType<typeof useAdoption>;
  const own = (updatedAt?: string) => act(async () => root.render(<UiLanguageContext value="de"><Board language="de" updatedAt={updatedAt}><AdoptionBar adoption={adoption} language="de" branch="main" onShowAll={vi.fn()} /></Board></UiLanguageContext>));
  await own();
  expect(said()).toContain('Vorher noch zu prüfen: Design, Sicherheit.'); expect(buttons()).toEqual(['Prüfung öffnen']);
  await press('Prüfung öffnen'); await approve(); await approve();
  expect(check).not.toHaveBeenCalled();
  await act(async () => dialog()!.querySelector<HTMLElement>('.review-top button')!.click());
  expect(check).toHaveBeenCalledOnce();

  await act(async () => root.render(<UiLanguageContext value="de"><AdoptionBar key="page" adoption={adoption} language="de" branch="main" onShowAll={vi.fn()} onCard={onCard} /></UiLanguageContext>));
  expect(said()).toBe('Eine Pflichtprüfung ist noch offen. Öffne die Prüfer der Karte und gib den aktuellen Stand frei.');
  await press('Auf der Karte weitermachen');
  expect(keep).toHaveBeenCalledOnce(); expect(onCard).toHaveBeenCalledOnce();
});

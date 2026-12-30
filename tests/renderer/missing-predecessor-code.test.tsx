// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CardPanel } from '../../src/renderer/components/CardPanel';
import { failureMessage } from '../../src/renderer/failure-message';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { CardStartRequest, MissingPredecessorCode, StartPackagePreview } from '../../src/shared/start-package';
import type { ProjectSnapshot } from '../../src/shared/types';

// The terminal of the last run takes the keyboard when it appears.
vi.mock('../../src/renderer/components/SessionTerminal', () => ({ SessionTerminal: ({ autoFocus = true }: { autoFocus?: boolean }) => <textarea className="terminal" ref={(field) => { if (autoFocus) field?.focus(); }} /> }));

const at = '2026-01-01T00:00:00.000Z';
const base = { projectId: 'garden', columnId: 'todo', description: '', priority: 'none' as const, labels: [], position: 0, createdAt: at, updatedAt: at, archivedAt: null };
const card = { ...base, id: 'harvest', title: 'Erntetag anzeigen' }, before = { ...base, id: 'beds', title: 'Beete anlegen' };
const agent = { id: 'worker', kind: 'custom' as const, name: 'Beispielagent', command: 'sample', args: [], model: null, enabled: true };
const snapshot = { project: { id: 'garden', name: 'Garten', path: '/synthetic', createdAt: at },
  columns: [{ id: 'todo', projectId: 'garden', name: 'To Do', position: 0, autoStart: false, agentId: 'worker', model: null, effort: null }],
  cards: [card, before], agents: [agent], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'garden', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null } } as unknown as ProjectSnapshot;
const missing = (change: Partial<MissingPredecessorCode> = {}): MissingPredecessorCode => ({ cardId: 'beds', title: 'Beete anlegen', reason: 'apart', accepted: false, ...change });
let host: HTMLElement, root: Root, found: MissingPredecessorCode[], canStart: boolean;
const preview = vi.fn(async (_input: CardStartRequest): Promise<StartPackagePreview> => ({ text: 'Work on this card.', characters: 18, surplus: 0, attachments: 0, left: [],
  parts: [{ id: 'title', characters: 18 }], missingCode: found }));
const startSession = vi.fn(async (_input: CardStartRequest) => ({ id: 'run' })), openCard = vi.fn(), openWorktree = vi.fn();

const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(600); });
const show = async (language: LanguagePreference = 'de') => {
  await act(async () => root.render(<UiLanguageContext.Provider value={language}>
    <CardPanel card={card} snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onClose={() => undefined} onOpenCard={openCard} onOpenWorktree={openWorktree} />
  </UiLanguageContext.Provider>));
  await settle();
};
const question = () => host.querySelector<HTMLElement>('.missing-code');
const button = (name: string) => [...host.querySelectorAll('button')].find((item) => item.textContent!.trim() === name);
const click = async (name: string) => { await act(async () => button(name)!.click()); await settle(); };

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  found = [missing()]; canStart = true;
  for (const call of [preview, startSession, openCard, openWorktree]) call.mockClear();
  const known: Record<string, unknown> = { previewCardStart: preview, startSession,
    cardStudio: async (target: { projectId: string; cardId: string }) => ({ ...target, uses: null }),
    locateAgents: async () => [{ profileId: 'worker', kind: agent.kind, command: agent.command, available: true, status: 'found', version: null }],
    cardWorkspace: async (cardId: string) => ({ cardId, repository: true, choice: { folder: null, baseRef: null }, own: true, standardOwn: true, ranBefore: false, standardBase: null, base: { name: 'main', commit: 'a'.repeat(40) }, baseMissing: null,
      checkedOut: null, existing: false, branches: [], inTeam: false, repositoryBases: false }),
    cardRunGate: async () => ({ cardId: 'harvest', projectId: 'garden', capacity: 2, runningCount: 0, running: [], dependency: null, dependencies: [], blockers: [], canStart }) };
  vi.stubGlobal('studio', new Proxy({}, { get: (_target, name) => known[String(name)] ?? (String(name).startsWith('on') ? () => () => undefined : () => new Promise(() => undefined)) }));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('code of an earlier card that this start would not find', () => {
  it('asks in place of the start button and leads to where the code is taken over', async () => {
    await show();
    expect(question()!.textContent).toContain('Code der Vorgängerkarte fehlt');
    expect(question()!.textContent).toContain('„Beete anlegen“ ist noch nicht ins Projekt übernommen.');
    expect(button('Agent starten')).toBeUndefined();
    await click('Erst übernehmen');
    expect(openWorktree).toHaveBeenCalledExactlyOnceWith('beds');
    expect(startSession).not.toHaveBeenCalled();
  });

  it('rechecks an uncertain result in place, keeping the task and waiting for an explicit start', async () => {
    found = [missing({ reason: 'unknown' })];
    await show();
    expect(button('Erst übernehmen')).toBeUndefined();
    expect(button('Karte öffnen')).toBeDefined();
    const previous = preview.mock.calls.at(-1)![0], calls = preview.mock.calls.length;
    const retry = button('Erneut prüfen')!;
    retry.focus();
    await act(async () => retry.click());
    expect(button('Prüfung läuft …')?.getAttribute('aria-disabled')).toBe('true');
    expect(button('Trotzdem starten')?.disabled).toBe(true);
    await act(async () => { button('Prüfung läuft …')!.click(); button('Trotzdem starten')!.click(); });
    found = [];
    await settle();
    expect(preview).toHaveBeenCalledTimes(calls + 1);
    expect(preview.mock.calls.at(-1)![0]).toEqual(previous);
    expect(question()).toBeNull();
    expect(document.activeElement).toBe(button('Agent starten'));
    expect(openWorktree).not.toHaveBeenCalled();
    expect(startSession).not.toHaveBeenCalled();
    await click('Agent starten');
    expect(startSession).toHaveBeenCalledTimes(1);
    expect(startSession.mock.calls[0]?.[0].withoutCode).toBeUndefined();
  });

  it('keeps an unknown result visible and allows another check, never taking a new decision on behalf of the user', async () => {
    found = [missing({ reason: 'unknown' })];
    await show();
    await click('Erneut prüfen');
    expect(question()?.textContent).toContain('Vielleicht fehlt Code');
    expect(button('Erneut prüfen')).toBeDefined();
    await click('Karte öffnen');
    expect(openWorktree).toHaveBeenCalledExactlyOnceWith('beds');
    expect(startSession).not.toHaveBeenCalled();
  });

  it('keeps a known missing change ahead of an unchecked one, and does not steal focus while reading', async () => {
    found = [missing({ reason: 'unknown' }), missing({ cardId: 'other', title: 'Bewässerung' })];
    await show();
    await click('Erst übernehmen');
    expect(openWorktree).toHaveBeenCalledExactlyOnceWith('other');
    const retry = button('Erneut prüfen')!;
    retry.focus();
    await act(async () => retry.click());
    const elsewhere = host.appendChild(document.createElement('button'));
    elsewhere.focus();
    found = [];
    await settle();
    expect(document.activeElement).toBe(elsewhere);
    expect(startSession).not.toHaveBeenCalled();
  });

  it('offers another read after the check itself fails without enabling a blind start', async () => {
    found = [missing({ reason: 'unknown' })];
    await show();
    expect(button('Erneut prüfen')).toBeDefined();
    preview.mockRejectedValueOnce(new Error('Verbindung unterbrochen'));
    await click('Erneut prüfen');
    expect(host.querySelector('.card-start-preview[role=alert]')).toBeTruthy();
    expect(button('Agent starten')?.disabled).toBe(true);
    expect(button('Trotzdem starten')).toBeUndefined();
    found = [];
    await click('Erneut prüfen');
    expect(button('Agent starten')?.disabled).toBe(false);
    expect(startSession).not.toHaveBeenCalled();
  });

  it('starts without it only on that click, and says for which cards', async () => {
    found = [missing(), missing({ cardId: 'water', title: 'Bewässerung', reason: 'uncommitted' })];
    await show();
    expect(question()!.textContent).toContain('Code von 2 Vorgängerkarten fehlt');
    expect(question()!.textContent).toContain('„Bewässerung“ hat im eigenen Arbeitsordner noch Änderungen ohne Commit.');
    await click('Trotzdem starten');
    expect(startSession).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: 'harvest', withoutCode: ['beds', 'water'] }));
  });

  it('does not ask twice about the same state, but still says so', async () => {
    found = [missing({ accepted: true })];
    await show();
    expect(question()).toBeNull();
    expect(host.querySelector('.card-start-preview')!.textContent).toContain('Der Code von „Beete anlegen“ fehlt weiterhin. Du hast den Start ohne ihn bestätigt.');
    await click('Agent starten');
    expect(startSession.mock.calls[0]![0]).not.toHaveProperty('withoutCode');
  });

  it('sends an outdated folder of this card to its own update instead', async () => {
    found = [missing({ reason: 'behind' })];
    await show();
    expect(question()!.textContent).toContain('„Beete anlegen“ ist im Projekt, aber der Arbeitsordner dieser Karte ist älter.');
    expect(button('Erst übernehmen')).toBeUndefined();
    await click('Erst aktualisieren');
    expect(openWorktree).not.toHaveBeenCalled();
    expect(document.activeElement!.getAttribute('aria-label')).toBe('Arbeitsordner');
    expect(document.activeElement!.closest('details')!.open).toBe(true);
  });

  it('says what to do about loose changes in the project folder and looks again when the person comes back', async () => {
    found = [missing({ reason: 'project' })];
    await show();
    expect(question()!.textContent).toContain('Die Änderungen aus „Beete anlegen“ liegen ohne Commit im Projektordner.');
    expect(button('Erst übernehmen')).toBeUndefined();
    expect(button('Trotzdem starten')).toBeDefined();
    found = [];
    await act(async () => window.dispatchEvent(new Event('focus')));
    await settle();
    expect(question()).toBeNull();
    expect(button('Agent starten')).toBeDefined();
  });

  it('does not ask while the card cannot start anyway', async () => {
    canStart = false;
    await show();
    expect(question()).toBeNull();
    expect(button('Agent starten')!.disabled).toBe(true);
  });

  it('opens the card itself where nothing can jump to the folder', async () => {
    await act(async () => root.render(<CardPanel card={card} snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onClose={() => undefined} onOpenCard={openCard} />));
    await settle();
    await click('Erst übernehmen');
    expect(openCard).toHaveBeenCalledExactlyOnceWith('beds');
  });

  it('keeps the keyboard where the code is merged, also when an earlier run left a terminal', async () => {
    const session = { id: 'run', projectId: 'garden', cardId: 'harvest', agentId: 'worker', command: 'sample', cwd: '/synthetic', worktreePath: null, state: 'exited', output: '', exitCode: 0, startedAt: at, endedAt: at };
    await act(async () => root.render(<CardPanel card={card} snapshot={{ ...snapshot, sessions: [session] } as unknown as ProjectSnapshot} mutate={async <T,>(action: () => Promise<T>) => action()}
      onClose={() => undefined} onOpenCard={openCard} focusWorktree={{ target: 'integration', token: 1 }} />));
    await settle();
    expect(host.querySelector('.terminal')).toBeNull();
    expect(document.activeElement!.className).toBe('card-changes');
    const agentTab = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((tab) => tab.textContent?.includes('Agent'))!;
    await act(async () => { agentTab.focus(); agentTab.click(); });
    await settle();
    expect(host.querySelector('.terminal')).not.toBeNull();
    expect(document.activeElement).toBe(agentTab);
  });

  it.each([
    ['en', 'Code of the prerequisite card is missing', 'Merge it first', 'Start anyway'],
    ['fr', 'Le code de la carte prérequise manque', 'L’intégrer d’abord', 'Lancer quand même'],
    ['zh-CN', '缺少前置卡片的代码', '先合并', '仍然启动'],
    ['ru', 'Нет кода предшествующей карточки', 'Сначала перенести', 'Всё равно запустить'],
  ] as const)('asks in %s and keeps the title of the card as it is', async (language, title, first, anyway) => {
    found = (['apart', 'uncommitted', 'project', 'behind', 'unknown'] as const).map((reason, index) => missing({ cardId: `c${index}`, reason }));
    await show(language);
    expect(question()!.querySelectorAll('li')).toHaveLength(5);
    expect(new Set([...question()!.querySelectorAll('li')].map((item) => item.textContent)).size).toBe(5);
    expect(question()!.textContent!.replaceAll('Beete anlegen', '')).not.toMatch(/Vorgänger|Commit im|übernommen|Arbeitsordner/);
    found = [missing()];
    await act(async () => window.dispatchEvent(new Event('focus')));
    await settle();
    expect(question()!.querySelector('strong')!.textContent).toBe(title);
    expect(button(first)).toBeDefined();
    expect(button(anyway)).toBeDefined();
  });

  it('explains a refused start in the language of the reader', () => {
    const own = 'Der Code der Vorgängerkarte „Beete anlegen“ fehlt im Arbeitsordner. Übernimm ihn zuerst oder starte diese Karte in ihrem Kartenfenster ohne ihn.';
    const failed = (call: string, language: LanguagePreference) => failureMessage(new Error(`Error invoking remote method 'studio:${call}': Error: ${own}`), language);
    expect(failed('moveCard', 'de')).toBe(own);
    for (const language of ['en', 'fr', 'zh-CN', 'ru'] as const) for (const call of ['moveCard', 'startSession', 'approvePhaseStart']) {
      expect(failed(call, language)).toContain('Beete anlegen');
      expect(failed(call, language)).not.toMatch(/Vorgängerkarte|Arbeitsordner|fehlt/);
    }
  });
});

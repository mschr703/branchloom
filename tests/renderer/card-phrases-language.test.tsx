// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AgentHandoffPanel } from '../../src/renderer/components/AgentHandoffPanel';
import { CardAcceptancePanel } from '../../src/renderer/components/CardAcceptancePanel';
import { CardAttachments } from '../../src/renderer/components/CardAttachments';
import { CardComponentChoicePanel, ComponentRecommendationList, ProjectComponentLibraryList } from '../../src/renderer/components/CardComponentChoicePanel';
import { CardContextPanel } from '../../src/renderer/components/CardContextPanel';
import { CardOverview } from '../../src/renderer/components/CardOverview';
import { CardPlanningEditor } from '../../src/renderer/components/CardPlanningEditor';
import { CardSplitPanel } from '../../src/renderer/components/CardSplitPanel';
import { ParallelRunPanel } from '../../src/renderer/components/ParallelRunPanel';
import { TaskCleanupPreview, TaskRevisionPanel } from '../../src/renderer/components/TaskRevisionPanel';
import { cardText } from '../../src/renderer/components/card-phrases-language';
import { cardMessages } from '../../src/renderer/components/card-message-language';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { Card, Column, Session } from '../../src/shared/types';

const at = '2026-03-04T10:00:00.000Z';
// The member wrote these words. Some of them are also words of the interface.
const own = { title: 'Vorschau', description: 'Beschreibung der Kasse', step: 'Abbrechen', area: 'Planung', criterion: 'Titel', file: 'Ordner.txt', earlier: 'Karte öffnen', column: 'Vorgänger' };
const card: Card = { id: 'card', projectId: 'project', columnId: 'todo', title: own.title, description: own.description, priority: 'none', labels: [],
  wireframeRequired: false, position: 0, createdAt: at, updatedAt: at, archivedAt: null, nextStep: own.step, planningArea: own.area };
const session: Session = { id: 'run', projectId: 'project', cardId: 'card', agentId: 'agent', state: 'exited', startedAt: at, endedAt: at, exitCode: 0, output: '' };
const column = { id: 'todo', projectId: 'project', name: own.column, position: 0, autoStart: false } as Column;
const candidate = { name: 'Button', path: 'src/Button.tsx', line: 3, sourceFingerprint: 'a'.repeat(64) };
const mutate = async (action: () => Promise<unknown>) => action() as never;

const studio = {
  cardAttachments: async () => [{ id: 'f', name: own.file, size: 12345, available: false, canOpen: false }, { id: 'g', name: 'b.bin', size: 2, available: true, canOpen: false }],
  cardContextReferences: async () => [
    { id: '1', kind: 'file', target: 'src/a.ts', available: false }, { id: '2', kind: 'folder', target: 'src', available: true },
    { id: '3', kind: 'url', target: 'https://docs.example.org', available: true }, { id: '4', kind: 'design', target: 'x', label: 'button · #save', note: 'Speichern', available: false },
  ],
  whiteboard: async () => ({ nodes: [{ id: 'b', title: own.file, reference: { kind: 'folder', path: 'src' } }], edges: [] }),
  designSelections: async () => [],
  previewCardContextReference: async () => ({ id: '3', note: 'Adresse gespeichert. Branchloom hat die Webseite nicht abgerufen.', text: null, truncated: true }),
  cardCriteria: async () => [{ id: 'c', cardId: 'card', text: own.criterion, evidence: [
    { id: 'e', kind: 'qa', sourceId: 'r', sourceAvailable: false, sourceStatus: null, currentForCriterion: true, note: 'Geladen', sourceLabel: 'QA-Bericht nicht mehr gespeichert' },
    { id: 'd', kind: 'review', sourceId: 's', sourceAvailable: true, sourceStatus: 'review', currentForCriterion: true, note: 'ok', sourceLabel: 'Diff-Kommentar · src/a.ts:4 (neu)' },
  ] }, { id: 'c2', cardId: 'card', text: 'Second', evidence: [] }],
  cardQaReports: async () => [{ id: 'r', endedAt: at, status: 'passed', requestedUrl: 'http://127.0.0.1:5173/' }],
  listReviewComments: async () => { throw new Error('offline'); },
  cardSplitLinks: async () => ({ parent: { cardId: 'p', title: 'Parent', dependsOnCardId: 'q', dependsOnTitle: own.earlier },
    children: [{ cardId: 'k', title: 'Child', position: 0, dependsOnTitle: null, archivedAt: at }, { cardId: 'l', title: 'Next', position: 1, dependsOnTitle: 'Child', archivedAt: null }] }),
  cardRunGate: async () => ({ capacity: 2, runningCount: 1, device: { limit: 3 }, running: [{ sessionId: 's', title: 'Other', worktreePath: null }],
    dependencies: [{ prerequisiteCardId: 'q', prerequisiteTitle: own.earlier, status: 'blocked', source: 'split', approvalNote: null, reports: [{ id: 'report-1', endedAt: at }] },
      { prerequisiteCardId: 'w', prerequisiteTitle: 'Done', status: 'approved', source: 'manual', approvalNote: 'Geprüft', reports: [] }],
    blockers: [`Vorgänger „${own.earlier}“ braucht ein belegtes Ergebnis oder eine bewusste QA-Freigabe.`, 'Projektkapazität erreicht: 2 von 2 Plätzen belegt.', 'Unbekannte Meldung'] }),
  cardComponentChoiceState: async () => ({ contentRevision: 1, choices: [{ id: 'x', ...candidate, purpose: '', current: false, variants: [
    { id: 'v', label: 'Kompakt', previewUrl: 'http://127.0.0.1:5173/a', reportId: '12345678', capturedAt: at, sourceFingerprint: 'b'.repeat(64) }] }] }),
  taskRevisionHistory: async () => ({ cardId: 'card', projectId: 'project', contentRevision: 2, total: 9, revisions: [
    { id: 'n', number: 2, createdAt: at, delivery: 'prepared', committedContentRevision: 1, sourceSessionId: 'old', reason: 'Grund: neu', fromTitle: 'A', fromDescription: '', toTitle: 'B', toDescription: 'C' },
    { id: 'm', number: 1, createdAt: at, delivery: 'included', committedContentRevision: 0, sourceSessionId: null, reason: 'r', fromTitle: 'A', fromDescription: '', toTitle: 'B', toDescription: '' }] }),
  agentHandoffReceipt: async () => ({ startedAt: at, selectedSources: [{ id: 'card' }], contentSha256: 'c'.repeat(64) }),
  previewAgentHandoff: async () => ({ cardId: 'card', sourceSessionId: 'run', targetAgentId: 'other', useWorktree: false, passages: [
    { id: 'card', title: 'Letzter Kartenlauf', source: 'Lesende lokale Git-Abfrage', sourceAt: at, text: 'Karte', selected: true, truncated: true, redacted: true, fingerprint: 'f' }] }),
};

let root: ReturnType<typeof createRoot> | undefined;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
});
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  Reflect.deleteProperty(window, 'studio');
  vi.unstubAllGlobals();
});

async function show(language: LanguagePreference, content: ReactNode) {
  const host = document.body.appendChild(document.createElement('div'));
  await act(async () => { root = createRoot(host); root.render(<UiLanguageContext.Provider value={language}>{content}</UiLanguageContext.Provider>); });
  // Some parts load only once they are opened.
  for (const details of host.querySelectorAll('details')) await act(async () => { details.open = true; details.dispatchEvent(new Event('toggle')); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  return host;
}

const everything = <>
  <CardOverview card={card} column={column} columnAgent={undefined} latestSession={session} assigneeContent={null} />
  <CardOverview card={{ ...card, description: '', archivedAt: at }} column={undefined} columnAgent={undefined} latestSession={null} assigneeContent={null} />
  <CardPlanningEditor card={card} mutate={mutate} />
  <CardAttachments card={card} onPrepareContext={() => undefined} />
  <CardContextPanel card={card} />
  <CardAcceptancePanel card={card} onOpenEvidence={() => undefined} />
  <CardSplitPanel card={card} columns={[column]} mutate={mutate} onOpenCard={() => undefined} />
  <ParallelRunPanel card={card} cards={[card, { ...card, id: 'q', title: own.earlier }]} mutate={mutate} onGate={() => undefined} />
  <CardComponentChoicePanel cardId="card" projectId="project" archived={false} />
  <ComponentRecommendationList disabled={false} selectedKeys={[]} onInspect={() => undefined} result={{ projectId: 'project', cardId: 'card', cardRevision: 1, scannedFiles: 4, partial: true,
    notes: ['Zeit-, Byte- oder Kandidatenlimit erreicht.'], recommendations: [{ candidate, evidence: [{ cardField: 'title', cardTerm: 'Knopf', sourceField: 'export', sourceTerm: 'Button', rule: 'fixed-ui-term' }] }] } as never} />
  <ProjectComponentLibraryList disabled={false} selectedKeys={[]} onInspect={() => undefined} library={{ limited: true, catalogPartial: false, entries: [
    { ...candidate, sourceCardTitle: own.title, purpose: 'Dialog', usedByCards: 2, currentCandidate: null, variants: [] }] } as never} />
  <TaskRevisionPanel card={card} session={session} inputMode="one-shot" mutate={mutate} />
  <TaskCleanupPreview preview={{ revisionId: 'n', checkedAt: at, retained: [], oldOnly: [{ term: 'pdf', source: 'title', excerpt: 'PDF' }], newOnly: ['csv'],
    source: { head: 'a'.repeat(40), targetHead: 'b'.repeat(40), baseHead: 'c'.repeat(40), changedFileCount: 2, inspectedFileCount: 1, worktreeDirty: true, truncated: true },
    matches: [{ term: 'pdf', path: 'a.ts', line: 1, fileHash: 'd'.repeat(64), excerpt: 'pdf()' }] } as never} />
  <AgentHandoffPanel card={card} sourceSession={session} targetAgentId="other" useWorktree={false} queueRunning={false} mutate={mutate} />
</>;

/** Every piece of text and every spoken label on its own, so that member text can be told apart. */
function pieces(host: HTMLElement) {
  const found: string[] = [];
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) found.push(node.textContent!.trim());
  for (const element of host.querySelectorAll('*')) for (const name of ['aria-label', 'title', 'placeholder']) found.push(element.getAttribute(name) ?? '');
  return found.filter(Boolean);
}

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('shows the card in %s without changing what members wrote', async language => {
  const host = await show(language, everything);
  await act(async () => { host.querySelector<HTMLButtonElement>('.agent-handoff .secondary-button')!.click(); });
  await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.card-context-actions .secondary-button')].at(-2)!.click(); });
  await act(async () => { host.querySelector<HTMLButtonElement>('.card-split > .secondary-button')!.click(); });
  const shown = pieces(host);
  const mine = new Set<string>(Object.values(own));
  const german = [...Object.keys(cardText.book), ...Object.keys(cardMessages)].filter(key => !key.includes('{') && cardText.message(language, key) !== key);
  expect(shown.filter(text => german.includes(text) && !mine.has(text))).toEqual([]);
  expect(shown.filter(text => /[äöüßÄÖÜ„]/.test(text) && ![...mine, 'Geprüft', 'Knopf'].some(word => text.includes(word)))).toEqual([]);
  for (const text of [own.description, own.step, own.criterion, own.file, own.earlier, 'Unbekannte Meldung', 'Grund: neu']) expect(shown).toContain(text);
  expect(host.querySelector<HTMLTextAreaElement>('.agent-handoff textarea')!.value).toBe('Karte');
  expect(host.querySelector<HTMLInputElement>('.card-planning-editor input')!.value).toBe(own.area);
  expect(shown.some(text => text.includes(new Date(at).toLocaleString(language === 'en' ? 'en-US' : language === 'fr' ? 'fr-FR' : language === 'ru' ? 'ru-RU' : language)))).toBe(true);
});

it('keeps the German wording', async () => {
  const text = (await show('de', everything)).textContent!;
  for (const words of ['Ergebnis, Änderungen und Nachweise prüfen.', '12.345 Bytes', '2 Kriterien', '1 ohne gültigen Prüfverweis', 'Nach „Child“', '1 von 2 Plätzen belegt.',
    'Auftrag ändern · 9 Revisionen', 'Karten-Worktree: aaaaaaaaaa · Ziel bbbbbbbbbb · gemeinsame Basis cccccccccc · 2 geänderte Pfade, 1 lesbare Quelldateien geprüft · nicht committierte',
    'Übergabe am 4.3.2026', '4 Dateien geprüft · Inventur unvollständig. Zeit-, Byte- oder Kandidatenlimit erreicht.', 'Titel „Knopf“ → Export „Button“ (feste UI-Wortregel)']) expect(text).toContain(words);
});

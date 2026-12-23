// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CardGuestFeedback } from '../../src/renderer/components/CardGuestFeedback';
import { ComponentCatalogPanel } from '../../src/renderer/components/ComponentCatalogPanel';
import { DesignElementStyleEditor } from '../../src/renderer/components/DesignElementStyleEditor';
import { DesignInspectionView } from '../../src/renderer/components/DesignInspectionView';
import { DesignProjectOverview } from '../../src/renderer/components/DesignProjectOverview';
import { DesignProofs } from '../../src/renderer/components/DesignProofs';
import { DesignQuestionDelivery } from '../../src/renderer/components/DesignQuestionDelivery';
import { DesignReviewNotices } from '../../src/renderer/components/DesignReviewNotices';
import { DesignStateRoutes } from '../../src/renderer/components/DesignStateRoutes';
import { DesignViewportCanvas } from '../../src/renderer/components/DesignViewportCanvas';
import { TaskWireframeEditor } from '../../src/renderer/components/TaskWireframeEditor';
import { ThemeTokensPanel } from '../../src/renderer/components/ThemeTokensPanel';
import { WireframeInteractionEditor } from '../../src/renderer/components/WireframeInteractionEditor';
import { previewLabels } from '../../src/renderer/components/design-preview-language';
import { designToolText, elementStyleText, type DesignToolPhrase } from '../../src/renderer/components/design-tool-phrases-language';
import type { LanguagePreference } from '../../src/renderer/language';
import type { CardWireframe, WireframeElement, WireframeInteraction } from '../../src/shared/card-wireframe';
import type { CardCheckDeliveryReceipt } from '../../src/shared/card-check-delivery';
import type { DesignInspectionState, DesignSelection } from '../../src/shared/design-inspection';
import type { Card, QueueState } from '../../src/shared/types';
import { clearShown, leftInGerman, openAll, press, show } from './shown-language';

vi.mock('../../src/renderer/components/DesignGuidePanel', () => ({ DesignGuidePanel: () => null, hasLocalDesignInput: () => false }));
vi.mock('../../src/renderer/components/DesignVoiceTask', () => ({ DesignVoiceTask: () => null }));

const languages = ['en', 'fr', 'zh-CN', 'ru'] as const;
type Language = typeof languages[number];
const members = ['Beete zählen', 'Übersicht der Beete', 'Jörg'];
const rest = (host: HTMLElement, language: Language) => leftInGerman(host, language, designToolText, members);
const say = (language: LanguagePreference, wording: DesignToolPhrase, ...values: (string | number)[]) => designToolText.text(language, wording, ...values);
/** Calls to the main process arrive with a technical wrapper. */
const refuse = (reason: string) => async () => { throw new Error(`Error invoking remote method 'studio': Error: ${reason}`); };
const measure = () => { for (const name of ['ResizeObserver', 'IntersectionObserver']) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} }); };
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

async function pressText(host: HTMLElement, label: string) {
  const button = [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === label);
  if (!button) throw new Error(`Nothing to press: ${label}`);
  if (button.disabled) throw new Error(`Not ready to press: ${label}`);
  await act(async () => button.click());
  await openAll(host);
}
async function type(field: Element | null, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field!.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

beforeEach(measure);
afterEach(async () => { await clearShown(); vi.restoreAllMocks(); });

const stamp = '2026-03-10T09:00:00.000Z', projectId = 'garden', local = 'http://127.0.0.1:5173/beds';
const card = { id: 'card-0001', projectId, columnId: 'column', title: members[0], description: '', labels: [], wireframeRequired: false,
  position: 0, archivedAt: null, createdAt: stamp, updatedAt: stamp } as unknown as Card;
const element = (id: string, kind: WireframeElement['kind'], text: string, more: object = {}): WireframeElement =>
  ({ id, kind, x: 40, y: 40, width: 200, height: 60, text, tone: 'plain', ...more });
const button = element('open', 'button', 'Jörg'), region = element('side', 'panel', 'Jörg', { x: 300 });
const interaction: WireframeInteraction = { triggerElementId: 'open', panelElementId: 'side', trigger: 'click', action: 'toggle-panel', durationMs: 240,
  enterOffsetPx: 24, closedOpacity: 0, reducedMotionDurationMs: 0, focusOnOpen: 'panel', focusOnClose: 'trigger' };
const saved: CardWireframe = { projectId, cardId: card.id, title: members[1]!, elements: [button, region, element('note', 'text', ''), element('bow', 'ellipse', ''), element('rule', 'line', '')],
  artboards: {}, interactions: [interaction], interaction, revision: 3, approvedRevision: null, updatedAt: stamp };
const block = { id: 'block', projectId, name: members[1], sourceArtboard: 'tablet', width: 300, height: 90, elements: [button, region], createdAt: stamp };
const board = { cardWireframe: async () => saved, listWireframeComponents: async () => [block] };
const editor = (more: object = {}) => <TaskWireframeEditor projectId={projectId} cards={[card]} startCardId={card.id} focusMode={false} canEnterFocus onFocusModeChange={() => {}} {...more} />;

it.each(languages)('starts a wireframe in %s and fills it in the same language', async language => {
  const image = 'data:image/png;base64,c3ludGhldGlj';
  const studio = { cardWireframe: async () => null, listWireframeComponents: async () => [], proposeCardWireframe: refuse('Der gewählte Workflow-Agent ist deaktiviert.') };
  const capture = { id: 'report', cardId: card.id, requestedUrl: local, endedAt: stamp, status: 'passed', viewportWidth: 1280, viewportHeight: 800 };
  const own = { ...card, id: `start-${language}` };
  const host = await show(language, studio, editor({ cards: [own], startCardId: own.id, referenceCapture: { capture: { ...capture, cardId: own.id }, image } }));
  expect(rest(host, language)).toEqual([]);
  expect(host.textContent).toContain(say(language, 'Für „{0}“ gibt es noch keinen Wireframe.', members[0]!));
  await pressText(host, say(language, 'Mit Agent vorschlagen'));
  expect(host.querySelector('[role=alert]')?.textContent).toBe(designToolText.message(language, 'Der gewählte Workflow-Agent ist deaktiviert.'));
  await pressText(host, say(language, 'Fenstergerüst vorbereiten'));
  expect(rest(host, language)).toEqual([]);
  const texts = [...host.querySelectorAll('[data-wireframe-id]')].map(item => item.textContent);
  expect(texts).toEqual(expect.arrayContaining([say(language, 'Navigation'), say(language, 'Inhalt'), say(language, 'Übersicht'), say(language, 'Aktion')]));
});

it.each(languages)('edits a saved wireframe in %s', async language => {
  const studio = { ...board, saveCardWireframe: async (input: { elements: WireframeElement[] }) => ({ ...saved, ...input, revision: 4 }), approveCardWireframe: async () => ({ ...saved, revision: 4, approvedRevision: 4 }) };
  const host = await show(language, studio, editor());
  expect(rest(host, language)).toEqual([]);
  for (const chosen of host.querySelectorAll<HTMLElement>('.task-wireframe-layers button')) {
    await act(async () => chosen.click());
    expect(rest(host, language)).toEqual([]);
  }
  await act(async () => { for (const chosen of host.querySelectorAll('.task-wireframe-layers button')) chosen.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true })); });
  expect(rest(host, language)).toEqual([]);
  await pressText(host, say(language, 'Einfügen'));
  await type(host.querySelector('.task-wireframe-properties input'), 'Jörg');
  await pressText(host, say(language, 'Entwurf speichern'));
  expect(host.textContent).toContain(say(language, 'Entwurf gespeichert. Für Agentenläufe ist eine eigene Freigabe nötig.'));
  await pressText(host, say(language, 'Für Agenten freigeben'));
  expect(host.textContent).toContain(say(language, 'Version {0} ist als Layoutkontext für künftige Agentenläufe freigegeben. Es wurde kein Agent gestartet.', 4));
  expect(rest(host, language)).toEqual([]);
});

it.each(languages)('adds a canvas for other sizes in %s', async language => {
  const own = { ...card, id: `sizes-${language}` };
  const host = await show(language, { ...board, cardWireframe: async () => ({ ...saved, cardId: own.id }) }, editor({ cards: [own], startCardId: own.id }));
  const sizes = host.querySelectorAll<HTMLElement>('.task-wireframe-artboard-switch button');
  await act(async () => sizes[1]!.click());
  expect(host.textContent).toContain(say(language, 'Für {0} gibt es noch keinen eigenen Entwurf. Desktop bleibt unverändert.', say(language, 'Tablet')));
  expect(rest(host, language)).toEqual([]);
  await pressText(host, say(language, 'Desktop als Ausgangspunkt kopieren'));
  expect(host.textContent).toContain(say(language, 'Eigener {0}-Entwurf', say(language, 'Tablet')));
  expect(rest(host, language)).toEqual([]);
});

it.each(languages)('explains why building blocks cannot be loaded in %s', async language => {
  const own = { ...card, id: `blocks-${language}` };
  const host = await show(language, { cardWireframe: async () => ({ ...saved, cardId: own.id }), listWireframeComponents: refuse('Designbaustein in diesem Projekt nicht gefunden.') }, editor({ cards: [own], startCardId: own.id }));
  expect(host.textContent).toContain(designToolText.message(language, 'Designbaustein in diesem Projekt nicht gefunden.'));
  expect(rest(host, language)).toEqual([]);
});

it.each(languages)('describes an interaction in %s', async language => {
  const midpoint = { atPercent: 50 as const, offsetPx: 8, opacity: 0.5 };
  for (const trigger of ['click', 'hover', 'focus'] as const) {
    const host = await show(language, {}, <WireframeInteractionEditor elements={[button, region]} interactions={[{ ...interaction, trigger, ...(trigger === 'hover' ? { midpoint } : {}) }]} disabled={false} onChange={() => {}} />);
    expect(rest(host, language)).toEqual([]);
    await clearShown();
  }
  const empty = await show(language, {}, <WireframeInteractionEditor elements={[]} interactions={[]} disabled={false} onChange={() => {}} />);
  expect(empty.textContent).toContain(say(language, 'Für eine Interaktion brauchst du im Desktop-Entwurf einen Knopf und eine Fläche.'));
  expect(rest(empty, language)).toEqual([]);
});

const selection: DesignSelection = { id: 'selection', projectId, sourceUrl: local, selector: 'button#save', tag: 'button', text: 'Jörg',
  styles: { color: 'rgb(1, 2, 3)', borderRadius: '4px', fontSize: '16px' }, tokens: [], capturedAt: stamp };
const ready: DesignInspectionState = { projectId, sourceUrl: local, ready: true, armed: false, themePreview: null, elementPreview: null };

it.each(languages)('tries out an element style in %s', async language => {
  const style = (state: DesignInspectionState, selections = [selection]) => <DesignElementStyleEditor projectId={projectId} selections={selections} state={state} onPreviewState={() => {}} onPrepare={() => {}} />;
  const host = await show(language, { designInspectionApplyElementPreview: refuse('Erlaubt sind 8 bis 48 px.'), designInspectionState: async () => ready }, style(ready));
  expect([...host.querySelectorAll('.design-element-editor input[type=color]')].map(item => item.getAttribute('aria-label'))[1]).toBe(say(language, '{0} Wert', elementStyleText.text(language, 'Fläche')));
  expect(elementStyleText.text(language, 'Fläche')).not.toBe(say(language, 'Fläche'));
  await press(host, 'input[type=checkbox]');
  await pressText(host, say(language, 'In Vorschau testen'));
  expect(host.querySelector('[role=alert]')?.textContent).toBe(designToolText.message(language, 'Erlaubt sind 8 bis 48 px.'));
  expect(rest(host, language)).toEqual([]);
  for (const other of [style({ ...ready, elementPreview: { selectionId: selection.id, style: { color: '#010203' } } }), style({ ...ready, sourceUrl: `${local}/other` }), style(ready, [])]) {
    await clearShown();
    expect(rest(await show(language, {}, other), language)).toEqual([]);
  }
});

it.each(languages)('keeps the routes of UI states in %s', async language => {
  const routes = [{ projectId, kind: 'empty', url: `${local}?state=empty`, updatedAt: stamp }];
  const ask = vi.spyOn(window, 'confirm').mockReturnValue(true);
  const host = await show(language, { designStateRoutes: async () => routes, removeDesignStateRoute: async () => [], saveDesignStateRoute: refuse('Gib eine vollständige lokale HTTP(S)-Adresse ein.') },
    <DesignStateRoutes projectId={projectId} active previewBusy={false} themePreviewActive onOpen={async () => {}} />);
  expect(host.textContent).toContain(say(language, 'Für {0} fehlt noch eine Route.', say(language, 'Normal')));
  expect(rest(host, language)).toEqual([]);
  await type(host.querySelector('input'), 'http://127.0.0.1:5173/');
  await act(async () => { host.querySelector('form')!.requestSubmit(); });
  expect(host.querySelector('[role=alert]')?.textContent).toBe(designToolText.message(language, 'Gib eine vollständige lokale HTTP(S)-Adresse ein.'));
  await act(async () => host.querySelectorAll<HTMLElement>('.design-state-routes-tabs button')[2]!.click());
  expect(host.textContent).toContain(designToolText.message(language, 'Parameter oder Fragment vorhanden'));
  await pressText(host, say(language, 'Entfernen'));
  expect(ask).toHaveBeenCalledWith(say(language, '{0}-Route aus diesem Projekt entfernen?', say(language, 'Empty')));
  expect(host.textContent).toContain(say(language, '{0}-Route entfernt.', say(language, 'Empty')));
  expect(rest(host, language)).toEqual([]);
});

const token = { name: '--surface', value: '#ffffff', valueTruncated: false, path: 'src/theme.css', line: 4, sourceFingerprint: 'f' };
it.each(languages)('lists and changes CSS variables in %s', async language => {
  const inventory = { projectId, scannedFiles: 1, definitions: [token], partial: true, notes: ['Mehr als 300 Definitionen gefunden; Liste gekürzt.'] };
  const preview = { ...ready, themePreview: { ...token, value: '#000000' } } as unknown as DesignInspectionState;
  const studio = { themeTokens: async () => inventory, designInspectionApplyThemePreview: refuse('Eine Design-Vorschau läuft bereits.'), designInspectionState: async () => ready,
    previewThemeTokenEdit: async () => ({ projectId, token, value: '#000000', before: '--surface: #ffffff;', after: '--surface: #000000;', reviewToken: 'r' }),
    applyThemeTokenEdit: async () => ({ projectId, before: 'a', after: 'b', token: { ...token, value: '#000000' }, previousValue: '#ffffff' }) };
  const host = await show(language, studio, <ThemeTokensPanel projectId={projectId} previewState={ready} onPreviewState={() => {}} />);
  expect(rest(host, language)).toEqual([]);
  await pressText(host, say(language, 'Tokens suchen'));
  expect(host.textContent).toContain(designToolText.message(language, 'Mehr als 300 Definitionen gefunden; Liste gekürzt.'));
  await pressText(host, say(language, 'Testen'));
  await type(host.querySelector('form input[type=text]'), '#000000');
  await act(async () => { host.querySelector('form')!.requestSubmit(); });
  expect(host.querySelector('[role=alert]')?.textContent).toBe(designToolText.message(language, 'Eine Design-Vorschau läuft bereits.'));
  expect(rest(host, language)).toEqual([]);
  await clearShown();
  const active = await show(language, studio, <ThemeTokensPanel projectId={projectId} previewState={preview} onPreviewState={() => {}} />);
  await pressText(active, say(language, 'Tokens suchen'));
  expect(rest(active, language)).toEqual([]);
});

it.each(languages)('shows captures of card runs in %s', async language => {
  const proof = (sessionId: string, more: object = {}) => ({ sessionId, cardId: card.id, cardTitle: members[0], capturedAt: stamp, revision: 2, source: 'browser', image: 'data:image/png;base64,c3ludGhldGlj', ...more });
  const items = [proof('run-3', { source: 'storage', image: null }), proof('run-2'), proof('run-1', { source: 'agent' }), proof('run-4', { cardId: 'card-0002', source: 'missing', image: null }), proof('run-5', { cardId: 'card-0003', revision: 1 })];
  const ask = vi.spyOn(window, 'confirm').mockReturnValue(true);
  const studio = { designProofs: async () => items, removeLocalProof: refuse('Projekt fehlt.'), designGuide: async () => ({ projectId, workspaceId: 'w', approved: { workspaceId: 'w', revision: 5 } }) };
  const host = await show(language, studio, <DesignProofs projectId={projectId} onOpenCard={() => {}} onQa={() => {}} />);
  expect(rest(host, language)).toEqual([]);
  await pressText(host, say(language, 'Lokal löschen'));
  expect(ask).toHaveBeenCalledWith(say(language, 'Lokale Aufnahme zu „{0}“ löschen?', members[0]!));
  expect(host.querySelector('[role=alert]')?.textContent).toBe(say(language, 'Lokale Aufnahme konnte nicht gelöscht werden. Bitte prüfe den Projektzugriff.'));
  await clearShown();
  const team = { workspaceId: 'w', projectId, expectedMemberId: 'm' };
  for (const [answer, wording] of [[async () => [], 'Auf diesem Gerät liegen noch keine Aufnahmen aus deinen Kartenläufen vor.'], [refuse('Projekt fehlt.'), 'Kartenaufnahmen konnten nicht geladen werden.']] as const) {
    const other = await show(language, { teamDesignProofs: answer }, <DesignProofs projectId={projectId} team={team} />);
    expect(other.textContent).toBe(say(language, wording));
    await clearShown();
  }
});

it.each(languages)('hands a question to a running agent in %s', async language => {
  const source = { cardId: card.id, reportId: 'report' }, question = members[1]!;
  const receipt = (state: CardCheckDeliveryReceipt['state']) => ({ ...source, id: 'r', sessionId: 'session-1', agentName: 'Jörg', state, createdAt: stamp, updatedAt: stamp });
  const ask = <DesignQuestionDelivery {...source} question={question} finishedAt={stamp} disabled={false} />;
  const offer = (more: object) => ({ previewDesignDelivery: async () => ({ ...source, sessionId: 'session-1', agentName: 'Jörg', agentKind: 'codex', question, finishedAt: stamp, approval: 'a', receipt: null, ...more }), submitDesignDelivery: refuse('Projekt fehlt.') });
  for (const state of ['pending', 'fetched', 'cancelled', 'expired'] as const) {
    const host = await show(language, offer({ receipt: receipt(state), approval: null }), ask);
    expect(host.textContent).not.toBe('');
    expect(rest(host, language)).toEqual([]);
    await clearShown();
  }
  const host = await show(language, offer({}), ask);
  expect(rest(host, language)).toEqual([]);
  await pressText(host, say(language, 'Frage für diesen Lauf bereitstellen'));
  expect(host.textContent).toBe(say(language, 'Status der Rückfrage unklar. Aktualisiere die Zweitmeinung, bevor du es erneut versuchst.'));
});

it.each(languages)('finds components, notices and guest feedback in %s', async language => {
  const candidate = { name: 'Bed', path: 'src/Bed.tsx', line: 3, kind: 'function', sourceFingerprint: 'f' };
  const catalog = { source: 'git-index', scannedFiles: 1, partial: true, candidates: [candidate, { ...candidate, name: 'Row', kind: 'const' }], notes: ['Zeitlimit für die Inhaltsprüfung erreicht.'] };
  const shown = async (studio: object, content: ReactNode, after: (host: HTMLElement) => Promise<void> = settle) => {
    const host = await show(language, studio, content);
    await after(host);
    expect(host.textContent).not.toBe('');
    expect(rest(host, language)).toEqual([]);
    const text = host.textContent!;
    await clearShown();
    return text;
  };
  const search = (host: HTMLElement) => pressText(host, say(language, 'Komponenten suchen'));
  expect(await shown({ componentCatalog: async () => catalog }, <ComponentCatalogPanel projectId={projectId} />, search)).toContain(designToolText.message(language, catalog.notes[0]));
  expect(await shown({ componentCatalog: refuse('Projektordner ist nicht verfügbar.') }, <ComponentCatalogPanel projectId={projectId} />, search)).toContain(designToolText.message(language, 'Projektordner ist nicht verfügbar.'));
  await shown({ designInvitationsEnabled: async () => true, setDesignInvitationsEnabled: refuse('Projekt fehlt.') }, <DesignReviewNotices projectId={projectId} />, host => press(host, 'input'));
  const comment = { id: 'c', displayName: 'Jörg', body: members[1], createdAt: stamp };
  await shown({ teamBoardCardComments: async () => [comment] }, <CardGuestFeedback projectId={projectId} cardId={card.id} />);
  expect(await shown({ teamBoardCardComments: refuse('Projekt fehlt.') }, <CardGuestFeedback projectId={projectId} cardId={card.id} />))
    .toContain(say(language, 'Gastfeedback konnte nicht geladen werden: {0}', designToolText.message(language, 'Projekt fehlt.')));
});

it.each(languages)('reports problems of the local preview in %s', async language => {
  const reason = 'Gib eine lokale Vorschau-Adresse ein.', unclear = 'Kein direkter Text im ausgewählten Element.';
  const overview = await show(language, {}, <DesignProjectOverview cards={[card]} index={null} captures={null} selections={[]} selectionLoading={false} loading={false} captureLoading={false}
    error="Projekt fehlt." captureError={reason} selectionError={unclear} onRefresh={() => {}} onOpenDraft={() => {}} onOpenQaSetup={() => {}} onOpenQaReport={() => {}} onOpenReference={() => {}} onOpenPreview={() => {}} />);
  for (const text of ['Projekt fehlt.', reason, unclear]) expect(overview.textContent).toContain(designToolText.message(language, text));
  await clearShown();
  const capture = await show(language, { designViewportCapture: refuse('Eine Größenaufnahme läuft bereits.'), designViewportCancel: async () => {} }, <DesignViewportCanvas projectId={projectId} ready sourceUrl={local} themePreviewActive={false} {...{} as object} />);
  await press(capture, 'button');
  expect(capture.querySelector('[role=alert]')?.textContent).toBe(designToolText.message(language, 'Eine Größenaufnahme läuft bereits.'));
  await clearShown();
  const check = { projectId, selectionId: selection.id, selector: selection.selector, sourceUrl: local, checkedAt: stamp,
    contrast: { ratio: null, foreground: null, background: null, belowBodyTextReference: null, reason: unclear }, target: { interactive: false, width: null, height: null, belowSizeReference: null } };
  let answer: () => Promise<unknown> = async () => check;
  const studio = { designInspectionState: async () => ready, designInspectionSetVisible: async () => ready, designInspectionSetBounds: async () => {}, designSelections: async () => [selection],
    onDesignSelection: () => () => {}, listProjectWireframes: async () => ({ items: [], moreAvailable: false }), listProjectQaCaptures: async () => ({ items: [], moreAvailable: false }),
    designInspectionStart: refuse(reason), designInspectionCheckA11y: () => answer(), designStateRoutes: async () => [], designProofs: async () => [] };
  measure();
  const view = await show(language, studio, <DesignInspectionView projectId={projectId} active cards={[card]} columns={[]} queueState={{ items: [] } as unknown as QueueState} onOpenCard={() => {}} onCreated={() => {}} />);
  await press(view, '[data-design-view=preview]');
  await type(view.querySelector('input'), local);
  await act(async () => { view.querySelector('form')!.requestSubmit(); });
  expect(view.textContent).toContain(designToolText.message(language, reason));
  await clearShown();
  measure();
  const measured = await show(language, studio, <DesignInspectionView projectId={projectId} active cards={[card]} columns={[]} queueState={{ items: [] } as unknown as QueueState} onOpenCard={() => {}} onCreated={() => {}} />);
  await press(measured, '[data-design-view=preview]');
  const measureElement = () => pressText(measured, previewLabels(language)('check'));
  await measureElement();
  expect(measured.querySelector('.design-a11y-result')?.textContent).toContain(designToolText.message(language, unclear));
  answer = refuse('Die Vorschau hat sich während der Prüfung geändert. Starte die Messung erneut.');
  await measureElement();
  expect(measured.querySelector('[role=alert]')?.textContent).toBe(designToolText.message(language, 'Die Vorschau hat sich während der Prüfung geändert. Starte die Messung erneut.'));
});

it('keeps the German wording and shows an unknown message as it is', async () => {
  const own = { ...card, id: 'start-de' };
  const host = await show('de', { cardWireframe: async () => null, listWireframeComponents: async () => [], proposeCardWireframe: refuse('codex: exit 3') }, editor({ cards: [own], startCardId: own.id }));
  await pressText(host, 'Mit Agent vorschlagen');
  expect(host.querySelector('[role=alert]')?.textContent).toBe('codex: exit 3');
  await pressText(host, 'Fenstergerüst vorbereiten');
  expect([...host.querySelectorAll('[data-wireframe-id]')].map(item => item.textContent)).toEqual(expect.arrayContaining(['Navigation', 'Inhalt', 'Übersicht', 'Aktion']));
  expect(host.querySelector('[data-wireframe-draw-kind=text]')?.getAttribute('aria-label')).toBe('Text platzieren');
  expect(host.querySelector('[data-wireframe-draw-kind=panel]')?.getAttribute('aria-label')).toBe('Fläche zeichnen');
});

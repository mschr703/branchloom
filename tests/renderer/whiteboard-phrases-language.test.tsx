// @vitest-environment jsdom
import { act } from 'react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Edge, Node } from '@xyflow/react';

vi.mock('@xyflow/react', async importOriginal => {
  const React = await import('react');
  const { NodeChangeset, useNodesState } = await importOriginal<typeof import('@xyflow/react')>();
  type Labelled = Node<{ label?: ReactNode }>;
  return {
    Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' }, MarkerType: { ArrowClosed: 'arrowclosed' }, SelectionMode: { Partial: 'partial' },
    useNodesState, NodeChangeset, useNodesStore: () => '', useViewportStore: () => '',
    ReactFlow: ({ children, nodes, edges = [], nodeTypes, onInit, onConnect, onNodeClick, onEdgeClick }: { children: ReactNode; nodes: Labelled[]; edges?: Edge[];
      nodeTypes: Record<string, React.ComponentType<object>>; onInit: (api: unknown) => void; onConnect?: (link: object) => void;
      onNodeClick: (event: unknown, node: Labelled) => void; onEdgeClick: (event: unknown, edge: Edge) => void }) => {
      React.useEffect(() => { onInit({ fitView: async () => true, getNode: () => undefined, screenToFlowPosition: (point: object) => point }); }, [onInit]);
      const Section = nodeTypes.whiteboardSection!;
      return <div>{nodes.map(node => <div key={node.id} aria-label={node.ariaLabel}><button type="button" data-node={node.id} onClick={event => onNodeClick(event, node)} />
        {node.type === 'whiteboardSection' ? <Section {...node} selected={!!node.selected} /> : node.data.label}</div>)}
        {edges.map(edge => <button key={edge.id} type="button" data-edge={edge.id} onClick={event => onEdgeClick(event, edge)} />)}
        <button type="button" data-link onClick={() => onConnect?.({ source: 'note', target: 'file' })} />{children}</div>;
    },
    NodeResizer: () => null, Background: () => null, Controls: ({ children }: { children?: ReactNode }) => children ?? null, MiniMap: () => null,
    ViewportPortal: ({ children }: { children: ReactNode }) => children,
  };
});

import { ProjectWhiteboardView } from '../../src/renderer/components/ProjectWhiteboardView';
import { WhiteboardView } from '../../src/renderer/components/WhiteboardView';
import { whiteboardPhrases, type WhiteboardPhrase } from '../../src/renderer/components/whiteboard-phrases-language';
import type { LanguagePreference } from '../../src/renderer/language';
import { workspaceText } from '../../src/renderer/workspace-language';
import type { ProjectSnapshot, WhiteboardEdge, WhiteboardNode } from '../../src/shared/types';
import { clearShown, failuresInEnglish, leftInGerman, openAll, press, show } from './shown-language';
import { planner, workflowAgentSettings } from './whiteboard-planner';

const languages = ['en', 'fr', 'zh-CN', 'ru'] as const;
const at = '2026-03-10T09:00:00.000Z', later = '2026-03-10T10:00:00.000Z', projectId = 'garden';
// People and the agent wrote these words, not the interface.
const members = ['Beete zählen', 'Übersicht der Beete', 'Gießplan', 'Prüfliste', 'Wasser über Nacht', 'Säen', 'Gemüse'];
const phrases = { book: { ...workspaceText, ...whiteboardPhrases.book }, message: whiteboardPhrases.message };
const rest = (host: HTMLElement, language: LanguagePreference) => [...leftInGerman(host, language, phrases, members), ...failuresInEnglish(host)];
const say = (language: LanguagePreference, wording: WhiteboardPhrase, ...values: (string | number)[]) => whiteboardPhrases.text(language, wording, ...values);

const box = (id: string, title: string, more: Partial<WhiteboardNode> = {}): WhiteboardNode => ({ id, projectId, title, description: '', x: 0, y: 0, width: null, height: null,
  shape: 'step', reference: null, materialUrl: null, planState: 'accepted', sectionId: null, createdAt: at, updatedAt: at, ...more });
const line = (id: string, sourceId: string, targetId: string, more: Partial<WhiteboardEdge> = {}): WhiteboardEdge => ({ id, projectId, sourceId, targetId, label: '', lineStyle: 'solid', endMarker: 'none',
  planState: 'accepted', createdAt: at, updatedAt: at, cardId: null, ...more });
const tasks = Array.from({ length: 7 }, (_, index) => ({ id: `t${index}`, text: 'Säen', done: index < 2 }));
const nodes = [
  box('note', 'Beete zählen', { shape: 'note', planState: 'draft', materialUrl: 'https://garden.example/' }),
  box('list', 'Prüfliste', { shape: 'note', contentKind: 'checklist', planState: 'draft', checklistItems: tasks }),
  box('empty', 'Prüfliste', { shape: 'note', contentKind: 'checklist', planState: 'draft', checklistItems: [] }),
  box('broken', 'Prüfliste', { shape: 'note', contentKind: 'checklist', checklistItems: [], checklistError: true }),
  box('image', 'Übersicht der Beete', { shape: 'note', contentKind: 'image', planState: 'draft' }),
  box('task', 'Beete zählen', { reference: { kind: 'card', cardId: 'card-one' } }),
  box('next', 'Gießplan', { reference: { kind: 'card', cardId: 'card-two' } }),
  box('gone', 'Gießplan', { reference: { kind: 'card', cardId: 'card-gone' } }),
  box('file', 'Gießplan', { reference: { kind: 'file', path: 'src/beds.ts' } }),
  box('folder', 'Gemüse', { reference: { kind: 'folder', path: 'src/beds' }, planState: 'draft' }),
  box('idea', 'Säen', { shape: 'note', reference: { kind: 'idea', ideaId: 'idea-one' }, sourceIdeaId: 'idea-one' }),
  box('free', 'Säen', { sectionId: 'section' }),
];
const edges = [line('plain', 'task', 'next'), line('draft', 'note', 'free', { planState: 'draft' }), line('loose', 'free', 'file'),
  line('ordered', 'next', 'gone', { runDependency: { childCardId: 'card-two', prerequisiteCardId: 'card-one' } }), line('carded', 'file', 'folder', { cardId: 'card-one' })];
const board = { nodes, edges, sections: [{ id: 'section', projectId, title: 'Gemüse', x: 0, y: 0, width: 400, height: 300, createdAt: at, updatedAt: at }] };
const columns = [{ id: 'plan', name: 'Beete', autoStart: false }, { id: 'run', name: 'Run', autoStart: true }];
const cards = [{ id: 'card-one', title: 'Beete zählen', columnId: 'plan', archivedAt: null }, { id: 'card-two', title: 'Gießplan', columnId: 'lost', archivedAt: at }];
const snapshot = { project: { id: projectId, name: 'Garden' }, agents: [planner], cards, columns, queue: { state: 'off' } } as unknown as ProjectSnapshot;
const running = { ...snapshot, queue: { state: 'running' } } as ProjectSnapshot;
const ideas = [{ id: 'idea-one', projectId, title: 'Säen', updatedAt: at, synthesisSources: [{ id: 'a', title: 'Säen', reviewedUpdatedAt: at }, { id: 'b', title: 'Säen', reviewedUpdatedAt: at }, { id: 'c', title: 'Säen', reviewedUpdatedAt: at }] },
  { id: 'a', projectId, title: 'Säen', updatedAt: at }, { id: 'b', projectId, title: 'Säen', updatedAt: later }];
const site = { path: 'src/App.tsx', targetPath: 'src/beds.ts', specifier: './beds', line: 6, sourceFingerprint: 'f' };
const impact = { nodeId: 'file', referencePath: 'src/beds.ts', referenceKind: 'file', scannedFiles: 12, importers: [site], transitiveImporters: [{ path: 'src/main.tsx', depth: 2, chain: [site, site] }], partial: true,
  notes: ['Ordner nicht lesbar: src/private', 'Leselimit von 8 MiB erreicht.', 'Mehr als 50 indirekte Importpfade gefunden; Liste gekürzt.',
    'Heuristik: nur einzeilige, literale relative TS/JS-Imports, Exports und require; keine Aliase, dynamischen Imports oder Laufzeitaufrufe. Höchstens 3 Importschritte; keine vollständige Abhängigkeitsanalyse.'] };
const promotion = { projectId, nodeId: 'free', nodeUpdatedAt: at, mode: 'create', title: 'Säen', description: '', cardId: null, sourceIdeaId: 'idea-one', columnId: 'plan', columnName: 'Beete', previewToken: 'seen',
  synthesisSources: ['open', 'open', 'processed', 'merged', 'missing'].map((currentDisposition, index) =>
    ({ id: `s${index}`, title: 'Säen', reviewedUpdatedAt: at, currentUpdatedAt: index === 1 ? later : at, currentDisposition })) };
const dependency = { projectId, edgeId: 'plain', edgeUpdatedAt: at, direction: 'source-before-target', sourceCardId: 'card-one', sourceTitle: 'Beete zählen', targetCardId: 'card-two', targetTitle: 'Gießplan',
  childCardId: 'card-two', prerequisiteCardId: 'card-one', previewToken: 'seen' };
const paths = ['src', 'src/beds', 'src/beds/Bed.tsx'].map((path, index) => ({ id: path, path, title: path, x: 0, y: 0, kind: (['folder', 'package', 'component-candidate'] as const)[index], evidence: { kind: 'tracked-path', path } }));
const structure = { fingerprint: 'f', source: 'git-index', trackedFileCount: 9, mappedFileCount: 3, truncated: true, warnings: [], nodes: paths, edges: [] };
const reply = { answer: 'Gießplan', citedNodeIds: ['note', 'free'], citedProjectSourceIds: ['p'], sources: [{ ...nodes[0], cardStatus: null, ideaSource: null }, { ...nodes[11], updatedAt: later, cardStatus: null, ideaSource: null }],
  projectSources: [{ id: 'p', title: 'Beete zählen', kind: 'card', snippet: 'Säen', updatedAt: at }], indexedAt: at, connections: [], suggestedTitle: 'Gießplan', suggestedDescription: 'Wasser über Nacht', suggestedNodeId: 'note' };
const refuse = (reason: string) => async () => { throw new Error(`Error invoking remote method 'studio': Error: ${reason}`); };
const studio = { whiteboard: async () => board, whiteboardFreeLines: async () => [{ id: 'line', projectId, x1: 0, y1: 0, x2: 90, y2: 0, lineStyle: 'solid', endMarker: 'none', label: '', createdAt: at, updatedAt: at }],
  ideas: async () => ideas, whiteboardImage: refuse('Image data is missing from this block.'), whiteboardImpact: async () => impact, previewRepoMap: async () => structure,
  previewWhiteboardTaskPromotion: async () => promotion, previewWhiteboardEdgeDependency: async () => dependency, discussWhiteboardSelection: async () => reply, workflowAgentSettings };

const open = (language: LanguagePreference, more: object = {}, shown = snapshot) => show(language, { ...studio, ...more },
  <WhiteboardView snapshot={shown} mutate={async action => action()} onOpenCard={() => undefined} onOpenIdea={() => undefined} />);
async function pressText(host: HTMLElement, label: string) {
  const button = [...host.querySelectorAll('button')].find(item => item.textContent?.trim().startsWith(label));
  if (!button) throw new Error(`Nothing to press: ${label}`);
  if (button.disabled) throw new Error(`Not ready to press: ${label}`);
  await act(async () => button.click());
  await openAll(host);
}

const selectLine = (host: HTMLElement) => act(async () => { host.querySelector('.wb-free-line-hit')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });

beforeEach(() => { vi.stubGlobal('confirm', () => true); for (const name of ['ResizeObserver', 'IntersectionObserver']) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} }); });
afterEach(async () => { await clearShown(); vi.restoreAllMocks(); });

it.each(languages)('says everything about a selected box in %s', async language => {
  const host = await open(language);
  expect(rest(host, language)).toEqual([]);
  for (const { id } of nodes) {
    await press(host, `[data-node="${id}"]`);
    expect(host.querySelector('.wb-inspector h3')).not.toBeNull();
    expect(rest(host, language)).toEqual([]);
  }
});

it.each(languages)('says everything about lines, sections and connections in %s', async language => {
  const host = await open(language);
  for (const { id } of edges) {
    await press(host, `[data-edge="${id}"]`);
    expect(rest(host, language)).toEqual([]);
  }
  await press(host, '[data-edge="plain"]');
  await pressText(host, say(language, 'Startabhängigkeit prüfen'));
  expect(host.textContent).toContain(say(language, 'Startabhängigkeit bestätigen'));
  expect(rest(host, language)).toEqual([]);
  await press(host, '[data-edge="loose"]');
  await pressText(host, say(language, 'Kartenentwurf aus Verbindung'));
  expect(rest(host, language)).toEqual([]);
  await press(host, '[data-node="whiteboard-section:section"]');
  expect(host.textContent).toContain(say(language, 'Bereich speichern'));
  expect(rest(host, language)).toEqual([]);
  await selectLine(host);
  expect(host.textContent).toContain(say(language, 'Genaue Lage'));
  expect(rest(host, language)).toEqual([]);
});

it.each(languages)('previews a new card and the imports of a file in %s', async language => {
  const host = await open(language, {}, running);
  await press(host, '[data-node="free"]');
  await pressText(host, say(language, 'Als Aufgabe ins Board'));
  await pressText(host, say(language, 'Übernahmevorschau prüfen'));
  expect(host.textContent).toContain(say(language, 'seit dem Syntheseentwurf geändert · bleibt offen'));
  expect(rest(host, language)).toEqual([]);
  await press(host, '[data-node="file"]');
  await pressText(host, say(language, 'Direkte Imports prüfen'));
  expect(host.textContent).toContain('src/private');
  await pressText(host, say(language, 'Kartenentwurf'));
  expect(host.querySelector<HTMLInputElement>('.wb-impact-card-form input')!.value).toBe(say(language, 'Änderung an {0} prüfen', 'src/beds.ts'));
  expect(rest(host, language)).toEqual([]);
});

it.each(languages)('talks about a selection in %s', async language => {
  const host = await open(language);
  await press(host, '.wb-select-all');
  expect(host.querySelector<HTMLTextAreaElement>('.wb-chat-question textarea')!.value).toBe(say(language, 'Wie hängen diese Boxen zusammen, und was ist noch offen?'));
  expect(rest(host, language)).toEqual([]);
  await press(host, '.wb-chat-submit');
  expect(host.textContent).toContain('Wasser über Nacht');
  expect(rest(host, language)).toEqual([]);
});

it.each(languages)('shows the structure from Git in %s', async language => {
  const host = await open(language);
  await press(host, '.wb-view-toggle');
  for (const path of paths) {
    await press(host, `[data-node="${path.id}"]`);
    expect(host.textContent).toContain(say(language, 'Der Scan ist begrenzt. Die vollständige Auswahl zeigt alle erfassten Pfade.'));
    expect(rest(host, language)).toEqual([]);
  }
});

it.each(languages)('starts on an empty canvas in %s', async language => {
  const host = await open(language, { whiteboard: async () => ({ nodes: [], edges: [], sections: [] }), whiteboardFreeLines: async () => [] });
  expect(host.textContent).toContain(say(language, 'Notiz beginnen'));
  expect(rest(host, language)).toEqual([]);
  await press(host, '.wb-tool-add');
  await press(host, '[data-wb-shape="decision"]');
  expect(rest(host, language)).toEqual([]);
});

it.each(languages)('draws, lists and connects in %s', async language => {
  let host = await open(language);
  await press(host, '[data-tool="line"]');
  expect(rest(host, language)).toEqual([]);
  await pressText(host, say(language, 'Linie in der Mitte anlegen'));
  expect(host.textContent).toContain(say(language, 'Die Linie ist noch nicht gespeichert.'));
  expect(rest(host, language)).toEqual([]);
  await clearShown();
  for (const name of ['checklist', 'note']) {
    host = await open(language);
    await press(host, `[data-tool="${name}"]`);
    expect(rest(host, language)).toEqual([]);
    await clearShown();
  }
  host = await open(language);
  await press(host, '[data-link]');
  expect(host.textContent).toContain(say(language, 'Linienart und Pfeilrichtung beschreiben die Skizze. Sie legen keine Aufgabenabhängigkeit fest.'));
  expect(rest(host, language)).toEqual([]);
});

it.each(['.wb-selection-bar .is-danger', '.wb-inspector .wb-danger'])('confirms a start requirement before removing its edge from %s', async selector => {
  const remove = vi.fn(async () => {});
  const asked = vi.fn(() => false);
  vi.stubGlobal('confirm', asked);
  const host = await open('de', { deleteWhiteboardEdge: remove });
  await press(host, '[data-edge="ordered"]');
  await press(host, selector);
  expect(asked).toHaveBeenCalledExactlyOnceWith(say('de', 'Verbindung und Startbedingung entfernen? „{0}“ muss dann nicht mehr auf „{1}“ warten und kann möglicherweise sofort starten.', 'Gießplan', 'Beete zählen'));
  expect(remove).not.toHaveBeenCalled();

  asked.mockReturnValue(true);
  await press(host, selector);
  expect(asked).toHaveBeenCalledTimes(2);
  expect(remove).toHaveBeenCalledExactlyOnceWith({ projectId, id: 'ordered', expectedUpdatedAt: at, confirmDependencyRemoval: true });
});

it('names the waiting card first and distinguishes identical titles in the removal question', async () => {
  const asked = vi.fn(() => false);
  vi.stubGlobal('confirm', asked);
  const host = await open('de', {}, { ...snapshot, cards: snapshot.cards.map(card => ({ ...card, title: 'Freitag' })) });
  await press(host, '[data-edge="ordered"]');
  expect(host.querySelector('.wb-inspector [role="status"]')?.textContent).toContain('Freitag (#card-two)');
  await press(host, '.wb-selection-bar .is-danger');
  expect(asked).toHaveBeenCalledWith(expect.stringMatching(/Freitag \(#card-two\).*Freitag \(#card-one\)/));
});

it('keeps the written card draft on cancel and on failure before removing a connection', async () => {
  const remove = vi.fn(async () => {}).mockRejectedValueOnce(new Error('Connection changed'));
  const asked = vi.fn(() => false);
  vi.stubGlobal('confirm', asked);
  const host = await open('de', { deleteWhiteboardEdge: remove });
  await press(host, '[data-edge="loose"]');
  await pressText(host, say('de', 'Kartenentwurf aus Verbindung'));
  const draft = () => host.querySelector<HTMLTextAreaElement>('.wb-card-form textarea');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(draft(), 'Gießplan für Freitag');
    draft()!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press(host, '.wb-selection-bar .is-danger');
  expect(asked).toHaveBeenCalledExactlyOnceWith(say('de', 'Ungespeicherte Whiteboard-Änderungen verwerfen?'));
  expect(remove).not.toHaveBeenCalled();
  expect(draft()?.value).toBe('Gießplan für Freitag');
  asked.mockReturnValue(true);
  await press(host, '.wb-inspector .wb-danger');
  expect(remove).toHaveBeenCalledTimes(1);
  expect(draft()?.value).toBe('Gießplan für Freitag');
  await press(host, '.wb-selection-bar .is-danger');
  expect(remove).toHaveBeenCalledTimes(2);
  expect(draft()).toBeNull();
});

it('preserves the edited label if the second confirmation is declined and refreshes the project after removal', async () => {
  const remove = vi.fn(async () => {});
  const asked = vi.fn(() => true).mockReturnValueOnce(true).mockReturnValueOnce(false);
  vi.stubGlobal('confirm', asked);
  const refresh = vi.fn();
  const host = await show('de', { ...studio, deleteWhiteboardEdge: remove },
    <WhiteboardView snapshot={snapshot} mutate={async action => {
      const result = await action();
      refresh();
      return result;
    }} onOpenCard={() => undefined} />);
  await press(host, '[data-edge="ordered"]');
  const label = () => host.querySelector<HTMLInputElement>('.wb-inspector input[data-wb-field="title"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(label(), 'Erst gießen');
    label()!.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await press(host, '.wb-inspector .wb-danger');
  expect(asked).toHaveBeenNthCalledWith(1, say('de', 'Ungespeicherte Whiteboard-Änderungen verwerfen?'));
  expect(asked).toHaveBeenNthCalledWith(2, say('de', 'Verbindung und Startbedingung entfernen? „{0}“ muss dann nicht mehr auf „{1}“ warten und kann möglicherweise sofort starten.', 'Gießplan', 'Beete zählen'));
  expect(label()?.value).toBe('Erst gießen');
  expect(remove).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
  await press(host, '.wb-selection-bar .is-danger');
  expect(remove).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('removes a plain edge from the toolbar without asking to remove a start requirement', async () => {
  const remove = vi.fn(async () => {});
  const asked = vi.fn(() => false);
  vi.stubGlobal('confirm', asked);
  const host = await open('de', { deleteWhiteboardEdge: remove });
  await press(host, '[data-edge="plain"]');
  await press(host, '.wb-selection-bar .is-danger');
  expect(asked).not.toHaveBeenCalled();
  expect(remove).toHaveBeenCalledExactlyOnceWith({ projectId, id: 'plain', expectedUpdatedAt: at, confirmDependencyRemoval: false });
});

it.each(languages)('asks in %s before anything is dropped', async language => {
  const asked = vi.fn(() => false);
  vi.stubGlobal('confirm', asked);
  const host = await open(language);
  await press(host, '[data-node="free"]');
  await press(host, '.wb-selection-bar .is-danger');
  expect(asked).toHaveBeenLastCalledWith(say(language, 'Box „{0}“ und ihre Verbindungen entfernen?', 'Säen'));
  await press(host, '[data-node="whiteboard-section:section"]');
  await press(host, '.wb-selection-bar .is-danger');
  expect(asked).toHaveBeenLastCalledWith(say(language, 'Bereich „{0}“ entfernen? Die enthaltenen Elemente bleiben auf dem Whiteboard.', 'Gemüse'));
  await selectLine(host);
  await press(host, '.wb-selection-bar .is-danger');
  expect(asked).toHaveBeenLastCalledWith(say(language, 'Freie Linie entfernen?'));
  await press(host, '[data-edge="ordered"]');
  await pressText(host, say(language, 'Verbindung und Startbedingung entfernen'));
  expect(asked).toHaveBeenLastCalledWith(say(language, 'Verbindung und Startbedingung entfernen? „{0}“ muss dann nicht mehr auf „{1}“ warten und kann möglicherweise sofort starten.', 'Gießplan', 'Beete zählen'));
});

const reasons = ['Whiteboard item changed since review. Reload and try again.', 'Maximal 500 Whiteboard-Boxen pro Projekt.', 'Eine Box kann nicht mit sich selbst verbunden werden.'];
it.each(['de', ...languages] as const)('explains in %s why something did not work', async language => {
  for (const reason of reasons) {
    const wording = whiteboardPhrases.message(language, reason);
    expect(wording).toMatch(/\S/);
    if (language !== 'de' || reason.startsWith('Whiteboard item')) expect(wording === reason).toBe(language === 'en' && reason.startsWith('Whiteboard item'));
    const host = await open(language, { previewWhiteboardTaskPromotion: refuse(reason), previewRepoMap: refuse(reason), whiteboardImpact: refuse(reason), previewWhiteboardEdgeDependency: refuse(reason), discussWhiteboardSelection: refuse(reason) });
    await press(host, '[data-node="free"]');
    await pressText(host, say(language, 'Als Aufgabe ins Board'));
    await pressText(host, say(language, 'Übernahmevorschau prüfen'));
    expect(host.querySelector('.wb-promotion-error')!.textContent).toBe(wording);
    await press(host, '[data-node="file"]');
    await pressText(host, say(language, 'Direkte Imports prüfen'));
    expect(host.querySelector('.wb-impact-error')!.textContent).toBe(wording);
    await press(host, '[data-edge="plain"]');
    await pressText(host, say(language, 'Startabhängigkeit prüfen'));
    expect(host.querySelector('.wb-promotion-error')!.textContent).toBe(wording);
    await press(host, '.wb-view-toggle');
    expect(host.querySelector('.wb-source-warning')!.textContent).toBe(wording);
    await clearShown();
  }
});

it.each(['de', ...languages] as const)('names in %s why the shared whiteboard did not open', async language => {
  const hosted = { teamProjectLink: async () => ({ workspaceId: 'team' }), hostedTeamProject: async () => ({ workspaceId: 'team' }), teamBoard: async () => null };
  const cases = [[{ hostedTeamProject: async () => null }, 'Team-Verknüpfung kann nicht bestätigt werden. Bitte Workspace-Zugang erneuern.'],
    [{ teamWorkspace: async () => ({ projects: [] }) }, 'Projektzugang nicht verfügbar.'],
    [{ teamWorkspace: async () => ({ projects: [{ id: projectId }] }) }, 'Team-Mitglied konnte nicht bestätigt werden.']] as const;
  for (const [answer, reason] of cases) {
    const host = await show(language, { ...hosted, ...answer }, <ProjectWhiteboardView snapshot={snapshot} mutate={async action => action()} onOpenCard={() => undefined} />);
    expect(host.querySelector('[role="alert"] p')!.textContent).toBe(say(language, 'Gemeinsames Whiteboard nicht erreichbar: {0}', say(language, reason)));
    expect(host.querySelector('button')!.textContent).toBe(say(language, 'Erneut versuchen'));
    await clearShown();
  }
});

// @vitest-environment jsdom
import { act } from 'react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Edge, Node } from '@xyflow/react';

vi.mock('@xyflow/react', async importOriginal => {
  const React = await import('react');
  const { NodeChangeset, useNodesState } = await importOriginal<typeof import('@xyflow/react')>();
  type Shown = Node<{ label?: ReactNode; editor?: ReactNode }>;
  return {
    Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' }, MarkerType: { ArrowClosed: 'arrow' }, SelectionMode: { Partial: 'partial' },
    NodeChangeset, useNodesState, useNodesStore: () => '', useViewportStore: () => '', Handle: () => null, Background: () => null, Controls: () => null, NodeResizer: () => null,
    ViewportPortal: ({ children }: { children: ReactNode }) => children,
    ReactFlow: ({ children, nodes, edges, nodeTypes, onInit, onNodeClick, onEdgeClick, onSelectionChange }: { children: ReactNode; nodes: Shown[]; edges: Edge[];
      nodeTypes: Record<string, React.ComponentType<object>>; onInit: (api: unknown) => void; onNodeClick: (event: unknown, node: Shown) => void;
      onEdgeClick: (event: unknown, edge: Edge) => void; onSelectionChange: (selection: { nodes: { id: string }[] }) => void }) => {
      React.useEffect(() => { onInit({ fitView: async () => true, getNode: () => undefined, screenToFlowPosition: (point: object) => point }); }, []);
      return <div>{nodes.map(node => { const Look = nodeTypes[node.type ?? '']; return <div key={node.id} aria-label={node.ariaLabel}>
        <button type="button" data-node={node.id} onClick={event => onNodeClick(event, node)} />{Look && <Look {...node} />}</div>; })}
        {edges.map(edge => <button key={edge.id} type="button" data-edge={edge.id} onClick={event => onEdgeClick(event, edge)} />)}
        <button type="button" data-pair onClick={() => onSelectionChange({ nodes: [{ id: 'draft' }, { id: 'plan' }] })} />{children}</div>;
    },
  };
});

import { TeamSharedWhiteboard } from '../../src/renderer/components/TeamSharedWhiteboard';
import { TeamWhiteboardAiDiscussion } from '../../src/renderer/components/TeamWhiteboardAiDiscussion';
import { teamWhiteboardPhrases, type TeamWhiteboardPhrase } from '../../src/renderer/components/team-whiteboard-phrases-language';
import type { LanguagePreference } from '../../src/renderer/language';
import { workspaceText } from '../../src/renderer/workspace-language';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { TeamPlanRequest, TeamWhiteboardEdge, TeamWhiteboardNode, TeamWhiteboardOperation, TeamWhiteboardSnapshot } from '../../src/shared/team-whiteboard';
import { TEAM_WHITEBOARD_AI_MESSAGE_PREFIX } from '../../src/shared/team-whiteboard-ai';
import { clearShown, failuresInEnglish, leftInGerman, openAll, press, show } from './shown-language';
import { workflowAgentSettings } from './whiteboard-planner';

const languages = ['en', 'fr', 'zh-CN', 'ru'] as const;
const at = '2026-03-10T09:00:00.000Z', card = '12345678-1234-4234-8234-123456789abc', projectId = 'garden', workspaceId = 'team';
// Members wrote these words, not the interface.
const members = ['Beete zählen', 'Gießplan', 'Prüfliste', 'Säen', 'Gemüse', 'Wasser über Nacht', 'Zurückgestellt', 'Übersicht'];
const phrases = { book: { ...workspaceText, ...teamWhiteboardPhrases.book }, message: teamWhiteboardPhrases.message };
const rest = (host: HTMLElement, language: LanguagePreference) => [...leftInGerman(host, language, phrases, members), ...failuresInEnglish(host)];
const say = (language: LanguagePreference, wording: TeamWhiteboardPhrase, ...values: (string | number)[]) => teamWhiteboardPhrases.text(language, wording, ...values);
/** What the page should say about a report, which must not simply be the report again. */
function told(language: LanguagePreference, reason: string) {
  const shown = phrases.message(language, reason);
  if (language !== (/[äöüß]/.test(reason) ? 'de' : 'en')) expect(shown).not.toBe(reason);
  return shown;
}
const refuse = (reason: string) => async () => { throw new Error(`Error invoking remote method 'studio': Error: ${reason}`); };

const box = (id: string, title: string, more: Partial<TeamWhiteboardNode> = {}): TeamWhiteboardNode => ({ id, projectId, title, description: '', x: 0, y: 0, width: null, height: null,
  shape: 'card', reference: null, createdAt: at, updatedAt: at, revision: 1, planState: 'draft', ...more });
const line = (id: string, sourceId: string, targetId: string, more: Partial<TeamWhiteboardEdge> = {}): TeamWhiteboardEdge => ({ id, projectId, sourceId, targetId, label: '', lineStyle: 'solid', endMarker: 'arrow',
  createdAt: at, updatedAt: at, revision: 1, planState: 'draft', cardId: null, ...more });
const nodes = [box('draft', 'Beete zählen'), box('plan', 'Gießplan', { planState: 'accepted' }), box('linked', 'Säen', { planState: 'accepted', reference: { kind: 'card', cardId: card } }),
  box('list', 'Prüfliste', { shape: 'note', contentKind: 'checklist', checklistItems: [{ id: 'a', text: 'Säen', done: true }, { id: 'b', text: 'Säen', done: false }] }),
  box('inner', 'Säen', { sectionId: 'free' }), box('sub', 'Gemüse', { subBoard: true })];
const edges = [line('open', 'draft', 'plan'), line('approved', 'plan', 'linked', { planState: 'accepted' })];
const section = (id: string, title: string) => ({ id, projectId, title, x: 0, y: 0, width: 300, height: 300, layout: 'column' as const, createdAt: at, updatedAt: at });
const saved: TeamWhiteboardSnapshot = { projectId, revision: 4, nodes, edges, sections: [section('free', 'Gemüse')], columnsEnabled: true, levelsEnabled: true, changeSetsEnabled: true };
const board = { columns: [{ id: 'beds', name: 'Gemüse' }], cards: [{ id: card, title: 'Säen', columnId: 'beds', archivedAt: null }], truncated: true } as unknown as CollaborativeTeamBoard;
const preview = (input: { existingCardId?: string | null }) => ({ projectId, nodeId: 'draft', sourceRevision: 1, targetColumnId: 'beds', mode: input.existingCardId ? 'link' : 'create',
  cardId: input.existingCardId ?? null, cardTitle: 'Säen', columnName: 'Gemüse', archived: !!input.existingCardId, title: 'Beete zählen', description: '', previewToken: 'seen' });
const request = (more: Partial<TeamPlanRequest> = {}): TeamPlanRequest => ({ id: 'request', projectId, nodeId: 'draft', sourceRevision: 1, requestMutationId: 'one', targetColumnId: 'beds', existingCardId: null, title: 'Beete zählen',
  description: '', requesterId: 'me', requesterName: 'Alex', status: 'pending', createdAt: at, decidedById: null, decidedByName: null, decidedAt: null, reason: null, cardId: null, ...more });

let tell: (payload: object) => Promise<void>;
const studio = { teamWhiteboard: async () => saved, mutateTeamWhiteboard: async () => ({ projectId, revision: 5, repeated: false }), setTeamWhiteboardSelection: async () => undefined,
  pendingTeamWhiteboardMutations: async () => [] as object[], discardTeamWhiteboardMutation: async () => undefined, stopTeamWhiteboardWatch: async () => undefined,
  previewTeamWhiteboardPromotion: async (input: object) => preview(input), acceptTeamWhiteboardPromotion: async () => ({ projectId, nodeId: 'draft', cardId: card, revision: 5, repeated: false }),
  listTeamPlanRequests: async () => [] as TeamPlanRequest[], previewTeamPlanRequest: async (input: object) => preview(input),
  submitTeamPlanRequest: async (input: { mutationId: string }) => ({ request: request({ requestMutationId: input.mutationId }), repeated: false }), workflowAgentSettings };
async function open(language: LanguagePreference, more: object = {}, props: object = {}) {
  let watchId = '';
  let listener = (_payload: object) => {};
  const host = await show(language, { ...studio, startTeamWhiteboardWatch: async (input: { watchId: string }) => { watchId = input.watchId; },
    onTeamWhiteboardEvent: (callback: typeof listener) => { listener = callback; return () => undefined; }, ...more },
    <TeamSharedWhiteboard workspaceId={workspaceId} projectId={projectId} memberId="me" board={board} canEdit projectMembers={null} onOpenCard={() => undefined} {...props} />);
  tell = async payload => { await act(async () => listener({ watchId, ...payload })); await openAll(host); };
  await tell({ type: 'connected' });
  return host;
}
async function pressText(host: HTMLElement, label: string) {
  const button = [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === label);
  if (!button) throw new Error(`Nothing to press: ${label}`);
  if (button.disabled) throw new Error(`Not ready to press: ${label}`);
  await act(async () => button.click());
  await openAll(host);
}
async function fill(host: HTMLElement, selector: string, value: string) {
  const field = host.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(selector);
  if (!field) throw new Error(`Nothing to fill: ${selector}`);
  await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event(field.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); });
  await openAll(host);
}
const settled = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 850)); });
const inspector = (host: HTMLElement) => host.querySelector('.team-wb-inspector')!.textContent;

beforeEach(() => { vi.stubGlobal('confirm', () => true); for (const name of ['ResizeObserver', 'IntersectionObserver']) vi.stubGlobal(name, class { observe() {} unobserve() {} disconnect() {} }); });
afterEach(async () => { await clearShown(); vi.restoreAllMocks(); vi.useRealTimers(); });

it.each(languages)('says everything about the tools and what is selected in %s', async language => {
  const host = await open(language);
  expect(host.textContent).toContain(say(language, 'Entwürfe fließen erst nach separater Freigabe in Aufgaben und Agentenarbeit.'));
  expect(host.querySelector('.team-wb-inspector')).toBeNull();
  expect(rest(host, language)).toEqual([]);
  for (const { id } of [...nodes, { id: 'whiteboard-section:free' }]) {
    await press(host, `[data-node="${id}"]`);
    expect(host.querySelector('.team-wb-inspector h4')).not.toBeNull();
    expect(rest(host, language)).toEqual([]);
  }
  await pressText(host, say(language, 'Spalte löschen'));
  expect(host.textContent).toContain(say(language, 'Für alle löschen'));
  expect(rest(host, language)).toEqual([]);
  for (const { id } of edges) {
    await press(host, `[data-edge="${id}"]`);
    expect(rest(host, language)).toEqual([]);
  }
  expect(inspector(host)).toContain(say(language, 'Diese freigegebene Verbindung ist hier schreibgeschützt.'));
});

it.each(languages)('starts every kind of box in %s', async language => {
  const host = await open(language);
  const kinds: Record<string, TeamWhiteboardPhrase> = { card: 'Box', step: 'Schritt', decision: 'Entscheidung', document: 'Dokument', note: 'Notiz', text: 'Text' };
  for (const [shape, label] of Object.entries(kinds)) {
    await press(host, '.team-wb-tool-add');
    expect(rest(host, language)).toEqual([]);
    await press(host, `[data-shape="${shape}"]`);
    expect(inspector(host)).toContain(say(language, 'Neu: {0}', say(language, label)));
    expect(rest(host, language)).toEqual([]);
    await pressText(host, say(language, 'Verwerfen'));
  }
});

it.each(languages)('shows who else is there and what only some members may do in %s', async language => {
  const host = await open(language, {}, { canEdit: false });
  await tell({ event: { type: 'selection', members: [{ memberId: 'a', clientId: 'a', displayName: 'Alex', nodeIds: ['draft', 'plan'] }, { memberId: 'b', clientId: 'b', displayName: 'Sam', nodeIds: [] }] } });
  expect(host.querySelector('.team-wb-presence')!.textContent).toContain('Alex · ' + say(language, '{0} {0|Box|Boxen} ausgewählt', 2));
  expect(host.querySelector('.team-wb-presence button')!.getAttribute('aria-label')).toBe(`${say(language, 'Auswahl von {0} anzeigen', 'Alex')} · ${say(language, '{0} {0|Box|Boxen}', 2)}`);
  expect(host.querySelector('.team-wb-heading')!.textContent).toContain(say(language, 'Für dieses Projekt hast du Leserechte.'));
  expect(rest(host, language)).toEqual([]);
  await press(host, '[data-node="draft"]');
  expect(inspector(host)).toContain(say(language, 'Auch ausgewählt von {0}', 'Alex'));
  await press(host, '[data-node="whiteboard-section:free"]');
  expect(inspector(host)).toContain(say(language, 'Diese Spalte ist schreibgeschützt.'));
  expect(rest(host, language)).toEqual([]);
});

const operations: TeamWhiteboardOperation[] = [
  { kind: 'set-board-auto-fill', enabled: true, expectedVersion: 1 }, { kind: 'sync-board-cards', cardIds: [card] }, { kind: 'create-node', title: 'Säen', x: 0, y: 0, subBoard: true },
  { kind: 'create-node', title: 'Säen', description: 'Wasser über Nacht', x: 0, y: 0 }, { kind: 'update-node', id: 'draft', expectedRevision: 1, title: 'Säen' }, { kind: 'delete-node', id: 'draft', expectedRevision: 1 },
  { kind: 'delete-board', id: 'sub', expectedRevision: 1, contents: 2 }, { kind: 'take-back', id: 'step' }, { kind: 'create-column', title: 'Gemüse', x: 0, y: 0 },
  { kind: 'update-column', id: 'free', expectedUpdatedAt: at, title: 'Gemüse' }, { kind: 'delete-column', id: 'free', expectedUpdatedAt: at },
  { kind: 'place-node', id: 'draft', expectedRevision: 1, expectedBoardRevision: 4, sectionId: 'free', x: 0, y: 0 }, { kind: 'place-node', id: 'draft', expectedRevision: 1, expectedBoardRevision: 4, sectionId: null, x: 0, y: 0 },
  { kind: 'update-node', id: 'draft', expectedRevision: 1, x: 5 }, { kind: 'update-node', id: 'gone', expectedRevision: 1, x: 5 }, { kind: 'update-column', id: 'free', expectedUpdatedAt: at, x: 5 },
  { kind: 'create-edge', sourceId: 'draft', targetId: 'plan' }, { kind: 'update-edge', id: 'open', expectedRevision: 1, label: 'Säen' }, { kind: 'delete-edge', id: 'open', expectedRevision: 1 }, { kind: 'change-set', changes: [] },
] as TeamWhiteboardOperation[];

it.each(languages)('lists every change that still waits for the host in %s', async language => {
  const waiting = operations.flatMap((operation, index) => (['pending', 'uncertain', 'conflict'] as const).map(state => ({ workspaceId, projectId, mutationId: `${index}-${state}`, operation, state })));
  // Only the regular look at the list is played, the window opens in real time.
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
  const host = await open(language, { pendingTeamWhiteboardMutations: async () => waiting, discardTeamWhiteboardMutation: refuse('Whiteboard change is still being sent.') });
  await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
  await openAll(host);
  expect(host.querySelectorAll('.team-wb-outbox li')).toHaveLength(waiting.length);
  expect(rest(host, language)).toEqual([]);
  await pressText(host, say(language, 'Verwerfen…'));
  expect(rest(host, language)).toEqual([]);
  await pressText(host, say(language, 'Endgültig verwerfen'));
  expect(host.querySelector('[role="alert"]')!.textContent).toBe(say(language, 'Die Änderung konnte nicht verworfen werden: {0}', told(language, 'Whiteboard change is still being sent.')));
  expect(rest(host, language)).toEqual([]);
});

it.each([['de', 'Nicht gespeicherte Änderungen können nicht gelesen werden: Die gespeicherten Whiteboard-Änderungen konnten nicht entschlüsselt werden.'],
  ['en', 'Unsaved changes cannot be read: Saved team Whiteboard changes could not be decrypted.'],
  ['fr', 'Impossible de lire les modifications non enregistrées : Impossible de déchiffrer les modifications enregistrées du tableau blanc.'],
  ['zh-CN', '无法读取未保存的更改：无法解密已保存的白板更改。'],
  ['ru', 'Не удалось прочитать несохранённые изменения: Не удалось расшифровать сохранённые изменения холста.']] as const)('explains in %s why the waiting changes cannot be read', async (language, shown) => {
  const host = await open(language, { pendingTeamWhiteboardMutations: refuse('Saved team Whiteboard changes could not be decrypted.') });
  // French keeps its colons and question marks on the line with a narrow space.
  expect([...host.querySelectorAll('[role="alert"]')].map(item => item.textContent!.replace(/[\u00a0\u202f]/g, ' '))).toContain(shown);
});

it.each(languages)('keeps an unsaved text and says why it was refused in %s', async language => {
  const reason = 'Linked task content must be edited through the card.';
  const host = await open(language, { mutateTeamWhiteboard: refuse(reason) });
  await press(host, '[data-node="draft"]');
  await fill(host, '.team-wb-inspector form textarea', 'Wasser über Nacht');
  expect(rest(host, language)).toEqual([]);
  await settled();
  expect(host.querySelector('.team-wb-error')!.textContent).toBe(say(language,
    '{0} Dein Entwurf bleibt hier. Sende ihn noch einmal oder verwirf ihn.', told(language, reason)));
  expect(host.textContent).toContain(say(language, 'Entwurf verwerfen und Stand laden'));
  expect(rest(host, language)).toEqual([]);
  await press(host, '[data-node="plan"]');
  expect(host.textContent).toContain(say(language, 'Änderung nicht bestätigt. Erneut senden oder den Entwurf bewusst verwerfen.'));
  expect(rest(host, language)).toEqual([]);
});

it.each(languages)('keeps what was typed when someone else was faster in %s', async language => {
  let now = saved;
  const host = await open(language, { teamWhiteboard: async () => now });
  await press(host, '[data-edge="open"]');
  await fill(host, '.team-wb-inspector input', 'Wasser über Nacht');
  now = { ...saved, revision: 5, edges: [{ ...edges[0]!, revision: 2, label: 'Säen' }, edges[1]!] };
  await tell({ event: { type: 'revision', revision: 5 } });
  expect(inspector(host)).toContain(say(language, 'Verbindung nicht mehr aktuell'));
  expect(rest(host, language)).toEqual([]);
  await pressText(host, say(language, 'Entwurf verwerfen und Stand laden'));
  await press(host, '[data-node="draft"]');
  await fill(host, '.team-wb-inspector form textarea', 'Wasser über Nacht');
  now = { ...now, revision: 6, nodes: nodes.map(node => node.id === 'draft' ? { ...node, revision: 2, planState: 'accepted' as const } : node) };
  await tell({ event: { type: 'revision', revision: 6 } });
  expect(inspector(host)).toContain(say(language, 'Diese Box lässt sich gerade nicht bearbeiten.'));
  expect(rest(host, language)).toEqual([]);
});

it.each(languages)('approves a box as a card in %s', async language => {
  const accept = vi.fn(refuse('Whiteboard promotion ID was already used for another action.'));
  const host = await open(language, { acceptTeamWhiteboardPromotion: accept }, { canAcceptPlan: true });
  await press(host, '[data-node="draft"]');
  await fill(host, '.team-wb-promotion label:nth-of-type(2) select', 'beds');
  await press(host, '.team-wb-preview-button');
  expect(host.querySelector('.team-wb-promotion-preview')!.textContent).toContain(say(language, 'Neue Karte'));
  expect(rest(host, language)).toEqual([]);
  await press(host, '.team-wb-promotion-preview button');
  expect(host.querySelector('.team-wb-promotion-error')!.textContent).toBe(say(language, '{0} Bei unklarer Antwort kann dieselbe Freigabe erneut gesendet werden.',
    told(language, 'Whiteboard promotion ID was already used for another action.')));
  expect(host.textContent).toContain(say(language, 'Kartenfreigabe noch ungeklärt.'));
  expect(rest(host, language)).toEqual([]);
  accept.mockImplementation(async () => ({ projectId, nodeId: 'draft', cardId: card, revision: 5, repeated: false }) as never);
  await press(host, '.team-wb-promotion-preview button');
  expect(host.textContent).toContain(say(language, 'Karte erstellt (#{0}). Kein Agent wurde gestartet.', card.slice(0, 8)));
  expect(rest(host, language)).toEqual([]);
});

it.each(languages)('links a box to an existing card in %s', async language => {
  const host = await open(language, {}, { canAcceptPlan: true });
  await press(host, '[data-node="draft"]');
  await fill(host, '.team-wb-promotion label:nth-of-type(1) select', 'link');
  await fill(host, '.team-wb-promotion label:nth-of-type(2) select', card);
  await press(host, '.team-wb-preview-button');
  expect(host.querySelector('.team-wb-promotion-preview')!.textContent).toContain(say(language, 'Bestehende Karte'));
  expect(rest(host, language)).toEqual([]);
  await press(host, '.team-wb-promotion-preview button');
  expect(host.textContent).toContain(say(language, 'Bestehende Karte verknüpft (#{0}). Kein Agent wurde gestartet.', card.slice(0, 8)));
  expect(rest(host, language)).toEqual([]);
});

it.each(languages)('asks an admin for approval in %s', async language => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const submit = vi.fn<(input: { mutationId: string }) => Promise<unknown>>(refuse('A plan request for this box is already pending.'));
  const list = vi.fn(async () => [] as TeamPlanRequest[]);
  const host = await open(language, { submitTeamPlanRequest: submit, listTeamPlanRequests: list }, { canProposePlan: true });
  await press(host, '[data-node="draft"]');
  await fill(host, '.team-wb-promotion label:nth-of-type(2) select', 'beds');
  await press(host, '.team-wb-preview-button');
  expect(host.querySelector('.team-wb-promotion-preview')!.textContent).toContain(say(language, 'Box-Revision {0}', 1));
  expect(rest(host, language)).toEqual([]);
  await press(host, '.team-wb-promotion-preview button');
  expect(host.querySelector('.team-wb-promotion-error')!.textContent).toBe(say(language, '{0} Bei unklarer Antwort denselben Antrag erneut senden.',
    told(language, 'A plan request for this box is already pending.')));
  expect(host.textContent).toContain(say(language, 'Antrag noch ungeklärt.'));
  expect(rest(host, language)).toEqual([]);
  submit.mockImplementation(async input => { const sent = request({ requestMutationId: input.mutationId }); list.mockImplementation(async () => [sent]); return { request: sent, repeated: false }; });
  await press(host, '.team-wb-promotion-preview button');
  expect(host.textContent).toContain(say(language, 'Antrag eingereicht. Die Prüfung steht aus – noch keine Karte und kein Agentenstart.'));
  expect(host.textContent).toContain(say(language, '{0} hat diese Box als neue Karte in „{1}“ vorgeschlagen. Ein Admin muss den aktuellen Stand prüfen.', 'Alex', 'Gemüse'));
  expect(rest(host, language)).toEqual([]);
  for (const decided of [request({ status: 'rejected', reason: 'Zurückgestellt' }), request({ status: 'approved', cardId: card })]) {
    list.mockImplementation(async () => [{ ...decided, requestMutationId: submit.mock.lastCall![0].mutationId }]);
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(host.querySelector('.team-wb-request-feedback')!.textContent).toContain(say(language, decided.cardId ? 'Dein Antrag wurde freigegeben.' : 'Dein Antrag wurde abgelehnt.'));
    if (decided.reason) expect(host.querySelector('.team-wb-request-feedback bdi')!.textContent).toBe('Zurückgestellt');
    expect(rest(host, language)).toEqual([]);
  }
});

const source = { id: 'draft', title: 'Beete zählen', description: '', revision: 1, planState: 'draft' as const };
const reply = { workspaceId, projectId, memberId: 'me', sourceFingerprint: 'f', sources: [source, { ...source, id: 'plan', title: 'Gießplan', planState: 'accepted' as const }], connections: [], answer: 'Säen', citedNodeIds: ['draft', 'plan'], model: 'garden-model' };
const sketch = { projectId, revision: 4, nodes: nodes.slice(0, 2), edges: [] } as TeamWhiteboardSnapshot;
const local = { localOllamaModels: async () => ['garden-model'], discussTeamWhiteboardSelection: async (input: { model?: string }) => ({ ...reply, model: input.model }) };
const talk = (language: LanguagePreference, more: object = {}, props: object = {}) => show(language, { ...studio, ...local, ...more },
  <TeamWhiteboardAiDiscussion workspaceId={workspaceId} projectId={projectId} memberId="me" snapshot={sketch} nodeIds={['draft', 'plan']} canShare unavailable={false} {...props} />);
const question = '[data-team-wb-ai="question"]';

it.each(languages)('asks a local model about the selection in %s', async language => {
  const host = await talk(language, { shareTeamWhiteboardAiDraft: refuse('Team identity, rights, or selected plan sources changed. Ask again before sharing.') });
  await fill(host, '[data-team-wb-ai="provider"]', 'ollama');
  expect(host.textContent).toContain(say(language, '{0} installierte Modelle zur Auswahl', 1));
  expect(rest(host, language)).toEqual([]);
  await fill(host, question, 'Säen');
  await pressText(host, say(language, 'Antwort aus Quellen'));
  expect(host.querySelector('.team-wb-ai-answer')!.textContent).toContain(`Gießplan · ${say(language, 'Revision {0}', 1)} · ${say(language, 'freigegeben')}`);
  expect(host.querySelector('.team-wb-ai-share textarea')!.textContent).toBe([say(language, 'Zu {0}:', 'Beete zählen / Gießplan'), 'Säen',
    `${say(language, 'Quellen:')} Beete zählen (${say(language, 'Revision {0}', 1)}), Gießplan (${say(language, 'Revision {0}', 1)})`].join('\n'));
  // The host checks this heading, so it stays as it is.
  const heading = TEAM_WHITEBOARD_AI_MESSAGE_PREFIX.trim();
  expect(host.textContent).toContain(say(language, 'Fester Vorspann: {0}', heading));
  expect(rest(host, language)).toEqual([]);
  await pressText(host, say(language, 'Als meinen Entwurf teilen'));
  expect(host.querySelector('.team-wb-ai-error')!.textContent).toBe(say(language, '{0} Prüfe das Teamgespräch und die lokale Warteliste. Ein erneuter Klick verwendet dieselbe Nachrichten-ID.',
    told(language, 'Team identity, rights, or selected plan sources changed. Ask again before sharing.')));
  expect(rest(host, language)).toEqual([]);
  await fill(host, question, 'Säen');
  await pressText(host, say(language, 'Rückfrage aus Quellen'));
  expect(host.querySelector('.team-wb-ai-history')!.textContent).toContain(say(language, 'Du'));
  expect(rest(host, language)).toEqual([]);
});

it.each(languages)('names in %s what leaves the device before Codex is asked', async language => {
  const host = await talk(language, { discussTeamWhiteboardSelection: refuse('Teamkonto oder Whiteboard geändert. Prüfe die Auswahl erneut.') });
  await fill(host, '[data-team-wb-ai="provider"]', 'codex');
  await fill(host, question, 'Säen');
  await press(host, '[data-team-wb-ai="review"]');
  expect(host.querySelector('[role="group"]')!.textContent).toContain(say(language,
    'Mit diesem Klick sendest du deine Frage, Titel, Beschreibungen und Planstatus von {0} {0|Box|Boxen} und bis zu 24 Verbindungen an {1}.', 2, 'OpenAI'));
  expect(rest(host, language)).toEqual([]);
  await press(host, '[data-team-wb-ai="confirm"]');
  expect(host.querySelector('.team-wb-ai-error')!.textContent).toBe(told(language, 'Teamkonto oder Whiteboard geändert. Prüfe die Auswahl erneut.'));
  expect(rest(host, language)).toEqual([]);
});

it.each([...languages.flatMap(language => ([
  ['Local Ollama is unavailable or the question timed out. Start Ollama and try again.', 'Ollama ist auf diesem Gerät nicht erreichbar oder die Antwort dauerte zu lange. Prüfe Ollama und versuche es erneut.'],
  ['Local Ollama rejected the question (HTTP 404). Check the installed model.', 'Dieses Modell ist in Ollama nicht installiert. Wähle ein installiertes Modell.'],
] as const).map(([reason, wording]) => [language, reason, wording] as const))])('explains in %s: %s', async (language, reason, wording) => {
  const host = await talk(language, { localOllamaModels: refuse('Local Ollama is unavailable. Start Ollama to list installed models.'), discussTeamWhiteboardSelection: refuse(reason) });
  await fill(host, '[data-team-wb-ai="provider"]', 'ollama');
  await fill(host, '.team-wb-ai-discussion input', 'garden-model');
  await fill(host, question, 'Säen');
  await pressText(host, say(language, 'Antwort aus Quellen'));
  expect(host.querySelector('.team-wb-ai-error')!.textContent).toBe(say(language, wording));
  expect(rest(host, language)).toEqual([]);
});

// @vitest-environment jsdom
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { TeamWhiteboardOperation, TeamWhiteboardSnapshot, TeamWhiteboardWindowEvent } from '../../src/shared/team-whiteboard';

type Flow = { nodes: Node[]; edges: Edge[]; onNodeClick(event: object, node: Node): void; onEdgeClick(event: object, edge: Edge): void };
const flow = vi.hoisted(() => ({ props: null as unknown, fit: null as unknown as ReturnType<typeof vi.fn> }));
vi.mock('@xyflow/react', async importOriginal => {
  const React = await import('react');
  const { NodeChangeset, useNodesState } = await importOriginal<typeof import('@xyflow/react')>();
  flow.fit = vi.fn(async () => true);
  return {
    NodeChangeset, useNodesState, Handle: () => null, Background: () => null, Controls: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    Position: { Top: 'top', Bottom: 'bottom', Left: 'left', Right: 'right' }, MarkerType: { ArrowClosed: 'arrow' }, SelectionMode: { Partial: 'partial' },
    useNodesStore: () => '', useViewportStore: () => '',
    ReactFlow: (props: Flow & { children: React.ReactNode; onInit: (api: unknown) => void }) => {
      flow.props = props;
      React.useEffect(() => { props.onInit({ fitView: flow.fit, screenToFlowPosition: (point: unknown) => point, flowToScreenPosition: (point: unknown) => point,
        setCenter: async () => true, getZoom: () => 1, getNode: (id: string) => (flow.props as Flow).nodes.find(item => item.id === id) }); }, []);
      return <div className="react-flow">{props.children}</div>;
    },
  };
});

import { UiLanguageContext, type LanguagePreference } from '../../src/renderer/ui-language';
import { TeamSharedWhiteboard } from '../../src/renderer/components/TeamSharedWhiteboard';
import { SketchHandoff } from '../../src/renderer/sketch-handoff';
import type { SketchRequest } from '../../src/renderer/chat-sketch-layout';
import { StudioStore } from '../../src/main/store';
import { teamBoardSnapshot } from '../../src/main/team-board';
import { applyTeamWhiteboardMutation, readTeamWhiteboard } from '../../src/main/team-whiteboard';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import { createWhiteboardSection } from '../../src/main/whiteboard';
import { recipientChanged } from '../../src/shared/project-chat';
import { whiteboardManagerChanged, type WhiteboardManagerState } from '../../src/shared/team-whiteboard-ai';
import type { CardPlacesReply, TeamCardPlacesInput } from '../../src/shared/whiteboard-card-places';

// The canvas and the agent are simulated. Everything that is saved goes through the real rules of the team host.
let folder: string, store: StudioStore, projectId: string, me: string, other: string, host: HTMLDivElement, root: Root;
let waiting: Array<{ mutationId: string; operation: TeamWhiteboardOperation; state: string }>, sent: TeamWhiteboardOperation[];
let loses: boolean, older: boolean, minute: number;
let emit: (payload: object) => Promise<void>;
let suggest: (input: TeamCardPlacesInput) => CardPlacesReply | Promise<CardPlacesReply>;
const suggestTeamCardPlaces = vi.fn(async (input: TeamCardPlacesInput) => suggest(input));
const whiteboardManager = vi.fn<(scope: object) => Promise<WhiteboardManagerState>>();
const workflowAgentSettings = vi.fn<(use: string) => Promise<object>>();
const teamManager: WhiteboardManagerState = { manager: { name: 'Projektleitung', kind: 'codex', model: 'team-model', effort: null, key: 'manager-key' } };
const planner = { recipient: { key: 'planner-key', name: 'Planer', kind: 'claude', model: 'plan-model', effort: null } };

const board = (): TeamWhiteboardSnapshot => readTeamWhiteboard(store, { projectId, credential: me, levels: true });
const send = (operation: TeamWhiteboardOperation, credential = other, mutationId: string = randomUUID()) =>
  applyTeamWhiteboardMutation(store, { credential, projectId, operation, mutationId });
const columns = () => store.snapshot(projectId).columns;
const card = (title: string, columnId = columns()[0]!.id) => {
  const { id } = store.createCard({ projectId, title, columnId });
  store.db.prepare('UPDATE cards SET created_at = ? WHERE id = ?').run(new Date(Date.UTC(2026, 11, 1, 8, minute++)).toISOString(), id);
  return id;
};
const cardId = (title: string) => store.snapshot(projectId).cards.find(item => item.title === title)!.id;
const place = (id: string): TeamWhiteboardOperation => ({ kind: 'change-set', changes: [{ kind: 'create-node', id: randomUUID(), title: 'x', cardId: id, x: 0, y: 0 }] });
const linked = () => board().nodes.filter(node => node.reference?.kind === 'card');
const drawn = () => (flow.props as Flow).nodes;
const find = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector);
const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('button')]
  .find(item => item.getAttribute('aria-label') === name || item.textContent?.trim() === name) ?? null;
const click = async (target: HTMLElement | null) => { if (!target) throw new Error('missing control'); await act(async () => target.click()); };
const listed = () => [...host.querySelectorAll('.wb-inbox-list > li strong')].map(item => item.textContent);
const choose = async (id: string) => { await act(async () => { drawn(); (flow.props as Flow).onNodeClick({}, drawn().find(item => item.id === id)!); }); };
/** Another member's edit, or the regular look at the host. */
const arrive = () => emit({ event: { type: 'revision', revision: board().revision } });
const type = async (field: HTMLInputElement | HTMLTextAreaElement, value: string) => { await act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}); };
const closeSketch = vi.fn();
async function open(extra: object = {}, language: LanguagePreference = 'de', sketch: SketchRequest | null = null) {
  await act(async () => root.render(<UiLanguageContext.Provider value={language}><SketchHandoff.Provider value={{ sketch, show: vi.fn(), close: closeSketch }}>
    <TeamSharedWhiteboard workspaceId="w" projectId={projectId} memberId="me" board={teamBoardSnapshot(store, projectId, undefined, 1_000) as unknown as CollaborativeTeamBoard}
      canEdit projectMembers={null} onOpenCard={vi.fn()} {...extra} /></SketchHandoff.Provider></UiLanguageContext.Provider>));
  await emit({ type: 'connected' });
}
const form = () => click(button('Plätze vorschlagen lassen'));
const group = (cardIds: string[], title: string, reason = 'Gehört zusammen.') => ({ place: { kind: 'new' as const, title }, reason, cardIds });
const asked = (groups: CardPlacesReply['groups'], more: Partial<CardPlacesReply> = {}): CardPlacesReply => ({ groups, asked: groups.flatMap(item => item.cardIds).length, withheld: 0, ...more });

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'branchloom-team-places-'));
  store = new StudioStore(join(folder, 'test.sqlite'));
  projectId = store.createProject({ name: 'Beispielprojekt', path: folder }).id;
  const { credential: owner, workspaceId } = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
  [me, other] = ['Ada', 'Ben'].map(name => acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner, workspaceId, 'editor', projectId).secret, name).credential) as [string, string];
  waiting = []; sent = []; loses = false; older = false; minute = 0;
  localStorage.clear(); flow.fit.mockClear(); suggestTeamCardPlaces.mockClear(); closeSketch.mockClear();
  whiteboardManager.mockReset().mockResolvedValue(teamManager);
  workflowAgentSettings.mockReset().mockResolvedValue(planner);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1_200);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 1_000, 600));
  let listener: (event: TeamWhiteboardWindowEvent) => void = () => undefined, watchId = '';
  emit = async payload => { await act(async () => listener({ watchId, ...payload } as TeamWhiteboardWindowEvent)); };
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    suggestTeamCardPlaces, whiteboardManager, workflowAgentSettings,
    teamWhiteboard: async () => { const { columnSetsEnabled, ...rest } = board(); return older ? rest : { ...rest, columnSetsEnabled }; },
    teamBoard: async () => teamBoardSnapshot(store, projectId, undefined, 1_000),
    mutateTeamWhiteboard: async ({ mutationId, operation }: { mutationId: string; operation: TeamWhiteboardOperation }) => {
      sent.push(operation);
      const entry = { mutationId, operation, state: 'uncertain' };
      waiting = [...waiting.filter(item => item.mutationId !== mutationId), entry];
      if (loses) throw new Error('Coordinator is unavailable.');
      try {
        const result = send(operation, me, mutationId);
        waiting = waiting.filter(item => item.mutationId !== mutationId);
        return result;
      } catch (reason) { if (String(reason).includes('changed')) entry.state = 'conflict'; throw reason; }
    },
    pendingTeamWhiteboardMutations: async () => [...waiting],
    discardTeamWhiteboardMutation: async ({ mutationId }: { mutationId: string }) => { waiting = waiting.filter(item => item.mutationId !== mutationId); },
    listTeamPlanRequests: async () => [], setTeamWhiteboardSelection: async () => undefined, stopTeamWhiteboardWatch: async () => undefined,
    startTeamWhiteboardWatch: async (input: { watchId: string }) => { watchId = input.watchId; },
    onTeamWhiteboardEvent: (callback: typeof listener) => { listener = callback; return () => undefined; } });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); store.close(); rmSync(folder, { recursive: true, force: true }); });

describe('places an agent suggests for cards beside the shared whiteboard', () => {
  it('asks the manager of the project, saves only what is confirmed, and takes it back in one step', async () => {
    for (const title of ['Rechnung', 'Anmeldung', 'Passwort vergessen', 'Unklar']) card(title);
    const pay = send({ kind: 'create-column', title: 'Bezahlen', x: 0, y: 0 }).section!, before = store.snapshot(projectId).cards;
    createWhiteboardSection(store, { projectId, title: 'Technik', x: 600, y: 0, width: 400, height: 400 });
    suggest = () => asked([{ place: { kind: 'section', id: pay.id }, reason: 'Rund ums Geld.', cardIds: [cardId('Rechnung')] },
      group([cardId('Anmeldung'), cardId('Passwort vergessen')], 'Konto', 'Alles zum Zugang.')], { asked: 4 });
    await open();
    expect(whiteboardManager).not.toHaveBeenCalled();
    await form();
    expect(whiteboardManager).toHaveBeenCalledWith({ workspaceId: 'w', projectId, memberId: 'me' });
    expect(workflowAgentSettings).not.toHaveBeenCalled();
    expect(find('.wb-places')!.textContent).toMatch(/Empfänger · Projektleitung.*team-model/);
    expect(find('.wb-places')!.textContent).toMatch(/Dieser Klick sendet Titel.* an OpenAI\. Beschreibungen gehen nicht mit\./);
    await type(find<HTMLTextAreaElement>('.wb-places textarea')!, ' Nach Themen ');
    expect(suggestTeamCardPlaces).not.toHaveBeenCalled();
    await click(button('Vorschlag holen · 4'));
    expect(suggestTeamCardPlaces).toHaveBeenCalledWith({ workspaceId: 'w', projectId, expectedMemberId: 'me', wish: 'Nach Themen', managerKey: 'manager-key',
      cardIds: ['Unklar', 'Passwort vergessen', 'Anmeldung', 'Rechnung'].map(cardId) });

    // Nobody else sees anything yet.
    expect(sent).toEqual([]);
    const list = [...host.querySelectorAll('.wb-proposal fieldset')].map(item => item.textContent);
    expect(list).toEqual([expect.stringMatching(/^Bezahlen.*Rund ums Geld\..*Rechnung/), expect.stringMatching(/^Konto.*2\/2.*Neue Spalte\. Alles zum Zugang\..*Anmeldung.*Passwort vergessen/)]);
    expect(find('.wb-proposal')!.textContent).toContain('Ohne klaren Platz, wartet weiter: 1');
    // The tray makes room for the choice.
    expect(find('.wb-inbox, [data-wb-inbox]')).toBeNull();
    const areas = drawn().filter(node => node.type === 'whiteboardSection'), boxes = drawn().filter(node => node.type === 'sharedBox');
    expect(areas.map(node => [(node.data as { section: { title: string } }).section.title, node.data.itemCount, node.draggable, node.className!.includes('wb-proposed-add')]))
      .toEqual([['Bezahlen', 1, false, false], ['Konto', 2, false, true]]);
    // A new column keeps clear of the area nobody can fill here.
    expect(areas[1]!.position.x).toBeGreaterThanOrEqual(1_000);
    const { name } = columns()[0]!;
    expect(boxes.map(node => [node.data.label, node.data.cardColumn])).toEqual(['Rechnung', 'Anmeldung', 'Passwort vergessen'].map(title => [title, name]));
    for (const box of boxes) expect(box.className).toMatch(/team-wb-node shape-card state-draft.*team-wb-column-member has-width has-height/);
    expect(boxes.map(node => node.className!.includes('wb-proposed-add'))).toEqual([true, false, false]);

    await click(find('.wb-proposal input[aria-label$="Passwort vergessen"]'));
    await click(button('Übernehmen · 2'));
    expect(sent).toHaveLength(1);
    const { sections } = board(), account = sections!.find(item => item.title === 'Konto')!;
    expect(account.layout).toBe('column');
    expect(linked().map(node => [node.title, node.sectionId, node.planState]).sort()).toEqual([['Anmeldung', account.id, 'draft'], ['Rechnung', pay.id, 'draft']]);
    expect(store.snapshot(projectId).cards).toEqual(before);
    expect(listed()).toEqual(['Unklar', 'Passwort vergessen']);
    expect(find('.wb-proposal')).toBeNull();
    expect(find('.team-wb-notice')!.textContent).toContain('Übernommen. Alle im Projekt sehen die Änderung.');
    // The question is done as well.
    expect(find('.wb-places')!.textContent).toBe('Plätze vorschlagen lassen');

    await click(button('Rückgängig'));
    expect(linked()).toEqual([]);
    expect(board().sections!.map(item => item.title).sort()).toEqual(['Bezahlen', 'Technik']);
    expect(listed()).toEqual(['Unklar', 'Passwort vergessen', 'Anmeldung', 'Rechnung']);
  });

  it('draws an existing column as high as it will be with the new cards', async () => {
    for (let i = 0; i < 6; i++) card('Karte ' + i);
    const column = send({ kind: 'create-column', title: 'Bezahlen', x: 0, y: 0 }).section!;
    suggest = ({ cardIds }) => asked([{ place: { kind: 'section', id: column.id }, reason: '', cardIds }]);
    await open(); await form();
    const height = () => drawn().find(node => node.id === 'whiteboard-section:' + column.id)!;
    const before = height().height!;
    await click(button('Vorschlag holen · 6'));
    expect(height().height).toBeGreaterThan(before);
    expect(height().measured!.height).toBe(height().height);
    expect(height()).toMatchObject({ draggable: false, data: { disabled: true } });
    const lowest = Math.max(...drawn().filter(node => node.type === 'sharedBox').map(node => node.position.y));
    expect(height().height).toBeGreaterThan(lowest);
    await click(button('Übernehmen · 6'));
    expect(height().height).toBe(board().sections![0]!.height);
  });

  it('asks the own workflow agent where the project has no manager here, and nobody without one', async () => {
    card('Anmeldung');
    suggest = () => asked([]);
    whiteboardManager.mockResolvedValue({ manager: null, missing: 'none' });
    workflowAgentSettings.mockResolvedValue({});
    await open(); await form();
    expect(find('.wb-places')!.textContent).toContain('Noch kein Agent für Gespräche gewählt.');
    expect(button('Vorschlag holen · 1')!.disabled).toBe(true);
    workflowAgentSettings.mockResolvedValue(planner);
    await click(button('Erneut prüfen'));
    expect(workflowAgentSettings).toHaveBeenLastCalledWith('private');
    expect(find('.wb-places')!.textContent).toMatch(/Empfänger · Planer · Claude Code.*plan-model/);
    await click(button('Vorschlag holen · 1'));
    const [input] = suggestTeamCardPlaces.mock.lastCall!;
    expect(input).toMatchObject({ recipientKey: 'planner-key' });
    expect(input).not.toHaveProperty('managerKey');
    expect(find('.wb-places')!.textContent).toContain('Kein passendes Thema gefunden. Die Karten warten weiter.');
  });

  it('shows who answers now when the recipient has changed, and sends nothing until the next click', async () => {
    card('Anmeldung');
    await open(); await form();
    for (const [code, next] of [[whiteboardManagerChanged, { manager: null, missing: 'none' }], [recipientChanged, teamManager]] as const) {
      suggest = () => { whiteboardManager.mockResolvedValue(next); throw new Error(code); };
      await click(button('Vorschlag holen · 1'));
      expect(find('.wb-places [role=alert]')!.textContent).toBe(code === recipientChanged ? 'Das Profil hat sich geändert. Es wurde nichts gesendet.' : whiteboardManagerChanged);
      expect(find('.wb-places')!.textContent).toContain(next.manager ? 'Projektleitung' : 'Planer');
    }
    expect(suggestTeamCardPlaces).toHaveBeenCalledTimes(2);
    suggest = () => { throw new Error('Der Vorschlag war nicht lesbar. Es wurde nichts verändert. Versuche es noch einmal.'); };
    await click(button('Vorschlag holen · 1'));
    expect(find('.wb-places [role=alert]')!.textContent).toBe('Der Vorschlag war nicht lesbar. Es wurde nichts verändert. Versuche es noch einmal.');
  });

  it('names the agent of the latest look, also when a look fails', async () => {
    card('Anmeldung');
    let slow!: (state: WhiteboardManagerState) => void;
    whiteboardManager.mockReturnValueOnce(new Promise(resolve => { slow = resolve; })).mockRejectedValueOnce(new Error('Coordinator is unavailable.'));
    await open(); await form();
    expect(button('Vorschlag holen · 1')!.disabled).toBe(true);
    expect(button('Erneut prüfen')).toBeNull();
    await form(); await form();
    expect(find('.wb-places')!.textContent).toMatch(/Empfänger · Planer/);
    await act(async () => { slow(teamManager); });
    expect(find('.wb-places')!.textContent).toMatch(/Empfänger · Planer/);
    whiteboardManager.mockResolvedValue({ manager: null, missing: 'none' }); workflowAgentSettings.mockRejectedValueOnce(new Error('closed'));
    await form(); await form();
    expect(find('.wb-places')!.textContent).toContain('Noch kein Agent für Gespräche gewählt.');
  });

  it('drops a question when another account of the device opens the same project', async () => {
    card('Anmeldung');
    let answer!: (reply: CardPlacesReply) => void;
    suggest = () => new Promise(resolve => { answer = resolve; });
    await open(); await form();
    await click(button('Vorschlag holen · 1'));
    await open({ memberId: 'someone-else' });
    expect(button('Karten werden sortiert…')).toBeNull();
    await act(async () => { answer(asked([group([cardId('Anmeldung')], 'Konto')])); });
    expect(find('.wb-proposal')).toBeNull();
    expect(button('Vorschlag ansehen')).toBeNull();
    expect(listed()).toEqual(['Anmeldung']);
  });

  it('keeps an answer until the person has finished writing, and then shows it without a selection', async () => {
    card('Anmeldung');
    const note = send({ kind: 'create-node', title: 'Notiz', x: 0, y: 0 }, me).node!;
    let answer!: (reply: CardPlacesReply) => void;
    suggest = () => new Promise(resolve => { answer = resolve; });
    await open(); await form();
    await click(button('Vorschlag holen · 1'));
    expect(button('Karten werden sortiert…')).not.toBeNull();
    await choose(note.id);
    await type(find<HTMLInputElement>('.team-wb-inspector input')!, 'Neue Notiz');
    await act(async () => { answer(asked([group([cardId('Anmeldung')], 'Konto')])); });
    expect(find('.wb-proposal')).toBeNull();
    expect(find('.wb-places')!.textContent).toContain('Der Vorschlag ist fertig.');
    expect(button('Vorschlag ansehen')!.disabled).toBe(true);
    await type(find<HTMLInputElement>('.team-wb-inspector input')!, 'Notiz');
    expect(find('.wb-proposal')).toBeNull();
    expect(button('Vorschlag ansehen')!.disabled).toBe(false);
    await click(button('Vorschlag ansehen'));
    expect(find('.wb-proposal')!.textContent).toContain('Konto');
    expect(drawn().filter(node => node.selected)).toEqual([]);
    // Turned down, it is gone, and the card waits as before.
    expect(find('.wb-inbox')).toBeNull();
    await click(button('Verwerfen'));
    expect(find('.wb-proposal')).toBeNull();
    expect(button('Vorschlag ansehen')).toBeNull();
    expect(find('.team-wb-inspector input')).toBeNull();
    expect(listed()).toEqual(['Anmeldung']);
    expect(sent).toEqual([]);
  });

  it('waits with an answer while a column or a line is open, or the connection is gone', async () => {
    card('Anmeldung');
    const [from, to] = [0, 400].map(x => send({ kind: 'create-node', title: 'Notiz', x, y: 0 }).node!) as [{ id: string }, { id: string }];
    const line = send({ kind: 'create-edge', sourceId: from.id, targetId: to.id }).edge!, column = send({ kind: 'create-column', title: 'Bezahlen', x: 0, y: 400 }).section!;
    await open(); await form();
    const waits = async (before: () => Promise<unknown>) => {
      let reply!: (answer: CardPlacesReply) => void;
      suggest = () => new Promise(resolve => { reply = resolve; });
      await click(button('Vorschlag holen · 1'));
      await before();
      await act(async () => { reply(asked([group([cardId('Anmeldung')], 'Konto')])); });
      expect(find('.wb-proposal')).toBeNull();
    };
    await waits(() => choose(`whiteboard-section:${column.id}`));
    await click(button('Vorschlag ansehen')); await click(button('Verwerfen'));
    await waits(() => act(async () => (flow.props as Flow).onEdgeClick({}, (flow.props as Flow).edges.find(item => item.id === line.id)!)));
    await click(button('Vorschlag ansehen')); await click(button('Verwerfen'));
    await waits(() => emit({ type: 'error', message: 'Coordinator is unavailable.' }));
    expect(button('Vorschlag ansehen')!.disabled).toBe(true);
    await emit({ type: 'connected' });
    await click(button('Vorschlag ansehen'));
    expect(find('.wb-proposal')!.textContent).toContain('Konto');
  });

  it('does not take away a selection by itself', async () => {
    card('Anmeldung');
    const note = send({ kind: 'create-node', title: 'Notiz', x: 0, y: 0 }).node!;
    suggest = () => asked([group([cardId('Anmeldung')], 'Konto')]);
    await open(); await form(); await choose(note.id);
    await click(button('Vorschlag holen · 1'));
    expect(find('.wb-proposal')).toBeNull();
    expect(find<HTMLInputElement>('.team-wb-inspector input')!.value).toBe('Notiz');
    await click(button('Vorschlag ansehen'));
    expect(find('.team-wb-inspector .wb-proposal')!.textContent).toContain('Konto');
    expect(find('.wb-selection-bar')).toBeNull();
    await click(button('Übernehmen · 1'));
    expect(linked()).toHaveLength(1);
  });

  it('takes out a card that a colleague has placed since, and saves the rest', async () => {
    card('Anmeldung'); card('Rechnung');
    suggest = () => asked([group([cardId('Anmeldung'), cardId('Rechnung')], 'Konto')]);
    await open(); await form();
    await click(button('Vorschlag holen · 2'));
    send(place(cardId('Rechnung')));
    // The host refuses the whole set before this window has heard of it.
    await click(button('Übernehmen · 2'));
    expect(linked()).toHaveLength(1);
    expect(waiting).toEqual([]);
    expect(find('.team-wb-error')!.textContent).toContain('Es wurde nichts übernommen');
    expect(find('.wb-proposal-outdated')!.closest('li')!.textContent).toContain('Rechnung');
    expect(button('Übernehmen · 2')!.disabled).toBe(true);
    await click(find('.wb-proposal input[aria-label$="Rechnung"]'));
    await click(button('Übernehmen · 1'));
    expect(linked().map(node => node.title).sort()).toEqual(['Anmeldung', 'Rechnung']);
    expect(listed()).toEqual([]);
  });

  it('keeps an unconfirmed set in the local list and sends it later as the same step', async () => {
    card('Anmeldung'); card('Rechnung');
    suggest = () => asked([group([cardId('Anmeldung')], 'Konto')]);
    await open(); await form();
    await click(button('Vorschlag holen · 2'));
    loses = true;
    await click(button('Übernehmen · 1'));
    expect(find('.team-wb-error')!.textContent).toContain('Host-Bestätigung offen');
    expect(find('.wb-proposal')).toBeNull();
    expect(listed()).toEqual(['Rechnung']);
    // The answer is used up, so the same cards are not offered a second time.
    expect(button('Vorschlag ansehen')).toBeNull();
    loses = false; older = true;
    await arrive();
    expect(button('Erneut senden')!.disabled).toBe(true);
    older = false;
    await arrive();
    await click(button('Erneut senden'));
    expect(sent[1]).toEqual(sent[0]);
    expect(linked()).toHaveLength(1);
    expect(find('.team-wb-outbox')).toBeNull();
  });

  it('puts new columns on the level that is open and points to a sub-board from above', async () => {
    card('Anmeldung'); card('Rechnung');
    const shop = send({ kind: 'create-node', title: 'Shop', x: 0, y: 0, subBoard: true }).node!;
    suggest = () => asked([{ place: { kind: 'board', id: shop.id }, reason: 'Teil vom Shop.', cardIds: [cardId('Rechnung')] }]);
    await open(); await form();
    await click(button('Vorschlag holen · 2'));
    expect(find('.wb-proposal legend')!.textContent).toContain('Shop');
    expect(drawn().map(node => node.id)).toEqual([shop.id]);
    await click(button('Übernehmen · 1'));
    expect(linked()).toMatchObject([{ title: 'Rechnung', boardId: shop.id }]);
    await choose(shop.id);
    await click(button('Öffnen'));
    suggest = () => asked([group([cardId('Anmeldung')], 'Konto')]);
    await form();
    await click(button('Vorschlag holen · 1'));
    await click(button('Übernehmen · 1'));
    expect(board().sections).toMatchObject([{ title: 'Konto', boardId: shop.id }]);
    await click(button('Rückgängig'));
    expect(board().sections).toEqual([]);
    expect(listed()).toEqual(['Anmeldung']);
  });

  it('makes way for a drawing from the conversation', async () => {
    card('Anmeldung');
    suggest = () => asked([group([cardId('Anmeldung')], 'Konto')]);
    await open(); await form();
    await click(button('Vorschlag holen · 1'));
    expect(find('.wb-proposal')!.textContent).toContain('Konto');
    const onSaved = vi.fn();
    await open({}, 'de', { projectId, title: 'Ablauf', body: '', onSaved,
      sketch: { boxes: [{ title: 'Formular', text: '', shape: 'step' }], lines: [] } } as unknown as SketchRequest);
    expect(find('.wb-proposal')!.textContent).toContain('Formular');
    expect(find('.wb-proposal')!.textContent).not.toContain('Konto');
    expect(button('Vorschlag ansehen')).toBeNull();
    await click(button('Übernehmen · 2'));
    expect(onSaved).toHaveBeenCalledOnce();
    expect(linked()).toEqual([]);
  });

  it('is only offered where the host can save new columns, and asks nobody while the connection is gone', async () => {
    card('Anmeldung'); older = true;
    await open();
    expect(listed()).toEqual(['Anmeldung']);
    expect(button('Plätze vorschlagen lassen')).toBeNull();
    older = false;
    await arrive(); await form();
    expect(button('Vorschlag holen · 1')!.disabled).toBe(false);
    await emit({ type: 'error', message: 'Coordinator is unavailable.' });
    expect(button('Vorschlag holen · 1')!.disabled).toBe(true);
  });

  it('speaks the language of the app', async () => {
    card('Anmeldung');
    await open({}, 'en');
    await click(button('Get places suggested'));
    expect(find('.wb-places')!.textContent).toMatch(/This click sends the title.* to OpenAI\. Descriptions are not sent\./);
  });
});

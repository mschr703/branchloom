// @vitest-environment jsdom
import type { ReactElement } from 'react';
import type { Edge, ReactFlowProps } from '@xyflow/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const seen = vi.hoisted(() => ({ edges: [] as Edge[] }));
vi.mock('@xyflow/react', async importOriginal => {
  const flow = await importOriginal<typeof import('@xyflow/react')>();
  return { ...flow, ReactFlow: (props: ReactFlowProps) => { seen.edges = props.edges ?? []; return <flow.ReactFlow {...props} />; } };
});

import { ProjectKnowledgeMap } from '../../src/renderer/components/ProjectKnowledgeMap';
import { TeamSharedWhiteboard } from '../../src/renderer/components/TeamSharedWhiteboard';
import { WhiteboardView } from '../../src/renderer/components/WhiteboardView';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { LanguagePreference } from '../../src/renderer/language';
import type { ProjectSnapshot } from '../../src/shared/types';
import { clearShown, pieces, show } from './shown-language';
import { workflowAgentSettings } from './whiteboard-planner';

const at = '2026-03-10T09:00:00.000Z', projectId = 'garden';
const wording = {
  de: ['Ansicht steuern', 'Vergrößern', 'Verkleinern', 'Alles einpassen', 'Verbindung von „Sow“ nach „Ohne Titel“'],
  en: ['View controls', 'Zoom in', 'Zoom out', 'Fit everything', 'Connection from “Sow” to “Untitled”'],
  fr: ['Commandes d’affichage', 'Agrandir', 'Réduire', 'Tout ajuster à l’écran', 'Connexion de « Sow » vers « Sans titre »'],
  'zh-CN': ['视图控件', '放大', '缩小', '全部适应屏幕', '从“Sow”到“无标题”的连接'],
  ru: ['Управление видом', 'Увеличить', 'Уменьшить', 'Показать всё целиком', 'Связь от «Sow» к «Без названия»'],
} as const satisfies Record<LanguagePreference, readonly string[]>;
const languages = Object.keys(wording) as LanguagePreference[];
/** What the drawing library says when nobody tells it otherwise. */
const library = /Zoom In|Zoom Out|Fit View|Control Panel|Press enter|Edge from/;

const box = (id: string, title: string) => ({ id, projectId, title, description: '', x: 0, y: 0, width: null, height: null, shape: 'card' as const, reference: null, createdAt: at, updatedAt: at, revision: 1, planState: 'draft' as const });
const line = { id: 'line', projectId, sourceId: 'one', targetId: 'two', label: '', lineStyle: 'solid' as const, endMarker: 'arrow' as const, createdAt: at, updatedAt: at, revision: 1, planState: 'draft' as const, cardId: null };
const nodes = [box('one', 'Sow'), box('two', ' ')];
const card = { id: 'task', projectId, columnId: 'beds', title: 'Sow', description: '', priority: 'none', labels: [], wireframeRequired: false, position: 0, createdAt: at, updatedAt: at, archivedAt: null };
const run = { id: 'run', projectId, cardId: 'task', agentId: 'agent', state: 'exited', output: 'Saved work', startedAt: at, endedAt: at, exitCode: 0 };
const snapshot = { project: { id: projectId, name: 'Garden' }, columns: [{ id: 'beds', name: 'Beds' }], cards: [card], agents: [{ id: 'agent', name: 'Robin' }], sessions: [run], workflows: [], notes: [], queue: { state: 'off' } } as unknown as ProjectSnapshot;
const team = { columns: [{ id: 'beds', name: 'Beds' }], cards: [], truncated: false } as unknown as CollaborativeTeamBoard;
const nothing = () => undefined;
const views: Record<string, [ReactElement, object]> = {
  whiteboard: [<WhiteboardView snapshot={snapshot} mutate={async action => action()} onOpenCard={nothing} />, { whiteboard: async () => ({ nodes, edges: [line], sections: [] }), whiteboardFreeLines: async () => [] }],
  'team whiteboard': [<TeamSharedWhiteboard workspaceId="team" projectId={projectId} memberId="me" board={team} canEdit projectMembers={null} onOpenCard={nothing} />,
    { teamWhiteboard: async () => ({ projectId, revision: 1, nodes, edges: [line], sections: [] }), pendingTeamWhiteboardMutations: async () => [], listTeamPlanRequests: async () => [] }],
  'knowledge map': [<ProjectKnowledgeMap snapshot={snapshot} onOpenCard={nothing} onOpenSession={nothing} onOpenNote={nothing} />, { cardContextReferences: async () => [] }],
};
const studio = (own: object) => new Proxy({ workflowAgentSettings, ...own } as Record<string, unknown>, { has: () => true,
  get: (target, name: string) => name in target ? target[name] : name.startsWith('on') ? () => nothing : async () => { throw new Error('not here'); } });

beforeEach(() => {
  seen.edges = [];
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('DOMMatrixReadOnly', class { m22 = 1; });
});
afterEach(clearShown);

it.each(Object.keys(views).flatMap(name => languages.map(language => [name, language] as const)))('names the controls of the %s in %s', async (name, language) => {
  const [view, own] = views[name]!;
  const host = await show(language, studio(own), view);
  const [panel, larger, smaller, fit, connection] = wording[language];
  const controls = host.querySelector('.react-flow__controls')!;
  expect(controls.getAttribute('aria-label')).toBe(panel);
  for (const [button, title] of [['zoomin', larger], ['zoomout', smaller], ['fitview', fit]] as const) {
    const control = controls.querySelector('.react-flow__controls-' + button)!;
    expect([control.getAttribute('title'), control.getAttribute('aria-label')]).toEqual([title, title]);
  }
  expect(pieces(host).filter(piece => library.test(piece))).toEqual([]);
  expect(seen.edges.length).toBeGreaterThan(0);
  // A run on the map carries the name of its agent.
  const named = name === 'knowledge map' ? connection.replace(/Ohne Titel|Untitled|Sans titre|无标题|Без названия/, 'Robin') : connection;
  for (const edge of seen.edges) expect(edge.ariaLabel!.replace(/\u202f|\u00a0/g, ' ')).toBe(named);
});

import { graphWheel } from '../graph-wheel';
import { AgentIdentity } from './AgentIdentity';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { emptyKnowledgeFilter, type KnowledgeFilter } from '../knowledge-filter';
import { KnowledgeMapFilters } from './KnowledgeMapFilters';
import { useKnowledgeFilterText } from './knowledge-filter-language';
import { knowledgeScope, knowledgeWorkPage, previousKnowledgeView, type KnowledgeView } from '../knowledge-view-history';
import { KnowledgeTopics } from './KnowledgeTopics';
import { useKnowledgeNavigationText } from './knowledge-navigation-language';
import { Controls, Position, ReactFlow, type Edge, type Node, type ReactFlowInstance } from '@xyflow/react';
import { ArrowLeft, ArrowRight, ArrowUpRight, Search } from 'lucide-react';
import { agentCaption } from '../agent-caption';
import { AgentCaption } from './AgentCaption';
import type { AgentPreset, Card, CardContextReference, MemoryNote, ProjectSnapshot, Session } from '../../shared/types';
import type { ProjectMemoryHit, ProjectMemoryMapSources, ProjectMemorySourceDetail } from '../../shared/project-memory-index';
import { knowledgeMapFileForHit, knowledgeMapPageForCard, projectKnowledgeMapPage, visibleKnowledgeCodeFiles, visibleKnowledgeSessionNotes } from '../project-knowledge-map';
import { defaultKnowledgeFocus, initialKnowledgeNetworkViewport, knowledgeNeighborhood, layoutKnowledgeNetwork } from '../knowledge-network-layout';
import { failureText } from '../failure-text';
import { languageLocale } from '../language';
import { canvasLabels, namedEdges } from './canvas-language';
import { memoryIn, useMemoryText, type MemoryPhrase, type MemoryText } from './memory-phrases-language';
import '@xyflow/react/dist/style.css';
import './project-knowledge-map.css';

interface Props {
  snapshot: ProjectSnapshot;
  indexRevision?: string | null;
  visible?: boolean;
  reveal?: (Pick<ProjectMemoryHit, 'kind' | 'sourceId' | 'cardId' | 'sessionId' | 'path' | 'gitRef'> & { token: number }) | null;
  onOpenCard?: (cardId: string) => void;
  onOpenSession?: (sessionId: string) => void;
  onOpenNote?: (noteId: string) => void;
}

const sessionStates = { running: 'läuft', exited: 'beendet', failed: 'fehlgeschlagen', stopped: 'gestoppt' } as const satisfies Record<Session['state'], MemoryPhrase>;
const topicOverviewZoom = 0.48;
const unavailableSource = 'Die Quelle ist nicht mehr verfügbar. Wähle einen aktuellen Treffer.';
const nodeKinds = { task: 'Aufgabe', conversation: 'Agentenlauf', file: 'Kontextdatei', folder: 'Kontextordner', commit: 'Git-Stand', code: 'Indexierte Datei', note: 'Memory-Notiz' } as const;

function nodeData(t: MemoryText, kind: keyof typeof nodeKinds, title: string, detail: string, agent?: AgentPreset) {
  return { title, label: <div className="knowledge-map-node-label"><span>{t(nodeKinds[kind])}</span><strong title={title}>{agent ? <AgentIdentity agent={agent} /> : title}</strong><small>{detail}</small></div> };
}

const referenceNodeId = (reference: CardContextReference) => `source:${reference.kind}:${reference.target}`;

export type KnowledgeMapLayer = 'all' | 'work' | 'code';
export type KnowledgeMapArrangement = 'network' | 'structure';

export type KnowledgeMapRelationship = { id: string; group: 'Agentenläufe' | 'Kartenkontext' | 'Git-Quellen' | 'Memory-Notizen'; reason: MemoryPhrase };

/** Describe only edges that the map has built from a saved run, attachment, or indexed Git source. */
export function knowledgeMapRelationships(selectedId: string, edges: Pick<Edge, 'source' | 'target'>[]): KnowledgeMapRelationship[] {
  const related = new Map<string, KnowledgeMapRelationship>();
  for (const edge of edges) {
    if (edge.source !== selectedId && edge.target !== selectedId) continue;
    const id = edge.source === selectedId ? edge.target : edge.source;
    const taskRun = edge.source.startsWith('task:') && edge.target.startsWith('conversation:');
    const taskSource = edge.source.startsWith('task:') && edge.target.startsWith('source:');
    const commitSource = edge.source.startsWith('commit:') && edge.target.startsWith('source:file:');
    const runNote = edge.source.startsWith('conversation:') && edge.target.startsWith('note:');
    if (taskRun) related.set(id, { id, group: 'Agentenläufe', reason: selectedId === edge.source ? 'Gespeicherter Lauf dieser Aufgabe' : 'Dieser Aufgabe zugeordnet' });
    if (taskSource) related.set(id, { id, group: 'Kartenkontext', reason: selectedId === edge.source ? 'Explizit an die Karte geheftet' : 'Als Kontext an diese Karte geheftet' });
    if (commitSource) related.set(id, { id, group: 'Git-Quellen', reason: selectedId === edge.source ? 'Aus diesem Git-Stand indexiert' : 'Datei aus diesem Git-Stand indexiert' });
    if (runNote) related.set(id, { id, group: 'Memory-Notizen', reason: selectedId === edge.source ? 'Notiz nennt diesen Lauf als Quelle' : 'Dieser Lauf wird im Notizkopf genannt' });
  }
  return [...related.values()].sort((a, b) => a.group.localeCompare(b.group, 'de') || a.id.localeCompare(b.id));
}

export function knowledgeMapFlow(groups: ReturnType<typeof projectKnowledgeMapPage>['groups'], agents: ProjectSnapshot['agents'], selectedId: string,
  sources: ProjectMemoryMapSources | null = null, layer: KnowledgeMapLayer = 'all', fileQuery = '', arrangement: KnowledgeMapArrangement = 'structure',
  sessionNotes: ReadonlyArray<{ note: MemoryNote; sessionId: string }> = [], t: MemoryText = memoryIn('de')): { nodes: Node[]; edges: Edge[]; shownCodeFiles: ProjectMemoryMapSources['codeFiles'] } {
  const agentsById = new Map(agents.map((agent) => [agent.id, agent]));
  const nodes: Node[] = [];
  const edges: Edge[] = [];
  const seenSources = new Set<string>();
  const sourceCounts = new Map<string, number>();
  const sourceAnchors = new Map<string, { taskCenters: number[]; rowY: number }>();
  const noteByRun = new Map(sessionNotes.map((entry) => [entry.sessionId, entry.note]));
  for (const group of groups) for (const reference of group.references) {
    const id = referenceNodeId(reference);
    sourceCounts.set(id, (sourceCounts.get(id) ?? 0) + 1);
  }
  if (layer !== 'code') for (const [index, group] of groups.entries()) {
    const x = (index % 2) * 560;
    const y = Math.floor(index / 2) * 340;
    const taskId = `task:${group.card.id}`;
    nodes.push({ id: taskId, position: { x: x + 106, y }, data: nodeData(t, 'task', group.card.title, `${t('{0} {0|Lauf|Läufe}', group.sessions.length)} · ${t('{0} {0|Quelle|Quellen}', group.references.length)}`),
      type: 'default', draggable: false, className: `knowledge-map-node task${selectedId === taskId ? ' selected' : ''}` });
    for (const [runIndex, session] of group.sessions.entries()) {
      const runId = `conversation:${session.id}`;
      const agent = agentsById.get(session.agentId);
      nodes.push({ id: runId, position: { x: x + runIndex * 238, y: y + 112 }, data: nodeData(t, 'conversation', agent?.name ?? t('Agent'), new Date(session.endedAt ?? session.startedAt).toLocaleDateString(languageLocale(t.language)), arrangement === 'structure' ? agent : undefined),
        type: 'default', draggable: false, className: `knowledge-map-node conversation${selectedId === runId ? ' selected' : ''}` });
      edges.push({ id: `${taskId}-${runId}`, source: taskId, target: runId, type: 'smoothstep', className: 'knowledge-map-link' });
      const note = noteByRun.get(session.id);
      if (note) {
        const noteId = `note:${note.id}`;
        nodes.push({ id: noteId, position: { x: x + runIndex * 238, y: y + 180 }, data: nodeData(t, 'note', note.title, t('Verweis im gespeicherten Notizkopf')),
          type: 'default', draggable: false, className: `knowledge-map-node note${selectedId === noteId ? ' selected' : ''}` });
        edges.push({ id: `${runId}-${noteId}`, source: runId, target: noteId, type: 'smoothstep', className: 'knowledge-map-link note' });
      }
    }
    for (const [referenceIndex, reference] of group.references.entries()) {
      const sourceId = referenceNodeId(reference);
      const anchor = sourceAnchors.get(sourceId) ?? { taskCenters: [], rowY: y + 252 };
      anchor.taskCenters.push(x + 251);
      anchor.rowY = Math.max(anchor.rowY, y + 252);
      sourceAnchors.set(sourceId, anchor);
      if (!seenSources.has(sourceId)) {
        seenSources.add(sourceId);
        nodes.push({ id: sourceId, position: { x: x + referenceIndex * 238, y: y + 252 },
          data: nodeData(t, reference.kind as 'file' | 'folder', reference.target,
            reference.available ? t('{0} {0|Aufgabe|Aufgaben} verknüpft', sourceCounts.get(sourceId)!) : t('Quelle derzeit nicht verfügbar')),
          type: 'default', draggable: false, className: `knowledge-map-node source${!reference.available ? ' unavailable' : ''}${selectedId === sourceId ? ' selected' : ''}` });
      }
      edges.push({ id: `${taskId}-${sourceId}`, source: taskId, target: sourceId, type: 'smoothstep', className: `knowledge-map-link source${!reference.available ? ' unavailable' : ''}` });
    }
  }
  const sourceRows = new Map<number, Node[]>();
  for (const node of nodes) {
    const anchor = sourceAnchors.get(node.id);
    if (!anchor) continue;
    node.position = { x: anchor.taskCenters.reduce((sum, center) => sum + center, 0) / anchor.taskCenters.length - 105, y: anchor.rowY };
    const row = sourceRows.get(anchor.rowY) ?? [];
    row.push(node);
    sourceRows.set(anchor.rowY, row);
  }
  for (const row of sourceRows.values()) {
    row.sort((a, b) => a.position.x - b.position.x || a.id.localeCompare(b.id));
    for (let index = 1; index < row.length; index++) row[index]!.position.x = Math.max(row[index]!.position.x, row[index - 1]!.position.x + 238);
  }
  const selectedPath = selectedId.startsWith('source:file:') ? selectedId.slice('source:file:'.length) : undefined;
  const shownCodeFiles = layer === 'work' ? [] : visibleKnowledgeCodeFiles(sources,
    groups.flatMap(group => group.references), fileQuery, layer === 'code' ? 12 : 8, selectedPath);
  const gitY = layer === 'code' ? 20 : Math.ceil(groups.length / 2) * 340 + 48;
  const commitId = sources?.headCommit ? `commit:${sources.headCommit.sourceId}` : null;
  if (commitId && layer !== 'work') nodes.push({ id: commitId, position: { x: 300, y: gitY },
    data: nodeData(t, 'commit', sources!.headCommit!.title, sources!.headCommit!.sourceId.slice(0, 12)),
    type: 'default', draggable: false, className: `knowledge-map-node commit${selectedId === commitId ? ' selected' : ''}` });
  for (const [index, file] of shownCodeFiles.entries()) {
    const id = `source:file:${file.path}`;
    const existing = nodes.find((node) => node.id === id);
    if (existing) existing.className = `${existing.className ?? ''} indexed`;
    else nodes.push({ id, position: { x: (index % 3) * 300 + 20, y: gitY + 118 + Math.floor(index / 3) * 94 },
      data: nodeData(t, 'code', file.path, `Git ${sources!.gitRef!.slice(0, 12)}`),
      type: 'default', draggable: false, className: `knowledge-map-node source indexed${selectedId === id ? ' selected' : ''}` });
    if (commitId) edges.push({ id: `${commitId}-${id}`, source: commitId, target: id, type: 'smoothstep',
      className: 'knowledge-map-link indexed' });
  }
  if (selectedId && nodes.some((node) => node.id === selectedId)) {
    const adjacent = new Set([selectedId]);
    for (const edge of edges) {
      if (edge.source === selectedId) adjacent.add(edge.target);
      if (edge.target === selectedId) adjacent.add(edge.source);
      edge.className = `${edge.className ?? ''} ${edge.source === selectedId || edge.target === selectedId ? 'emphasized' : 'quiet'}`;
    }
    for (const node of nodes) node.className = `${node.className ?? ''} ${adjacent.has(node.id) ? 'in-focus' : 'quiet'}`;
  }
  if (arrangement === 'network') {
    const positions = layoutKnowledgeNetwork(nodes.map((node) => ({ id: node.id, width: node.id.startsWith('task:') ? 174 : 146, height: 42 })), edges);
    for (const node of nodes) {
      node.position = positions.get(node.id) ?? node.position;
      node.className = `${node.className ?? ''} network`;
    }
    for (const edge of edges) edge.type = 'straight';
  }
  return { nodes, edges: namedEdges(t.language, edges, nodes.map(({ id, data }) => ({ id, title: String(data.title) }))), shownCodeFiles };
}

export function ProjectKnowledgeMap(props: Props) {
  return <ProjectMap key={JSON.stringify([props.snapshot.project.id, props.snapshot.team?.workspaceId])} {...props} />;
}

function ProjectMap({ snapshot: project, indexRevision, visible = true, reveal, onOpenCard, onOpenSession, onOpenNote }: Props) {
  const t = useMemoryText();
  const [viewportWidth, setViewportWidth] = useState(() => typeof window === 'undefined' ? 1440 : window.innerWidth);
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState('');
  const [layer, setLayer] = useState<KnowledgeMapLayer>('work');
  const [arrangement, setArrangement] = useState<KnowledgeMapArrangement>('network');
  const [networkScope, setNetworkScope] = useState<'focus' | 'all'>('focus');
  const [focusDepth, setFocusDepth] = useState<1 | 2>(1);
  const [fileQuery, setFileQuery] = useState('');
  const [listQuery, setListQuery] = useState('');
  const [listOpen, setListOpen] = useState(true);
  const [revealMessage, setRevealMessage] = useState<MemoryPhrase | '' | typeof unavailableSource>('');
  const [indexed, setIndexed] = useState<ProjectMemoryMapSources | null>(null);
  const [indexLoading, setIndexLoading] = useState(true);
  const [indexError, setIndexError] = useState('');
  const [sourceDetail, setSourceDetail] = useState<ProjectMemorySourceDetail | null>(null);
  const [sourceError, setSourceError] = useState('');
  const [selectionHistory, setSelectionHistory] = useState<string[]>([]);
  const [filter, setFilter] = useState(emptyKnowledgeFilter);
  const [topicId, setTopicId] = useState('');
  const [overview, setOverview] = useState(false);
  const [canvasVersion, setCanvasVersion] = useState(0);
  const filterText = useKnowledgeFilterText();
  const { snapshot, topics } = useMemo(() => knowledgeScope(project, filter, topicId), [project, filter, topicId]);
  const filtered = !!(topicId || filter.from || filter.to || filter.kind !== 'all' || filter.state !== 'all');
  const includeReferences = filter.kind === 'all';
  const [referenceState, setReferenceState] = useState<{ key: string; references: CardContextReference[]; failed: number } | null>(null);
  const sourceListRef = useRef<HTMLDetailsElement>(null);
  const [history, setHistory] = useState<KnowledgeView[]>([]);
  const [restored, setRestored] = useState<KnowledgeView>();
  const [pendingIndex, setPendingIndex] = useState<Props['reveal']>();
  const returnRequest = useRef(0);
  const toolbar = useRef<HTMLDivElement>(null);
  const lastReveal = useRef<number | undefined>(undefined);
  const nav = useKnowledgeNavigationText();
  useEffect(() => {
    const updateWidth = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, []);
  useEffect(() => {
    if (window.matchMedia?.('(max-width: 860px)')?.matches && sourceListRef.current) sourceListRef.current.open = true;
  }, []);
  const baseMap = useMemo(() => projectKnowledgeMapPage(snapshot, page), [snapshot, page]);
  useLayoutEffect(() => {
    if (!selectedId || !visible) return;
    if (baseMap.groups.some(({ card }) => selectedId === 'task:' + card.id)) return;
    const updatedPage = knowledgeWorkPage(snapshot, selectedId);
    if (updatedPage === null) {
      setSelectedId(''); setSelectionHistory([]);
      setRevealMessage(unavailableSource);
    } else if (updatedPage !== undefined && updatedPage !== page) setPage(updatedPage);
  }, [baseMap, snapshot, selectedId, visible, page]);
  const referenceKey = JSON.stringify([snapshot.project.id, baseMap.page, indexRevision, includeReferences,
    baseMap.groups.map(({ card }) => [card.id, card.updatedAt])]);
  useLayoutEffect(() => {
    if (!visible) return;
    let active = true;
    if (!includeReferences) {
      setReferenceState({ key: referenceKey, references: [], failed: 0 });
      return;
    }
    setReferenceState(null);
    void Promise.all(baseMap.groups.map(async ({ card }) => {
      try { return { references: await window.studio.cardContextReferences(card.id), failed: false }; }
      catch { return { references: [] as CardContextReference[], failed: true }; }
    })).then((results) => {
      if (active) setReferenceState({ key: referenceKey, references: results.flatMap((result) => result.references), failed: results.filter((result) => result.failed).length });
    });
    return () => { active = false; };
  }, [referenceKey, visible]);
  const references = referenceState?.key === referenceKey ? referenceState.references : [];
  const map = useMemo(() => projectKnowledgeMapPage(snapshot, page, references), [snapshot, page, references]);
  const sessionNotes = useMemo(() => visibleKnowledgeSessionNotes(map.groups, snapshot.notes, snapshot.project.id),
    [map.groups, snapshot.notes, snapshot.project.id]);
  useLayoutEffect(() => {
    if (!visible) return;
    let active = true;
    setIndexed(null); setIndexLoading(true); setIndexError('');
    void window.studio.projectMemoryMapSources(snapshot.project.id)
      .then((value) => { if (active) setIndexed(value); })
      .catch((reason: unknown) => { if (active) setIndexError(failureText(reason)); })
      .finally(() => { if (active) setIndexLoading(false); });
    return () => { active = false; };
  }, [snapshot.project.id, indexRevision, visible]);
  const { nodes: allNodes, edges: allEdges, shownCodeFiles } = useMemo(() => knowledgeMapFlow(map.groups, snapshot.agents, selectedId, indexed, layer, fileQuery, arrangement, sessionNotes.links, t),
    [map.groups, snapshot.agents, selectedId, indexed, layer, fileQuery, arrangement, sessionNotes.links, t]);
  const focusRoot = allNodes.some((node) => node.id === selectedId) ? selectedId
    : defaultKnowledgeFocus(allNodes, allEdges, layer === 'code' ? 'commit:' : 'task:');
  const neighborhood = useMemo(() => knowledgeNeighborhood(allNodes.map((node) => ({ id: node.id,
    width: node.id.startsWith('task:') ? 220 : 190, height: 52 })), allEdges, focusRoot, focusDepth),
  [allNodes, allEdges, focusRoot, focusDepth]);
  const focusedNetwork = arrangement === 'network' && networkScope === 'focus' && allEdges.length > 0;
  const inspectedId = selectedId || (focusedNetwork ? focusRoot : '');
  const nodes = focusedNetwork ? allNodes.filter((node) => neighborhood.ids.has(node.id)).map((node) => ({ ...node,
    position: neighborhood.positions.get(node.id) ?? node.position,
    sourcePosition: Position.Right, targetPosition: Position.Left,
    className: `${node.className ?? ''} neighborhood${node.id === focusRoot ? ' focal' : ''}` })) : allNodes;
  const edges = focusedNetwork ? allEdges.filter((edge) => neighborhood.ids.has(edge.source) && neighborhood.ids.has(edge.target)).map((edge) => {
    // These edges have no arrows; orient their rendering left-to-right while
    // the saved source/target pair remains unchanged in allEdges and the inspector.
    const sourceX = neighborhood.positions.get(edge.source)?.x ?? 0;
    const targetX = neighborhood.positions.get(edge.target)?.x ?? 0;
    return sourceX <= targetX ? { ...edge, type: 'straight' } : { ...edge, source: edge.target, target: edge.source, type: 'straight' };
  }) : allEdges;
  const layoutKey = `${snapshot.project.id}:${map.page}:${layer}:${arrangement}:${networkScope}:${focusDepth}:${focusedNetwork ? focusRoot : ''}:${fileQuery}:${viewportWidth <= 860 ? 'narrow' : 'wide'}:${nodes.map((node) => node.id).join('|')}`;
  const flow = useRef<ReactFlowInstance | null>(null);
  const canvas = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const surface = canvas.current;
    if (!surface) return;
    const scroll = graphWheel(surface, (factor, pointer) => {
      const api = flow.current;
      if (!api) return;
      const rect = surface.getBoundingClientRect();
      const before = api.getViewport();
      const zoom = Math.min(2.5, Math.max(.15, before.zoom / factor));
      setOverview(zoom <= topicOverviewZoom);
      const x = pointer.x - rect.left;
      const y = pointer.y - rect.top;
      void api.setViewport({ zoom, x: x - (x - before.x) * zoom / before.zoom, y: y - (y - before.y) * zoom / before.zoom });
    });
    return scroll.dispose;
  }, [layoutKey]);
  const narrowNetwork = arrangement === 'network' && viewportWidth <= 860;
  const initialViewport = narrowNetwork
    ? initialKnowledgeNetworkViewport(nodes.map((node) => ({ id: node.id, x: node.position.x, y: node.position.y,
      width: focusedNetwork ? node.id.startsWith('task:') ? 220 : 190 : node.id.startsWith('task:') ? 174 : 146,
      height: focusedNetwork ? 52 : 42 })), edges, Math.max(280, viewportWidth - 32), focusedNetwork ? focusRoot : undefined)
    : focusedNetwork && (focusDepth === 2 || nodes.length > 5)
      ? { x: 64, y: 170 - (neighborhood.positions.get(focusRoot)?.y ?? 38), zoom: 1 }
      : { x: 18, y: 12, zoom: 1 };
  const selectedCard = inspectedId.startsWith('task:') ? map.groups.find((group) => group.card.id === inspectedId.slice(5))?.card : null;
  const selectedRun = inspectedId.startsWith('conversation:') ? map.groups.flatMap((group) => group.sessions.map((session) => ({ session, card: group.card })))
    .find((item) => item.session.id === inspectedId.slice('conversation:'.length)) : null;
  const selectedNote = inspectedId.startsWith('note:') ? sessionNotes.links.find((entry) => entry.note.id === inspectedId.slice(5))?.note ?? null : null;
  const selectedSources = inspectedId.startsWith('source:') ? map.groups.flatMap((group) => group.references.map((reference) => ({ reference, card: group.card })))
    .filter((item) => referenceNodeId(item.reference) === inspectedId) : [];
  const selectedCode = inspectedId.startsWith('source:file:') ? indexed?.codeFiles.find((file) => `source:file:${file.path}` === inspectedId) ?? null : null;
  const selectedCommit = inspectedId.startsWith('commit:') && indexed?.headCommit?.sourceId === inspectedId.slice(7) ? indexed.headCommit : null;
  const selected: { kind: 'task'; card: Card } | { kind: 'conversation'; card: Card; session: Session }
    | { kind: 'note'; note: MemoryNote }
    | { kind: 'source'; links: typeof selectedSources; code: typeof selectedCode }
    | { kind: 'commit'; commit: NonNullable<typeof selectedCommit> } | null = selectedCard
    ? { kind: 'task', card: selectedCard } : selectedRun ? { kind: 'conversation', ...selectedRun } : selectedNote ? { kind: 'note', note: selectedNote }
      : selectedSources.length || selectedCode ? { kind: 'source', links: selectedSources, code: selectedCode }
        : selectedCommit ? { kind: 'commit', commit: selectedCommit } : null;

  useLayoutEffect(() => {
    let active = true;
    setSourceDetail(null); setSourceError('');
    const input = selectedCode ? { projectId: snapshot.project.id, kind: 'code' as const, sourceId: selectedCode.sourceId }
      : selectedCommit ? { projectId: snapshot.project.id, kind: 'commit' as const, sourceId: selectedCommit.sourceId } : null;
    if (visible && input) void window.studio.readProjectMemorySource(input)
      .then(value => {
        if (!active) return;
        if (value?.kind === input.kind && value.sourceId === input.sourceId && value.gitRef === indexed?.gitRef)
          setSourceDetail(value);
        else setSourceError('Die indexierte Quelle ist nicht mehr vorhanden. Index bitte aktualisieren.');
      })
      .catch((reason: unknown) => { if (active) setSourceError(failureText(reason)); });
    return () => { active = false; };
  }, [snapshot.project.id, selectedCode?.sourceId, selectedCommit?.sourceId, visible, indexed?.gitRef]);

  const target = useMemo(() => previousKnowledgeView(history, project, indexed, indexLoading),
    [history, project, indexed, indexLoading]);
  useLayoutEffect(() => () => { returnRequest.current++; },
    [target, visible, reveal, page, layer, selectedId, fileQuery, listQuery, arrangement, networkScope, focusDepth,
      filter, topicId, canvasVersion]);
  const savedViewport = restored?.layout === layoutKey ? restored.viewport : undefined;
  function rememberView() {
    // A snapshot update can arrive with the jump. Keep the previous card IDs for revalidation, never their text.
    const referenceCards = selectedSources.length ? selectedSources.map(item => item.card.id)
      : referenceState?.references.filter(ref => ref.projectId === snapshot.project.id &&
        referenceNodeId(ref) === inspectedId).map(ref => ref.cardId);
    const view: KnowledgeView = {
      page: map.page, selectedId: inspectedId, layer, arrangement, networkScope, focusDepth, filter, topicId,
      gitRef: selectedCommit || (layer !== 'work' && selectedCode) ? indexed?.gitRef ?? undefined : undefined,
      referenceCards: layer !== 'code' ? referenceCards : undefined,
      fileQuery, listQuery, listOpen, selectionHistory, layout: layoutKey, viewport: flow.current?.getViewport(),
    };
    if (nodes.length || filtered) setHistory(items => [...items, view].slice(-20));
    setFilter(emptyKnowledgeFilter);
    setTopicId('');
    setOverview(false);
    setRestored(undefined);
    setPendingIndex(undefined);
    setArrangement('network');
    setNetworkScope('focus');
    setSelectionHistory([]);
    setListQuery('');
    setFileQuery('');
    setRevealMessage('');
  }

  async function restoreView() {
    if (!target) return;
    const previous = target.view;
    let destination = target.page;
    if (previous.referenceCards?.length) {
      // Validate before moving the canvas. A detached file must not replace the current selection.
      const id = ++returnRequest.current;
      const cards = target.snapshot.cards.filter(card => previous.referenceCards?.includes(card.id));
      const refs = await Promise.all(cards.map(async card => {
        try { return await window.studio.cardContextReferences(card.id); }
        catch { return []; }
      }));
      if (returnRequest.current !== id) return;
      // A file can be attached to several cards which now fall on different pages.
      const pages = new Set(cards.map(card => knowledgeMapPageForCard(target.snapshot, card.id)));
      const match = [...pages].find(page => page !== null && projectKnowledgeMapPage(target.snapshot, page, refs.flat())
        .groups.some(group => group.references.some(ref => referenceNodeId(ref) === previous.selectedId)));
      if (match == null) {
        setHistory(items => items.slice(0, target.position));
        setRevealMessage(unavailableSource);
        toolbar.current?.focus();
        return;
      }
      destination = match;
    }
    setHistory(items => items.slice(0, target.position));
    setRestored(previous);
    setPendingIndex(undefined);
    setFilter(previous.filter);
    setTopicId(previous.topicId);
    setPage(destination);
    setLayer(previous.layer);
    setArrangement(previous.arrangement);
    setNetworkScope(previous.networkScope);
    setFocusDepth(previous.focusDepth);
    setFileQuery(previous.fileQuery);
    setListQuery(previous.listQuery);
    setListOpen(previous.listOpen);
    setSelectedId(previous.selectedId);
    setSelectionHistory(previous.selectionHistory);
    setRevealMessage('');
    // The canvas can stay mounted when only the inspector changed.
    if (previous.layout === layoutKey && previous.viewport) {
      setOverview(previous.viewport.zoom <= topicOverviewZoom);
      void flow.current?.setViewport(previous.viewport);
    }
    toolbar.current?.focus();
  }

  function showTask(cardId: string, run?: string | null) {
    const targetPage = knowledgeMapPageForCard(project, cardId);
    if (targetPage === null) { setRevealMessage('Die Aufgabe ist im aktuellen Projekt nicht mehr vorhanden. Index bitte aktualisieren.'); return; }
    const target = projectKnowledgeMapPage(project, targetPage).groups.find(group => group.card.id === cardId)!;
    const runVisible = run && target.sessions.some(session => session.id === run);
    rememberView();
    setPage(targetPage);
    setLayer('work');
    setSelectedId(runVisible ? `conversation:${run}` : `task:${cardId}`);
    if (run && !runVisible) setRevealMessage('Dieser ältere Agentenlauf liegt außerhalb des begrenzten Graph-Ausschnitts. Die zugehörige Aufgabe ist markiert; den vollständigen Lauf kannst du im Quellentreffer öffnen.');
  }

  useLayoutEffect(() => {
    if (!reveal || lastReveal.current === reveal.token) return;
    lastReveal.current = reveal.token;
    if (reveal.kind === 'task' || reveal.kind === 'conversation') {
      const cardId = reveal.cardId ?? (reveal.kind === 'task' ? reveal.sourceId : null);
      if (!cardId) { setRevealMessage('Für diesen Treffer ist kein Aufgabenbezug gespeichert.'); return; }
      showTask(cardId, reveal.kind === 'conversation' ? reveal.sessionId : null);
      return;
    }
    if (reveal.kind === 'code' && !reveal.path) { setRevealMessage('Für diesen Codetreffer ist kein Dateipfad gespeichert.'); return; }
    setPendingIndex(reveal);
  }, [reveal?.token]);

  useLayoutEffect(() => {
    if (!visible || !pendingIndex || indexLoading || pendingIndex.token !== reveal?.token) return;
    setPendingIndex(undefined);
    if (!pendingIndex.gitRef || pendingIndex.gitRef !== indexed?.gitRef ||
      (pendingIndex.kind === 'commit' && pendingIndex.sourceId !== indexed.headCommit?.sourceId)) {
      setRevealMessage('Dieser Git-Stand ist im aktuellen Graph-Ausschnitt nicht mehr vorhanden. Index bitte aktualisieren.');
      return;
    }
    const file = pendingIndex.path && knowledgeMapFileForHit(indexed, pendingIndex.path, pendingIndex.sourceId);
    if (pendingIndex.kind === 'code' && !file) {
      setRevealMessage('Diese Datei ist im aktuellen, auf 180 Dateien begrenzten Graph-Inventar nicht enthalten. Der Suchtreffer bleibt unter „Quellen durchsuchen“ lesbar.');
      return;
    }
    rememberView();
    setLayer('code');
    if (file) setFileQuery(file.path);
    setSelectedId(file ? `source:file:${file.path}` : `commit:${pendingIndex.sourceId}`);
  }, [pendingIndex, visible, indexed, indexLoading, reveal?.token]);

  function changePage(next: number) {
    setPage(next); setSelectedId(''); setSelectionHistory([]);
    setRestored(undefined); setPendingIndex(undefined); setRevealMessage(''); setOverview(false);
  }
  function applyFilters(next: KnowledgeFilter, topic: string) {
    changePage(0);
    setFilter(next);
    setTopicId(topic);
    setListQuery('');
    setCanvasVersion(value => value + 1);
  }
  function resetView() {
    applyFilters(emptyKnowledgeFilter, '');
    setFileQuery(''); setLayer('work'); setArrangement('network');
    setNetworkScope('focus'); setFocusDepth(1); setListOpen(true);
    setHistory([]);
    toolbar.current?.focus();
  }
  function inspectSource(id: string) {
    if (id === inspectedId) return;
    if (inspectedId) setSelectionHistory((history) => [...history, inspectedId].slice(-20));
    setSelectedId(id);
  }
  function returnToSource() {
    let index = selectionHistory.length - 1;
    while (index >= 0 && !allNodes.some((node) => node.id === selectionHistory[index])) index -= 1;
    if (index < 0) { setSelectionHistory([]); return; }
    setSelectedId(selectionHistory[index]!);
    setSelectionHistory((history) => history.slice(0, index));
  }

  const selectedAgent = selectedRun && snapshot.agents.find((agent) => agent.id === selectedRun.session.agentId);
  const listItems = allNodes.map((node) => {
    if (node.id.startsWith('note:')) return { id: node.id, group: 'Memory-Notizen', title: sessionNotes.links.find((entry) => entry.note.id === node.id.slice(5))?.note.title ?? node.id };
    if (node.id.startsWith('task:')) return { id: node.id, group: 'Aufgaben', title: map.groups.find((group) => group.card.id === node.id.slice(5))?.card.title ?? node.id };
    if (node.id.startsWith('conversation:')) {
      const related = map.groups.flatMap((group) => group.sessions.map((session) => ({ session, card: group.card })))
        .find((item) => item.session.id === node.id.slice('conversation:'.length));
      const agent = snapshot.agents.find((item) => item.id === related?.session.agentId);
      const suffix = related ? ' · ' + related.card.title : '';
      const caption = agent ? agentCaption(agent, '', suffix) : undefined;
      return { id: node.id, group: 'Agentenläufe', title: caption?.text ?? t('Agent') + suffix, caption };
    }
    if (node.id.startsWith('commit:')) return { id: node.id, group: 'Git-Quellen', title: `${t('Git-Stand')} · ${indexed?.headCommit?.title ?? node.id}` };
    if (node.id.startsWith('source:file:')) return { id: node.id, group: 'Dateien & Ordner', title: node.id.slice('source:file:'.length) };
    return { id: node.id, group: 'Dateien & Ordner', title: node.id.slice('source:folder:'.length) };
  });
  const visibleListItems = listItems.filter((item) => item.title.toLocaleLowerCase().includes(listQuery.trim().toLocaleLowerCase()));
  const listGroups = ['Aufgaben', 'Agentenläufe', 'Memory-Notizen', 'Git-Quellen', 'Dateien & Ordner'] as const;
  const relatedItems = selected ? knowledgeMapRelationships(inspectedId, allEdges)
    .map((relationship) => ({ ...relationship, item: listItems.find((item) => item.id === relationship.id) }))
    .filter((entry): entry is typeof entry & { item: (typeof listItems)[number] } => Boolean(entry.item)) : [];

  function onListKeyDown(event: React.KeyboardEvent<HTMLUListElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0 || buttons.length < 2) return;
    event.preventDefault();
    buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
  }

  return <div className="knowledge-map-view">
    <div className="knowledge-map-summary"><details><summary>{t('Was zeigen die Linien?')}</summary><p>{t('Klicke auf eine Quelle für Details. Ziehe die Fläche und zoome mit dem Mausrad. Linien belegen Kartenbezüge, Dateien im indexierten Git-Stand oder einen im Notizkopf genannten Lauf. Sie zeigen keine Themenähnlichkeit.')}</p></details><span>{t('{0} {0|Aufgabe|Aufgaben}', map.totalCards)} · {t('{0} {0|Lauf|Läufe}', map.totalSessions)}{sessionNotes.links.length ? ` · ${t('{0} {0|Laufnotiz|Laufnotizen}', sessionNotes.links.length)}` : ''}{indexed?.gitRef ? ` · ${t('{0} {0|indexierte Datei|indexierte Dateien}', indexed.totalCodeFiles)}` : ''}</span></div>
    {target && <button className="text-button knowledge-map-return" type="button" onClick={restoreView}>
      <ArrowLeft size={15} aria-hidden /> {nav('Zum vorigen Ausschnitt')}
    </button>}
    <div className="knowledge-map-toolbar" ref={toolbar} tabIndex={-1}><div className="knowledge-map-layers" role="group" aria-label={t('Beziehungen filtern')}>
      <button type="button" aria-pressed={layer === 'all'} onClick={() => { setLayer('all'); setSelectedId(''); setSelectionHistory([]); }}>{t('Alle')}</button>
      <button type="button" aria-pressed={layer === 'work'} onClick={() => { setLayer('work'); setSelectedId(''); setSelectionHistory([]); }}>{t('Arbeit')}</button>
      <button type="button" aria-pressed={layer === 'code'} onClick={() => { setLayer('code'); setSelectedId(''); setSelectionHistory([]); }}>{t('Git-Quellen')}</button>
    </div><div className="knowledge-map-toolbar-end">{layer !== 'work' ? <label className="knowledge-map-file-search"><Search size={15} aria-hidden="true" /><input aria-label={t('Indexierte Dateien filtern')} value={fileQuery} onChange={(event) => { setFileQuery(event.target.value); setSelectedId(''); setSelectionHistory([]); }} placeholder={t('Dateipfad suchen')} /></label> : null}<div className="knowledge-map-arrangements" role="group" aria-label={t('Kartenanordnung')}><button type="button" aria-pressed={arrangement === 'network'} onClick={() => setArrangement('network')}>{t('Netz')}</button><button type="button" aria-pressed={arrangement === 'structure'} onClick={() => setArrangement('structure')}>{t('Struktur')}</button></div></div></div>
    {arrangement === 'network' && allEdges.length > 0 ? <div className="knowledge-map-scope"><div role="group" aria-label={t('Netzumfang')}><button type="button" aria-pressed={networkScope === 'focus'} onClick={() => setNetworkScope('focus')}>{t('Umgebung')}</button><button type="button" aria-pressed={networkScope === 'all'} onClick={() => setNetworkScope('all')}>{t('Gesamtbild')}</button></div>{networkScope === 'focus' ? <label>{t('Verbindungen')} <select aria-label={t('Verbindungstiefe')} value={focusDepth} onChange={(event) => setFocusDepth(Number(event.target.value) as 1 | 2)}><option value={1}>{t('1 Schritt')}</option><option value={2}>{t('2 Schritte')}</option></select></label> : null}<span>{t('{0}/{1} Quellen im Ausschnitt', nodes.length, allNodes.length)}</span></div> : null}
    {layer !== 'code' ? <KnowledgeMapFilters filter={filter} topics={topics} topicId={topicId} overview={overview}
      onChange={value => applyFilters(value, topicId)} onTopic={id => applyFilters(filter, id)} onReset={resetView} />
      : <button type="button" className="text-button knowledge-map-reset" onClick={resetView}>{filterText('Ansicht zurücksetzen')}</button>}
    {referenceState?.key !== referenceKey ? <p className="knowledge-map-source-status" role="status">{t('Dateibezüge werden gelesen…')}</p> : referenceState.failed ? <p className="knowledge-map-source-status" role="status">{t('{0} Kartenbezüge konnten nicht gelesen werden; die Karte ist unvollständig.', referenceState.failed)}</p> : null}
    {indexLoading ? <p className="knowledge-map-source-status" role="status">{t('Git-Quellen werden gelesen…')}</p> : null}
    {sessionNotes.hidden ? <p className="knowledge-map-source-status">{t('{0} weitere {0|Laufnotiz|Laufnotizen} in diesem Ausschnitt ausgeblendet; pro Lauf erscheint die neueste.', sessionNotes.hidden)}</p> : null}
    {indexError ? <p className="knowledge-map-source-status error" role="alert">{t('Git-Quellen konnten nicht gelesen werden: {0}', t.message(indexError))}</p> : null}
    {revealMessage ? <p className="knowledge-map-source-status" role="status">{revealMessage === unavailableSource ? nav(revealMessage) : t(revealMessage)}</p> : null}
    {selectedId.startsWith('commit:') && !indexLoading && !selectedCommit ? <p className="knowledge-map-source-status" role="status">{t('Dieser Git-Stand ist im aktuellen Graph-Ausschnitt nicht mehr vorhanden. Index bitte aktualisieren.')}</p> : null}
    {nodes.length ? <div className={`knowledge-map-layout ${arrangement}${focusedNetwork ? ' focus-view' : ''}`}>
      <div ref={canvas} className="knowledge-map-canvas" role="region" aria-label={t('Beziehungskarte aus Aufgaben, Agentenläufen, Memory-Notizen und Git-Quellen')}>
        <ReactFlow key={canvasVersion + ':' + layoutKey} ariaLabelConfig={canvasLabels(t.language)} nodes={nodes} edges={edges} defaultViewport={savedViewport ?? initialViewport}
          fitView={!savedViewport && (!focusedNetwork || (focusDepth === 1 && nodes.length <= 5))} fitViewOptions={{ padding: '7%', maxZoom: 1.1 }}
          onMoveEnd={(_, viewport) => setOverview(viewport.zoom <= topicOverviewZoom)}
          onInit={(instance) => {
            flow.current = instance;
            // A new page or a narrower window can change the layout and invalidate the saved zoom.
            setOverview(instance.getViewport().zoom <= topicOverviewZoom);
          }} minZoom={.15} maxZoom={2.5} zoomOnScroll={false} zoomOnDoubleClick={false}
          nodesDraggable={false} nodesConnectable={false} edgesFocusable={false}
          onNodeClick={(_, node) => inspectSource(node.id)} onNodeDoubleClick={(_, node) => {
            if (node.id.startsWith('task:')) onOpenCard?.(node.id.slice(5));
            else if (node.id.startsWith('conversation:')) onOpenSession?.(node.id.slice('conversation:'.length));
            else if (node.id.startsWith('note:')) onOpenNote?.(node.id.slice(5));
            else if (node.id.startsWith('source:')) {
              const linkedCard = map.groups.find((group) => group.references.some((reference) => referenceNodeId(reference) === node.id))?.card;
              if (linkedCard) onOpenCard?.(linkedCard.id);
            }
          }}>
          <Controls showInteractive={false} orientation="horizontal" position="top-right" fitViewOptions={{ padding: '7%', maxZoom: 1.15 }} />
        </ReactFlow>
      </div>
      <aside className="knowledge-map-inspector" aria-label={t('Beziehungsdetails')}>
        {selectionHistory.length ? <button className="knowledge-map-back" type="button" onClick={returnToSource}><ArrowLeft size={14} aria-hidden="true" /> {t('Zurück zur Quelle')}</button> : null}
        {selected ? selected.kind === 'source' ? <><span>{selected.code ? t('Indexierte Datei') : selected.links[0]?.reference.kind === 'file' ? t('Kontextdatei') : t('Kontextordner')}</span><h3>{selected.code?.path ?? selected.links[0]?.reference.target}</h3>
          {selected.links.length ? <p>{selected.links[0]!.reference.available ? t('Als Kontext an eine Aufgabe geheftet.') : t('Gespeicherter Kartenbezug; die Arbeitsdatei ist derzeit nicht verfügbar.')} {t('Verknüpft am {0}.', t.date(selected.links[0]!.reference.addedAt))}</p> : null}
          {selected.code ? <><p>{t('Indexierter Git-Stand {0}. Arbeitsdateien können inzwischen anders aussehen.', indexed?.gitRef?.slice(0, 12) ?? '')}</p>{sourceDetail ? <pre className="knowledge-map-source-preview">{sourceDetail.body}</pre> : <p role={sourceError ? 'alert' : 'status'}>{t.message(sourceError) || t('Quellausschnitt wird geladen…')}</p>}</> : null}
        </> : selected.kind === 'commit' ? <><span>{t('Git-Stand')}</span><h3>{selected.commit.title}</h3><code>{selected.commit.sourceId.slice(0, 12)}</code><p>{t('Commit vom {0}. Verbundene Dateien wurden aus genau diesem Git-Stand indexiert.', t.date(selected.commit.updatedAt))}</p>{sourceDetail ? <pre className="knowledge-map-source-preview">{sourceDetail.body}</pre> : <p role={sourceError ? 'alert' : 'status'}>{t.message(sourceError) || t('Committext wird geladen…')}</p>}</> : selected.kind === 'note' ? <><span>{t('Memory-Notiz')}</span><h3>{selected.note.title}</h3><p>{t('Diese gespeicherte Notiz nennt im Kopf einen vorhandenen Agentenlauf dieses Projekts. Ihr Text kann seit der Übernahme bearbeitet worden sein und ist kein geprüfter Laufbericht.')}</p><small>{t('Bearbeitet am {0}', t.date(selected.note.updatedAt))}</small>{onOpenNote ? <button className="secondary-button" type="button" onClick={() => onOpenNote(selected.note.id)}>{t('Notiz öffnen')} <ArrowUpRight size={15} aria-hidden="true" /></button> : null}</> : <><span>{selected.kind === 'task' ? t('Aufgabe') : t('Agentenlauf')}</span><h3>{selected.kind === 'task' ? selected.card.title : selectedAgent ? <AgentIdentity agent={selectedAgent} /> : t('Agentenlauf')}</h3>
          <p>{selected.kind === 'task' ? selected.card.description || t('Keine Beschreibung gespeichert.') : t('Gehört zu „{0}“. Beendet am {1}. Zustand: {2}.', selected.card.title, t.date(selected.session.endedAt ?? selected.session.startedAt), t(sessionStates[selected.session.state]))}</p>
          {(selected.kind === 'task' ? onOpenCard : onOpenSession) ? <button className="secondary-button" type="button" onClick={() => selected.kind === 'task' ? onOpenCard?.(selected.card.id) : onOpenSession?.(selected.session.id)}>{t('Quelle öffnen')} <ArrowUpRight size={15} aria-hidden="true" /></button> : null}
        </> : <><span>{t('Beziehungen')}</span><h3>{t('Quelle auswählen')}</h3><p>{t('Wähle einen Knoten oder nutze die Quellenliste. Doppelklick öffnet Aufgaben und Agentenläufe.')}</p></>}
        {selected ? <div className="knowledge-map-related">
          <div className="knowledge-map-related-heading"><strong>{t('Belegte Verbindungen')}</strong><span>{relatedItems.length}</span></div>
          {relatedItems.length ? <ul>{relatedItems.map(({ id, item, group, reason }) => <li key={id}>
            <button type="button" onClick={() => inspectSource(id)}>
              <span className="knowledge-map-related-copy"><small>{t(group)} · {t(reason)}</small><span>{item.caption ? <AgentCaption caption={item.caption} /> : item.title}</span></span>
              <ArrowRight size={13} aria-hidden="true" />
            </button>
            {id.startsWith('task:') && onOpenCard ? <button className="knowledge-map-open-related" type="button" aria-label={t('{0} öffnen', item.title)} onClick={() => onOpenCard(id.slice(5))}><ArrowUpRight size={14} aria-hidden="true" /></button>
              : id.startsWith('conversation:') && onOpenSession ? <button className="knowledge-map-open-related" type="button" aria-label={t('{0} öffnen', item.title)} onClick={() => onOpenSession(id.slice('conversation:'.length))}><ArrowUpRight size={14} aria-hidden="true" /></button>
                : id.startsWith('note:') && onOpenNote ? <button className="knowledge-map-open-related" type="button" aria-label={t('{0} öffnen', item.title)} onClick={() => onOpenNote(id.slice(5))}><ArrowUpRight size={14} aria-hidden="true" /></button> : null}
          </li>)}</ul> : <p>{t('Für diese Quelle ist in diesem Ausschnitt keine Beziehung gespeichert.')}</p>}
          <button type="button" className="knowledge-map-clear" onClick={() => { setSelectedId(''); setSelectionHistory([]); if (focusedNetwork) setNetworkScope('all'); }}>{focusedNetwork ? t('Gesamtbild zeigen') : t('Auswahl aufheben')}</button>
        </div> : null}
        {(selectedCard || selectedRun) && <KnowledgeTopics snapshot={snapshot}
          cardId={(selectedCard ?? selectedRun!.card).id} onInspect={id => { showTask(id); toolbar.current?.focus(); }} />}
        <details className="knowledge-map-list" ref={sourceListRef} open={listOpen} onToggle={(event) => setListOpen(event.currentTarget.open)}><summary>{t('Quellen als Liste ({0})', listItems.length)}</summary><label className="knowledge-map-list-search"><Search size={14} aria-hidden="true" /><input aria-label={t('Graphquellen filtern')} value={listQuery} onChange={(event) => setListQuery(event.target.value)} placeholder={t('Quelle finden…')} /></label><ul onKeyDown={onListKeyDown}>{listGroups.map((group) => { const items = visibleListItems.filter((item) => item.group === group); return items.length ? <li className="knowledge-map-list-group" key={group}><h4>{t(group)} <small>{items.length}</small></h4><ul>{items.map((item) => <li key={item.id}><button type="button" aria-current={inspectedId === item.id ? 'true' : undefined} onClick={() => inspectSource(item.id)}>{item.caption ? <AgentCaption caption={item.caption} /> : item.title}</button></li>)}</ul></li> : null; })}{visibleListItems.length === 0 ? <li className="knowledge-map-list-none">{t('Keine Quelle in diesem Ausschnitt gefunden.')}</li> : null}</ul></details>
      </aside>
    </div> : !indexLoading ? <p className="knowledge-map-empty">{layer === 'code' ? fileQuery ? t('Keine indexierte Datei passt zu diesem Pfad.') : t('Für dieses Projekt ist noch kein Git-Quellstand indexiert.') : filtered ? filterText('Keine Arbeitsquellen passen zu diesen Filtern.') : t('Noch keine gespeicherten Aufgaben oder Git-Quellen.')}</p> : null}
    <div className="knowledge-map-pagination"><span>{t('Aufgaben {0}/{1}', map.page + 1, map.pages)}{map.hiddenSessions ? ` · ${t('{0} ältere Läufe ausgeblendet', map.hiddenSessions)}` : ''}{map.hiddenReferences ? ` · ${t('{0} weitere Dateibezüge ausgeblendet', map.hiddenReferences)}` : ''}{layer !== 'work' && indexed ? ` · ${t('{0}/{1} Dateien im Ausschnitt', shownCodeFiles.length, indexed.totalCodeFiles)}` : ''}</span><div><button className="icon-button" type="button" aria-label={t('Neuere Aufgaben zeigen')} disabled={map.page === 0} onClick={() => changePage(map.page - 1)}><ArrowLeft size={16} /></button><button className="icon-button" type="button" aria-label={t('Weitere Aufgaben zeigen')} disabled={map.page >= map.pages - 1} onClick={() => changePage(map.page + 1)}><ArrowRight size={16} /></button></div></div>
  </div>;
}

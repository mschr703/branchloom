import { useSketchEditor, SketchTextEditor, noteText, noteFields } from './SketchTextEditor';
import { EdgeAppearancePicker, useWhiteboardConnector, useWhiteboardLabels, whiteboardPorts } from './WhiteboardConnector';
import { WhiteboardTools } from './WhiteboardTools';
import { WhiteboardFreeLineLayer } from './WhiteboardFreeLineLayer';
import { LocalAttachmentLabel, sharedBoxGeometry, sharedGeometry, sharedGeometryTypes, TeamWhiteboardChecklist } from './TeamWhiteboardProjection';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Background, Controls, Handle, MarkerType, Position, ReactFlow, SelectionMode, useNodesState, type Edge, type Node, type NodeProps, type ReactFlowInstance } from '@xyflow/react';
import { Focus, RefreshCw, Trash2 } from 'lucide-react';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import { projectMemberColor } from '../../shared/team-member-color';
import type { WhiteboardNodeShape } from '../../shared/types';
import type { TeamPlanRequest, TeamWhiteboardNode, TeamWhiteboardOperation, TeamWhiteboardPromotionPreview, TeamWhiteboardSelectionMember, TeamWhiteboardSnapshot } from '../../shared/team-whiteboard';
import { TeamPlanBundleComposer } from './TeamPlanBundleComposer';
import { TeamWhiteboardAiDiscussion } from './TeamWhiteboardAiDiscussion';
import '@xyflow/react/dist/style.css';
import './team-shared-whiteboard.css';
import './team-member-color.css';

const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);
const shapes: Array<{ id: WhiteboardNodeShape; label: string }> = [
  { id: 'card', label: 'Bereich' }, { id: 'step', label: 'Schritt' }, { id: 'decision', label: 'Entscheidung' },
  { id: 'document', label: 'Dokument' }, { id: 'note', label: 'Notiz' }, { id: 'text', label: 'Text' },
];
const shapeDragType = 'application/x-branchloom-team-whiteboard-shape';
const draftNodeId = 'team-whiteboard-new-draft';
const selectionTimeoutMs = 15_000;
type NodeFields = Pick<TeamWhiteboardNode, 'title' | 'description' | 'x' | 'y' | 'shape'>;
type NodeDraft = NodeFields & { id: string; expectedRevision: number; base: NodeFields };
type Pending = { mutationId: string; operation: TeamWhiteboardOperation };
type OutboxItem = Awaited<ReturnType<typeof window.studio.pendingTeamWhiteboardMutations>>[number];
type RequestNotice = { id: string; mutationId: string; preview: TeamWhiteboardPromotionPreview };

function matchesSubmission(request: TeamPlanRequest, memberId: string, mutationId: string, preview: TeamWhiteboardPromotionPreview) {
  return request.requesterId === memberId && request.projectId === preview.projectId && request.requestMutationId === mutationId &&
    request.nodeId === preview.nodeId && request.sourceRevision === preview.sourceRevision &&
    request.targetColumnId === preview.targetColumnId && (request.existingCardId ?? null) === preview.cardId &&
    (request.previewToken === undefined || request.previewToken === preview.previewToken);
}

function RequestFeedback({ request, onOpenCard }: { request: TeamPlanRequest; onOpenCard?: (cardId: string) => void }) {
  const { status, reason, cardId, existingCardId } = request;
  if (status === 'pending') return <p className="team-wb-notice team-wb-request-feedback" role="status">
    {existingCardId ? 'Verknüpfung beantragt. Die Prüfung steht noch aus.'
      : 'Antrag eingereicht. Die Prüfung steht aus – noch keine Karte und kein Agentenstart.'}
  </p>;
  return <div className="team-wb-notice team-wb-request-feedback" role="status">
    <strong>{status === 'approved' ? 'Dein Antrag wurde freigegeben.' : 'Dein Antrag wurde abgelehnt.'}</strong>
    {reason?.trim() && <bdi tabIndex={0}>{reason}</bdi>}
    {status === 'approved' && cardId && (!existingCardId || existingCardId === cardId) && onOpenCard &&
      <button type="button" className="text-button" onClick={() => onOpenCard(cardId)}>Freigegebene Karte öffnen</button>}
  </div>;
}

function outboxSummary(operation: TeamWhiteboardOperation): string {
  switch (operation.kind) {
    case 'create-node': return `Neue Box: ${operation.title}`;
    case 'update-node': return `Box ändern: ${operation.title ?? operation.id.slice(0, 8)}`;
    case 'delete-node': return `Box löschen: ${operation.id.slice(0, 8)}`;
    case 'create-edge': return 'Neue Verbindung';
    case 'update-edge': return `Verbindung ändern: ${operation.id.slice(0, 8)}`;
    case 'delete-edge': return `Verbindung löschen: ${operation.id.slice(0, 8)}`;
  }
}

function ConfirmRemoval({ label, disabled, onRemove }: { label: string; disabled: boolean; onRemove: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (disabled) setConfirm(false); }, [disabled]);
  function cancel() {
    setConfirm(false);
    requestAnimationFrame(() => trigger.current?.focus());
  }
  if (!confirm) return <button ref={trigger} type="button" className="team-wb-danger" disabled={disabled}
    onClick={() => setConfirm(true)}><Trash2 size={15} aria-hidden />{label} löschen</button>;
  return <div className="team-wb-remove" role="group" aria-label={label + ' löschen'} onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); }
  }}>
    <button type="button" autoFocus onClick={cancel}>Abbrechen</button>
    <button type="button" className="team-wb-danger" disabled={disabled}
      onClick={() => { setConfirm(false); onRemove(); }}>Für alle löschen</button>
  </div>;
}

function SharedBox({ data, isConnectable, sourcePosition, targetPosition }: NodeProps<Node<{ label: string; description: string; shape: WhiteboardNodeShape; editor?: ReactNode;
  checklist?: TeamWhiteboardNode['checklistItems']; checklistError?: boolean; localAttachment?: boolean }>>) {
  return <><Handle type="target" isConnectable={isConnectable} position={targetPosition ?? Position.Left} /><div className="team-wb-box-content">
    {data.editor ?? <strong>{data.localAttachment ? <LocalAttachmentLabel /> : data.label}</strong>}
    {data.description ? <small>{data.description}</small> : null}
    {data.checklist && <TeamWhiteboardChecklist compact items={data.checklist} error={data.checklistError} />}
  </div><Handle type="source" isConnectable={isConnectable} position={sourcePosition ?? Position.Right} /></>;
}
const nodeTypes = { sharedBox: SharedBox, ...sharedGeometryTypes };

function nodeFields(node: TeamWhiteboardNode): NodeFields {
  return { title: node.title, description: node.description, x: node.x, y: node.y, shape: node.shape };
}

function nodeDraft(node: TeamWhiteboardNode): NodeDraft {
  return { id: node.id, expectedRevision: node.revision, ...nodeFields(node), base: nodeFields(node) };
}

function rebaseNodeDraft(draft: NodeDraft, node: TeamWhiteboardNode): NodeDraft {
  const latest = nodeFields(node);
  const field = <K extends keyof NodeFields>(key: K) => {
    // Keep an edited field and its original base so a same-field host change
    // produces a visible conflict. Refresh every untouched field immediately.
    const locallyChanged = draft[key] !== draft.base[key] && draft[key] !== latest[key];
    return { value: locallyChanged ? draft[key] : latest[key], base: locallyChanged ? draft.base[key] : latest[key] };
  };
  const title = field('title'); const description = field('description');
  const x = field('x'); const y = field('y'); const shape = field('shape');
  const base = { title: title.base, description: description.base, x: x.base, y: y.base, shape: shape.base };
  const dirty = title.value !== base.title || description.value !== base.description || x.value !== base.x ||
    y.value !== base.y || shape.value !== base.shape;
  return { ...draft, title: title.value, description: description.value, x: x.value, y: y.value, shape: shape.value,
    base, expectedRevision: dirty ? draft.expectedRevision : node.revision };
}

function nodeDraftOperation(draft: NodeDraft): TeamWhiteboardOperation {
  const fields = {
    ...(draft.title !== draft.base.title ? { title: draft.title } : {}),
    ...(draft.description !== draft.base.description ? { description: draft.description } : {}),
    ...(draft.x !== draft.base.x ? { x: draft.x } : {}),
    ...(draft.y !== draft.base.y ? { y: draft.y } : {}),
    ...(draft.shape !== draft.base.shape ? { shape: draft.shape } : {}),
  };
  const base = {
    ...(fields.title !== undefined ? { title: draft.base.title } : {}),
    ...(fields.description !== undefined ? { description: draft.base.description } : {}),
    ...(fields.x !== undefined ? { x: draft.base.x } : {}),
    ...(fields.y !== undefined ? { y: draft.base.y } : {}),
    ...(fields.shape !== undefined ? { shape: draft.base.shape } : {}),
  };
  return { kind: 'update-node', id: draft.id, expectedRevision: draft.expectedRevision,
    ...fields, ...(Object.keys(fields).length ? { base } : {}) };
}

type TeamSharedWhiteboardProps = {
  workspaceId: string; projectId: string; memberId: string; board: CollaborativeTeamBoard | null; canEdit: boolean; canProposePlan?: boolean; canAcceptPlan?: boolean; onOpenCard?: (cardId: string) => void; openNodeId?: string | null;
  registerLeaveGuard?: (guard: () => boolean) => () => void;
  projectMembers?: TeamProjectMember[] | null;
};

export function TeamSharedWhiteboard(props: TeamSharedWhiteboardProps) {
  // A new scope must never start its heartbeat with the previous render's selected boxes.
  return <WhiteboardSession key={JSON.stringify([props.workspaceId, props.projectId, props.memberId])} {...props} />;
}

function WhiteboardSession({ workspaceId, projectId, memberId, board, canEdit, canProposePlan = false,
  canAcceptPlan = false, onOpenCard, openNodeId, registerLeaveGuard, projectMembers }: TeamSharedWhiteboardProps) {
  const [snapshot, setSnapshot] = useState<TeamWhiteboardSnapshot | null>(null);
  const [nodes, setNodes, changeSaved] = useNodesState<Node>([]);
  const [selectedId, setSelectedId] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const [selectedEdgeId, setSelectedEdgeId] = useState('');
  const [edgeBase, setEdgeBase] = useState<TeamWhiteboardSnapshot['edges'][number] | null>(null);
  const [draft, setDraft] = useState<NodeDraft | null>(null);
  const [newShape, setNewShape] = useState<WhiteboardNodeShape | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newPosition, setNewPosition] = useState({ x: 100, y: 100 });
  const [toolPaletteOpen, setToolPaletteOpen] = useState(false);
  const flowApi = useRef<ReactFlowInstance<Node, Edge> | null>(null);
  const { editing, setEditing, focusEditor, continueEditing, onNodesChange, measured, moving } = useSketchEditor(flowApi, draftNodeId, changeSaved);
  const newDraftRef = useRef({ title: newTitle, description: newDescription, shape: newShape });
  newDraftRef.current = { title: newTitle, description: newDescription, shape: newShape };
  const [edgeDraft, setEdgeDraft] = useState<{ sourceId: string; targetId: string; sourceRevision: number; targetRevision: number } | null>(null);
  const [edgeAppearance, setEdgeAppearance] = useState({ label: '', lineStyle: 'solid' as 'solid' | 'dashed', endMarker: 'arrow' as 'none' | 'arrow' });
  const [promotionColumnId, setPromotionColumnId] = useState('');
  const [promotionMode, setPromotionMode] = useState<'create' | 'link'>('create');
  const [promotionExistingCardId, setPromotionExistingCardId] = useState('');
  const [promotionPreview, setPromotionPreview] = useState<TeamWhiteboardPromotionPreview | null>(null);
  const [promotionMutationId, setPromotionMutationId] = useState('');
  const [promotionBusy, setPromotionBusy] = useState(false);
  const [promotionError, setPromotionError] = useState('');
  const [planRequests, setPlanRequests] = useState<TeamPlanRequest[] | null>(null);
  const planGeneration = useRef(0);
  const submissionVersion = useRef(0);
  const [requestMutationId, setRequestMutationId] = useState('');
  const [requestBusy, setRequestBusy] = useState(false);
  const [requestError, setRequestError] = useState('');
  const [requestPreview, setRequestPreview] = useState<TeamWhiteboardPromotionPreview | null>(null);
  const [bundlePending, setBundlePending] = useState(false);
  const promotionContextRef = useRef('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [unsentText, setUnsentText] = useState<{ title: string; description: string } | null>(null);
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [outboxLoading, setOutboxLoading] = useState(true);
  const [outboxError, setOutboxError] = useState('');
  const [outboxBusyId, setOutboxBusyId] = useState('');
  const [discardConfirmId, setDiscardConfirmId] = useState('');
  const outboxPoll = useRef(false);
  const outboxRequest = useRef(0);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<string | RequestNotice>('');
  const [connection, setConnection] = useState<'connecting' | 'live' | 'offline'>('connecting');
  const [selections, setSelections] = useState<TeamWhiteboardSelectionMember[]>([]);
  const [fallbackMembers, setFallbackMembers] = useState<TeamProjectMember[] | null>(null);
  useEffect(() => {
    if (projectMembers !== undefined || typeof window.studio.teamProjectMembers !== 'function') return;
    let active = true;
    setFallbackMembers(null);
    void window.studio.teamProjectMembers({ workspaceId, projectId })
      .then((roster) => { if (active) setFallbackMembers(roster); })
      .catch(() => { if (active) setFallbackMembers(null); });
    return () => { active = false; };
  }, [workspaceId, projectId, projectMembers]);
  const clientId = useRef(crypto.randomUUID());
  const openedNode = useRef('');
  const generation = useRef(0);
  const inFlightGeneration = useRef<number | null>(null);
  const queuedRefresh = useRef(false);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const boardRef = useRef(board);
  boardRef.current = board;

  const refresh = useCallback(async () => {
    const currentGeneration = generation.current;
    if (inFlightGeneration.current === currentGeneration) { queuedRefresh.current = true; return; }
    inFlightGeneration.current = currentGeneration;
    try {
      const next = await window.studio.teamWhiteboard({ workspaceId, projectId });
      if (currentGeneration !== generation.current) return;
      setSnapshot(next); setStale(false); if (!pendingRef.current) setError(''); setLoading(false);
      const availableIds = new Set(next.nodes.map((node) => node.id));
      let selectedNow = selectedIdsRef.current.filter((id) => availableIds.has(id));
      if (openNodeId && openedNode.current !== openNodeId) {
        openedNode.current = openNodeId;
        const target = next.nodes.find((node) => node.id === openNodeId);
        if (target) {
          selectedNow = [target.id];
          setSelectedId(target.id);
          draftRef.current = nodeDraft(target);
          setDraft(draftRef.current);
        } else setNotice('Die verknüpfte Box ist auf diesem Whiteboard nicht mehr verfügbar.');
      }
      if (selectedNow.length !== selectedIdsRef.current.length || selectedNow.some((id, i) => id !== selectedIdsRef.current[i])) {
        selectedIdsRef.current = selectedNow;
        setSelectedIds(selectedNow);
      }
      const localDraft = draftRef.current;
      if (localDraft) {
        const latest = next.nodes.find((node) => node.id === localDraft.id);
        if (latest) {
          draftRef.current = rebaseNodeDraft(localDraft, latest);
          setDraft((current) => {
            if (!current || current.id !== latest.id) return current;
            const rebased = rebaseNodeDraft(current, latest);
            draftRef.current = rebased;
            return JSON.stringify(rebased) === JSON.stringify(current) ? current : rebased;
          });
        }
      }
      setNodes(next.nodes.map((node: TeamWhiteboardNode) => { const localDraft = draftRef.current?.id === node.id ? draftRef.current : null;
        const cardId = node.reference?.kind === 'card' ? node.reference.cardId : null;
        return { id: node.id, position: localDraft ? { x: localDraft.x, y: localDraft.y } : { x: node.x, y: node.y },
        type: 'sharedBox', data: { label: cardId ? boardRef.current?.cards.find((card) => card.id === cardId)?.title ?? node.title : node.title,
          description: node.description, shape: node.shape, localAttachment: node.localAttachment,
          checklist: node.contentKind === 'checklist' ? node.checklistItems ?? [] : undefined, checklistError: node.checklistError },
        ...sharedBoxGeometry(node), draggable: node.planState === 'draft' && !node.localAttachment,
        ...(node.localAttachment && { connectable: false }),
        selectable: true, selected: selectedNow.includes(node.id),
      }; }));
    } catch (reason) {
      if (currentGeneration !== generation.current) return;
      setError(`${messageOf(reason)} · Angezeigter Stand ist möglicherweise veraltet.`); setLoading(false); setStale(true);
      // A stale or revoked snapshot must not leave a previously selected AI
      // source (and any answer based on it) shareable during reconnect.
      selectedIdsRef.current = []; setSelectedIds([]); setSelections([]);
      setNodes((current) => current.map((node) => ({ ...node, selected: false })));
      // Keep a dirty local edit visible. A failed or oversized initial snapshot never renders partial data.
    } finally {
      if (inFlightGeneration.current === currentGeneration) {
        inFlightGeneration.current = null;
        if (queuedRefresh.current && generation.current === currentGeneration) { queuedRefresh.current = false; void refresh(); }
      }
    }
  }, [workspaceId, projectId, openNodeId, setNodes]);

  const refreshOutbox = useCallback(async (): Promise<OutboxItem[] | null> => {
    const currentGeneration = generation.current;
    const request = ++outboxRequest.current;
    try {
      const items = await window.studio.pendingTeamWhiteboardMutations({ workspaceId, projectId });
      if (currentGeneration !== generation.current || request !== outboxRequest.current) return null;
      setOutbox(items); setOutboxError(''); setOutboxLoading(false);
      return items;
    } catch (reason) {
      if (currentGeneration === generation.current && request === outboxRequest.current) {
        setOutboxError(`Lokale ausstehende Änderungen können nicht gelesen werden: ${messageOf(reason)}`); setOutboxLoading(false);
      }
      return null;
    }
  }, [workspaceId, projectId]);

  useEffect(() => {
    generation.current++;
    queuedRefresh.current = false;
    openedNode.current = '';
    selectedIdsRef.current = [];
    setSnapshot(null); setNodes([]); setSelectedId(''); setSelectedIds([]); setSelectedEdgeId(''); setDraft(null);
    setNewShape(null); setEdgeDraft(null); setPending(null); setSelections([]); setError(''); setNotice('');
    setPromotionColumnId(''); setPromotionMode('create'); setPromotionExistingCardId('');
    setPromotionPreview(null); setPromotionMutationId(''); setPromotionError(''); setPromotionBusy(false);
    setBundlePending(false);
    setLoading(true); setStale(false); setConnection('connecting');
    void refresh();
    const watchId = crypto.randomUUID();
    let active = true;
    let selectionExpiry: ReturnType<typeof setTimeout> | undefined;
    const clearSelections = () => { clearTimeout(selectionExpiry); setSelections([]); };
    document.addEventListener('visibilitychange', clearSelections);
    const unsubscribe = window.studio.onTeamWhiteboardEvent((event) => {
      if (!active || event.watchId !== watchId) return;
      if ('type' in event && event.type === 'connected') { clearSelections(); setConnection('live'); void refresh(); return; }
      if ('type' in event && event.type === 'error') { clearSelections(); setConnection('offline'); setError(event.message); return; }
      if ('event' in event && event.event.type === 'revision') { void refresh(); return; }
      if ('event' in event && event.event.type === 'selection' && !document.hidden) {
        // A successful snapshot refresh alone cannot renew the separate stream's selection evidence.
        clearTimeout(selectionExpiry);
        const peers = event.event.members.filter((member) => member.memberId !== memberId && member.clientId !== clientId.current);
        setSelections(peers);
        if (peers.length) selectionExpiry = setTimeout(clearSelections, selectionTimeoutMs);
      }
    });
    void window.studio.startTeamWhiteboardWatch({ workspaceId, projectId, clientId: clientId.current, watchId })
      .catch((reason: unknown) => { if (active) { setConnection('offline'); setError(messageOf(reason)); } });
    const timer = setInterval(() => { if (active && !document.hidden) void refresh(); }, 5_000);
    return () => { active = false; generation.current++; clearInterval(timer); unsubscribe();
      clearTimeout(selectionExpiry); document.removeEventListener('visibilitychange', clearSelections);
      void window.studio.setTeamWhiteboardSelection({ workspaceId, projectId, clientId: clientId.current, nodeIds: [] }).catch(() => undefined);
      void window.studio.stopTeamWhiteboardWatch(watchId).catch(() => undefined); };
  }, [workspaceId, projectId, memberId, refresh, setNodes]);

  useEffect(() => {
    setOutbox([]); setOutboxLoading(true); setOutboxError(''); setOutboxBusyId(''); setDiscardConfirmId('');
    outboxPoll.current = true; void refreshOutbox().finally(() => { outboxPoll.current = false; });
    const timer = setInterval(() => { if (!document.hidden && !outboxPoll.current) {
      outboxPoll.current = true; void refreshOutbox().finally(() => { outboxPoll.current = false; });
    } }, 5_000);
    return () => { clearInterval(timer); outboxRequest.current++; };
  }, [workspaceId, projectId, refreshOutbox]);

  useEffect(() => {
    const scope = ++planGeneration.current;
    setPlanRequests(null); setRequestMutationId(''); setRequestBusy(false); setRequestError(''); setRequestPreview(null);
    setNotice(previous => typeof previous === 'string' ? previous : '');
    if (!canProposePlan || canAcceptPlan) return;
    let reading = false;
    const load = async () => {
      if (reading) return;
      reading = true;
      const version = submissionVersion.current;
      try {
        const next = await window.studio.listTeamPlanRequests({ workspaceId, projectId, expectedMemberId: memberId });
        if (scope === planGeneration.current && version === submissionVersion.current)
          setPlanRequests(next.filter(request => request.projectId === projectId && request.requesterId === memberId));
      } catch {
        if (scope === planGeneration.current) setPlanRequests(null);
      } finally { reading = false; }
    };
    void load();
    const timer = setInterval(() => { if (!document.hidden) void load(); }, 5_000);
    return () => { planGeneration.current++; clearInterval(timer); };
  }, [workspaceId, projectId, memberId, canProposePlan, canAcceptPlan, refresh]);

  useEffect(() => {
    if (requestBusy || !requestMutationId || !requestPreview) return;
    const confirmed = planRequests?.find(request => matchesSubmission(request, memberId, requestMutationId, requestPreview));
    if (confirmed) { setRequestMutationId(''); setRequestPreview(null); setRequestError('');
      setNotice({ id: confirmed.id, mutationId: requestMutationId, preview: requestPreview }); }
  }, [planRequests, memberId, requestBusy, requestMutationId, requestPreview]);

  useEffect(() => {
    if (!snapshot || connection !== 'live') return;
    const heartbeat = () => { if (!document.hidden) void window.studio.setTeamWhiteboardSelection({ workspaceId, projectId,
      clientId: clientId.current, nodeIds: selectedIds }).catch(() => undefined); };
    heartbeat();
    const timer = setInterval(heartbeat, 5_000);
    return () => clearInterval(timer);
  }, [workspaceId, projectId, selectedIds, Boolean(snapshot), connection]);

  // Several windows may belong to one person. Only aim at boxes in the current authorized snapshot.
  const peers = useMemo(() => {
    if (!snapshot || stale || connection !== 'live' || !selections.length) return [];
    const ids = new Set(snapshot.nodes.map((node) => node.id));
    const byMember = new Map<string, { memberId: string; displayName: string; nodeIds: Set<string> }>();
    for (const { memberId, displayName, nodeIds } of selections) {
      const peer = byMember.get(memberId) ?? { memberId, displayName, nodeIds: new Set<string>() };
      for (const id of nodeIds) if (ids.has(id)) peer.nodeIds.add(id);
      byMember.set(memberId, peer);
    }
    return [...byMember.values()].sort((a, b) => Number(b.nodeIds.size > 0) - Number(a.nodeIds.size > 0));
  }, [selections, snapshot, stale, connection]);
  const highlightedNodes = useMemo(() => {
    if (!peers.length) return nodes;
    const selected = new Set(peers.flatMap((peer) => [...peer.nodeIds]));
    return nodes.map((node) => selected.has(node.id) ? { ...node, className: `${node.className} remote-selected` } : node);
  }, [nodes, peers]);

  const selected = snapshot?.nodes.find((node) => node.id === selectedId);
  const selectedEdge = snapshot?.edges.find((edge) => edge.id === selectedEdgeId);
  const linkedCardId = selected?.reference?.kind === 'card' ? selected.reference.cardId : null;
  const existingCard = promotionMode === 'link' ? board?.cards.find((card) => card.id === promotionExistingCardId) : null;
  const selectedTargetColumnId = promotionMode === 'link' ? existingCard?.columnId ?? '' : promotionColumnId;
  const selectedExistingCardId = promotionMode === 'link' ? promotionExistingCardId : null;
  const remoteForSelected = peers.filter((member) => member.nodeIds.has(selectedId));
  const colorMembers = projectMembers === undefined ? fallbackMembers : projectMembers;
  const writable = canEdit && !stale;
  const selectedEditable = writable && selected?.planState === 'draft' && !selected.localAttachment;
  promotionContextRef.current = `${selectedId}:${selected?.revision ?? ''}:${selectedTargetColumnId}:${selectedExistingCardId ?? ''}`;
  const canPromote = Boolean(canAcceptPlan && selected?.planState === 'draft' && !selected.reference && !selected.localAttachment &&
    (selected.shape === 'card' || selected.shape === 'step') && board?.columns.length && !stale);
  const ownRequests = canProposePlan && !canAcceptPlan && !stale && snapshot?.projectId === projectId ? planRequests : null;
  const existingRequest = ownRequests?.find(request =>
    selected?.planState === 'draft' && request.nodeId === selected.id && request.status === 'pending');
  // A bounded list may omit an older request. Only the matching row can establish its decision.
  const feedback = typeof notice === 'string' ? undefined : ownRequests?.find(request =>
    request.nodeId === selected?.id && request.id === notice.id &&
    (existingRequest ? existingRequest.id === request.id : request.status !== 'pending') &&
    matchesSubmission(request, memberId, notice.mutationId, notice.preview));
  const canRequestPlan = Boolean(ownRequests && !existingRequest && feedback?.status !== 'approved' &&
    selected?.planState === 'draft' && !selected.reference && !selected.localAttachment && (selected.shape === 'card' || selected.shape === 'step') && board?.columns.length);
  const edgeAppearanceDirty = Boolean(edgeBase && edgeBase.id === selectedEdgeId && (edgeAppearance.label !== edgeBase.label ||
    edgeAppearance.lineStyle !== edgeBase.lineStyle || edgeAppearance.endMarker !== edgeBase.endMarker));
  const edgeConflict = edgeAppearanceDirty && (!writable || edgeBase?.revision !== selectedEdge?.revision);
  useEffect(() => {
    if (!selectedEdge || edgeAppearanceDirty || selectedEdge.revision === edgeBase?.revision) return;
    setEdgeBase(selectedEdge);
    setEdgeAppearance({ label: selectedEdge.label, lineStyle: selectedEdge.lineStyle, endMarker: selectedEdge.endMarker });
  }, [selectedEdge, edgeBase, edgeAppearanceDirty]);
  const dirtyDraft = Boolean(draft && (draft.title !== draft.base.title || draft.description !== draft.base.description ||
    draft.x !== draft.base.x || draft.y !== draft.base.y || draft.shape !== draft.base.shape));
  const requestPreviewCurrent = Boolean(requestPreview && selected && requestPreview.nodeId === selected.id &&
    requestPreview.sourceRevision === selected.revision && requestPreview.targetColumnId === selectedTargetColumnId &&
    requestPreview.cardId === selectedExistingCardId &&
    !pending && !dirtyDraft);
  const promotionCurrent = Boolean(promotionPreview && selected && promotionPreview.nodeId === selected.id &&
    promotionPreview.sourceRevision === selected.revision && promotionPreview.targetColumnId === selectedTargetColumnId &&
    promotionPreview.cardId === selectedExistingCardId &&
    !pending && !dirtyDraft);
  const unsaved = Boolean(unsentText || pending || promotionBusy || promotionMutationId || requestBusy || requestMutationId || bundlePending || dirtyDraft || edgeAppearanceDirty || (newShape && (newTitle.trim() || newDescription.trim())) || edgeDraft?.sourceId || edgeDraft?.targetId);
  const mayLeave = useCallback(() => {
    if (!unsaved) return true;
    if (unsentText) return false;
    if (newShape && newTitle.trim() && writable && !busy && !pending) {
      void submit({ kind: 'create-node', shape: newShape, title: newTitle.trim(), description: newDescription.trim(), ...newPosition }, true);
      return false;
    }
    if (dirtyDraft && draft && selectedEditable && !busy && !pending && draft.title.trim()) {
      void submit(nodeDraftOperation(draft), true);
      return false;
    }
    if (busy) return false;
    if (pending) { setNotice('Änderung nicht bestätigt. Erneut senden oder den Entwurf bewusst verwerfen.'); return false; }
    setNotice('Es gibt einen nicht gespeicherten Entwurf. Speichern oder „Entwurf verwerfen“ wählen.');
    return false;
  }, [unsaved, unsentText, newShape, newTitle, newDescription, newPosition, writable, busy, pending, dirtyDraft, draft, selectedEditable]);
  useLayoutEffect(() => registerLeaveGuard?.(mayLeave), [registerLeaveGuard, mayLeave]);
  const wbLabels = useWhiteboardLabels();
  const connectionLabel = useRef<HTMLInputElement>(null);
  const linkNodes = (snapshot?.nodes ?? []).filter(node => !node.localAttachment).map(node => {
    const cardId = node.reference?.kind === 'card' ? node.reference.cardId : null;
    return { id: node.id, revision: node.revision,
      title: (cardId && board?.cards.find(card => card.id === cardId)?.title) || node.title };
  });
  const firstEndpoint = linkNodes.find(node => node.id === edgeDraft?.sourceId);
  const lastEndpoint = linkNodes.find(node => node.id === edgeDraft?.targetId);
  const currentLink = edgeDraft && firstEndpoint?.revision === edgeDraft.sourceRevision
    && lastEndpoint?.revision === edgeDraft.targetRevision
    && !snapshot?.edges.some(item => item.sourceId === edgeDraft.sourceId && item.targetId === edgeDraft.targetId);
  function cancelConnection() {
    if (busy || pending) return;
    setEdgeDraft(null); setSelectedIds([]); setNotice('');
  }
  const connector = useWhiteboardConnector({
    projectId, enabled: writable && !busy && !unsaved && !newShape,
    nodes: linkNodes, edges: snapshot?.edges ?? [], draft: edgeDraft, flowApi,
    focusLabel: () => { connectionLabel.current?.scrollIntoView?.({ block: 'nearest' }); connectionLabel.current?.focus(); },
    onReady: ({ source, target }) => {
      const first = linkNodes.find(node => node.id === source);
      const last = linkNodes.find(node => node.id === target);
      if (!first || !last || !mayLeave()) return;
      setEdgeDraft({ sourceId: source, targetId: target, sourceRevision: first.revision, targetRevision: last.revision });
      setEdgeAppearance({ label: '', lineStyle: 'solid', endMarker: 'arrow' });
      setEditing(''); setSelectedId(''); setSelectedEdgeId(''); setSelectedIds([]); setDraft(null);
      setToolPaletteOpen(false); setNotice('');
    },
    cancelDraft: edgeDraft && !busy && !pending ? () => {
      if ((!edgeAppearance.label.trim() && edgeAppearance.lineStyle === 'solid' && edgeAppearance.endMarker === 'arrow') || window.confirm('Verbindungsentwurf verwerfen?')) cancelConnection();
    } : undefined,
  });
  const flowEdges = useMemo<Edge[]>(() => {
    const edges: Edge[] = (snapshot?.edges ?? []).map(edge => ({
      id: edge.id, source: edge.sourceId, target: edge.targetId,
      label: edge.label || undefined, type: 'straight', className: `team-wb-edge ${edge.lineStyle}`,
      markerEnd: edge.endMarker === 'arrow' ? { type: MarkerType.ArrowClosed } : undefined,
    }));
    if (edgeDraft && currentLink) edges.push({ id: 'team-whiteboard-unsaved-edge', type: 'straight',
      source: edgeDraft.sourceId, target: edgeDraft.targetId, label: edgeAppearance.label || undefined,
      className: `team-wb-edge wb-unsaved-edge ${edgeAppearance.lineStyle}`, selectable: false,
      markerEnd: edgeAppearance.endMarker === 'arrow' ? { type: MarkerType.ArrowClosed, color: 'var(--accent)' } : undefined });
    return edges;
  }, [snapshot, edgeDraft, edgeAppearance, currentLink]);
  const editableNodes = useMemo(() => {
    if (!selectedEditable || linkedCardId || !draft || draft.id !== selectedId || editing !== selectedId) return highlightedNodes;
    const multiline = draft.shape === 'note' || draft.shape === 'text';
    return highlightedNodes.map((node) => node.id !== selectedId ? node : { ...node,
      data: { ...node.data, description: multiline ? '' : draft.description,
        editor: <SketchTextEditor value={draft} multiline={multiline} readOnly={Boolean(pending) && !busy} focusEditor={focusEditor}
          onChange={(fields) => setDraft((current) => current?.id === node.id ? { ...current, ...fields } : current)}
          onFinish={() => setEditing('')} /> } });
  }, [selectedEditable, linkedCardId, draft, selectedId, editing, highlightedNodes, pending, busy, focusEditor]);
  const boxes = useMemo<Node[]>(() => newShape ? [...highlightedNodes, { id: draftNodeId, type: 'sharedBox', measured, position: moving ?? newPosition,
    className: `team-wb-node team-wb-new-draft shape-${newShape}`, selectable: false, connectable: false, draggable: writable && !busy && !pending,
    data: { label: newTitle, description: '', shape: newShape, editor: newShape === 'note' || newShape === 'text'
      ? <textarea ref={focusEditor} className="team-wb-inline-input nodrag nopan" readOnly={!writable || (!!pending && !busy)} aria-label={`${shapes.find((item) => item.id === newShape)?.label} schreiben`}
          placeholder="Hier schreiben…" rows={3} maxLength={2121} value={noteText({ title: newTitle, description: newDescription })}
          onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}
          onChange={(event) => { const fields = noteFields(event.currentTarget.value);
            setNewTitle(fields.title); setNewDescription(fields.description); }} />
      : <input ref={focusEditor} className="team-wb-inline-input nodrag nopan" readOnly={!writable || (!!pending && !busy)} aria-label={`${shapes.find((item) => item.id === newShape)?.label} beschriften`}
          placeholder={`${shapes.find((item) => item.id === newShape)?.label} beschriften…`} maxLength={120} value={newTitle}
          onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}
          onChange={(event) => setNewTitle(event.currentTarget.value)} /> } }] : editableNodes,
    [highlightedNodes, editableNodes, focusEditor, measured, moving, newShape, newPosition, newTitle, newDescription, writable, busy, pending]);
  const geometry = useMemo(() => snapshot ? sharedGeometry(snapshot) : [], [snapshot]);
  const canvasNodes = useMemo(() => {
    const links = snapshot?.edges ?? [];
    const ports = whiteboardPorts(snapshot?.nodes ?? [], edgeDraft && currentLink ? [...links, edgeDraft] : links);
    return [...geometry, ...boxes.map(box => ({ ...box, ...ports.get(box.id),
      draggable: box.draggable && (box.id === draftNodeId || (!unsaved && !connector.picking && !busy && writable)) }))];
  }, [snapshot, edgeDraft, currentLink, geometry, boxes, connector.picking, unsaved, busy, writable]);

  useEffect(() => {
    if (!newShape || !newTitle.trim() || !writable || busy || pending) return;
    const timer = window.setTimeout(() => { void submit({ kind: 'create-node', shape: newShape, title: newTitle.trim(),
      description: newDescription.trim(), ...newPosition }, true); }, 700);
    return () => window.clearTimeout(timer);
  }, [newShape, newTitle, newDescription, newPosition, writable, busy, pending, workspaceId, projectId]);

  useEffect(() => {
    if (!draft || !dirtyDraft || !selectedEditable || busy || pending || !draft.title.trim()
      || !Number.isFinite(draft.x) || !Number.isFinite(draft.y)) return;
    const timer = window.setTimeout(() => { void submit(nodeDraftOperation(draft), true); }, 700);
    return () => window.clearTimeout(timer);
  }, [draft, dirtyDraft, selectedEditable, busy, pending, workspaceId, projectId]);

  function placeShape(shape: WhiteboardNodeShape, point?: { x: number; y: number }) {
    if (!writable || busy || pending || !mayLeave()) return;
    const canvas = document.querySelector('.team-wb-canvas .react-flow')?.getBoundingClientRect();
    const position = flowApi.current?.screenToFlowPosition(point ?? { x: (canvas?.left ?? 0) + (canvas?.width ?? 600) / 2,
      y: (canvas?.top ?? 0) + (canvas?.height ?? 400) / 2 });
    setNewPosition({ x: Math.round((position?.x ?? 200) - 100), y: Math.round((position?.y ?? 150) - 45) });
    setEditing(''); setNewShape(shape); setNewTitle(''); setNewDescription(''); setToolPaletteOpen(false);
    setSelectedId(''); setSelectedIds([]); setSelectedEdgeId(''); setEdgeDraft(null); setPending(null); setNotice('');
  }

  function chooseNode(node: TeamWhiteboardNode) {
    if (!mayLeave()) return;
    setSelectedId(node.id); setSelectedIds([node.id]); setSelectedEdgeId(''); setNewShape(null); setEdgeDraft(null); setPending(null); setNotice(''); setToolPaletteOpen(false);
    setDraft(nodeDraft(node));
    setPromotionPreview(null); setPromotionMutationId(''); setPromotionError(''); setPromotionColumnId('');
    setPromotionMode('create'); setPromotionExistingCardId('');
    setRequestMutationId(''); setRequestError(''); setRequestPreview(null);
  }

  async function submitPlanRequest() {
    if (!canRequestPlan || !requestPreviewCurrent || !requestPreview || !selected || !selectedTargetColumnId || requestBusy || pending || dirtyDraft) return;
    const scope = planGeneration.current;
    const nodeId = selected.id;
    const revision = selected.revision;
    const targetColumnId = selectedTargetColumnId;
    const previewToken = requestPreview.previewToken;
    const mutationId = requestMutationId || crypto.randomUUID();
    setRequestMutationId(mutationId); setRequestBusy(true); setRequestError(''); setNotice('');
    try {
      const result = await window.studio.submitTeamPlanRequest({ workspaceId, projectId, nodeId,
        targetColumnId, sourceRevision: revision, previewToken, mutationId,
        existingCardId: requestPreview.cardId });
      if (planGeneration.current !== scope) return;
      const { request } = result;
      if (!matchesSubmission(request, memberId, mutationId, requestPreview)) throw new Error('Die Antwort gehört zu einem anderen Entwurf.');
      submissionVersion.current++;
      setRequestMutationId(''); setRequestPreview(null);
      setPlanRequests(current => {
        // A poll can already have lost access or seen a decision while the reply was in flight.
        if (!current || current.some(item => item.id === request.id && item.status !== 'pending' &&
          matchesSubmission(item, memberId, mutationId, requestPreview))) return current;
        return [request, ...current.filter(item => item.id !== request.id)];
      });
      setNotice({ id: request.id, mutationId, preview: requestPreview });
    } catch (reason) {
      if (planGeneration.current !== scope) return;
      const message = messageOf(reason);
      setRequestError(`${message} ${/changed|stale|409|revision/i.test(message) ? 'Stand neu laden und Antrag erneut prüfen.' : 'Bei unklarer Antwort denselben Antrag erneut senden.'}`);
      if (/changed|stale|409|revision/i.test(message)) { setRequestMutationId(''); setRequestPreview(null); }
    } finally { if (planGeneration.current === scope) setRequestBusy(false); }
  }

  async function previewPlanRequest() {
    if (!canRequestPlan || !selected || !selectedTargetColumnId || requestBusy || pending || dirtyDraft) return;
    const scope = planGeneration.current;
    const expectedContext = promotionContextRef.current;
    const nodeId = selected.id;
    const sourceRevision = selected.revision;
    const targetColumnId = selectedTargetColumnId;
    const existingCardId = selectedExistingCardId;
    setRequestBusy(true); setRequestError(''); setRequestPreview(null); setRequestMutationId('');
    try {
      const preview = await window.studio.previewTeamPlanRequest({ workspaceId, projectId,
        nodeId, targetColumnId, existingCardId });
      if (planGeneration.current !== scope || promotionContextRef.current !== expectedContext) return;
      if (preview.projectId !== projectId || preview.nodeId !== nodeId ||
        preview.targetColumnId !== targetColumnId || preview.sourceRevision !== sourceRevision ||
        preview.cardId !== existingCardId)
        throw new Error('Die Skizze wurde geändert. Bitte neu laden und erneut prüfen.');
      setRequestPreview(preview);
    } catch (reason) {
      if (planGeneration.current === scope && promotionContextRef.current === expectedContext)
        setRequestError(`${messageOf(reason)} Stand neu laden und Vorschau erneut prüfen.`);
    } finally { if (planGeneration.current === scope) setRequestBusy(false); }
  }

  async function previewPromotion() {
    if (!canPromote || !selected || !selectedTargetColumnId || promotionBusy || pending || dirtyDraft) return;
    const currentGeneration = generation.current;
    const nodeId = selected.id;
    const sourceRevision = selected.revision;
    const targetColumnId = selectedTargetColumnId;
    const existingCardId = selectedExistingCardId;
    const expectedContext = promotionContextRef.current;
    setPromotionBusy(true); setPromotionError(''); setPromotionPreview(null); setPromotionMutationId('');
    try {
      const preview = await window.studio.previewTeamWhiteboardPromotion({ workspaceId, projectId, nodeId,
        targetColumnId, existingCardId });
      if (generation.current !== currentGeneration || promotionContextRef.current !== expectedContext) return;
      if (preview.sourceRevision !== sourceRevision || preview.cardId !== existingCardId ||
        preview.targetColumnId !== targetColumnId)
        throw new Error('Die Skizze oder Karte wurde geändert. Bitte neu laden und erneut prüfen.');
      setPromotionPreview(preview);
    } catch (reason) { if (generation.current === currentGeneration) setPromotionError(messageOf(reason)); }
    finally { if (generation.current === currentGeneration) setPromotionBusy(false); }
  }

  async function acceptPromotion() {
    if (!promotionCurrent || !promotionPreview || promotionBusy || !canPromote) return;
    const currentGeneration = generation.current;
    const mutationId = promotionMutationId || crypto.randomUUID();
    setPromotionMutationId(mutationId); setPromotionBusy(true); setPromotionError('');
    try {
      const result = await window.studio.acceptTeamWhiteboardPromotion({ workspaceId, projectId,
        nodeId: promotionPreview.nodeId, targetColumnId: promotionPreview.targetColumnId,
        previewToken: promotionPreview.previewToken, mutationId,
        existingCardId: promotionPreview.cardId });
      if (generation.current !== currentGeneration) return;
      setPromotionPreview(null); setPromotionMutationId(''); setPromotionError('');
      setNotice(`${promotionPreview.mode === 'link' ? 'Bestehende Karte verknüpft' : 'Karte erstellt'} (#${result.cardId.slice(0, 8)}). Kein Agent wurde gestartet.`);
      await refresh();
    } catch (reason) {
      if (generation.current !== currentGeneration) return;
      const message = messageOf(reason);
      setPromotionError(`${message} ${/changed|reload|409/i.test(message) ? 'Stand neu laden und Vorschau erneut prüfen.' : 'Bei unklarer Antwort kann dieselbe Freigabe erneut gesendet werden.'}`);
      if (/changed|reload|409/i.test(message)) { setPromotionPreview(null); setPromotionMutationId(''); }
    } finally { if (generation.current === currentGeneration) setPromotionBusy(false); }
  }

  function promotionTargetFields(disabled: boolean) {
    const invalidate = () => { setPromotionPreview(null); setPromotionMutationId(''); setPromotionError('');
      setRequestPreview(null); setRequestMutationId(''); setRequestError(''); };
    return <><label>Board-Ziel<select value={promotionMode} disabled={disabled} onChange={(event) => {
      setPromotionMode(event.currentTarget.value as 'create' | 'link'); invalidate(); }}>
      <option value="create">Neue Karte anlegen</option><option value="link">Bestehende Karte verknüpfen</option>
    </select></label>
      {promotionMode === 'create' ? <label>Zielspalte<select value={promotionColumnId} disabled={disabled}
        onChange={(event) => { setPromotionColumnId(event.currentTarget.value); invalidate(); }}><option value="">Spalte wählen</option>
        {board?.columns.filter((column) => !column.startsAgent).map((column) =>
          <option key={column.id} value={column.id}>{column.name}</option>)}</select></label>
        : <label>Vorhandene Karte<select value={promotionExistingCardId} disabled={disabled}
          onChange={(event) => { setPromotionExistingCardId(event.currentTarget.value); invalidate(); }}>
          <option value="">Karte wählen</option>{board?.cards.map((card) => <option key={card.id} value={card.id}>
            {card.title} · #{card.id.slice(0, 8)}</option>)}</select></label>}
      {promotionMode === 'link' && board?.truncated ? <small>Der Board-Ausschnitt ist begrenzt. Weitere Karten können hier fehlen.</small> : null}
    </>;
  }

  async function retryOutbox(item: OutboxItem) {
    if (!canEdit || stale || connection !== 'live' || busy || outboxBusyId) return;
    const currentGeneration = generation.current;
    setOutboxBusyId(item.mutationId); setOutboxError(''); setNotice('');
    try {
      await window.studio.mutateTeamWhiteboard({ workspaceId, projectId, mutationId: item.mutationId, operation: item.operation });
      if (generation.current !== currentGeneration) return;
      setNotice('Host hat die Änderung bestätigt.');
      await Promise.all([refreshOutbox(), refresh()]);
    } catch (reason) {
      if (generation.current !== currentGeneration) return;
      await refreshOutbox();
      if (generation.current === currentGeneration) setOutboxError(`${messageOf(reason)} · Die Änderung bleibt lokal ausstehend. Bei Konflikt zuerst den Host-Stand prüfen.`);
    } finally { if (generation.current === currentGeneration) setOutboxBusyId(''); }
  }

  async function discardOutbox(item: OutboxItem) {
    if (busy || outboxBusyId || discardConfirmId !== item.mutationId) return;
    const currentGeneration = generation.current;
    setOutboxBusyId(item.mutationId); setOutboxError('');
    try {
      await window.studio.discardTeamWhiteboardMutation({ workspaceId, projectId, mutationId: item.mutationId });
      if (generation.current !== currentGeneration) return;
      setDiscardConfirmId(''); setNotice('Nur die lokale ausstehende Änderung wurde verworfen. Der bestätigte Whiteboard-Stand bleibt erhalten.');
      await Promise.all([refreshOutbox(), refresh()]);
    } catch (reason) { if (generation.current === currentGeneration) setOutboxError(`Lokale Änderung konnte nicht verworfen werden: ${messageOf(reason)}`); }
    finally { if (generation.current === currentGeneration) setOutboxBusyId(''); }
  }

  async function submit(operation: TeamWhiteboardOperation, automatic = false) {
    if (!writable || busy) return;
    const submittedText = operation.kind === 'create-node' ? newDraftRef.current : draftRef.current;
    const next = pendingRef.current?.operation.kind === operation.kind && JSON.stringify(pendingRef.current.operation) === JSON.stringify(operation)
      ? pendingRef.current : { mutationId: crypto.randomUUID(), operation };
    pendingRef.current = next; setPending(next); setBusy(true); setError(''); setNotice('');
    try {
      const result = await window.studio.mutateTeamWhiteboard({ workspaceId, projectId, mutationId: next.mutationId, operation: next.operation });
      if (generation.current !== scope) return;
      setPending(null); pendingRef.current = null; setNewShape(null); setEdgeDraft(null);
      if (operation.kind === 'update-edge' || operation.kind === 'delete-edge') setSelectedEdgeId('');
      if (automatic && result.node) {
        if (operation.kind === 'create-node') {
          continueEditing(result.node.id);
          const latest = newDraftRef.current;
          const nextDraft = { ...nodeDraft(result.node), title: latest.title, description: latest.description };
          draftRef.current = nextDraft; setDraft(nextDraft); setSelectedId(result.node.id); setSelectedIds([result.node.id]);
        } else if (operation.kind === 'update-node') {
          const current = draftRef.current;
          // The host just accepted this write. A subsequent keystroke must use that
          // accepted field as its base, not the revision before our own write.
          const rebased = current?.id === result.node.id ? rebaseNodeDraft({ ...current,
            base: { ...current.base, ...(operation.title !== undefined && { title: result.node.title }),
              ...(operation.description !== undefined && { description: result.node.description }) },
            expectedRevision: result.node.revision,
          }, result.node) : nodeDraft(result.node);
          draftRef.current = rebased; setDraft(rebased);
        }
      } else { draftRef.current = null; setDraft(null); }
      setNotice(automatic ? '' : 'Host hat die Änderung bestätigt.'); await Promise.all([refreshOutbox(), refresh()]);
    } catch (reason) {
      if (generation.current !== scope) return;
      const items = await refreshOutbox();
      if (generation.current !== scope) return;
      if (items?.some((item) => item.mutationId === next.mutationId)) {
        const latest = operation.kind === 'create-node' ? newDraftRef.current : draftRef.current;
        if ((operation.kind === 'create-node' || operation.kind === 'update-node') && submittedText && latest
          && (latest.title !== submittedText.title || latest.description !== submittedText.description)) {
          // The durable outbox contains only the submitted version. Keep later text
          // visible here without resending or overwriting that mutation ID.
          setUnsentText({ title: latest.title, description: latest.description });
        }
        setPending(null); pendingRef.current = null; setDraft(null); setNewShape(null); setEdgeDraft(null);
        setSelectedId(''); setSelectedIds([]); setSelectedEdgeId('');
        setError('Host-Bestätigung offen. Die Änderung liegt in der geschützten lokalen Warteliste. Prüfe den aktuellen Stand und sende sie bewusst erneut.');
      } else setError(`${messageOf(reason)} Eine geschützte lokale Kopie ist nicht bestätigt. Der Entwurf bleibt hier; erneut senden oder bewusst verwerfen.`);
    }
    finally { if (generation.current === scope) setBusy(false); }
  }
  const scope = generation.current;

  function discardAndReload() {
    setPending(null); pendingRef.current = null; draftRef.current = null; setDraft(null); setSelectedId(''); setSelectedIds([]); setSelectedEdgeId(''); setEdgeDraft(null); setNewShape(null); setError(''); setNotice('');
    setPromotionPreview(null); setPromotionMutationId(''); setPromotionError(''); setPromotionColumnId('');
    setRequestMutationId(''); setRequestError(''); setRequestPreview(null);
    setBundlePending(false);
    void refresh();
  }

  return <section className="team-shared-whiteboard" aria-label="Gemeinsames Whiteboard">
    <div className="team-wb-heading"><div><h3>Whiteboard</h3><p>Entwürfe fließen erst nach separater Freigabe in Aufgaben und Agentenarbeit.</p></div>
      <div className="team-wb-status"><span className={`team-wb-status-dot is-${connection}`} aria-hidden="true" />
        {connection === 'live' ? 'Live verbunden' : connection === 'connecting' ? 'Verbindung läuft' : 'Verbindung unterbrochen'}
        <button type="button" onClick={() => void refresh()} aria-label="Whiteboard aktualisieren"><RefreshCw size={16} /></button></div></div>
    {error ? <p className="team-wb-error" role="alert">{error}</p> : null}
    {outboxError ? <p className="team-wb-error" role="alert">{outboxError}</p> : null}
    {typeof notice === 'string' && notice ? <p className="team-wb-notice" role="status">{notice}</p> : null}
    {feedback && <RequestFeedback request={feedback} onOpenCard={onOpenCard} />}
    {outboxLoading ? <p className="team-wb-outbox-loading" role="status">Lokale Änderungen werden geprüft…</p> : outbox.length ?
      <section className="team-wb-outbox" aria-label="Ausstehende lokale Whiteboard-Änderungen"><header><h4>Ausstehende Änderungen</h4><p>Diese Entwürfe sind geschützt lokal gespeichert, aber noch nicht vom Host bestätigt. Ein erneuter Versand erfolgt nur nach deinem Klick.</p></header>
        <ul>{outbox.map((item) => <li key={item.mutationId}><div><strong>{outboxSummary(item.operation)}</strong>
          <span className={`team-wb-outbox-state state-${item.state}`}>{item.state === 'conflict' ? 'Konflikt mit Host-Stand' : item.state === 'uncertain' ? 'Antwort unklar' : 'Host-Bestätigung offen'}</span>
          <small>{item.state === 'conflict' ? 'Prüfe zuerst die aktuelle Box oder Verbindung. Derselbe Versuch kann erneut abgewiesen werden.' : 'Die Original-ID bleibt für eine sichere Wiederholung erhalten.'}</small>
          {(item.operation.kind === 'create-node' || item.operation.kind === 'update-node') &&
            (item.operation.title !== undefined || item.operation.description !== undefined) ?
            <details className="team-wb-outbox-review"><summary>Lokale Fassung ansehen</summary>
              <p>Diese Werte liegen nur in deiner geschützten lokalen Warteliste. Du kannst sie zum Abgleich mit dem Host-Stand kopieren.</p>
              {item.operation.title !== undefined ? <label>Titel<input readOnly value={item.operation.title} /></label> : null}
              {item.operation.description !== undefined ? <label>Beschreibung<textarea readOnly value={item.operation.description} rows={4} /></label> : null}
            </details> : null}</div>
          <div className="team-wb-outbox-actions"><button type="button" disabled={!canEdit || stale || connection !== 'live' || busy || Boolean(outboxBusyId)} onClick={() => void retryOutbox(item)}>
            {outboxBusyId === item.mutationId ? 'Prüft…' : item.state === 'conflict' ? 'Mit Original-ID erneut prüfen' : 'Erneut senden'}</button>
            {discardConfirmId === item.mutationId ? <><button type="button" className="team-wb-danger" disabled={busy || Boolean(outboxBusyId)} onClick={() => void discardOutbox(item)}>Lokal endgültig verwerfen</button>
              <button type="button" disabled={busy || Boolean(outboxBusyId)} onClick={() => setDiscardConfirmId('')}>Abbrechen</button></>
              : <button type="button" disabled={busy || Boolean(outboxBusyId)} onClick={() => setDiscardConfirmId(item.mutationId)}>Lokal verwerfen…</button>}</div>
        </li>)}</ul></section> : null}
    {unsentText && <div className="team-wb-unsent" role="alert">
      <strong>Neuere Eingabe noch nicht gesichert</strong>
      <p>Die lokale Warteliste enthält den früheren Stand. Kopiere deine neuere Eingabe vor dem Verlassen.</p>
      <label>Titel<input readOnly value={unsentText.title} /></label>
      <label>Beschreibung<textarea readOnly value={unsentText.description} /></label>
      <button type="button" className="secondary-button" onClick={() => {
        if (window.confirm('Neuere Eingabe verwerfen?')) setUnsentText(null);
      }}>Neuere Eingabe verwerfen</button>
    </div>}
    {pending && !busy ? <div className="team-wb-unsaved" role="status">Änderung nicht bestätigt.
      <button type="button" disabled={busy} onClick={() => void submit(pending.operation, pending.operation.kind === 'create-node' || pending.operation.kind === 'update-node')}>Erneut senden</button>
      <button type="button" disabled={busy} onClick={discardAndReload}>Entwurf verwerfen und Stand laden</button></div> : promotionMutationId ? <div className="team-wb-unsaved" role="status">Kartenfreigabe noch ungeklärt.
        <button type="button" disabled={promotionBusy} onClick={discardAndReload}>Unklare Freigabe verwerfen und Stand laden</button></div> : requestMutationId ? <div className="team-wb-unsaved" role="status">Antrag noch ungeklärt.
        <button type="button" disabled={requestBusy} onClick={discardAndReload}>Antragsstatus neu laden</button></div> : bundlePending ?
          <div className="team-wb-unsaved" role="status">Planungsantrag noch ungeklärt. Prüfe den aktuellen Antrag, bevor du die Auswahl verlässt.
            <button type="button" onClick={discardAndReload}>Auswahl verwerfen und Stand laden</button></div> : null}
    <div className="team-wb-workspace">
      <WhiteboardTools team open={toolPaletteOpen} onOpenChange={setToolPaletteOpen} dragType={shapeDragType}
        disabled={!writable || !snapshot || busy || Boolean(unsentText || pending || edgeDraft)} onShape={placeShape}
        connecting={connector.picking} connectDisabled={!connector.available} onConnect={() => {
          setToolPaletteOpen(false);
          if (connector.picking) connector.stop();
          else connector.begin(linkNodes.some(item => item.id === selectedId) ? selectedId : '');
        }}>
        {shapes.map((item) => <button key={item.id} type="button" data-shape={item.id} disabled={!writable || busy}
          draggable={writable && !busy} onDragStart={(event) => { event.dataTransfer.setData(shapeDragType, item.id); event.dataTransfer.effectAllowed = 'copy'; }}
          onClick={() => placeShape(item.id)}><span className={`team-wb-tool-icon shape-${item.id}`} aria-hidden="true" />{item.label}</button>)}
      </WhiteboardTools>
      <div className="team-wb-canvas" onClickCapture={connector.clickPort} aria-label="Whiteboard-Zeichenfläche" onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = event.dataTransfer.types.includes(shapeDragType) && writable ? 'copy' : 'none'; }}
        onDrop={(event) => { event.preventDefault(); const shape = event.dataTransfer.getData(shapeDragType); if (shapes.some((item) => item.id === shape)) { placeShape(shape as WhiteboardNodeShape, { x: event.clientX, y: event.clientY }); } }}>
        {connector.chooser}{connector.navigation}
        {loading ? <p className="team-wb-canvas-message">Whiteboard wird geladen…</p> : snapshot ? <ReactFlow nodes={canvasNodes} edges={flowEdges} nodeTypes={nodeTypes} onNodesChange={onNodesChange}
          onInit={(instance) => { flowApi.current = instance; }}
          onNodeClick={(event, node) => {
            if (connector.pick(node.id)) return;
            const source = snapshot.nodes.find((item) => item.id === node.id);
            if (!source) return;
            chooseNode(source);
            if (event.target instanceof HTMLElement && (event.target.tagName === 'STRONG' || event.detail === 2)) setEditing(source.id);
          }}
          onNodeDragStop={(_event, node) => { if (node.id === draftNodeId) { setNewPosition({ x: node.position.x, y: node.position.y }); return; }
            const source = snapshot.nodes.find((item) => item.id === node.id); if (!source || source.localAttachment || !writable || pending || busy || source.planState !== 'draft' || !mayLeave()) return;
            setSelectedId(source.id); setSelectedEdgeId(''); setDraft((current) => ({
              ...(current?.id === source.id ? current : nodeDraft(source)), x: node.position.x, y: node.position.y,
            })); }}
          onEdgeClick={(_event, edge) => { if (edgeDraft || !mayLeave()) return; connector.stop(); const source = snapshot.edges.find((item) => item.id === edge.id); if (!source) return;
            setSelectedEdgeId(edge.id); setEdgeBase(source); setSelectedId(''); setSelectedIds([]); setDraft(null); setNewShape(null); setToolPaletteOpen(false);
            setEdgeAppearance({ label: source.label, lineStyle: source.lineStyle, endMarker: source.endMarker }); }}
          onSelectionChange={({ nodes: chosen }) => { const ids = chosen.filter(node => node.type !== 'sharedSection' && node.type !== 'lineBounds').map((node) => node.id).sort();
            if (connector.picking || (unsaved && selectedIds.join('\0') !== ids.join('\0'))) return;
            setSelectedIds((current) => current.join('\0') === ids.join('\0') ? current : ids); }}
          {...connector.flowProps}
          onPaneClick={() => {
            if (connector.picking) { connector.stop(); return; }
            if (edgeDraft && !busy && !pending && !edgeAppearance.label.trim() && edgeAppearance.lineStyle === 'solid' && edgeAppearance.endMarker === 'arrow') { cancelConnection(); return; }
            if (newShape && !newTitle.trim() && !newDescription.trim() && !pending && !busy) { setNewShape(null); setNewDescription(''); return; }
            if (!mayLeave()) return;
            setSelectedId(''); setSelectedIds([]); setSelectedEdgeId(''); setDraft(null); setToolPaletteOpen(false);
          }} nodesDraggable={writable && !unsaved && !busy && !connector.picking} deleteKeyCode={null} zoomOnDoubleClick={false}
          selectionOnDrag selectionMode={SelectionMode.Partial} panOnDrag={[1, 2]}
          fitView fitViewOptions={openNodeId && selectedId === openNodeId
            ? { nodes: [{ id: openNodeId }], padding: 0.25, maxZoom: 1.15 } : { maxZoom: 1 }}
          minZoom={0.1} maxZoom={2} attributionPosition="bottom-left"><Background gap={22} size={1} />
          {snapshot.lines?.length ? <WhiteboardFreeLineLayer lines={snapshot.lines} /> : null}
          <Controls showInteractive={false} /></ReactFlow>
          : <p className="team-wb-canvas-message">Whiteboard nicht verfügbar. Lade den vollständigen Stand erneut.</p>}
        {peers.length > 0 && <div className="team-wb-presence" role="group" aria-label="Andere Mitglieder am Whiteboard">
          {peers.map(({ memberId, displayName, nodeIds }) => {
            const color = projectMemberColor(memberId, colorMembers);
            if (!nodeIds.size) return <span key={memberId} className="team-wb-presence-person" data-color={color}>
              <bdi>{displayName}</bdi> am Whiteboard</span>;
            const count = `${nodeIds.size} Box${nodeIds.size === 1 ? '' : 'en'}`;
            const label = `Auswahl von ${displayName} anzeigen · ${count}`;
            return <button key={memberId} type="button" className="team-wb-presence-person" data-color={color}
              title={label} aria-label={label} onClick={() => {
                void flowApi.current?.fitView({ nodes: [...nodeIds].map((id) => ({ id })), padding: 0.25, maxZoom: 1.15 });
              }}><bdi>{displayName}</bdi> · {count} ausgewählt <Focus size={14} aria-hidden="true" /></button>;
          })}
        </div>}
      </div>
      <aside className="team-wb-inspector" aria-label="Whiteboard-Details">
        {edgeConflict ? <div role="alert">
          <h4>Verbindung nicht mehr aktuell</h4>
          <p>Die Verbindung oder deine Rechte haben sich geändert. Deine Beschriftung ist zum Kopieren verfügbar.</p>
          <label>{wbLabels.label}<input readOnly value={edgeAppearance.label} /></label>
          <EdgeAppearancePicker value={edgeAppearance} disabled onChange={() => {}} />
          <button type="button" disabled={busy || Boolean(pending)} onClick={discardAndReload}>Entwurf verwerfen und Stand laden</button>
        </div> : draft && dirtyDraft && (!selected || !selectedEditable) && !pending ? <div role="alert">
          <h4>Diese Box lässt sich gerade nicht bearbeiten.</h4><p>Deine Änderungen sind hier noch zum Kopieren verfügbar.</p>
          <label>Titel<input readOnly value={draft.title} /></label>
          <label>Beschreibung<textarea readOnly value={draft.description} /></label>
          <button type="button" disabled={busy} onClick={discardAndReload}>Entwurf verwerfen</button>
        </div> : newShape ? <form onSubmit={(event) => { event.preventDefault(); if (writable && newTitle.trim()) void submit({ kind: 'create-node', shape: newShape,
          title: newTitle.trim(), description: newDescription.trim(), ...newPosition }, true); }}>
          <h4>Neue {shapes.find((item) => item.id === newShape)?.label}</h4>
          <p>Direkt auf der Fläche schreiben. Der Inhalt wird automatisch als Entwurf gespeichert.</p>
          <label>Titel<input value={newTitle} maxLength={120} disabled={!writable || Boolean(pending)} onChange={(event) => setNewTitle(event.currentTarget.value)} /></label>
          <label>Beschreibung<textarea value={newDescription} maxLength={2000} disabled={!writable || Boolean(pending)} onChange={(event) => setNewDescription(event.currentTarget.value)} /></label>
          <p className="team-wb-save-status" role="status">{busy ? 'Speichert…' : pending ? 'Änderung nicht bestätigt' : newTitle.trim() ? 'Speichert automatisch…' : newDescription.trim() ? wbLabels.needTitle : 'Noch leer · verschwindet beim Wegklicken'}</p>
          <div className="team-wb-actions"><button type="button" disabled={busy || Boolean(pending)} onClick={discardAndReload}>Verwerfen</button></div>
        </form> : edgeDraft ? <div className="team-wb-connector"><h4>Verbindung · Entwurf</h4>
          <p>{firstEndpoint?.title} → {lastEndpoint?.title}</p>
          {!currentLink && <p role="alert">Eine Box oder Verbindung hat sich geändert. Prüfe den aktuellen Stand und wähle die Boxen erneut.</p>}
          <label>{wbLabels.label}<input ref={connectionLabel} value={edgeAppearance.label} maxLength={120} disabled={busy || Boolean(pending)}
            onChange={event => setEdgeAppearance({ ...edgeAppearance, label: event.currentTarget.value })} /></label>
          <EdgeAppearancePicker value={edgeAppearance} disabled={busy || Boolean(pending)}
            onChange={patch => setEdgeAppearance({ ...edgeAppearance, ...patch })} />
          <p>Nur die Skizze wird gespeichert. Aufgaben und Agentenstarts bleiben unverändert.</p>
          <div className="team-wb-actions"><button type="button" disabled={!writable || busy || Boolean(pending) || !currentLink}
            onClick={() => void submit({ kind: 'create-edge', sourceId: edgeDraft.sourceId, targetId: edgeDraft.targetId, ...edgeAppearance })}>
            Verbindung speichern</button>
            <button type="button" disabled={busy || Boolean(pending)} onClick={cancelConnection}>{wbLabels.cancel}</button>
          </div></div>
          : selectedIds.length === 2 && snapshot ? <TeamPlanBundleComposer key={`${workspaceId}:${projectId}:${selectedIds.join(':')}`}
            workspaceId={workspaceId} projectId={projectId} snapshot={snapshot} board={board} selectedIds={selectedIds}
            canPropose={canProposePlan} canAccept={canAcceptPlan} unavailable={stale || Boolean(pending) || dirtyDraft || connection !== 'live'}
            onPendingChange={setBundlePending} onApplied={refresh} />
          : selected?.localAttachment ? <h4><LocalAttachmentLabel /></h4>
          : selected && draft ? <form onSubmit={(event) => { event.preventDefault(); if (!selectedEditable) return; void submit(nodeDraftOperation(draft)); }}>
            <h4>{selected.reference?.kind === 'card' ? 'Verknüpfte Aufgabe' : 'Box bearbeiten'} <small>{selected.planState === 'draft' ? 'Entwurf' : 'Freigegeben'}</small></h4>
            {selected.contentKind === 'checklist' && <TeamWhiteboardChecklist items={selected.checklistItems} error={selected.checklistError} />}
            {remoteForSelected.length ? <p className="team-wb-editing">Auch ausgewählt von {remoteForSelected.map((member) => member.displayName).join(', ')}</p> : null}
            <label>Titel<input value={linkedCardId ? board?.cards.find((card) => card.id === linkedCardId)?.title ?? selected.title : draft.title}
              disabled={!selectedEditable || Boolean(pending) || selected.reference?.kind === 'card'} maxLength={120} onChange={(event) => { const title = event.currentTarget.value;
                setDraft((current) => current?.id === draft.id ? { ...current, title } : current); }} /></label>
            <label>{selected.reference?.kind === 'card' ? 'Whiteboard-Plantext' : 'Beschreibung'}<textarea value={draft.description} disabled={!selectedEditable || Boolean(pending) || selected.reference?.kind === 'card'} maxLength={2000}
              onChange={(event) => { const description = event.currentTarget.value;
                setDraft((current) => current?.id === draft.id ? { ...current, description } : current); }} /></label>
            <div className="team-wb-coordinates"><label>X<input type="number" value={draft.x} disabled={!selectedEditable || Boolean(pending)} onChange={(event) => { const x = Number(event.currentTarget.value);
              setDraft((current) => current?.id === draft.id ? { ...current, x } : current); }} /></label>
              <label>Y<input type="number" value={draft.y} disabled={!selectedEditable || Boolean(pending)} onChange={(event) => { const y = Number(event.currentTarget.value);
                setDraft((current) => current?.id === draft.id ? { ...current, y } : current); }} /></label></div>
            {selectedEditable ? <p className="team-wb-save-status" role="status">{busy ? 'Speichert…' : pending ? 'Änderung nicht bestätigt' : !draft.title.trim() ? wbLabels.needTitle : dirtyDraft ? 'Speichert automatisch…' : 'Alle Änderungen gespeichert'}</p> : null}
            <div className="team-wb-actions">
              {dirtyDraft && !pending && <button type="button" disabled={busy} onClick={discardAndReload}>Entwurf verwerfen</button>}
              {linkedCardId && onOpenCard ? <button type="button" onClick={() => onOpenCard(linkedCardId)}>Karte öffnen</button> : null}
              {selectedEditable && !selected.reference && !snapshot?.edges.some((edge) => edge.cardId && (edge.sourceId === selected.id || edge.targetId === selected.id)) ? <ConfirmRemoval key={selected.id + '/' + selected.revision} disabled={busy || unsaved}
                  label="Entwurf" onRemove={() => void submit({ kind: 'delete-node', id: selected.id, expectedRevision: selected.revision })} /> : null}</div>
            {canPromote ? <section className="team-wb-promotion" aria-label="Skizze als Aufgabe freigeben"><h5>Als Aufgabe übernehmen</h5>
              <p>Prüfe, ob eine neue Aufgabe entsteht oder diese Skizze mit einer bestehenden Karte verbunden wird. Es startet kein Agent.</p>
              {promotionTargetFields(promotionBusy || Boolean(promotionMutationId))}
              <button type="button" className="team-wb-preview-button" disabled={!selectedTargetColumnId || promotionBusy || Boolean(pending) || dirtyDraft} onClick={() => void previewPromotion()}>Vorschau prüfen</button>
              {promotionPreview && promotionCurrent ? <div className="team-wb-promotion-preview">
                <strong>{promotionPreview.mode === 'link' ? `Bestehende Karte · #${promotionPreview.cardId?.slice(0, 8)}` : 'Neue Karte'}</strong>
                <p>{promotionPreview.cardTitle}</p>
                <small>Spalte: {promotionPreview.columnName}{promotionPreview.archived ? ' · archiviert' : ''}</small>
                <p tabIndex={0}>Whiteboard-Plantext bleibt getrennt: {promotionPreview.description || 'Kein Plantext'}</p>
                <button type="button" disabled={promotionBusy} onClick={() => void acceptPromotion()}>{promotionBusy ? 'Übernimmt…' : promotionMutationId ? 'Dieselbe Freigabe erneut senden' : promotionPreview.mode === 'link' ? 'Mit Karte verbinden' : 'Als Karte übernehmen'}</button></div> : null}
              {promotionError ? <p className="team-wb-promotion-error" role="alert">{promotionError}</p> : null}
            </section> : null}
            {existingRequest && !canAcceptPlan ? <section className="team-wb-promotion" aria-label="Eingereichter Planungsantrag">
              <h5>Zur Entscheidung eingereicht</h5><p>{existingRequest.requesterName} hat diese Box {existingRequest.existingCardId ? `zur Verknüpfung mit Karte #${existingRequest.existingCardId.slice(0, 8)}` : 'als neue Karte'} in „{board?.columns.find((column) => column.id === existingRequest.targetColumnId)?.name ?? 'unbekannter Spalte'}“ vorgeschlagen. Ein Admin muss den aktuellen Stand prüfen.</p>
            </section> : null}
            {canRequestPlan ? <section className="team-wb-promotion" aria-label="Skizze zur Freigabe einreichen"><h5>Als Aufgabe vorschlagen</h5>
              <p>Ein Projekt-Admin prüft den Antrag. Bis dahin bleibt die Box ein Entwurf; es entsteht keine Karte.</p>
              {promotionTargetFields(requestBusy || Boolean(requestMutationId))}
              <button type="button" className="team-wb-preview-button" disabled={!selectedTargetColumnId || requestBusy || Boolean(requestMutationId) || Boolean(pending) || dirtyDraft}
                onClick={() => void previewPlanRequest()}>{requestBusy ? 'Prüft…' : 'Antrag prüfen'}</button>
              {requestPreview && requestPreviewCurrent ? <div className="team-wb-promotion-preview">
                <strong>{requestPreview.mode === 'link' ? `Bestehende Karte · #${requestPreview.cardId?.slice(0, 8)}` : 'Neue Karte'}</strong>
                <p>{requestPreview.cardTitle}</p>
                <small>Host-Stand · Box-Revision {requestPreview.sourceRevision} · {requestPreview.columnName}{requestPreview.archived ? ' · archiviert' : ''}</small>
                <p tabIndex={0}>Whiteboard-Plantext bleibt getrennt: {requestPreview.description || 'Kein Plantext'}</p>
                <button type="button" disabled={requestBusy} onClick={() => void submitPlanRequest()}>
                  {requestBusy ? 'Reicht ein…' : requestMutationId ? 'Denselben Antrag erneut senden' : 'Zur Admin-Prüfung einreichen'}</button></div> : null}
              {requestError ? <p className="team-wb-promotion-error" role="alert">{requestError}</p> : null}
            </section> : null}
          </form> : selectedEdge ? <div><h4>Verbindung <small>{selectedEdge.planState === 'draft' ? 'Entwurf' : 'Freigegeben'}</small></h4><p>{snapshot?.nodes.find((node) => node.id === selectedEdge.sourceId)?.title} → {snapshot?.nodes.find((node) => node.id === selectedEdge.targetId)?.title}</p>
            {selectedEdge.cardId || selectedEdge.planState === 'accepted' ? <p>Diese freigegebene Verbindung ist hier schreibgeschützt.</p> : writable ? <>
              <label>Beschriftung<input disabled={busy || Boolean(pending)} value={edgeAppearance.label} maxLength={120} onChange={(event) => setEdgeAppearance({ ...edgeAppearance, label: event.currentTarget.value })} /></label>
              <EdgeAppearancePicker value={edgeAppearance} disabled={busy || Boolean(pending)}
                onChange={patch => setEdgeAppearance({ ...edgeAppearance, ...patch })} />
              <div className="team-wb-actions"><button type="button" disabled={busy || Boolean(pending) || !edgeAppearanceDirty || edgeConflict} onClick={() => void submit({ kind: 'update-edge', id: selectedEdge.id, expectedRevision: edgeBase!.revision, ...edgeAppearance })}>Verbindung speichern</button>
                {edgeAppearanceDirty && <button type="button" disabled={busy || Boolean(pending)} onClick={discardAndReload}>Entwurf verwerfen</button>}
                <ConfirmRemoval key={selectedEdge.id + '/' + selectedEdge.revision} disabled={busy || unsaved}
                  label="Verbindung" onRemove={() => void submit({ kind: 'delete-edge', id: selectedEdge.id, expectedRevision: selectedEdge.revision })} /></div>
            </> : null}</div>
          : <div className="team-wb-empty"><h4>Gemeinsam skizzieren</h4><p>Wähle eine Box. Neue Boxen und Linien sind Entwürfe; Agenten nutzen sie erst nach einer separaten Freigabe. Freie Notizen erzeugen keine Aufgaben.</p>
            <p>{canEdit ? 'Jedes Mitglied mit Entwurfsrecht kann hier mitarbeiten.' : 'Für dieses Projekt hast du Leserechte.'}</p></div>}
        {snapshot && selectedIds.length >= 1 && selectedIds.length <= 2 ? <TeamWhiteboardAiDiscussion
          key={`${workspaceId}:${projectId}:${memberId}:${[...selectedIds].sort().join(':')}`}
          workspaceId={workspaceId} projectId={projectId} memberId={memberId} snapshot={snapshot} nodeIds={selectedIds}
          canShare={canEdit} unavailable={stale || Boolean(pending) || dirtyDraft || connection !== 'live'} /> : null}
      </aside>
    </div>
  </section>;
}

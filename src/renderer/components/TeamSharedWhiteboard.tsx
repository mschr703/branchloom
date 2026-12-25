import { useSketchEditor, NoteText, SketchTextEditor } from './SketchTextEditor';
import { EdgeAppearancePicker, useWhiteboardConnector, useWhiteboardLabels, whiteboardPorts } from './WhiteboardConnector';
import { WhiteboardFullHandle, WhiteboardFullToggle } from './WhiteboardFull';
import { WhiteboardSelectAll, WhiteboardTools } from './WhiteboardTools';
import { useWhiteboardHints } from './whiteboard-tool-language';
import { useWhiteboardLeaveNotice } from './WhiteboardLeaveNotice';
import { WhiteboardSelectionBar } from './WhiteboardSelectionBar';
import { BoardMapPanel } from './WhiteboardBoardMap';
import { besideInbox, cardDragType, useInboxTray, WhiteboardInbox, WhiteboardInboxButton } from './WhiteboardInbox';
import { useWhiteboardInboxText } from './whiteboard-inbox-language';
import { useTeamBoardAutoFill } from '../use-team-board-auto-fill';
import { useTeamWaitingCards } from '../use-team-waiting-cards';
import { MAX_WHITEBOARD_NODES, teamWhiteboardCardPreview } from '../../shared/whiteboard-board-map';
import { BOARD_TILE, CARD_BOX_WIDTH, cardBoxHeight, cardSpot, newBoxSpot } from '../../shared/whiteboard-places';
import { WhiteboardFreeLineLayer } from './WhiteboardFreeLineLayer';
import { LocalAttachmentLabel, sharedBoxGeometry, sharedGeometry, sharedGeometryTypes, TeamWhiteboardChecklist } from './TeamWhiteboardProjection';
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Background, Controls, Handle, MarkerType, NodeChangeset, Position, ReactFlow, SelectionMode, useNodesState, type Edge, type Node, type NodeProps, type ReactFlowInstance } from '@xyflow/react';
import { ArrowDown, ArrowRight, ArrowUp, Columns2, Focus, FolderInput, Layers2, LayoutList, Link2, RefreshCw, Trash2 } from 'lucide-react';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../main/team-remote-client';
import { projectMemberColor } from '../../shared/team-member-color';
import type { WhiteboardNode, WhiteboardNodeShape, WhiteboardSection } from '../../shared/types';
import { savedWhiteboardPosition, whiteboardColumnNodeSize } from '../../shared/whiteboard-geometry';
import { useWorkspaceText } from '../workspace-language';
import { whiteboardStatus } from '../whiteboard-surface';
import { useSectionNames } from '../whiteboard-names';
import { keepMeasured, measuredSizes, useBesideDetails, useCanvasGlide, useSoftSwap, motionTime } from '../whiteboard-motion';
import { useWhiteboardFull } from '../whiteboard-full';
import { columnMembers, previewColumns, type ColumnDrop, type ColumnMove } from '../whiteboard-column';
import { columnAppend, columnPosition, dragPoint, protectedMember, shiftsProtectedMember,
  teamColumnDrop, usesTeamColumns } from '../team-whiteboard-columns';
import type { TeamPlanRequest, TeamWhiteboardMove, TeamWhiteboardMutationResult, TeamWhiteboardNode, TeamWhiteboardOperation, TeamWhiteboardPromotionPreview, TeamWhiteboardSelectionMember, TeamWhiteboardSnapshot } from '../../shared/team-whiteboard';
import { NO_TEAM_STEPS, rememberTeamStep, teamStepOperation, teamWhiteboardStep, tookTeamStep, type TeamStepDirection } from '../../shared/team-whiteboard-steps';
import { MAX_WHITEBOARD_DEPTH, whiteboardInside, whiteboardLevel } from '../../shared/whiteboard-levels';
import { whiteboardMoveKey, whiteboardMovePlan } from '../../shared/whiteboard-move';
import { teamBoardRemovable, teamMoveAllowed, usesTeamLevels } from '../team-whiteboard-levels';
import { heldOverPath, levelOf, useLevelArrival, useWhiteboardLevels } from '../whiteboard-levels';
import { useWhiteboardMove, type MarkedItems } from '../whiteboard-move';
import { TeamWhiteboardBatch } from './TeamWhiteboardBatch';
import { TeamPlanBundleComposer } from './TeamPlanBundleComposer';
import { useKeyHints } from './ShortcutKeys';
import { whiteboardFit, whiteboardFocus, WhiteboardShortcuts, useWhiteboardKeys } from './WhiteboardShortcuts';
import { whiteboardEdgeTypes } from './WhiteboardLine';
import { WhiteboardMove } from './WhiteboardMove';
import { SubBoardFoot, WhiteboardPath, type PathDrop } from './WhiteboardPath';
import { ProposedBoardTile, ProposedWhole, SubBoardPreview } from './SubBoardPreview';
import { useWhiteboardLevelText } from './whiteboard-level-language';
import { WhiteboardUndo } from './WhiteboardUndo';
import { TeamWhiteboardAiDiscussion } from './TeamWhiteboardAiDiscussion';
import { useArrivingPlaces, WhiteboardPlaces } from './WhiteboardPlaces';
import { useTeamWhiteboardPlaces } from './TeamWhiteboardPlaces';
import { TeamWhiteboardRecipient } from './TeamWhiteboardRecipient';
import { useTeamWhiteboardTalk } from './TeamWhiteboardTalk';
import { useArrivingProposal, WhiteboardTalk, WhiteboardTalkButtons } from './WhiteboardTalk';
import { useChatBesideCard } from './useChatPlacement';
import { useProposalView, useWhiteboardProposal, WhiteboardProposal } from './WhiteboardProposal';
import { sketchBoxIds, sketchChanges, type SketchRequest } from '../chat-sketch-layout';
import { useSketchCards } from '../use-sketch-cards';
import { SketchHandoff } from '../sketch-handoff';
import { teamSketchText } from './team-sketch-language';
import { useProposalText } from './whiteboard-proposal-language';
import type { ProposedLook } from '../whiteboard-proposal-parts';
import { failureText as message } from '../failure-text';
import { canvasLabels, namedEdges } from './canvas-language';
import { useTeamWhiteboardPhrases, type TeamWhiteboardPhrase, type TeamWhiteboardPhrases } from './team-whiteboard-phrases-language';
import { inWords, type Trouble } from './team-whiteboard-trouble';
import '@xyflow/react/dist/style.css';
import './team-shared-whiteboard.css';
import './team-member-color.css';
const shapes: Array<{ id: WhiteboardNodeShape; label: TeamWhiteboardPhrase; write: TeamWhiteboardPhrase }> = [
  { id: 'card', label: 'Box', write: 'Box beschriften' }, { id: 'step', label: 'Schritt', write: 'Schritt beschriften' },
  { id: 'decision', label: 'Entscheidung', write: 'Entscheidung beschriften' }, { id: 'document', label: 'Dokument', write: 'Dokument beschriften' },
  { id: 'note', label: 'Notiz', write: 'Notiz schreiben' }, { id: 'text', label: 'Text', write: 'Text schreiben' },
];
const shapeDragType = 'application/x-branchloom-team-whiteboard-shape';
const draftNodeId = 'team-whiteboard-new-draft';
const selectionTimeoutMs = 15_000;
type NodeFields = Pick<TeamWhiteboardNode, 'title' | 'description' | 'x' | 'y' | 'shape'>;
type NodeDraft = NodeFields & { id: string; boardId: string | null; expectedRevision: number; base: NodeFields };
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
  const t = useTeamWhiteboardPhrases();
  const { status, reason, cardId, existingCardId } = request;
  if (status === 'pending') return <p className="team-wb-notice team-wb-request-feedback" role="status">
    {existingCardId ? t('Verknüpfung beantragt. Die Prüfung steht noch aus.')
      : t('Antrag eingereicht. Die Prüfung steht aus – noch keine Karte und kein Agentenstart.')}
  </p>;
  return <div className="team-wb-notice team-wb-request-feedback" role="status">
    <strong>{status === 'approved' ? t('Dein Antrag wurde freigegeben.') : t('Dein Antrag wurde abgelehnt.')}</strong>
    {reason?.trim() && <bdi tabIndex={0}>{reason}</bdi>}
    {status === 'approved' && cardId && (!existingCardId || existingCardId === cardId) && onOpenCard &&
      <button type="button" className="text-button" onClick={() => onOpenCard(cardId)}>{t('Freigegebene Karte öffnen')}</button>}
  </div>;
}

/** A change of nothing but the place. Whoever saves first decides it, so nobody has to settle it by hand. */
const movesOnly = (operation: TeamWhiteboardOperation) => operation.kind === 'place-node'
  || (operation.kind === 'update-node' && !CONTENT_FIELDS.some(key => operation[key] !== undefined))
  || (operation.kind === 'update-column' && operation.title === undefined);

/** `name` says what the change is about in the words of the canvas. */
function outboxSummary(t: TeamWhiteboardPhrases, operation: TeamWhiteboardOperation, name: (id: string) => string | undefined): string {
  const known = 'id' in operation ? name(operation.id) ?? t('nicht mehr da') : '';
  switch (operation.kind) {
    case 'set-board-auto-fill': return t('Automatik für Board-Karten');
    case 'sync-board-cards': return `${t('Board-Karten verknüpfen')} · ${operation.cardIds.length}`;
    case 'hide-cards': return `${operation.hidden ? t('Karten für alle ausblenden') : t('Ausgeblendete Karten wieder zeigen')} · ${operation.cardIds.length}`;
    case 'create-node': return operation.subBoard ? t('Neues Whiteboard: {0}', operation.title) : t('Neue Box: {0}', operation.title);
    case 'update-node': return movesOnly(operation) ? t('Box verschieben: {0}', known) : t('Box ändern: {0}', operation.title ?? known);
    case 'delete-node': return t('Box löschen: {0}', known);
    case 'delete-board': return t('Whiteboard löschen: {0}', known);
    case 'move-items': return `${t('Auf eine andere Ebene verschieben')} · ${operation.nodeIds.length}`;
    case 'take-back': return t('Schritt auf dem Whiteboard zurücknehmen');
    case 'create-column': return t('Neue Spalte: {0}', operation.title);
    case 'update-column': return movesOnly(operation) ? t('Spalte verschieben: {0}', known) : t('Spalte ändern: {0}', operation.title ?? known);
    case 'delete-column': return t('Spalte entfernen: {0}', known);
    case 'place-node': return operation.sectionId ? t('Box in Spalte verschieben: {0}', known) : t('Box aus Spalte lösen: {0}', known);
    case 'create-edge': return t('Neue Verbindung');
    case 'update-edge': return t('Verbindung ändern: {0}', known);
    case 'delete-edge': return t('Verbindung löschen: {0}', known);
    case 'change-set': {
      const [first, ...others] = operation.changes;
      return first?.kind === 'create-node' && first.cardId && !others.length ? t('Neue Box: {0}', first.title) : `${t('Gemeinsame Änderung')} · ${operation.changes.length}`;
    }
  }
}

const SAVED = 'Host hat die Änderung bestätigt.' satisfies TeamWhiteboardPhrase;
/** A change that was only just sent usually settles by itself. */
const PENDING_SHOWN_MS = 4_000;
const UNCONFIRMED = 'Deine Änderung ist noch nicht gespeichert. Unten kannst du sie noch einmal senden oder verwerfen.' satisfies TeamWhiteboardPhrase;

function ConfirmRemoval({ label, short, about, disabled, onRemove }: { label: string; short?: string; about?: string; disabled: boolean; onRemove: () => void }) {
  const t = useTeamWhiteboardPhrases();
  const [confirm, setConfirm] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (disabled) setConfirm(false); }, [disabled]);
  function cancel() {
    setConfirm(false);
    requestAnimationFrame(() => trigger.current?.focus());
  }
  if (!confirm) return short ? <button ref={trigger} type="button" className="is-danger" disabled={disabled} title={label}
    onClick={() => setConfirm(true)}><Trash2 size={18} aria-hidden /><span>{short}</span></button>
    : <button ref={trigger} type="button" className="team-wb-danger" disabled={disabled}
    onClick={() => setConfirm(true)}><Trash2 size={15} aria-hidden />{label}</button>;
  return <div className="team-wb-remove" role="group" aria-label={label} onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel(); }
  }}>
    {about && <p>{about}</p>}
    <button type="button" autoFocus onClick={cancel}>{t('Abbrechen')}</button>
    <button type="button" className="team-wb-danger" disabled={disabled}
      onClick={() => { setConfirm(false); onRemove(); }}>{t('Für alle löschen')}</button>
  </div>;
}

function SharedBox({ id, data, isConnectable, sourcePosition, targetPosition }: NodeProps<Node<{ label: string; description: string; shape: WhiteboardNodeShape; editor?: ReactNode;
  checklist?: TeamWhiteboardNode['checklistItems']; checklistError?: boolean; localAttachment?: boolean; cardColumn?: string; inside?: ReturnType<typeof whiteboardInside>; whole?: TeamWhiteboardSnapshot; /** A whiteboard as a proposal would leave it. */ proposedBoard?: boolean }>>) {
  return <><Handle type="target" isConnectable={isConnectable} position={targetPosition ?? Position.Left} /><div className="team-wb-box-content">{data.proposedBoard ? <ProposedBoardTile title={data.label} description={data.description} boardId={id} kind={false} /> : <>
    {data.inside && data.whole && <SubBoardPreview whole={data.whole} boardId={id} />}
    {data.cardColumn && <span className="team-wb-card-source"><Link2 size={14} aria-hidden="true" /><bdi>{data.cardColumn}</bdi></span>}
    {data.editor ?? <strong>{data.localAttachment ? <LocalAttachmentLabel /> : data.label}</strong>}
    {data.description ? <small>{data.description}</small> : null}
    {data.checklist && <TeamWhiteboardChecklist compact items={data.checklist} error={data.checklistError} />}
    {data.inside && <SubBoardFoot title={data.label} inside={data.inside} />}</>}
  </div><Handle type="source" isConnectable={isConnectable} position={sourcePosition ?? Position.Right} /></>;
}
const nodeTypes = { sharedBox: SharedBox, ...sharedGeometryTypes };
const proposedBox: ProposedLook = ({ title, description, shape, inColumn, boardId }) => ({ type: 'sharedBox',
  className: `team-wb-node shape-${shape} state-draft` + (boardId !== undefined ? ' team-wb-sub-board' : inColumn ? ' team-wb-column-member has-width has-height' : ''),
  data: { label: title, description, shape, ...(boardId !== undefined && { proposedBoard: true }) } });
const noBoard: Pick<TeamWhiteboardSnapshot, 'nodes' | 'edges'> = { nodes: [], edges: [] };
/** A sub-board has nothing to approve. Every member with draft rights can name and move it. */
const editable = (node: TeamWhiteboardNode) => (node.planState === 'draft' || !!node.subBoard) && !node.localAttachment;

function nodeFields(node: TeamWhiteboardNode): NodeFields {
  return { title: node.title, description: node.description, x: node.x, y: node.y, shape: node.shape };
}

function nodeDraft(node: TeamWhiteboardNode): NodeDraft {
  return { id: node.id, boardId: node.boardId ?? null, expectedRevision: node.revision, ...nodeFields(node), base: nodeFields(node) };
}

/** The host rounds places and drops spaces at the ends of a text. Values that differ only by that are saved. */
function differs(one: string | number, other: string | number): boolean {
  const kept = (value: string | number) => typeof value === 'number' ? savedWhiteboardPosition(value) : value.trim();
  return kept(one) !== kept(other);
}
const CONTENT_FIELDS = ['title', 'description', 'shape'] as const;
const NODE_FIELDS = [...CONTENT_FIELDS, 'x', 'y'] as const;
const draftChanged = (draft: NodeDraft) => NODE_FIELDS.some(key => differs(draft[key], draft.base[key]));
const samePlace = (one: { x: number; y: number }, other: { x: number; y: number }) => !differs(one.x, other.x) && !differs(one.y, other.y);

function rebaseNodeDraft(draft: NodeDraft, node: TeamWhiteboardNode): NodeDraft {
  const latest = nodeFields(node);
  const field = <K extends keyof NodeFields>(key: K) => {
    // Keep an edited field and its original base so a same-field host change
    // produces a visible conflict. Refresh every untouched field immediately.
    const settled = !differs(draft[key], latest[key]);
    const locallyChanged = differs(draft[key], draft.base[key]) && !settled;
    // The space someone just typed stays in the field, the host has everything before it.
    const typed = settled && typeof draft[key] === 'string';
    return { value: locallyChanged || typed ? draft[key] : latest[key], base: locallyChanged ? draft.base[key] : latest[key] };
  };
  const title = field('title'); const description = field('description');
  // A place on one level means nothing on another. On the same level the place that was saved first counts:
  // both people see the box there, and whoever still wants it elsewhere moves it again.
  const boardId = node.boardId ?? null;
  const untouched = boardId === draft.boardId && samePlace(latest, draft.base);
  const place = <K extends 'x' | 'y'>(key: K) => untouched ? field(key) : { value: latest[key], base: latest[key] };
  const x = place('x'); const y = place('y'); const shape = field('shape');
  const base = { title: title.base, description: description.base, x: x.base, y: y.base, shape: shape.base };
  const next = { ...draft, boardId, title: title.value, description: description.value, x: x.value, y: y.value, shape: shape.value, base };
  return { ...next, expectedRevision: draftChanged(next) ? draft.expectedRevision : node.revision };
}

function nodeDraftOperation(draft: NodeDraft): TeamWhiteboardOperation {
  const fields = {
    ...(differs(draft.title, draft.base.title) ? { title: draft.title } : {}),
    ...(differs(draft.description, draft.base.description) ? { description: draft.description } : {}),
    ...(differs(draft.x, draft.base.x) ? { x: draft.x } : {}),
    ...(differs(draft.y, draft.base.y) ? { y: draft.y } : {}),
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
  /** A new number looks the same box up again, for example after another level was opened. */
  openRequest?: number;
  registerLeaveGuard?: (guard: () => boolean) => () => void;
  projectMembers?: TeamProjectMember[] | null;
};

export function TeamSharedWhiteboard(props: TeamSharedWhiteboardProps) {
  // A new scope must never start its heartbeat with the previous render's selected boxes.
  return <WhiteboardSession key={JSON.stringify([props.workspaceId, props.projectId, props.memberId])} {...props} />;
}

function WhiteboardSession({ workspaceId, projectId, memberId, board, canEdit, canProposePlan = false,
  canAcceptPlan = false, onOpenCard, openNodeId, openRequest = 0, registerLeaveGuard, projectMembers }: TeamSharedWhiteboardProps) {
  const t = useTeamWhiteboardPhrases();
  const tx = useWorkspaceText();
  const hints = useWhiteboardHints();
  const { hint, aria } = useKeyHints();
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [whole, setWhole] = useState<TeamWhiteboardSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const canvasRef = useRef<HTMLDivElement>(null);
  const flowApi = useRef<ReactFlowInstance<Node, Edge> | null>(null);
  const full = useWhiteboardFull(canvasRef, flowApi);
  const [flowReady, setFlowReady] = useState(false);
  // Everything below works on the open level. Only undo, card links and the others in the project look at the whole Whiteboard.
  const levels = useWhiteboardLevels({ nodes: whole?.nodes ?? noBoard.nodes, loaded: !loading && !!whole, canvas: canvasRef, flow: flowApi });
  const { boardId, show: openLevel, nearest: nearestLevel, reset: resetLevels } = levels;
  const snapshot = useMemo(() => whole && whiteboardLevel(whole, boardId), [whole, boardId]);
  const levelText = useWhiteboardLevelText();
  const onLevel = boardId ? { boardId } : {};
  const [waitingLevel, setWaitingLevel] = useState<{ next: string | null; focus?: string } | null>(null);
  const [mapRevision, setMapRevision] = useState<number | null>(null);
  const [reviewBoard, setReviewBoard] = useState<CollaborativeTeamBoard | null>(null);
  const [checkingBoard, setCheckingBoard] = useState(false);
  const [mapError, setMapError] = useState('');
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [policyError, setPolicyError] = useState(false);
  const policyWrite = useRef<{ enabled: boolean; version: number; verifying: boolean } | null>(null);
  const boardRequest = useRef(0);
  const mapBoard = reviewBoard ?? board;
  const projectPolicy = snapshot?.projectId === projectId ? snapshot.boardAutoFill : undefined;
  const cardPreview = useMemo(() => {
    if (!whole?.boardMapEnabled || !mapBoard || whole.projectId !== projectId) return null;
    const hidden = new Set(whole.cardInbox?.hidden);
    return teamWhiteboardCardPreview(projectId, { ...mapBoard, cards: mapBoard.cards.filter(card => !hidden.has(card.id)) }, whole.nodes);
  }, [whole, mapBoard, projectId]);
  const [nodes, setNodes, changeSaved] = useNodesState<Node>([]);
  const [selectedColumnId, setSelectedColumnId] = useState('');
  const [movingColumn, setMovingColumn] = useState<ColumnMove | null>(null);
  const [insertion, setInsertion] = useState<ColumnDrop | null>(null);
  const [dropBoardId, setDropBoardId] = useState<string | null>(null);
  const [pathDrop, setPathDrop] = useState<PathDrop>('');
  const dragStart = useRef<TeamWhiteboardSnapshot | null>(null);
  const inspectorRef = useRef<HTMLElement>(null);
  /** The last answer of the host, also between two renderings. */
  const savedBoard = useRef<TeamWhiteboardSnapshot | null>(null);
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
  const [newPosition, setNewPosition] = useState<{ x: number; y: number; sectionId?: string; boardId?: string }>({ x: 100, y: 100 });
  const [toolPaletteOpen, setToolPaletteOpen] = useState(false);
  const { editing, setEditing, focusEditor, continueEditing, editAll, typed, onNodesChange, measured, moving } = useSketchEditor(flowApi, draftNodeId, changeSaved);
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
  const [promotionError, setPromotionError] = useState<Trouble>('');
  const [planRequests, setPlanRequests] = useState<TeamPlanRequest[] | null>(null);
  const planGeneration = useRef(0);
  const submissionVersion = useRef(0);
  const [requestMutationId, setRequestMutationId] = useState('');
  const [requestBusy, setRequestBusy] = useState(false);
  const [requestError, setRequestError] = useState<Trouble>('');
  const [requestPreview, setRequestPreview] = useState<TeamWhiteboardPromotionPreview | null>(null);
  const [bundlePending, setBundlePending] = useState(false);
  const promotionContextRef = useRef('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [unsentText, setUnsentText] = useState<{ title: string; description: string } | null>(null);
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [outboxLoading, setOutboxLoading] = useState(true);
  const [outboxError, setOutboxError] = useState<Trouble>('');
  const [outboxBusyId, setOutboxBusyId] = useState('');
  const [discardConfirmId, setDiscardConfirmId] = useState('');
  const outboxPoll = useRef(false);
  const outboxRequest = useRef(0);
  const [busy, setBusy] = useState(false);
  /** What does not reach the host by itself. A request on its way only joins the list once it is over or takes long,
   * otherwise the list would push the canvas down for a moment. */
  const outboxBefore = useRef(outbox);
  if (!busy) outboxBefore.current = outbox;
  const waitingSince = useRef(new Map<string, number>());
  const unsettled = outbox.filter(({ mutationId, state }) => (!busy || outboxBefore.current.some(item => item.mutationId === mutationId))
    && (state !== 'pending' || Date.now() - (waitingSince.current.get(mutationId) ?? 0) >= PENDING_SHOWN_MS));
  /** A request reads the list itself when it is over. A regular look in between would throw that answer away. */
  const sending = useRef(false);
  sending.current = busy || !!outboxBusyId;
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<Trouble>('');
  const [notice, setNotice] = useState<string | RequestNotice>('');
  const [connection, setConnection] = useState<'connecting' | 'live' | 'offline'>('connecting');
  const [selections, setSelections] = useState<TeamWhiteboardSelectionMember[]>([]);
  /** Cards beside the canvas. An older host does not know them and keeps the button for the columns. */
  const hasTray = canEdit && !!whole?.cardInbox && !!whole.changeSetsEnabled && !!whole.cardBoxesEnabled;
  const waitingCards = useTeamWaitingCards(hasTray ? whole.cardInbox : undefined, board, outbox, () => window.studio.teamBoard({ workspaceId, projectId, expectedMemberId: memberId }).catch(() => null));
  const trayState = useInboxTray(projectId, !!whole?.cardInbox?.waiting.length, hasTray && !loading, canvasRef);
  const tray = { projectId, ...waitingCards, ...trayState, setOpen: (open: boolean) => { trayState.setOpen(open); if (open) waitingCards.readNames(); } };
  const trayText = useWhiteboardInboxText(true);
  const [placedCard, setPlacedCard] = useState<{ id: string; title: string; where?: string } | null>(null);
  /** The box that just came from there, or the sub-board that took it. It stands out for a moment. */
  const [arrived, setArrived] = useState('');
  /** A box that was moved here while someone else put it at this place. The host says who, sometimes a little later. */
  const [overtaken, setOvertaken] = useState<{ id: string; x: number; y: number; name?: string } | null>(null);
  const lastMoves = useRef(new Map<string, TeamWhiteboardMove>());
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
  /** Everyone who asked while a read was under way. That read may have begun before their change. */
  const queuedRefresh = useRef<Array<() => void>>([]);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const boardRef = useRef(board);
  boardRef.current = board;
  const selectionKey = [...selectedIds].sort().join(':');
  // Applying a proposal can add and remove boxes. The conversation that led to it goes on with the result.
  const [followed, setFollowed] = useState<{ selection: string; talk: string; created: string[] } | null>(null);
  const talkKey = followed?.selection === selectionKey ? followed.talk : selectionKey;
  const [proposalApplied, setProposalApplied] = useState('');
  const [applying, setApplying] = useState(false);
  const [steps, setSteps] = useState(NO_TEAM_STEPS);
  const returnedNode = useRef('');
  const proposalText = useProposalText();
  const canCompare = canEdit && !!snapshot?.changeSetsEnabled;
  const titleOf = useCallback((node: WhiteboardNode) => (node.reference?.kind === 'card' && board?.cards.find(card => card.id === (node.reference as { cardId: string }).cardId)?.title) || node.title, [board]);
  const selectionReview = useWhiteboardProposal(canCompare ? selectionKey : '', snapshot ?? noBoard, titleOf, proposedBox);
  const places = useTeamWhiteboardPlaces({ workspaceId, projectId, memberId, connected: connection === 'live' && !stale, boardId, whole: whole ?? noBoard, board: snapshot ?? noBoard, waiting: tray.waiting, titleOf });
  const levelName = levels.path.at(-1)?.title ?? levelText.main;
  const talk = useTeamWhiteboardTalk({ workspaceId, projectId, memberId, connected: connection === 'live' && !stale, boardId, where: levelName, titleOf, look: proposedBox, goTo: next => goToLevel(next),
    board: useMemo(() => ({ ...snapshot ?? noBoard, whole: whole ?? noBoard, boardId }), [snapshot, whole, boardId]) });
  const placing = places.review.open, talking = !placing && talk.review.open;
  const review = placing ? places.review : talking ? talk.review : selectionReview;
  const comparing = canCompare && review.open;
  /** A drawing or a plan from a conversation and places for waiting cards are compared without a selection. */
  const sketching = comparing && (placing || talking || !selectionKey);
  /** While the conversation is open, its proposal is decided there. */
  const inChat = talking && talk.chat.active;
  // Whoever talks about the whole whiteboard wants to see it.
  const talkCovers = !useChatBesideCard(talk.chat.active) && talk.chat.active;
  const handoff = useContext(SketchHandoff);
  const shownSketch = useRef<SketchRequest | null>(null);
  const comparingRef = useRef(comparing);
  comparingRef.current = comparing;

  const moverOf = useCallback((node: TeamWhiteboardNode) => {
    const move = lastMoves.current.get(node.id);
    return move && samePlace(move, node) ? move : undefined;
  }, []);
  const sayOvertaken = useCallback((node: TeamWhiteboardNode) => {
    const move = moverOf(node);
    setOvertaken({ id: node.id, x: node.x, y: node.y, ...(move && move.memberId !== memberId && { name: move.displayName }) });
  }, [memberId, moverOf]);
  useEffect(() => {
    if (!overtaken) return;
    const timer = setTimeout(() => setOvertaken(null), 6_000);
    return () => clearTimeout(timer);
  }, [overtaken]);

  /** Puts the boxes of one level on the canvas. A box that is being edited keeps its unsaved place. */
  const draw = useCallback((next: TeamWhiteboardSnapshot, level: string | null, marked: readonly string[]) => {
    const columnIds = new Set(next.sections?.filter(item => item.layout === 'column').map(item => item.id));
    setNodes(current => keepMeasured(current, whiteboardLevel(next, level).nodes.map((node: TeamWhiteboardNode) => { const localDraft = draftRef.current?.id === node.id ? draftRef.current : null;
      const cardId = node.reference?.kind === 'card' ? node.reference.cardId : null;
      return { id: node.id, position: localDraft ? { x: localDraft.x, y: localDraft.y } : { x: node.x, y: node.y },
      type: 'sharedBox', data: { label: cardId ? boardRef.current?.cards.find((card) => card.id === cardId)?.title ?? node.title : node.title,
        description: node.description, shape: node.shape, localAttachment: node.localAttachment,
        cardColumn: cardId && !node.localAttachment ? node.linkedTask?.columnName : undefined,
        checklist: node.contentKind === 'checklist' ? node.checklistItems ?? [] : undefined, checklistError: node.checklistError,
        ...(node.subBoard && { inside: whiteboardInside(next, node.id), whole: next }) },
      ...sharedBoxGeometry(node, columnIds.has(node.sectionId ?? '')), draggable: editable(node),
      ...(node.localAttachment && { connectable: false }),
      selectable: true, selected: marked.includes(node.id),
    }; })));
  }, [setNodes]);

  /** Settles once a read that began after this call has been shown. */
  const refresh = useCallback(async (): Promise<void> => {
    const currentGeneration = generation.current;
    if (inFlightGeneration.current === currentGeneration) return new Promise(resolve => { queuedRefresh.current.push(resolve); });
    inFlightGeneration.current = currentGeneration;
    // A read already in flight at the time of a policy change cannot verify that write.
    const verification = policyWrite.current?.verifying ? policyWrite.current : null;
    try {
      const next = await window.studio.teamWhiteboard({ workspaceId, projectId, expectedMemberId: memberId, levels: true });
      if (currentGeneration !== generation.current) return;
      if (verification && (next.boardAutoFill?.enabled !== verification.enabled ||
        next.boardAutoFill.version <= verification.version)) setPolicyError(true);
      savedBoard.current = next;
      setWhole(next); setStale(false); if (!pendingRef.current) setError(''); setLoading(false);
      const columnIds = new Set(next.sections?.filter(item => item.layout === 'column').map(item => item.id));
      setSelectedColumnId(current => columnIds.has(current) ? current : '');
      let level = nearestLevel(next.nodes).at(-1)?.id ?? null;
      const availableIds = new Set(whiteboardLevel(next, level).nodes.map((node) => node.id));
      let selectedNow = selectedIdsRef.current.filter((id) => availableIds.has(id));
      const choose = (node: TeamWhiteboardNode) => {
        level = node.boardId ?? null;
        openLevel(level, { selected: null, focus: node.id, all: next.nodes });
        selectedNow = [node.id];
        setSelectedId(node.id);
        draftRef.current = nodeDraft(node);
        setDraft(draftRef.current);
      };
      if (openNodeId && openedNode.current !== openNodeId + openRequest) {
        openedNode.current = openNodeId + openRequest;
        const target = next.nodes.find((node) => node.id === openNodeId);
        if (target) choose(target);
        else setNotice('Die verknüpfte Box ist auf diesem Whiteboard nicht mehr verfügbar.' satisfies TeamWhiteboardPhrase);
      }
      const returned = next.nodes.find(node => node.id === returnedNode.current);
      if (returned) {
        returnedNode.current = '';
        choose(returned);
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
          if (!samePlace(localDraft, localDraft.base) && !samePlace(localDraft, draftRef.current)) sayOvertaken(latest);
          setDraft((current) => {
            if (!current || current.id !== latest.id) return current;
            const rebased = rebaseNodeDraft(current, latest);
            draftRef.current = rebased;
            return JSON.stringify(rebased) === JSON.stringify(current) ? current : rebased;
          });
        }
      }
      draw(next, level, selectedNow);
    } catch (reason) {
      if (currentGeneration !== generation.current) return;
      if (verification) setPolicyError(true);
      setError({ reason: message(reason), wording: '{0} · Angezeigter Stand ist möglicherweise veraltet.' }); setLoading(false); setStale(true);
      // A stale or revoked snapshot must not leave a previously selected AI
      // source (and any answer based on it) shareable during reconnect.
      setSelections([]);
      // A proposal can be corrected or applied once the host answers again, unless it said no.
      if (!comparingRef.current || !message(reason).includes('Coordinator is unavailable')) {
        selectedIdsRef.current = []; setSelectedIds([]);
        setNodes((current) => current.map((node) => ({ ...node, selected: false })));
      }
      // Keep a dirty local edit visible. A failed or oversized initial snapshot never renders partial data.
    } finally {
      if (verification && policyWrite.current === verification && generation.current === currentGeneration) {
        policyWrite.current = null;
        setSavingPolicy(false);
      }
      if (inFlightGeneration.current === currentGeneration) {
        inFlightGeneration.current = null;
        if (queuedRefresh.current.length && generation.current === currentGeneration) {
          const waiting = queuedRefresh.current.splice(0);
          void refresh().then(() => { for (const resolve of waiting) resolve(); });
        }
      }
    }
  }, [workspaceId, projectId, memberId, openNodeId, openRequest, setNodes, draw, openLevel, nearestLevel, sayOvertaken]);

  const refreshOutbox = useCallback(async (): Promise<OutboxItem[] | null> => {
    const currentGeneration = generation.current;
    const request = ++outboxRequest.current;
    try {
      const items = await window.studio.pendingTeamWhiteboardMutations({ workspaceId, projectId });
      if (currentGeneration !== generation.current || request !== outboxRequest.current) return null;
      const known = waitingSince.current;
      waitingSince.current = new Map(items.map(({ mutationId }) => [mutationId, known.get(mutationId) ?? Date.now()]));
      setOutbox(items); setOutboxError(''); setOutboxLoading(false);
      return items;
    } catch (reason) {
      if (currentGeneration === generation.current && request === outboxRequest.current) {
        setOutboxError({ reason: message(reason), wording: 'Nicht gespeicherte Änderungen können nicht gelesen werden: {0}' }); setOutboxLoading(false);
      }
      return null;
    }
  }, [workspaceId, projectId]);

  useEffect(() => {
    generation.current++;
    for (const resolve of queuedRefresh.current.splice(0)) resolve();
    policyWrite.current = null; setSavingPolicy(false); setPolicyError(false);
    openedNode.current = ''; returnedNode.current = '';
    selectedIdsRef.current = []; setSteps(NO_TEAM_STEPS);
    lastMoves.current.clear(); setOvertaken(null); setArrived('');
    resetLevels(); setWaitingLevel(null); setFlowReady(false);
    setWhole(null); setNodes([]); setSelectedId(''); setSelectedIds([]); setSelectedEdgeId(''); setDraft(null);
    setSelectedColumnId(''); setMovingColumn(null); setInsertion(null); dragStart.current = null;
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
      if ('event' in event && event.event.type === 'revision') {
        const { moved } = event.event;
        if (moved) {
          lastMoves.current.set(moved.nodeId, moved);
          setOvertaken(current => current && !current.name && current.id === moved.nodeId && samePlace(current, moved) && moved.memberId !== memberId
            ? { ...current, name: moved.displayName } : current);
        }
        void refresh(); return;
      }
      if ('event' in event && event.event.type === 'selection' && !document.hidden) {
        // A successful snapshot refresh alone cannot renew the separate stream's selection evidence.
        clearTimeout(selectionExpiry);
        const peers = event.event.members.filter((member) => member.memberId !== memberId && member.clientId !== clientId.current);
        setSelections(peers);
        if (peers.length) selectionExpiry = setTimeout(clearSelections, selectionTimeoutMs);
      }
    });
    void window.studio.startTeamWhiteboardWatch({ workspaceId, projectId, clientId: clientId.current, watchId })
      .catch((reason: unknown) => { if (active) { setConnection('offline'); setError(message(reason)); } });
    const timer = setInterval(() => { if (active && !document.hidden) void refresh(); }, 5_000);
    return () => { active = false; generation.current++; clearInterval(timer); unsubscribe();
      clearTimeout(selectionExpiry); document.removeEventListener('visibilitychange', clearSelections);
      void window.studio.setTeamWhiteboardSelection({ workspaceId, projectId, clientId: clientId.current, nodeIds: [] }).catch(() => undefined);
      void window.studio.stopTeamWhiteboardWatch(watchId).catch(() => undefined); };
  }, [workspaceId, projectId, memberId, refresh, setNodes, resetLevels]);

  useEffect(() => {
    setOutbox([]); setOutboxLoading(true); setOutboxError(''); setOutboxBusyId(''); setDiscardConfirmId('');
    outboxPoll.current = true; void refreshOutbox().finally(() => { outboxPoll.current = false; });
    const timer = setInterval(() => { if (!document.hidden && !outboxPoll.current && !sending.current) {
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
      clientId: clientId.current, nodeIds: selectedIds.length > 20 ? [] : selectedIds }).catch(() => undefined); };
    heartbeat();
    const timer = setInterval(heartbeat, 5_000);
    return () => clearInterval(timer);
  }, [workspaceId, projectId, selectedIds, Boolean(snapshot), connection]);

  // Several windows may belong to one person. Only aim at boxes in the current authorized snapshot.
  const peers = useMemo(() => {
    if (!whole || stale || connection !== 'live' || !selections.length) return [];
    const at = new Map(whole.nodes.map((node) => [node.id, node.boardId ?? null]));
    const byMember = new Map<string, { memberId: string; displayName: string; nodeIds: Set<string>; elsewhere: Map<string, string | null> }>();
    for (const { memberId, displayName, nodeIds } of selections) {
      const peer = byMember.get(memberId) ?? { memberId, displayName, nodeIds: new Set<string>(), elsewhere: new Map<string, string | null>() };
      for (const id of nodeIds) if (at.get(id) === boardId) peer.nodeIds.add(id); else if (at.has(id)) peer.elsewhere.set(id, at.get(id)!);
      byMember.set(memberId, peer);
    }
    return [...byMember.values()].sort((a, b) => Number(b.nodeIds.size > 0) - Number(a.nodeIds.size > 0) || Number(b.elsewhere.size > 0) - Number(a.elsewhere.size > 0));
  }, [selections, whole, boardId, stale, connection]);
  const highlightedNodes = useMemo(() => {
    if (!peers.length) return nodes;
    const selected = new Set(peers.flatMap((peer) => [...peer.nodeIds]));
    return nodes.map((node) => selected.has(node.id) ? { ...node, className: `${node.className} remote-selected` } : node);
  }, [nodes, peers]);

  const here = snapshot?.nodes.find((node) => node.id === selectedId);
  /** The box that is open for editing. It stays open when someone puts it on another level. */
  const selected = here ?? (draft?.id === selectedId ? whole?.nodes.find(node => node.id === selectedId) : undefined);
  /** The name of the level where that box lies now. */
  const movedTo = selected && !here ? (selected.boardId && whole?.nodes.find(node => node.id === selected.boardId)?.title) || t('Whiteboard') : '';
  const columns = useMemo(() => snapshot?.sections?.filter(section => section.layout === 'column') ?? [], [snapshot]);
  const lockedColumns = useMemo(() => new Set(snapshot?.nodes.flatMap(node =>
    node.sectionId && protectedMember(node, canAcceptPlan) ? [node.sectionId] : [])), [snapshot, canAcceptPlan]);
  const selectedColumn = columns.find(section => section.id === selectedColumnId);
  const memberColumn = columns.find(section => section.id === selected?.sectionId);
  const stack = memberColumn && snapshot ? columnMembers(snapshot.nodes, memberColumn.id) : [];
  const stackIndex = stack.findIndex(node => node.id === selected?.id);
  const draftColumn = columns.find(section => section.id === newPosition.sectionId);
  const draftLevelLost = (newPosition.boardId ?? null) !== boardId;
  const draftTargetLost = draftLevelLost || (!!newPosition.sectionId && (!snapshot?.columnsEnabled || !draftColumn));
  const selectedEdge = snapshot?.edges.find((edge) => edge.id === selectedEdgeId);
  const linkedCardId = selected?.reference?.kind === 'card' ? selected.reference.cardId : null;
  const existingCard = promotionMode === 'link' ? board?.cards.find((card) => card.id === promotionExistingCardId) : null;
  const selectedTargetColumnId = promotionMode === 'link' ? existingCard?.columnId ?? '' : promotionColumnId;
  const selectedExistingCardId = promotionMode === 'link' ? promotionExistingCardId : null;
  const remoteForSelected = peers.filter((member) => member.nodeIds.has(selectedId));
  const colorMembers = projectMembers === undefined ? fallbackMembers : projectMembers;
  const writable = canEdit && !stale && !comparing;
  const selectedEditable = writable && !!selected && editable(selected);
  const marked = selectedIds.length > 1 ? selectedIds : here && !here.localAttachment ? [here.id] : [];
  const markedItems: MarkedItems = { nodeIds: marked, sectionIds: selectedColumn ? [selectedColumn.id] : [], lineIds: [] };
  const levelMove = useWhiteboardMove({ whole: whole ?? noBoard, from: boardId, marked: markedItems });
  const moveRefused = !!whole && !!levelMove.plan && typeof levelMove.plan !== 'string' && !teamMoveAllowed(whole, levelMove.plan, canAcceptPlan);
  const inside = useMemo(() => whole && here?.subBoard ? whiteboardInside(whole, here.id) : null, [whole, here]);
  promotionContextRef.current = `${selectedId}:${selected?.revision ?? ''}:${selectedTargetColumnId}:${selectedExistingCardId ?? ''}`;
  const canPromote = Boolean(canAcceptPlan && here && selected?.planState === 'draft' && !selected.reference && !selected.localAttachment &&
    (selected.shape === 'card' || selected.shape === 'step') && board?.columns.length && !stale);
  const ownRequests = canProposePlan && !canAcceptPlan && !stale && snapshot?.projectId === projectId ? planRequests : null;
  const existingRequest = ownRequests?.find(request =>
    selected?.planState === 'draft' && request.nodeId === selected.id && request.status === 'pending');
  const requestedColumn = board?.columns.find(column => column.id === existingRequest?.targetColumnId)?.name ?? t('unbekannter Spalte');
  // A bounded list may omit an older request. Only the matching row can establish its decision.
  const feedback = typeof notice === 'string' ? undefined : ownRequests?.find(request =>
    request.nodeId === selected?.id && request.id === notice.id &&
    (existingRequest ? existingRequest.id === request.id : request.status !== 'pending') &&
    matchesSubmission(request, memberId, notice.mutationId, notice.preview));
  const canRequestPlan = Boolean(ownRequests && here && !existingRequest && feedback?.status !== 'approved' &&
    selected?.planState === 'draft' && !selected.reference && !selected.localAttachment && (selected.shape === 'card' || selected.shape === 'step') && board?.columns.length);
  const edgeAppearanceDirty = Boolean(edgeBase && edgeBase.id === selectedEdgeId && (edgeAppearance.label !== edgeBase.label ||
    edgeAppearance.lineStyle !== edgeBase.lineStyle || edgeAppearance.endMarker !== edgeBase.endMarker));
  const edgeConflict = edgeAppearanceDirty && (!writable || edgeBase?.revision !== selectedEdge?.revision);
  useEffect(() => {
    if (!selectedEdge || edgeAppearanceDirty || selectedEdge.revision === edgeBase?.revision) return;
    setEdgeBase(selectedEdge);
    setEdgeAppearance({ label: selectedEdge.label, lineStyle: selectedEdge.lineStyle, endMarker: selectedEdge.endMarker });
  }, [selectedEdge, edgeBase, edgeAppearanceDirty]);
  const dirtyDraft = Boolean(draft && draftChanged(draft));
  const requestPreviewCurrent = Boolean(requestPreview && selected && requestPreview.nodeId === selected.id &&
    requestPreview.sourceRevision === selected.revision && requestPreview.targetColumnId === selectedTargetColumnId &&
    requestPreview.cardId === selectedExistingCardId &&
    !pending && !dirtyDraft);
  const promotionCurrent = Boolean(promotionPreview && selected && promotionPreview.nodeId === selected.id &&
    promotionPreview.sourceRevision === selected.revision && promotionPreview.targetColumnId === selectedTargetColumnId &&
    promotionPreview.cardId === selectedExistingCardId &&
    !pending && !dirtyDraft);
  const unsaved = Boolean(batchBusy || unsentText || pending || promotionBusy || promotionMutationId || requestBusy || requestMutationId || bundlePending || dirtyDraft || edgeAppearanceDirty || (newShape && (newTitle.trim() || newDescription.trim())) || edgeDraft?.sourceId || edgeDraft?.targetId);
  const mayLeave = useCallback(() => {
    if (batchOpen) return false;
    if (!unsaved) return true;
    if (unsentText) return false;
    if (newShape && newTitle.trim() && writable && !busy && !pending && !draftTargetLost) {
      void submit({ kind: 'create-node', shape: newShape, title: newTitle.trim(), description: newDescription.trim(), ...newPosition }, true);
      return false;
    }
    if (dirtyDraft && draft && selectedEditable && !busy && !pending && draft.title.trim()) {
      void submit(nodeDraftOperation(draft), true);
      return false;
    }
    if (busy) return false;
    if (pending) { setNotice('Änderung nicht bestätigt. Erneut senden oder den Entwurf bewusst verwerfen.' satisfies TeamWhiteboardPhrase); return false; }
    setNotice('Es gibt einen nicht gespeicherten Entwurf. Speichern oder „Entwurf verwerfen“ wählen.' satisfies TeamWhiteboardPhrase);
    return false;
  }, [batchOpen, unsaved, unsentText, newShape, newTitle, newDescription, newPosition, writable, busy, pending, dirtyDraft, draft, selectedEditable, draftTargetLost]);
  const { hold, notice: leaveNotice } = useWhiteboardLeaveNotice(busy || (!pending && Boolean(dirtyDraft || (newShape && newTitle.trim()))), Boolean(error));
  useLayoutEffect(() => registerLeaveGuard?.(() => {
    if (mayLeave()) return true;
    hold();
    return false;
  }), [registerLeaveGuard, mayLeave, hold]);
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
      clearColumnSelection();
      setToolPaletteOpen(false); setNotice('');
    },
    cancelDraft: edgeDraft && !busy && !pending ? () => {
      if ((!edgeAppearance.label.trim() && edgeAppearance.lineStyle === 'solid' && edgeAppearance.endMarker === 'arrow') || window.confirm(t('Verbindungsentwurf verwerfen?'))) cancelConnection();
    } : undefined,
  });
  const flowEdges = useMemo<Edge[]>(() => {
    const edges: Edge[] = (snapshot?.edges ?? []).map(edge => ({
      id: edge.id, source: edge.sourceId, target: edge.targetId,
      label: edge.label || undefined, type: 'boxLine', className: `team-wb-edge ${edge.lineStyle}${levelMove.changing.has(edge.id) ? ' wb-edge-changing' : ''}`,
      markerEnd: edge.endMarker === 'arrow' ? { type: MarkerType.ArrowClosed } : undefined,
    }));
    if (edgeDraft && currentLink) edges.push({ id: 'team-whiteboard-unsaved-edge', type: 'boxLine',
      source: edgeDraft.sourceId, target: edgeDraft.targetId, label: edgeAppearance.label || undefined,
      className: `team-wb-edge wb-unsaved-edge ${edgeAppearance.lineStyle}`, selectable: false,
      markerEnd: edgeAppearance.endMarker === 'arrow' ? { type: MarkerType.ArrowClosed, color: 'var(--accent)' } : undefined });
    return namedEdges(t.language, edges, snapshot?.nodes ?? []);
  }, [t.language, snapshot, edgeDraft, edgeAppearance, currentLink, levelMove.changing]);
  const editableNodes = useMemo(() => {
    if (!selectedEditable || linkedCardId || !draft || draft.id !== selectedId || editing !== selectedId) return highlightedNodes;
    const multiline = draft.shape === 'note' || draft.shape === 'text';
    return highlightedNodes.map((node) => node.id !== selectedId ? node : { ...node,
      data: { ...node.data, description: multiline ? '' : draft.description,
        editor: <SketchTextEditor value={draft} multiline={multiline} readOnly={Boolean(pending) && !busy} focusEditor={focusEditor} typed={typed}
          onChange={(fields) => setDraft((current) => current?.id === node.id ? { ...current, ...fields } : current)}
          onFinish={() => setEditing('')} /> } });
  }, [selectedEditable, linkedCardId, draft, selectedId, editing, highlightedNodes, pending, busy, focusEditor, typed]);
  const writing = t(shapes.find(item => item.id === newShape)?.write ?? 'Notiz schreiben');
  const boxes = useMemo<Node[]>(() => newShape ? [...highlightedNodes, { id: draftNodeId, type: 'sharedBox', measured,
    position: moving ?? (snapshot && draftColumn ? columnAppend(snapshot, draftColumn) : newPosition),
    ...(draftColumn && whiteboardColumnNodeSize({})),
    className: `team-wb-node team-wb-new-draft shape-${newShape}` + (draftColumn ? ' team-wb-column-member has-width has-height' : ''),
    selectable: false, connectable: false, draggable: writable && !busy && !pending,
    data: { label: newTitle, description: '', shape: newShape, editor: newShape === 'note' || newShape === 'text'
      ? <NoteText ref={focusEditor} className="team-wb-inline-input nodrag nopan" readOnly={!writable || (!!pending && !busy)} aria-label={writing}
          placeholder={t('Hier schreiben…')} rows={3} value={{ title: newTitle, description: newDescription }}
          onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}
          onChange={(fields) => { setNewTitle(fields.title); setNewDescription(fields.description); }} />
      : <input ref={focusEditor} className="team-wb-inline-input nodrag nopan" readOnly={!writable || (!!pending && !busy)} aria-label={writing}
          placeholder={writing + '…'} maxLength={120} value={newTitle}
          onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}
          onChange={(event) => setNewTitle(event.currentTarget.value)} /> } }] : editableNodes,
    [highlightedNodes, editableNodes, focusEditor, measured, moving, newShape, newPosition, newTitle, newDescription, writable, busy, pending, draftColumn, snapshot, t, writing]);
  const canChangeColumns = !!snapshot?.columnsEnabled && writable && !unsaved && !busy && !connector.picking && !outboxBusyId;
  const names = useSectionNames(whole?.sections ?? [], !!whole?.columnsEnabled && writable && !busy && !pending && !connector.picking && !outboxBusyId,
    (column, title) => submit({ kind: 'update-column', id: column.id, expectedUpdatedAt: column.updatedAt, title }));
  const geometry = snapshot ? sharedGeometry(snapshot, {
    label: tx('Spalte'), selectedId: selectedColumnId, locked: lockedColumns, disabled: !canChangeColumns,
    onNote: column => placeShape('note', undefined, column),
    names,
  }) : [];
  const flowBoxes = useMemo(() => {
    const links = snapshot?.edges ?? [];
    const ports = whiteboardPorts(snapshot?.nodes ?? [], edgeDraft && currentLink ? [...links, edgeDraft] : links);
    return boxes.map(box => ({ ...box, ...ports.get(box.id), ...(box.id === dropBoardId ? { className: box.className + ' wb-board-drop' }
      : box.id === arrived && { className: box.className + ' wb-arrived' }),
      draggable: box.draggable && (box.id === draftNodeId || (!unsaved && !connector.picking && !busy && writable &&
        (!box.className?.includes('team-wb-column-member') || canChangeColumns))) }));
  }, [snapshot, edgeDraft, currentLink, boxes, dropBoardId, arrived, connector.picking, unsaved, busy, writable, canChangeColumns]);
  const canvasNodes = snapshot ? previewColumns([...geometry, ...flowBoxes], snapshot, movingColumn, insertion) : [];
  const savedSpots = useMemo(() => [...snapshot?.sections ?? [], ...snapshot?.nodes ?? []], [snapshot]);
  const shownFlow = comparing ? review.preview({ nodes: canvasNodes, edges: flowEdges }) : { nodes: canvasNodes, edges: flowEdges };
  useProposalView(review, canvasRef, flowApi);
  const drawn = !!snapshot && nodes.length === snapshot.nodes.length && nodes.every((node, index) => node.id === snapshot.nodes[index]!.id);
  useLevelArrival({ levels, canvas: canvasRef, flow: flowApi, ready: drawn && flowReady && !loading,
    ids: [...geometry.filter(node => node.type !== 'lineBounds'), ...nodes].map(node => node.id), lines: snapshot?.lines ?? [] });
  useEffect(() => { if (flowReady && boardId === null) levels.seen.current.add(null); }, [flowReady, boardId, levels.seen]);
  // While edits are compared, the boxes also glide between before and after.
  const spots = comparing ? shownFlow.nodes.map(({ id, position }) => ({ id, ...position })) : savedSpots;
  useCanvasGlide(canvasRef, spots);
  // Without anything to say about a choice or a draft, the canvas gets the whole width.
  const detailsShown = Boolean(levelMove.open || batchOpen || (sketching && !inChat) || edgeConflict || (draft && dirtyDraft) || newShape || edgeDraft
    || selectedIds.length || selectedColumn || selected || selectedEdge);
  useBesideDetails(detailsShown, selectedId, flowApi, canvasRef);
  useSoftSwap(inspectorRef, [...(movedTo ? [selectedId] : selectedIds), selectedColumnId, selectedEdgeId].join('|'));
  useLayoutEffect(() => {
    if (!movedTo || editing !== selectedId) return;
    // The box left the canvas while someone was writing in it. The details take over with the same text.
    setEditing('');
    const field = inspectorRef.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(selected?.shape === 'note' || selected?.shape === 'text' ? 'textarea' : 'input');
    field?.focus(); field?.setSelectionRange(field.value.length, field.value.length);
  }, [movedTo, editing, selectedId, selected?.shape, setEditing]);

  useEffect(() => {
    // The cards lie on the main board.
    if (mapRevision != null && boardId) { setMapRevision(null); return; }
    if (!snapshot || mapRevision == null || snapshot.revision < mapRevision) return;
    const frame = requestAnimationFrame(() => {
      void flowApi.current?.fitView(whiteboardFit);
      setMapRevision(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [snapshot, mapRevision, boardId]);

  // Shrinking a window can strand the whole stack outside the canvas. Keep
  // the current zoom and pan as long as a box or a heading is still in view.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !columns.length || typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    let previous = canvas.getBoundingClientRect();
    const observer = new ResizeObserver(() => {
      const bounds = canvas.getBoundingClientRect();
      const shrank = bounds.width < previous.width || bounds.height < previous.height;
      previous = bounds;
      if (!shrank || !bounds.width || !bounds.height) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (canvas.querySelector('.dragging')) return;
        const visible = Array.from(canvas.querySelectorAll('.team-wb-node, .wb-column-heading')).some(item => {
          const box = item.getBoundingClientRect();
          return box.left < bounds.right - 20 && box.right > bounds.left + 20 &&
            box.top < bounds.bottom - 20 && box.bottom > bounds.top + 20;
        });
        if (!visible) void flowApi.current?.fitView({ ...whiteboardFit, duration: 0 });
      });
    });
    observer.observe(canvas);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [columns.length]);

  useEffect(() => {
    if (!newShape || !newTitle.trim() || !writable || busy || pending || draftTargetLost || moving) return;
    const timer = window.setTimeout(() => { void submit({ kind: 'create-node', shape: newShape, title: newTitle.trim(),
      description: newDescription.trim(), ...newPosition }, true); }, 700);
    return () => window.clearTimeout(timer);
  }, [newShape, newTitle, newDescription, newPosition, writable, busy, pending, workspaceId, projectId, draftTargetLost, moving]);

  useEffect(() => {
    if (!draft || !dirtyDraft || !selectedEditable || busy || pending || !draft.title.trim()
      || !Number.isFinite(draft.x) || !Number.isFinite(draft.y)) return;
    const timer = window.setTimeout(() => { void submit(nodeDraftOperation(draft), true); }, 700);
    return () => window.clearTimeout(timer);
  }, [draft, dirtyDraft, selectedEditable, busy, pending, workspaceId, projectId]);

  function clearColumnSelection() { setSelectedColumnId(''); }

  function chooseColumn(section: WhiteboardSection) {
    if (pendingRef.current || connector.picking || !mayLeave()) return;
    setSelectedColumnId(section.id); setSelectedId(''); setSelectedEdgeId(''); setSelectedIds([]);
    setNodes(current => current.map(node => node.selected ? { ...node, selected: false } : node));
    setEditing(''); setDraft(null); setNewShape(null); setNotice(''); setToolPaletteOpen(false);
  }

  function canvasPoint(point?: Node['position']) {
    const { left, top, width, height } = besideInbox(canvasRef.current?.querySelector('.react-flow')?.getBoundingClientRect());
    return flowApi.current?.screenToFlowPosition(point ?? { x: left + (width || 600) / 2, y: top + (height || 400) / 2 }) ?? point ?? { x: 200, y: 150 };
  }

  /** Moves the view only if the point would be out of sight. */
  function follow(point: Node['position'], center = point) {
    const api = flowApi.current, canvas = canvasRef.current?.getBoundingClientRect(), { left, top, width, height } = besideInbox(canvas);
    const shown = api?.flowToScreenPosition?.(point);
    if (api && canvas && width && shown && (shown.x < left + 40 || shown.x > left + width - 40 || shown.y < top || shown.y > top + height))
      void api.setCenter(center.x - (left - canvas.left) / 2 / api.getZoom(), center.y, { zoom: api.getZoom(), duration: motionTime(180) });
  }

  /** A new box gets its text where it lies, so all of it has to be in sight. */
  function followBox({ x, y, width, height }: { x: number; y: number; width: number; height: number }) {
    for (const corner of [{ x, y }, { x: x + width, y: y + height }]) follow(corner, { x: x + width / 2, y: y + height / 2 });
  }

  function createColumn(point?: Node['position']) {
    if (!snapshot || !canChangeColumns || pendingRef.current) return;
    const position = columnPosition(snapshot, canvasPoint(point), !!point);
    setToolPaletteOpen(false); setNewShape(null); setEditing('');
    void submit({ kind: 'create-column', title: columns.length ? tx('Spalte') + ' ' + (columns.length + 1) : tx('Neue Spalte'), ...position, ...onLevel });
  }

  function moveColumn(column: WhiteboardSection, point: Node['position']) {
    setMovingColumn(null);
    if (!canChangeColumns || pendingRef.current || lockedColumns.has(column.id)) return;
    const x = Math.round(point.x), y = Math.round(point.y);
    if (x === column.x && y === column.y) return;
    chooseColumn(column);
    setMovingColumn({ id: column.id, x, y });
    void submit({ kind: 'update-column', id: column.id, expectedUpdatedAt: column.updatedAt, x, y })
      .finally(() => setMovingColumn(null));
  }

  /** Where a new box goes. It covers another one only if the person dropped it there. `moved`: that is not the middle of the view. */
  function placeFor({ width, height }: { width: number; height: number }, point?: Node['position'], into?: WhiteboardSection) {
    const position = canvasPoint(point);
    const column = into ?? (!point ? selectedColumn : undefined);
    const target = snapshot?.columnsEnabled ? column ? columnAppend(snapshot, column) : teamColumnDrop(snapshot, position) : null;
    if (target) return { place: { x: target.x, y: target.y, sectionId: target.id, ...onLevel }, moved: false };
    const wanted = { x: Math.round(position.x - width / 2), y: Math.round(position.y - 45) };
    const free = point || !whole ? null : newBoxSpot(whole, { ...wanted, width, height }, { boardId, near: position, columnsOnly: true, sizes: measuredSizes(nodes) });
    return { place: { x: free?.x ?? wanted.x, y: free?.y ?? wanted.y, ...onLevel }, moved: !!free };
  }

  /** A sub-board exists at once, like a column. Its name is ready to be typed over. */
  function createSubBoard(point?: Node['position']) {
    if (!snapshot || !canNest || !writable || busy || pendingRef.current || !mayLeave()) return;
    const { place, moved } = placeFor(BOARD_TILE, point);
    const count = snapshot.nodes.filter(node => node.subBoard && node.title.startsWith(levelText.moveNew)).length;
    setToolPaletteOpen(false); setNewShape(null); clearColumnSelection();
    if (moved) followBox({ ...place, ...BOARD_TILE });
    void submit({ kind: 'create-node', title: levelText.moveNew + (count ? ' ' + (count + 1) : ''), ...place, subBoard: true });
  }

  /** Shows another level at once. Whoever calls this has dealt with open drafts. */
  function showLevel(next: string | null, focus?: string, all = whole) {
    if (!all) return;
    connector.stop();
    const marked = openLevel(next, { selected: selectedIds.length === 1 ? selectedIds[0]! : null, focus, all: all.nodes });
    const node = all.nodes.find(item => item.id === marked);
    const ids = node ? [node.id] : [];
    clearColumnSelection(); setToolPaletteOpen(false); setEditing(''); setNewShape(null); setEdgeDraft(null); setSelectedEdgeId(''); setArrived('');
    setSelectedId(marked ?? ''); selectedIdsRef.current = ids; setSelectedIds(ids);
    draftRef.current = node ? nodeDraft(node) : null; setDraft(draftRef.current);
    draw(all, next, ids);
  }

  /** Opens another level. Text that is still being saved goes first, then the level opens by itself. */
  function goToLevel(next: string | null, focus?: string) {
    if (!whole || (comparing && !talking) || applying) return;
    const before = pendingRef.current;
    if (mayLeave()) { setWaitingLevel(null); setNotice(''); showLevel(next, focus); }
    else if (busy || pendingRef.current !== before) setWaitingLevel({ next, focus });
  }
  useEffect(() => {
    if (!waitingLevel || busy) return;
    setWaitingLevel(null);
    if (!error) goToLevel(waitingLevel.next, waitingLevel.focus);
  }, [waitingLevel, busy, error]);

  function placeShape(shape: WhiteboardNodeShape, point?: Node['position'], into?: WhiteboardSection) {
    if (!writable || busy || pendingRef.current || !mayLeave()) return;
    const size = { width: 200, height: 110 }, { place, moved } = placeFor(size, point, into);
    if (moved) followBox({ ...place, ...size });
    setNewPosition(place);
    clearColumnSelection();
    setEditing(''); setNewShape(shape); setNewTitle(''); setNewDescription(''); setToolPaletteOpen(false);
    setSelectedId(''); setSelectedIds([]); setSelectedEdgeId(''); setEdgeDraft(null); setPending(null); setNotice('');
  }

  function chooseNode(node: TeamWhiteboardNode, edit = false) {
    if (comparing || !mayLeave() || pendingRef.current) return;
    clearColumnSelection(); setArrived('');
    setEditing(edit && writable && editable(node) && node.reference?.kind !== 'card' ? node.id : '');
    setSelectedId(node.id); setSelectedIds([node.id]); setSelectedEdgeId(''); setNewShape(null); setEdgeDraft(null); setPending(null); setNotice(''); setToolPaletteOpen(false);
    setDraft(nodeDraft(node));
    setPromotionPreview(null); setPromotionMutationId(''); setPromotionError(''); setPromotionColumnId('');
    setPromotionMode('create'); setPromotionExistingCardId('');
    setRequestMutationId(''); setRequestError(''); setRequestPreview(null);
  }

  function placeNode(source: TeamWhiteboardNode, sectionId: string | null, point: Node['position']) {
    if (!snapshot || !canChangeColumns || pendingRef.current || !editable(source)) return;
    const position = { x: Math.round(point.x), y: Math.round(point.y), sectionId };
    if (shiftsProtectedMember(snapshot, source, position, canAcceptPlan)) {
      setError('Dabei würde sich eine geschützte Box verschieben. Wähle eine andere Position.' satisfies TeamWhiteboardPhrase);
      return;
    }
    if (sectionId && source.sectionId === sectionId) {
      const members = columnMembers(snapshot.nodes, sectionId);
      if (members.filter(item => item.id !== source.id && item.y < position.y).length === members.findIndex(item => item.id === source.id)) return;
    }
    chooseNode(source);
    return submit({ kind: 'place-node', id: source.id, expectedRevision: source.revision,
      expectedBoardRevision: snapshot.revision, ...position });
  }

  function reorderItem(direction: 1 | -1) {
    const neighbor = stack[stackIndex + direction];
    if (selected && memberColumn && neighbor)
      placeNode(selected, memberColumn.id, { x: selected.x, y: neighbor.y + (direction === 1 ? 1 : 0) });
  }

  function showInsertion(target: ColumnDrop | null) {
    setInsertion(current => current?.id === target?.id && current?.top === target?.top ? current : target);
  }

  /** The sub-board under the pointer while saved boxes are dragged. */
  function boardTarget(event: MouseEvent | TouchEvent, node: Node, dragged?: Node[]): string | null {
    if (!snapshot?.nodes.some(item => item.id === node.id)) return null;
    return subBoardAt(dragPoint(flowApi.current, event, node), [node, ...dragged ?? []]);
  }

  /** Inside another whiteboard, its name leads out of it: for a click and for a dragged box. */
  function held(event: MouseEvent | TouchEvent, node: Node): PathDrop {
    if (!boardId || !canMove || !snapshot?.nodes.some(item => item.id === node.id)) return '';
    return heldOverPath(event) ? 'over' : 'ready';
  }

  function subBoardAt({ x, y }: Node['position'], moving: readonly { id: string }[] = []): string | null {
    if (!snapshot?.levelsEnabled) return null;
    return snapshot.nodes.find(item => {
      if (!item.subBoard || moving.some(other => other.id === item.id)) return false;
      const { width, height } = { ...whiteboardColumnNodeSize(item), ...nodes.find(drawn => drawn.id === item.id)?.measured };
      return x >= item.x && x <= item.x + width && y >= item.y && y <= item.y + height;
    })?.id ?? null;
  }

  function previewDrag(event: MouseEvent | TouchEvent, node: Node, dragged?: Node[]) {
    const up = held(event, node);
    setPathDrop(up);
    const into = canMove && up !== 'over' ? boardTarget(event, node, dragged) : null;
    setDropBoardId(into);
    if (into || up === 'over') { showInsertion(null); return; }
    if (!snapshot?.columnsEnabled || !writable || busy) return;
    const column = columns.find(item => node.id === 'whiteboard-section:' + item.id);
    if (column) {
      if (canChangeColumns && !lockedColumns.has(column.id)) setMovingColumn({ ...node.position, id: column.id });
      return;
    }
    const source = snapshot.nodes.find(item => item.id === node.id);
    if (source?.sectionId && !columns.some(item => item.id === source.sectionId)) return;
    showInsertion(teamColumnDrop(snapshot, dragPoint(flowApi.current, event, node), source));
  }

  function finishDrag(event: MouseEvent | TouchEvent, node: Node, dragged: Node[]) {
    setInsertion(null); setMovingColumn(null); setDropBoardId(null); setPathDrop('');
    const start = dragStart.current ?? snapshot;
    dragStart.current = null;
    if (!snapshot || !start) return;
    const source = snapshot.nodes.find(item => item.id === node.id);
    const ids = new Set(dragged?.map(item => item.id) ?? [node.id]);
    const settle = () => setNodes(current => current.map(item => {
      const saved = ids.has(item.id) && savedBoard.current?.nodes.find(box => box.id === item.id);
      return saved ? { ...item, position: { x: saved.x, y: saved.y } } : item;
    }));
    const up = held(event, node) === 'over';
    const into = up ? levels.path.at(-2)?.id ?? null : canMove ? boardTarget(event, node, dragged) : null;
    if (source && (into || up)) {
      // Until it is certain, everything stays where it was.
      settle();
      dropInto(into, source, snapshot.nodes.filter(item => ids.has(item.id)).map(item => item.id));
      return;
    }
    const column = start.sections?.find(item => item.layout === 'column' && node.id === 'whiteboard-section:' + item.id);
    const target = teamColumnDrop(snapshot, dragPoint(flowApi.current, event, node), source);
    if (node.id === draftNodeId) {
      if (writable && !busy && !pendingRef.current) setNewPosition({ ...(target ? { sectionId: target.id, x: target.x, y: target.y }
        : { x: node.position.x, y: node.position.y }), ...onLevel });
      return;
    }
    const inColumn = columns.some(item => item.id === source?.sectionId);
    const wasMember = start.nodes.find(item => item.id === node.id)?.sectionId;
    if (column || target || inColumn || (wasMember && start.sections?.some(item => item.id === wasMember && item.layout === 'column'))) {
      // React Flow has already moved the dragged boxes. The host owns the final
      // stack positions, including any shifts of siblings, even after a retry.
      const send = () => {
        if (!canChangeColumns || pendingRef.current) return;
        if (dragged?.length > 1) { setError('Ziehe jeweils eine Box oder verschiebe die ganze Spalte am Titel.' satisfies TeamWhiteboardPhrase); return; }
        if (column) {
          if (!columns.some(item => item.id === column.id && item.updatedAt === column.updatedAt)) {
            setError('Die Spalte hat sich inzwischen geändert. Prüfe den neuen Stand und verschiebe sie erneut.' satisfies TeamWhiteboardPhrase); return;
          }
          moveColumn(column, node.position);
        } else if (snapshot.revision !== start.revision || !source) {
          setError('Das Whiteboard hat sich inzwischen geändert. Prüfe die Reihenfolge und ziehe die Box erneut.' satisfies TeamWhiteboardPhrase);
        } else if (source.sectionId && !inColumn) {
          setError('Boxen aus schreibgeschützten Bereichen können nicht in eine Spalte wechseln.' satisfies TeamWhiteboardPhrase);
        } else return placeNode(source, target?.id ?? null, target ?? node.position);
      };
      // A box on its way to the host waits where it was released.
      const answer = send();
      if (answer) void answer.finally(settle); else settle();
      return;
    }
    if (!source || !writable || pendingRef.current || busy || !editable(source) || !mayLeave()) return;
    clearColumnSelection();
    setSelectedId(source.id); setSelectedEdgeId(''); setDraft(current => ({
      ...(current?.id === source.id ? current : nodeDraft(source)), x: node.position.x, y: node.position.y,
    }));
  }

  /** Opens the preview. Nothing moves before the person confirms it. */
  function beginMove(items = markedItems, to?: string | null) {
    if (!canMove) return;
    const column = columns.find(item => item.id === items.sectionIds[0]);
    setToolPaletteOpen(false); setEditing(''); setNotice(''); setError('');
    levelMove.begin(items, column && !items.nodeIds.length ? column.title : levelText.moveNew, to);
  }

  /** Boxes dropped on a sub-board go in at once, unless a connection changes with them. */
  function dropInto(into: string | null, source: TeamWhiteboardNode, nodeIds: string[]) {
    if (!whole || !mayLeave()) return;
    chooseNode(source);
    selectedIdsRef.current = nodeIds; setSelectedIds(nodeIds);
    const items = { nodeIds, sectionIds: [], lineIds: [], boardId: into }, plan = whiteboardMovePlan(whole, items);
    if (typeof plan === 'string' || plan.joined.length || plan.removed.length || plan.blocked.length || !teamMoveAllowed(whole, plan, canAcceptPlan)) beginMove(items, into);
    else void moveMarked({ ...items, expected: whiteboardMoveKey(plan) });
  }

  async function moveMarked(input = levelMove.input) {
    if (!input || !canMove || pendingRef.current) return;
    const mutationId = crypto.randomUUID();
    const operation: TeamWhiteboardOperation = { kind: 'move-items', ...input };
    connector.stop(); setBusy(true); setError(''); setNotice('');
    try {
      const result = await window.studio.mutateTeamWhiteboard({ workspaceId, projectId, expectedMemberId: memberId, mutationId, operation });
      if (generation.current !== scope) return;
      keepStep(operation, result, mutationId);
      levelMove.close(); clearColumnSelection(); setSelectedId(''); setEditing(''); draftRef.current = null; setDraft(null);
      selectedIdsRef.current = []; setSelectedIds([]);
      await Promise.all([refreshOutbox(), refresh()]);
      if (generation.current !== scope) return;
      setNotice(SAVED);
      // The sub-board that took the boxes is marked. Opening it or taking the step back is close by.
      const door = savedBoard.current?.nodes.find(node => node.id === input.boardId && (node.boardId ?? null) === boardId);
      if (door && levels.at() === boardId) markBox(door);
    } catch (reason) {
      if (generation.current !== scope) return;
      const state = await unconfirmed(mutationId);
      if (state === 'refused') {
        if (!levelMove.open) beginMove({ nodeIds: input.nodeIds, sectionIds: [], lineIds: [] }, input.boardId ?? undefined);
        setNotice(levelText.moveAgain);
      }
      else if (state === 'waiting') { levelMove.close(); setSteps(NO_TEAM_STEPS); setError(UNCONFIRMED); }
      else if (state) setError(message(reason));
    } finally { if (generation.current === scope) setBusy(false); }
  }

  function markBox(node: TeamWhiteboardNode, kept = nodeDraft(node)) {
    draftRef.current = kept; setDraft(kept);
    setSelectedId(node.id); selectedIdsRef.current = [node.id]; setSelectedIds([node.id]);
    setNodes(current => current.map(item => ({ ...item, selected: item.id === node.id })));
  }

  /** Text for a box that someone moved to another level goes on there. */
  function followDraft() {
    const node = whole?.nodes.find(item => item.id === draft?.id);
    if (!draft || !node) return;
    const kept = rebaseNodeDraft(draft, node);
    showLevel(node.boardId ?? null, node.id);
    markBox(node, kept);
  }

  /** The box shows the card itself, so nothing is copied. */
  async function placeCard(cardId: string, dropped?: Node['position']) {
    const card = tray.waiting.find(item => item.id === cardId);
    if (!card || !snapshot || trayBlocked || trayBusy || pendingRef.current || !mayLeave()) return;
    const point = canvasPoint(dropped), into = dropped ? subBoardAt(point) : null;
    const columnId = into ? null : dropped ? teamColumnDrop(snapshot, point)?.id : selectedColumn?.id;
    setPlacedCard(null); setArrived(''); setBusy(true); setNotice('');
    const before = savedBoard.current;
    await refresh();
    const now = savedBoard.current;
    if (generation.current !== scope) return;
    // Someone may have given it a place by now, perhaps on another level.
    const free = now?.cardInbox?.waiting.includes(cardId);
    if (!now || now === before || !free) {
      setBusy(false);
      if (now !== before) setNotice(trayText.changed);
      return;
    }
    const spot = dropped && !into && !columnId ? { x: Math.round(point.x - CARD_BOX_WIDTH / 2), y: Math.round(point.y - 45), width: CARD_BOX_WIDTH, ...onLevel }
      : cardSpot(now, card, { boardId: into ?? boardId, sectionId: columnId, columnsOnly: true, ...(!into && { near: point }) });
    const id = crypto.randomUUID();
    if (!await send({ kind: 'change-set', changes: [{ kind: 'create-node', id, cardId, title: card.title.trim().slice(0, 120), ...spot }] })) return;
    const { nodes: saved = [], sections } = savedBoard.current ?? {};
    setPlacedCard({ id: cardId, title: card.title, where: into ? saved.find(node => node.id === into)?.title : sections?.find(section => section.id === spot.sectionId)?.title });
    const shown = saved.find(node => node.id === (into ?? id));
    if (!shown || levels.at() !== boardId) return;
    // The details stay closed until someone clicks the box. They would take room from the canvas,
    // and the next card would land beside its place.
    setArrived(shown.id);
    if (!dropped) follow({ x: spot.x + spot.width / 2, y: spot.y + cardBoxHeight(card.title) / 2 });
  }

  async function hideCards(cardIds: string[], hidden: boolean) {
    if (!writable || trayBusy || pendingRef.current) return;
    setPlacedCard(null);
    for (let from = 0; from < cardIds.length; from += MAX_WHITEBOARD_NODES)
      if (!await send({ kind: 'hide-cards', cardIds: cardIds.slice(from, from + MAX_WHITEBOARD_NODES), hidden })) return;
  }

  /** Saves an edit that has no draft. A refused one leaves nothing behind. */
  async function send(operation: TeamWhiteboardOperation): Promise<boolean> {
    const mutationId = crypto.randomUUID();
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await window.studio.mutateTeamWhiteboard({ workspaceId, projectId, expectedMemberId: memberId, mutationId, operation });
      if (generation.current !== scope) return false;
      keepStep(operation, result, mutationId);
      await Promise.all([refreshOutbox(), refresh()]);
      return generation.current === scope;
    } catch (reason) {
      if (generation.current !== scope) return false;
      const state = await unconfirmed(mutationId);
      if (state === 'refused') setNotice(trayText.changed);
      else if (state === 'waiting') { setSteps(NO_TEAM_STEPS); setError(UNCONFIRMED); }
      else if (state) setError(message(reason));
      return false;
    } finally { if (generation.current === scope) setBusy(false); }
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
      if (!matchesSubmission(request, memberId, mutationId, requestPreview)) throw new Error('Die Antwort gehört zu einem anderen Entwurf.' satisfies TeamWhiteboardPhrase);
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
      const own = message(reason);
      const outdated = /changed|stale|409|revision/i.test(own);
      setRequestError({ reason: own, wording: outdated ? '{0} Stand neu laden und Antrag erneut prüfen.' : '{0} Bei unklarer Antwort denselben Antrag erneut senden.' });
      if (outdated) { setRequestMutationId(''); setRequestPreview(null); }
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
        throw new Error('Die Skizze wurde geändert. Bitte neu laden und erneut prüfen.' satisfies TeamWhiteboardPhrase);
      setRequestPreview(preview);
    } catch (reason) {
      if (planGeneration.current === scope && promotionContextRef.current === expectedContext)
        setRequestError({ reason: message(reason), wording: '{0} Stand neu laden und Vorschau erneut prüfen.' });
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
        throw new Error('Die Skizze oder Karte wurde geändert. Bitte neu laden und erneut prüfen.' satisfies TeamWhiteboardPhrase);
      setPromotionPreview(preview);
    } catch (reason) { if (generation.current === currentGeneration) setPromotionError(message(reason)); }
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
      setPromotionPreview(null); setPromotionMutationId(''); setPromotionError(''); setSteps(NO_TEAM_STEPS);
      const card = result.cardId.slice(0, 8);
      setNotice(promotionPreview.mode === 'link' ? t('Bestehende Karte verknüpft (#{0}). Kein Agent wurde gestartet.', card) : t('Karte erstellt (#{0}). Kein Agent wurde gestartet.', card));
      await refresh();
    } catch (reason) {
      if (generation.current !== currentGeneration) return;
      const own = message(reason);
      const outdated = /changed|reload|409/i.test(own);
      setPromotionError({ reason: own, wording: outdated ? '{0} Stand neu laden und Vorschau erneut prüfen.' : '{0} Bei unklarer Antwort kann dieselbe Freigabe erneut gesendet werden.' });
      if (outdated) { setPromotionPreview(null); setPromotionMutationId(''); }
    } finally { if (generation.current === currentGeneration) setPromotionBusy(false); }
  }

  function promotionTargetFields(disabled: boolean) {
    const invalidate = () => { setPromotionPreview(null); setPromotionMutationId(''); setPromotionError('');
      setRequestPreview(null); setRequestMutationId(''); setRequestError(''); };
    return <><label>{t('Board-Ziel')}<select value={promotionMode} disabled={disabled} onChange={(event) => {
      setPromotionMode(event.currentTarget.value as 'create' | 'link'); invalidate(); }}>
      <option value="create">{t('Neue Karte anlegen')}</option><option value="link">{t('Bestehende Karte verknüpfen')}</option>
    </select></label>
      {promotionMode === 'create' ? <label>{t('Zielspalte')}<select value={promotionColumnId} disabled={disabled}
        onChange={(event) => { setPromotionColumnId(event.currentTarget.value); invalidate(); }}><option value="">{t('Spalte wählen')}</option>
        {board?.columns.filter((column) => !column.startsAgent).map((column) =>
          <option key={column.id} value={column.id}>{column.name}</option>)}</select></label>
        : <label>{t('Vorhandene Karte')}<select value={promotionExistingCardId} disabled={disabled}
          onChange={(event) => { setPromotionExistingCardId(event.currentTarget.value); invalidate(); }}>
          <option value="">{t('Karte wählen')}</option>{board?.cards.map((card) => <option key={card.id} value={card.id}>
            {card.title} · #{card.id.slice(0, 8)}</option>)}</select></label>}
      {promotionMode === 'link' && board?.truncated ? <small>{t('Der Board-Ausschnitt ist begrenzt. Weitere Karten können hier fehlen.')}</small> : null}
    </>;
  }

  function unsupported(operation: TeamWhiteboardOperation) {
    // A project setting is never a draft and must never be replayed from the draft outbox.
    if (operation.kind === 'set-board-auto-fill') return true;
    if (operation.kind === 'hide-cards') return !snapshot?.cardInbox;
    if (operation.kind === 'change-set') return !snapshot?.changeSetsEnabled || (!snapshot.cardBoxesEnabled && operation.changes.some(change => 'cardId' in change && change.cardId !== undefined))
      || (!snapshot.columnSetsEnabled && operation.changes.some(change => change.kind === 'create-section'))
      || (!snapshot.boardSetsEnabled && operation.changes.some(change => change.kind === 'create-node' && change.subBoard));
    if (usesTeamLevels(operation) && !snapshot?.levelsEnabled) return true;
    return operation.kind === 'sync-board-cards' ? !snapshot?.boardMapEnabled : usesTeamColumns(operation) && !snapshot?.columnsEnabled;
  }

  async function changeProjectAutoFill(enabled: boolean) {
    if (!projectPolicy || policyWrite.current || !writable || !canAcceptPlan || connection !== 'live' ||
      enabled === projectPolicy.enabled || (enabled && mapBlocked)) return;
    const write = { enabled, version: projectPolicy.version, verifying: false };
    policyWrite.current = write;
    setSavingPolicy(true); setPolicyError(false);
    try {
      await window.studio.mutateTeamWhiteboard({ workspaceId, projectId, expectedMemberId: memberId,
        mutationId: crypto.randomUUID(), operation: { kind: 'set-board-auto-fill', enabled, expectedVersion: write.version } });
    } catch {
      if (generation.current === scope) setPolicyError(true);
    }
    if (generation.current !== scope) return;
    write.verifying = true;
    await refresh();
  }

  // The hosted project route may still have the Board from when the view opened.
  // Resolve the current member's normal (non-focused) card slice for each review.
  async function checkBoard(background = false) {
    const request = ++boardRequest.current;
    if (!background) { setCheckingBoard(true); setMapError(''); setReviewBoard(null); }
    try {
      const current = await window.studio.teamBoard({ workspaceId, projectId, expectedMemberId: memberId });
      if (request !== boardRequest.current || generation.current !== scope) return null;
      setReviewBoard(current); setMapError('');
      return current;
    } catch (reason) {
      if (request === boardRequest.current) {
        setReviewBoard(null);
        setMapError(message(reason));
      }
      return null;
    } finally { if (!background && request === boardRequest.current) setCheckingBoard(false); }
  }

  async function retryOutbox(item: OutboxItem) {
    if (!canEdit || stale || connection !== 'live' || busy || outboxBusyId) return;
    if (unsupported(item.operation)) return;
    const currentGeneration = generation.current;
    setOutboxBusyId(item.mutationId); setOutboxError(''); setNotice('');
    try {
      const result = await window.studio.mutateTeamWhiteboard({ workspaceId, projectId, expectedMemberId: memberId,
        mutationId: item.mutationId, operation: item.operation });
      if (generation.current !== currentGeneration) return;
      if (item.operation.kind === 'sync-board-cards' && result.added) setMapRevision(result.revision);
      setNotice(SAVED); setSteps(NO_TEAM_STEPS);
      await Promise.all([refreshOutbox(), refresh()]);
    } catch (reason) {
      if (generation.current !== currentGeneration) return;
      const refused = (await refreshOutbox())?.find(entry => entry.mutationId === item.mutationId);
      if (refused && await giveWay(refused)) return;
      if (generation.current === currentGeneration) setOutboxError({ reason: message(reason), wording: '{0} · Die Änderung ist noch nicht gespeichert.' });
    } finally { if (generation.current === currentGeneration) setOutboxBusyId(''); }
  }

  async function discardOutbox(item: OutboxItem) {
    if (busy || outboxBusyId || discardConfirmId !== item.mutationId) return;
    const currentGeneration = generation.current;
    setOutboxBusyId(item.mutationId); setOutboxError('');
    try {
      await window.studio.discardTeamWhiteboardMutation({ workspaceId, projectId, mutationId: item.mutationId });
      if (generation.current !== currentGeneration) return;
      setDiscardConfirmId(''); setNotice('Deine Änderung ist verworfen. Das Whiteboard bleibt, wie es ist.' satisfies TeamWhiteboardPhrase);
      await Promise.all([refreshOutbox(), refresh()]);
    } catch (reason) { if (generation.current === currentGeneration) setOutboxError({ reason: message(reason), wording: 'Die Änderung konnte nicht verworfen werden: {0}' }); }
    finally { if (generation.current === currentGeneration) setOutboxBusyId(''); }
  }

  /** Two people moved the same thing and the host kept the first place. That is not a conflict to solve: the canvas shows that place,
   * says so once and forgets the refused move. Other content that was refused stays with its own version. True once nothing is left to do. */
  async function giveWay({ mutationId, operation, state }: OutboxItem): Promise<boolean> {
    if (state !== 'conflict' || !(operation.kind === 'place-node' || ((operation.kind === 'update-node' || operation.kind === 'update-column')
      && (operation.x !== undefined || operation.y !== undefined)))) return false;
    const earlier = whole?.nodes.find(node => node.id === operation.id), before = savedBoard.current;
    await refresh();
    if (generation.current !== scope) return true;
    const now = savedBoard.current, node = now?.nodes.find(item => item.id === operation.id);
    // Without the new state nobody can tell what became of the box.
    if (!now || now === before) return false;
    // Text that was written at the same time is only refused with the place. It stays in the draft and is saved on its own.
    if (!movesOnly(operation) && !(operation.kind === 'update-node' && node && draftRef.current?.id === node.id
      && CONTENT_FIELDS.every(key => operation[key] === undefined || node[key] === operation.base?.[key]))) return false;
    try { await window.studio.discardTeamWhiteboardMutation({ workspaceId, projectId, mutationId }); } catch { return false; }
    await refreshOutbox();
    if (generation.current !== scope) return true;
    if (pendingRef.current?.mutationId === mutationId) { setPending(null); pendingRef.current = null; }
    setError('');
    if (operation.kind === 'update-column') setNotice('Die Spalte hat sich inzwischen geändert. Prüfe den neuen Stand und verschiebe sie erneut.' satisfies TeamWhiteboardPhrase);
    else if (!node) {
      if (draftRef.current?.id === operation.id) { draftRef.current = null; setDraft(null); setSelectedId(''); setEditing(''); }
      setNotice('Die Box wurde gerade gelöscht.' satisfies TeamWhiteboardPhrase);
    } else if (operation.kind === 'update-node' || moverOf(node) || (earlier && ((earlier.sectionId ?? null) !== (node.sectionId ?? null)
      || (earlier.boardId ?? null) !== (node.boardId ?? null) || (!node.sectionId && !samePlace(earlier, node))))) sayOvertaken(node);
    else setNotice('Das Whiteboard hat sich inzwischen geändert. Prüfe die Reihenfolge und ziehe die Box erneut.' satisfies TeamWhiteboardPhrase);
    return true;
  }

  async function submit(operation: TeamWhiteboardOperation, automatic = false) {
    if (!writable || busy) return;
    if (unsupported(operation)) return;
    const submittedText = operation.kind === 'create-node' ? newDraftRef.current : draftRef.current;
    // The person may already be writing the next box while the name of a column is saved.
    const aside = operation.kind === 'update-column';
    const next = pendingRef.current?.operation.kind === operation.kind && JSON.stringify(pendingRef.current.operation) === JSON.stringify(operation)
      ? pendingRef.current : { mutationId: crypto.randomUUID(), operation };
    pendingRef.current = next; setPending(next); setBusy(true); setError(''); setNotice('');
    try {
      const result = await window.studio.mutateTeamWhiteboard({ workspaceId, projectId, expectedMemberId: memberId,
        mutationId: next.mutationId, operation: next.operation });
      if (generation.current !== scope) return;
      if (operation.kind !== 'sync-board-cards' || result.added) keepStep(operation, result, next.mutationId);
      setPending(null); pendingRef.current = null;
      if (!aside) { setNewShape(null); setEdgeDraft(null); }
      if (operation.kind === 'update-edge' || operation.kind === 'delete-edge') setSelectedEdgeId('');
      if (operation.kind === 'delete-column') clearColumnSelection();
      if (operation.kind === 'create-column' && result.section) {
        const section = result.section, middle = section.x + section.width / 2;
        chooseColumn(section); names.startNaming(section.id);
        for (const y of [section.y + 22, section.y + section.height]) follow({ x: middle, y }, { x: middle, y: section.y + section.height / 2 });
      }
      if (operation.kind === 'place-node' && result.node) {
        draftRef.current = nodeDraft(result.node); setDraft(draftRef.current);
      } else if (operation.kind === 'create-node' && operation.subBoard && result.node) {
        const { id, title } = result.node;
        draftRef.current = nodeDraft(result.node); setDraft(draftRef.current);
        setSelectedId(id); selectedIdsRef.current = [id]; setSelectedIds([id]);
        editAll(id, title);
      } else if (automatic && result.node) {
        if (operation.kind === 'create-node') {
          continueEditing(result.node.id);
          const latest = newDraftRef.current;
          const nextDraft = { ...nodeDraft(result.node), title: latest.title, description: latest.description };
          draftRef.current = nextDraft; setDraft(nextDraft); setSelectedId(result.node.id); setSelectedIds([result.node.id]);
        } else if (operation.kind === 'update-node') {
          const current = draftRef.current;
          // The host just accepted this write. A subsequent keystroke must use that
          // accepted field as its base, not the revision before our own write.
          const accepted = nodeFields(result.node);
          const rebased = current?.id === result.node.id ? rebaseNodeDraft({ ...current,
            base: { ...current.base, ...Object.fromEntries(NODE_FIELDS.filter(key => operation[key] !== undefined).map(key => [key, accepted[key]])) },
            expectedRevision: result.node.revision,
          }, result.node) : nodeDraft(result.node);
          draftRef.current = rebased; setDraft(rebased);
        }
      } else if (!aside) { draftRef.current = null; setDraft(null); }
      if (operation.kind === 'sync-board-cards') {
        if (!automatic) {
          if (result.added) setMapRevision(result.revision);
          setNotice(result.added ? tx('Neue Entwürfe') + ' · ' + result.added : t('Diese Karten sind schon verknüpft.'));
        }
      } else setNotice(automatic ? '' : SAVED);
      await Promise.all([refreshOutbox(), refresh()]);
    } catch (reason) {
      if (generation.current !== scope) return;
      const items = await refreshOutbox();
      if (generation.current !== scope) return;
      const kept = items?.find((item) => item.mutationId === next.mutationId);
      if (kept) {
        if (await giveWay(kept) || generation.current !== scope) return;
        setSteps(NO_TEAM_STEPS);
        const latest = operation.kind === 'create-node' ? newDraftRef.current : draftRef.current;
        if ((operation.kind === 'create-node' || operation.kind === 'update-node') && submittedText && latest
          && (latest.title !== submittedText.title || latest.description !== submittedText.description)) {
          // The durable outbox contains only the submitted version. Keep later text
          // visible here without resending or overwriting that mutation ID.
          setUnsentText({ title: latest.title, description: latest.description });
        }
        setPending(null); pendingRef.current = null;
        if (!aside) {
          setDraft(null); setNewShape(null); setEdgeDraft(null);
          clearColumnSelection(); setSelectedId(''); setSelectedIds([]); setSelectedEdgeId('');
          // The canvas would hand its own selection back and open details without a box.
          setNodes(current => current.map(node => node.selected ? { ...node, selected: false } : node));
        }
        setError(UNCONFIRMED);
      } else setError({ reason: message(reason), wording: '{0} Dein Entwurf bleibt hier. Sende ihn noch einmal oder verwirf ihn.' });
    }
    finally { if (generation.current === scope) setBusy(false); }
  }
  const scope = generation.current;

  /** The plan and its cards are part of this edit. An earlier step must not go past it. */
  function planned() { setSteps(NO_TEAM_STEPS); return refresh(); }

  /** Steps are only kept where the host can save the way back as a whole. */
  function keepStep(operation: TeamWhiteboardOperation, result: TeamWhiteboardMutationResult, mutationId: string) {
    if (!whole?.changeSetsEnabled) return false;
    const step = teamWhiteboardStep(operation, whole, result, mutationId);
    setSteps(current => rememberTeamStep(current, step, Date.now()));
    return !!step;
  }

  /** What became of a request without a confirmation. The host saved nothing of a refused one, so its copy would only get in the way. */
  async function unconfirmed(mutationId: string): Promise<'refused' | 'waiting' | 'unsent' | null> {
    const item = (await refreshOutbox())?.find(entry => entry.mutationId === mutationId);
    if (generation.current !== scope) return null;
    if (item?.state !== 'conflict') return item ? 'waiting' : 'unsent';
    await window.studio.discardTeamWhiteboardMutation({ workspaceId, projectId, mutationId }).catch(() => undefined);
    await Promise.all([refreshOutbox(), refresh()]);
    return generation.current === scope ? 'refused' : null;
  }

  // The app asked about unsaved work here before it handed the drawing over.
  const sketchCards = useSketchCards(handoff?.sketch, { workspaceId, projectId, memberId });
  useEffect(() => {
    const sketch = handoff?.sketch;
    if (sketch?.projectId !== projectId || shownSketch.current === sketch || !whole || !sketchCards || loading || busy) return;
    const changes = sketchChanges(sketch, whole, whole.cardBoxesEnabled ? sketchCards : undefined);
    const saved = new Set(sketchBoxIds(sketch)), there = whole.nodes.find(node => saved.has(node.id)
      || (!changes.length && !node.boardId && node.reference?.kind === 'card' && node.reference.cardId === sketch.sketch.boxes[0]!.cardId));
    const problem = there ? proposalText.present : !canEdit ? 'Für dieses Projekt hast du Leserechte.' satisfies TeamWhiteboardPhrase
      : !whole.changeSetsEnabled ? 'Dieser Team-Server kann noch keine Skizze übernehmen. Er braucht zuerst eine neuere Version.' satisfies TeamWhiteboardPhrase : null;
    if (problem) {
      shownSketch.current = sketch;
      if (there) { returnedNode.current = there.id; void refresh(); }
      setNotice(problem); handoff!.close();
      return;
    }
    if (boardId || selectedIds.length) {
      if (boardId) showLevel(null);
      setSelectedId(''); selectedIdsRef.current = []; setSelectedIds([]); draftRef.current = null; setDraft(null);
      setNodes(current => current.map(node => ({ ...node, selected: false })));
      return;
    }
    shownSketch.current = sketch;
    connector.stop(); levelMove.close(); places.close(); clearColumnSelection();
    setToolPaletteOpen(false); setEditing(''); setNewShape(null); setEdgeDraft(null); setSelectedEdgeId(''); setNotice('');
    selectionReview.offer(changes);
  }, [handoff?.sketch, sketchCards, projectId, whole, loading, busy, canEdit, boardId, selectedIds]);

  async function applyProposal() {
    const changes = review.chosen;
    if (!comparing || stale || connection !== 'live' || busy || pendingRef.current || review.outdated.size || !changes.length) return;
    const mutationId = crypto.randomUUID();
    const operation: TeamWhiteboardOperation = { kind: 'change-set', changes };
    setBusy(true); setApplying(true); setError(''); setNotice('');
    try {
      const result = await window.studio.mutateTeamWhiteboard({ workspaceId, projectId, expectedMemberId: memberId, mutationId, operation });
      if (generation.current !== scope) return;
      const applied = proposalText.teamApplied + (keepStep(operation, result, mutationId) && proposalText.teamUndo ? ' ' + proposalText.teamUndo : '');
      const removed = new Set(changes.filter(change => change.kind === 'delete-node').map(change => change.id));
      const created = changes.filter(change => change.kind === 'create-node').map(change => change.id);
      const ids = sketching ? [] : [...selectedIdsRef.current.filter(id => !removed.has(id)), ...created].sort();
      if (placing) places.saved(); else if (talking) talk.applied(); else if (sketching) { handoff?.sketch?.onSaved?.(); handoff?.close(); }
      setFollowed({ selection: ids.join(':'), talk: talkKey, created });
      setProposalApplied(applied); if (!talking) review.discard();
      selectedIdsRef.current = ids; setSelectedIds(ids);
      if (removed.has(selectedId) || ids.length > 1) { setSelectedId(''); draftRef.current = null; setDraft(null); }
      await Promise.all([refreshOutbox(), refresh()]);
      // The conversation says it below the answer.
      if (generation.current === scope && !ids.length && !inChat) setNotice(applied);
    } catch (reason) {
      if (generation.current !== scope) return;
      const state = await unconfirmed(mutationId);
      if (state === 'refused') setError(proposalText.conflict);
      else if (state === 'waiting') {
        if (placing) places.saved(); else review.discard();
        setSteps(NO_TEAM_STEPS);
        setError(UNCONFIRMED);
      } else if (state) setError(message(reason));
    } finally { if (generation.current === scope) { setBusy(false); setApplying(false); } }
  }

  async function takeStep(direction: TeamStepDirection) {
    const step = steps[direction].at(-1);
    if (!step || !whole || !canStep || pendingRef.current) return;
    const operation = teamStepOperation(step, direction, whole);
    if (!operation) { setSteps(NO_TEAM_STEPS); setNotice(hints.stepConflict); return; }
    const mutationId = crypto.randomUUID();
    setBusy(true); setError(''); setNotice(''); setEditing(''); setSelectedEdgeId(''); setProposalApplied('');
    try {
      await window.studio.mutateTeamWhiteboard({ workspaceId, projectId, expectedMemberId: memberId, mutationId, operation });
      if (generation.current !== scope) return;
      setSteps(current => tookTeamStep(current, direction, operation, mutationId));
      const changes = operation.kind === 'change-set' ? operation.changes : [];
      if (changes.some(change => change.kind === 'delete-node' && change.id === selectedId)) { setSelectedId(''); draftRef.current = null; setDraft(null); }
      const returned = changes.filter(change => change.kind === 'create-node');
      if (returned.length === 1 && selectedIdsRef.current.length < 2) { clearColumnSelection(); returnedNode.current = returned[0]!.id; }
      await Promise.all([refreshOutbox(), refresh()]);
      const next = savedBoard.current;
      if (generation.current !== scope || !next) return;
      // Show where something changed. What is gone now lay on its level before.
      const touched = new Set([...step.nodes, ...step.edges, ...step.column ? [step.column] : []].map(part => part.id).concat(step.command?.items ?? []));
      const here = levels.at(), after = levelOf(next, touched), before = levelOf(whole, touched);
      const level = after === here || before === here ? here : after !== undefined ? after : before ?? null;
      if (level !== here && (!level || next.nodes.some(node => node.id === level)))
        showLevel(level, next.nodes.find(node => touched.has(node.id) && (node.boardId ?? null) === level)?.id, next);
    } catch (reason) {
      if (generation.current !== scope) return;
      const state = await unconfirmed(mutationId);
      if (state) setSteps(NO_TEAM_STEPS);
      if (state === 'refused') setNotice(hints.stepConflict);
      else if (state) setError(state === 'waiting' ? UNCONFIRMED : message(reason));
    } finally { if (generation.current === scope) setBusy(false); }
  }

  function discardAndReload() {
    clearColumnSelection();
    setPending(null); pendingRef.current = null; draftRef.current = null; setDraft(null); setSelectedId(''); setSelectedIds([]); setSelectedEdgeId(''); setEdgeDraft(null); setNewShape(null); setError(''); setNotice('');
    setPromotionPreview(null); setPromotionMutationId(''); setPromotionError(''); setPromotionColumnId('');
    setRequestMutationId(''); setRequestError(''); setRequestPreview(null);
    setBundlePending(false);
    void refresh();
  }

  function selectBoxes(all: boolean) {
    if (!snapshot || busy || unsaved || connector.picking) return;
    const ids = all ? snapshot.nodes.map(item => item.id).sort() : [];
    selectedIdsRef.current = ids; setSelectedIds(ids);
    clearColumnSelection(); setSelectedId(''); setSelectedEdgeId(''); setEditing('');
    draftRef.current = null; setDraft(null); setToolPaletteOpen(false);
    setNodes(current => current.map(node => ({ ...node, selected: ids.includes(node.id) })));
  }
  const shortcutsEnabled = !comparing && !unsaved && !busy && !connector.picking && !newShape && !edgeDraft && !toolPaletteOpen && !!snapshot;
  const canStep = shortcutsEnabled && canCompare && writable && !stale && connection === 'live' && !batchOpen && !outboxBusyId && !outboxLoading;
  const canMove = writable && !!snapshot?.levelsEnabled && shortcutsEnabled && connection === 'live' && !batchOpen && !outboxBusyId;
  const trayBlocked = stale ? tx('Zum Ändern erneut verbinden.')
    : comparing || batchOpen || connector.picking || edgeDraft || levelMove.open || (pending && !busy) ? tx('Zuerst die aktuelle Bearbeitung abschließen.') : '';
  const trayBusy = busy || !!outboxBusyId;
  const batchDisabled = !shortcutsEnabled || stale || connection !== 'live' || !!editing || !!outboxBusyId;
  const placesBlocked = batchDisabled || batchOpen || !!levelMove.open;
  const placesHere = { ...places, show() { selectBoxes(false); setNotice(''); places.show(); } };
  useArrivingPlaces(placesHere, !placesBlocked && !selectedIds.length && !selectedColumn && !selectedEdge);
  const talkHere = { ...talk, show(next?: Parameters<typeof talk.show>[0]) { selectBoxes(false); setNotice(''); talk.show(next); } };
  // Several boxes are chosen for something, and their own conversation would end with the selection.
  useArrivingProposal(talkHere, canCompare && !placesBlocked && selectedIds.length < 2, boardId);
  const mapPaused = batchOpen || checkingBoard || savingPolicy || !writable || !shortcutsEnabled || !!outboxBusyId || !!editing || outboxLoading || !!outboxError ||
    outbox.some(item => item.operation.kind === 'sync-board-cards');
  const mapBlocked = !reviewBoard || mapPaused;
  const autoFill = useTeamBoardAutoFill({ workspaceId, projectId, memberId, snapshot: whole,
    connected: !snapshot?.boardAutoFill && writable && connection === 'live' && !outboxLoading && !!board,
    blocked: mapPaused || !!outbox.length || !!selected || !!selectedColumn || !!selectedEdge || !!selectedIds.length,
    readBoard: () => checkBoard(true),
    submit: cardIds => {
      if (pendingRef.current || dragStart.current) return false;
      void submit({ kind: 'sync-board-cards', cardIds }, true);
      return true;
    },
  });
  function toggleConnector() {
    setToolPaletteOpen(false);
    if (connector.picking) connector.stop();
    else connector.begin(linkNodes.some(item => item.id === selectedId) ? selectedId : '');
  }
  const shortcuts = {
    selectAll: shortcutsEnabled && snapshot?.nodes.length ? () => selectBoxes(true) : undefined,
    fit: () => { void flowApi.current?.fitView(whiteboardFit); },
    note: shortcutsEnabled && writable ? () => placeShape('note') : undefined,
    text: shortcutsEnabled && writable ? () => placeShape('text') : undefined,
    column: shortcutsEnabled && canChangeColumns ? () => createColumn() : undefined,
    connect: connector.available && !toolPaletteOpen ? toggleConnector : undefined,
    escape: shortcutsEnabled && selectedIds.length ? () => selectBoxes(false) : undefined,
    undo: canStep && steps.undo.length ? () => void takeStep('undo') : undefined,
    redo: canStep && steps.redo.length ? () => void takeStep('redo') : undefined,
    full: full.toggle,
  };
  const keys = useWhiteboardKeys(shortcuts);
  const conflicts = unsettled.filter(item => item.state === 'conflict').length;
  const canNest = !!snapshot?.levelsEnabled && levels.path.length < MAX_WHITEBOARD_DEPTH;
  const removable = here && selected && selectedEditable && !selected.subBoard && !selected.reference && !snapshot?.edges.some(edge => edge.cardId && (edge.sourceId === selected.id || edge.targetId === selected.id));
  const removeSelected = () => { if (selected) void submit({ kind: 'delete-node', id: selected.id, expectedRevision: selected.revision }); };
  const boardRemovable = whole && selected && inside && selectedEditable && teamBoardRemovable(whole, selected.id, inside, canAcceptPlan);
  const removeBoard = (short?: string) => selected && inside && <ConfirmRemoval key={[selected.id, selected.revision, inside.total].join('/')}
    label={t('Inneres Whiteboard löschen')} short={short} about={levelText.teamRemoval(inside)} disabled={busy || unsaved}
    onRemove={() => void submit({ kind: 'delete-board', id: selected.id, expectedRevision: selected.revision, contents: inside.total })} />;
  function clearSelection() {
    if (!mayLeave()) return;
    clearColumnSelection(); setEditing('');
    setSelectedId(''); setSelectedIds([]); setSelectedEdgeId(''); setDraft(null); setToolPaletteOpen(false);
  }
  /** Opens a box that an answer refers to, on whatever level it lies. */
  function openBox(id: string) {
    const node = whole?.nodes.find(item => item.id === id);
    if (!node) return;
    if (talkCovers) talk.chat.finish();
    if ((node.boardId ?? null) !== boardId) { goToLevel(node.boardId ?? null, id); return; }
    chooseNode(node);
    showBoxes([id]);
  }
  const showBoxes = (boxes: string[]) => { void flowApi.current?.fitView({ nodes: boxes.map(id => ({ id })), ...whiteboardFocus, duration: motionTime(280) }); };
  const edgeRemovable = writable && selectedEdge?.planState === 'draft' && !selectedEdge.cardId;
  const moveButton = <button type="button" data-wb-move="open" aria-pressed={!!levelMove.open} disabled={!canMove}
    onClick={() => levelMove.open ? levelMove.close() : beginMove()}><FolderInput size={18} aria-hidden="true" /><span>{levelText.move}</span></button>;
  const movable = writable && !!snapshot?.levelsEnabled && snapshot.nodes.some(node => marked.includes(node.id) && !protectedMember(node, canAcceptPlan));
  const selectionActions = !comparing && !connector.picking && !newShape && !edgeDraft && !batchOpen
    && (marked.length > 1 || (marked.length && (writable || linkedCardId || inside)) || edgeRemovable) ?
    <WhiteboardSelectionBar ids={marked.length ? marked : [selectedEdge!.sourceId, selectedEdge!.targetId]} count={marked.length} label={marked.length > 1 ? tx('Auswahl') : marked.length ? tx('Element') : tx('Verbindung')}
      onClear={() => { clearSelection(); setNodes(current => current.map(node => ({ ...node, selected: false }))); }}>
      {marked.length > 1 ? <>{(canAcceptPlan || canProposePlan) && <button type="button" disabled={batchDisabled} onClick={() => setBatchOpen(true)}>
        <LayoutList size={18} aria-hidden="true" /><span>{tx('Sammelvorschau')}</span></button>}{movable && moveButton}</>
        : marked.length ? <>
          {inside && <button type="button" onClick={() => goToLevel(marked[0]!)}><Layers2 size={18} aria-hidden="true" /><span>{levelText.open}</span></button>}
          {writable && linkNodes.length > 1 && <button type="button" disabled={!connector.available} onClick={toggleConnector} aria-keyshortcuts={aria('wb:connect')}
            title={tx('Verbinden') + hint('wb:connect') + ' · ' + hints.connect}><Link2 size={18} aria-hidden="true" /><span>{tx('Verbinden')}</span></button>}
          {linkedCardId && onOpenCard && <button type="button" onClick={() => onOpenCard(linkedCardId)}>
            <ArrowRight size={18} aria-hidden="true" /><span>{tx('Karte')}</span></button>}
          {movable && moveButton}
          {removable && <ConfirmRemoval key={selected.id + '/' + selected.revision} label={t('Entwurf löschen')} short={tx('Entfernen')}
            disabled={busy || unsaved} onRemove={removeSelected} />}
          {boardRemovable && removeBoard(tx('Entfernen'))}
        </> : <ConfirmRemoval key={selectedEdge!.id + '/' + selectedEdge!.revision} label={t('Verbindung löschen')} short={tx('Entfernen')} disabled={busy || unsaved}
          onRemove={() => void submit({ kind: 'delete-edge', id: selectedEdge!.id, expectedRevision: selectedEdge!.revision })} />}
    </WhiteboardSelectionBar> : null;
  const status = whiteboardStatus({ connection, stale, conflicts, pending: unsettled.length - conflicts });
  /** What a waiting change is about. Undefined once it is gone from the whiteboard. */
  const outboxName = (id: string): string | undefined => {
    if (!whole) return '…';
    const title = (nodeId: string) => { const node = whole.nodes.find(item => item.id === nodeId); return node && titleOf(node); };
    const edge = whole.edges.find(item => item.id === id);
    return edge ? `${title(edge.sourceId)} → ${title(edge.targetId)}` : title(id) ?? whole.sections?.find(item => item.id === id)?.title;
  };
  const statusText = status.parts.map(part => part === 'conflict' ? hints.conflict + ': ' + conflicts
    : part === 'pending' ? hints.pending + ': ' + (unsettled.length - conflicts) : hints[part]).join(' · ');
  const boardMap = !stale && !boardId && (projectPolicy || (cardPreview && canEdit)) && <BoardMapPanel preview={cardPreview} error={mapError && tx('Team-Board konnte nicht geprüft werden.') + ' ' + t.message(mapError)}
      team={{ truncated: !!mapBoard?.truncated, checking: checkingBoard, onOpen: checkBoard, canEdit,
        project: projectPolicy && { ...projectPolicy, saving: savingPolicy, error: policyError,
          canChange: canEdit && canAcceptPlan, change: changeProjectAutoFill },
        autoFill, connected: connection === 'live' }} disabled={mapBlocked} label={hasTray ? trayText.byColumn : undefined}
      busy={busy && pending?.operation.kind === 'sync-board-cards'} onSync={cardIds => {
        if (!cardPreview || mapBlocked || pendingRef.current || policyWrite.current) return;
        selectBoxes(false);
        void submit({ kind: 'sync-board-cards', cardIds });
      }} />;
  return <section className="team-shared-whiteboard" aria-label={t('Gemeinsames Whiteboard')} {...keys}>
    <div className="team-wb-heading">{boardId && whole ? <WhiteboardPath heading="h3" path={levels.path} inside={whiteboardInside(whole, boardId)} drop={pathDrop} onOpen={next => goToLevel(next)} />
      : <div><h3>{t('Whiteboard')}</h3><p className={canEdit ? 'team-wb-about' : undefined}>{canEdit ? t('Entwürfe fließen erst nach separater Freigabe in Aufgaben und Agentenarbeit.') : t('Für dieses Projekt hast du Leserechte.')}</p></div>}
      {snapshot && <WhiteboardTalkButtons talk={talk} disabled={loading} />}
      {!hasTray ? boardMap : !sketching && <WhiteboardInboxButton inbox={tray} />}
      <div className="team-wb-status">
        <WhiteboardShortcuts team steps={canCompare} actions={shortcuts} />
        <span className={'team-wb-connection is-' + status.tone} role="status" title={statusText}>
          <span className={'team-wb-status-dot is-' + status.tone} aria-hidden="true" />
          <span className={status.tone === 'live' ? 'sr-only' : undefined}>{statusText}</span>
        </span>
        <button type="button" onClick={() => void refresh()} aria-label={hints.refresh} title={hints.refresh}><RefreshCw size={16} /></button>
        <WhiteboardFullToggle full={full} /></div>
      {overtaken ? <p className="team-wb-notice is-note" role="status">
        {overtaken.name ? t.rich('{0} hat die Box gerade verschoben.', <bdi>{overtaken.name}</bdi>) : t('Die Box wurde gerade verschoben.')}</p>
        : typeof notice === 'string' && notice ? <p className={notice === SAVED ? 'sr-only' : 'team-wb-notice is-note'} role="status">{t.message(notice)}</p> : null}</div>
    {/* The list below already shows the change that is not saved. It is only said aloud. */}
    {error ? <p className={error === UNCONFIRMED ? 'sr-only' : 'team-wb-error'} role="alert">{inWords(t, error)}</p> : null}
    {outboxError ? <p className="team-wb-error" role="alert">{inWords(t, outboxError)}</p> : null}
    {leaveNotice}
    <p className="sr-only" aria-live="polite">{boardId ? levelText.opened(levels.path.at(-1)!.title) : ''}</p>
    {feedback && <RequestFeedback request={feedback} onOpenCard={onOpenCard} />}
    {outboxLoading ? <p className="sr-only" role="status">{t('Lokale Änderungen werden geprüft…')}</p> : unsettled.length ?
      <section className="team-wb-outbox" aria-label={t('Nicht gespeicherte Änderungen')}><header><h4>{t('Nicht gespeicherte Änderungen')}</h4><p>{t('Sie liegen nur auf diesem Gerät. Dein Team sieht sie noch nicht.')}</p></header>
        <ul>{unsettled.map((item) => <li key={item.mutationId}><div><strong>{outboxSummary(t, item.operation, outboxName)}</strong>
          <span className={`team-wb-outbox-state state-${item.state}`}>{item.state === 'conflict' ? t('Inzwischen anders geändert') : item.state === 'uncertain' ? t('Antwort unklar') : t('Noch nicht bestätigt')}</span>
          <small>{unsupported(item.operation) ? t('Der Team-Server kennt diese Änderung noch nicht.')
            : item.operation.kind === 'sync-board-cards' && item.state === 'conflict'
              ? t('Die Kartenauswahl ist nicht mehr aktuell. Prüfe das Board vor einer neuen Übernahme.')
            : item.operation.kind === 'delete-board' && item.state === 'conflict' ? levelText.teamChanged
            : item.operation.kind === 'move-items' && item.state === 'conflict' ? levelText.moveAgain
            : item.operation.kind === 'take-back' && item.state === 'conflict' ? hints.stepConflict
            : item.state === 'conflict' ? usesTeamColumns(item.operation)
              ? t('Die Spalte oder Reihenfolge hat sich geändert. Wiederhole die Änderung auf der Fläche, wenn du sie noch brauchst.')
              : t('Jemand im Team war schneller. Auf der Fläche siehst du den neuen Stand.')
            : t('Du kannst sie noch einmal senden. Sie wird nicht doppelt gespeichert.')}</small>
          {(item.operation.kind === 'create-node' || item.operation.kind === 'update-node') &&
            (item.operation.title !== undefined || item.operation.description !== undefined) ?
            <details className="team-wb-outbox-review"><summary>{t('Meine Fassung ansehen')}</summary>
              <p>{t('Nur du siehst diesen Text. Kopiere ihn, wenn du ihn behalten willst.')}</p>
              {item.operation.title !== undefined ? <label>{t('Titel')}<input readOnly value={item.operation.title} /></label> : null}
              {item.operation.description !== undefined ? <label>{t('Beschreibung')}<textarea readOnly value={item.operation.description} rows={4} /></label> : null}
            </details> : null}</div>
          <div className="team-wb-outbox-actions"><button type="button" disabled={!canEdit || stale || connection !== 'live' || busy || Boolean(outboxBusyId)
            || unsupported(item.operation)} onClick={() => void retryOutbox(item)}>
            {outboxBusyId === item.mutationId ? t('Prüft…') : item.state === 'conflict' ? t('Noch einmal versuchen') : t('Erneut senden')}</button>
            {discardConfirmId === item.mutationId ? <><button type="button" className="team-wb-danger" disabled={busy || Boolean(outboxBusyId)} onClick={() => void discardOutbox(item)}>{t('Endgültig verwerfen')}</button>
              <button type="button" disabled={busy || Boolean(outboxBusyId)} onClick={() => setDiscardConfirmId('')}>{t('Abbrechen')}</button></>
              : <button type="button" disabled={busy || Boolean(outboxBusyId)} onClick={() => setDiscardConfirmId(item.mutationId)}>{t('Verwerfen…')}</button>}</div>
        </li>)}</ul></section> : null}
    {unsentText && <div className="team-wb-unsent" role="alert">
      <strong>{t('Neuere Eingabe noch nicht gesichert')}</strong>
      <p>{t('Gesichert ist nur dein früherer Text. Kopiere den neueren, bevor du weggehst.')}</p>
      <label>{t('Titel')}<input readOnly value={unsentText.title} /></label>
      <label>{t('Beschreibung')}<textarea readOnly value={unsentText.description} /></label>
      <button type="button" className="secondary-button" onClick={() => {
        if (window.confirm(t('Neuere Eingabe verwerfen?'))) setUnsentText(null);
      }}>{t('Neuere Eingabe verwerfen')}</button>
    </div>}
    {pending && !busy ? <div className="team-wb-unsaved" role="status">{t('Änderung nicht bestätigt.')}
      {(usesTeamColumns(pending.operation) || pending.operation.kind === 'sync-board-cards') && <span>{outboxSummary(t, pending.operation, outboxName)}</span>}
      <button type="button" disabled={busy || !writable || unsupported(pending.operation)}
        onClick={() => void submit(pending.operation, pending.operation.kind === 'create-node' || pending.operation.kind === 'update-node')}>{t('Erneut senden')}</button>
      <button type="button" disabled={busy} onClick={discardAndReload}>{t('Entwurf verwerfen und Stand laden')}</button></div> : promotionMutationId ? <div className="team-wb-unsaved" role="status">{t('Kartenfreigabe noch ungeklärt.')}
        <button type="button" disabled={promotionBusy} onClick={discardAndReload}>{t('Unklare Freigabe verwerfen und Stand laden')}</button></div> : requestMutationId ? <div className="team-wb-unsaved" role="status">{t('Antrag noch ungeklärt.')}
        <button type="button" disabled={requestBusy} onClick={discardAndReload}>{t('Antragsstatus neu laden')}</button></div> : bundlePending ?
          <div className="team-wb-unsaved" role="status">{t('Planungsantrag noch ungeklärt. Prüfe den aktuellen Antrag, bevor du die Auswahl verlässt.')}
            <button type="button" onClick={discardAndReload}>{t('Auswahl verwerfen und Stand laden')}</button></div> : null}
    <WhiteboardTalk talk={talkHere} where={levelName} team free={canCompare && !placesBlocked} saving={applying} blocked={stale || connection !== 'live' || busy}
      onApply={() => void applyProposal()} onShow={showBoxes} onReveal={talkCovers ? talk.chat.finish : undefined} onOpenBox={openBox}>
      <TeamWhiteboardRecipient state={talk.recipient} busy={talk.talk.busy} /></WhiteboardTalk>
    <div className={'team-wb-workspace' + (detailsShown ? ' has-details' : '')} onDragEnd={() => { setInsertion(null); setDropBoardId(null); }}>
      <WhiteboardFullHandle full={full} />
      {hasTray && !sketching && <WhiteboardInbox team inbox={tray} blocked={trayBlocked} busy={trayBusy || !writable} placed={placedCard} onOpenCard={onOpenCard}
        onPlace={cardId => void placeCard(cardId)} onHide={(cardIds, hidden) => void hideCards(cardIds, hidden)}>
        {found => <>{whole.columnSetsEnabled && <WhiteboardPlaces team provider={places.recipient.provider} places={placesHere} cards={found} blocked={placesBlocked}><TeamWhiteboardRecipient state={places.recipient} busy={places.busy} /></WhiteboardPlaces>}{boardMap}</>}</WhiteboardInbox>}
      <WhiteboardTools team open={toolPaletteOpen} onOpenChange={setToolPaletteOpen} dragType={shapeDragType}
        onColumn={snapshot?.columnsEnabled ? () => createColumn() : undefined}
        onBoard={snapshot?.levelsEnabled ? () => createSubBoard() : undefined} boardDisabled={!canNest}
        disabled={!writable || !snapshot || busy || Boolean(unsentText || pending || edgeDraft)} onShape={placeShape}
        selection={<WhiteboardSelectAll team total={snapshot?.nodes.length ?? 0} selected={selectedIds.length}
          onSelect={shortcuts.selectAll} onClear={() => selectBoxes(false)} />}
        connecting={connector.picking} connectDisabled={!connector.available} onConnect={toggleConnector}>
        {shapes.map((item) => <button key={item.id} type="button" data-shape={item.id} disabled={!writable || busy}
          draggable={writable && !busy} onDragStart={(event) => { event.dataTransfer.setData(shapeDragType, item.id); event.dataTransfer.effectAllowed = 'copy'; }}
          onClick={() => placeShape(item.id)}><span className={`team-wb-tool-icon shape-${item.id}`} aria-hidden="true" />{t(item.label)}</button>)}
        {snapshot?.columnsEnabled && <button type="button" data-shape="column" disabled={!canChangeColumns} draggable={canChangeColumns}
          onDragStart={event => { event.dataTransfer.setData(shapeDragType, 'column'); event.dataTransfer.effectAllowed = 'copy'; }}
          onClick={() => createColumn()}><Columns2 size={17} aria-hidden="true" />{tx('Spalte')}</button>}
        {snapshot?.levelsEnabled && <button type="button" data-shape="board" title={canNest ? levelText.about : levelText.moveDeep} disabled={!writable || busy || !canNest} draggable={writable && !busy && canNest}
          onDragStart={event => { event.dataTransfer.setData(shapeDragType, 'board'); event.dataTransfer.effectAllowed = 'copy'; }}
          onClick={() => createSubBoard()}><Layers2 size={17} aria-hidden="true" />{levelText.board}</button>}
      </WhiteboardTools>
      <div className="team-wb-canvas" tabIndex={0} ref={canvasRef} {...connector.canvasProps} aria-label={t('Whiteboard-Zeichenfläche')}
        onKeyDownCapture={event => {
          if (!(event.target instanceof HTMLElement) || !event.target.matches('.react-flow__node') || event.nativeEvent.isComposing) return;
          const id = event.target.dataset.id;
          const column = columns.find(item => id === 'whiteboard-section:' + item.id);
          if (column && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault(); event.stopPropagation(); chooseColumn(column); return;
          }
          if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
          if (column) {
            event.preventDefault(); event.stopPropagation();
            const step = event.shiftKey ? 40 : 10;
            moveColumn(column, { x: column.x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0),
              y: column.y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0) });
          } else if (event.target.classList.contains('team-wb-column-member')) {
            event.preventDefault(); event.stopPropagation();
            if (id === selectedId && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) reorderItem(event.key === 'ArrowUp' ? -1 : 1);
          }
        }}
        onDragOver={event => {
          event.preventDefault();
          if (event.dataTransfer.types.includes(cardDragType)) {
            const point = canvasPoint({ x: event.clientX, y: event.clientY }), into = subBoardAt(point);
            event.dataTransfer.dropEffect = trayBlocked || trayBusy ? 'none' : 'move';
            setDropBoardId(into); showInsertion(snapshot && !into ? teamColumnDrop(snapshot, point) : null);
            return;
          }
          const allowed = event.dataTransfer.types.includes(shapeDragType) && writable && !busy && !unsaved;
          event.dataTransfer.dropEffect = allowed ? 'copy' : 'none';
          if (snapshot?.columnsEnabled && allowed)
            showInsertion(teamColumnDrop(snapshot, canvasPoint({ x: event.clientX, y: event.clientY })));
        }}
        onDragLeave={event => { if (!(event.relatedTarget instanceof window.Node) || !event.currentTarget.contains(event.relatedTarget)) { setInsertion(null); setDropBoardId(null); } }}
        onDrop={event => {
          event.preventDefault(); setInsertion(null); setDropBoardId(null);
          const shape = event.dataTransfer.getData(shapeDragType), point = { x: event.clientX, y: event.clientY };
          if (event.dataTransfer.types?.includes(cardDragType)) void placeCard(event.dataTransfer.getData(cardDragType), point);
          else if (shape === 'column') createColumn(point);
          else if (shape === 'board') createSubBoard(point);
          else if (shapes.some(item => item.id === shape)) placeShape(shape as WhiteboardNodeShape, point);
        }}>
        {connector.preview}{connector.chooser}{connector.navigation}
        {loading ? <p className="team-wb-canvas-message">{t('Whiteboard wird geladen…')}</p> : snapshot ? <ProposedWhole value={review.whole}><ReactFlow ariaLabelConfig={canvasLabels(t.language)} nodes={shownFlow.nodes} edges={shownFlow.edges} nodeTypes={nodeTypes} edgeTypes={whiteboardEdgeTypes} elementsSelectable={!comparing}
          onNodesChange={changes => {
            // While edits are compared, a click on the canvas must not change the selection they belong to.
            if (comparing) review.measure(changes);
            onNodesChange(comparing ? new NodeChangeset([...changes].filter(change => change.type !== 'select')) : changes);
          }}
          onInit={(instance) => { flowApi.current = instance; setFlowReady(true); }}
          onNodeClick={(event, node) => {
            if (comparing) return;
            const column = columns.find(item => node.id === 'whiteboard-section:' + item.id);
            if (column) { chooseColumn(column); return; }
            if (connector.pick(node.id)) return;
            const source = snapshot.nodes.find((item) => item.id === node.id);
            if (!source) return;
            if (source.subBoard) {
              const target = event.target instanceof Element ? event.target : null;
              if (!target?.closest('input,textarea') && (event.detail === 2 || target?.closest('.wb-sub-board-open'))) goToLevel(source.id);
              else chooseNode(source);
              return;
            }
            chooseNode(source, event.target instanceof HTMLElement && (event.target.tagName === 'STRONG' || event.detail === 2));
          }}
          onNodeDragStart={() => { dragStart.current = snapshot; setOvertaken(null); }}
          onNodeDrag={previewDrag}
          // Over the names the canvas would otherwise run away under the box.
          onNodeDragStop={finishDrag} autoPanOnNodeDrag={pathDrop !== 'over'}
          onEdgeClick={(_event, edge) => { if (comparing || edgeDraft || !mayLeave()) return; connector.stop(); const source = snapshot.edges.find((item) => item.id === edge.id); if (!source) return;
            clearColumnSelection(); setEditing('');
            setSelectedEdgeId(edge.id); setEdgeBase(source); setSelectedId(''); setSelectedIds([]); setDraft(null); setNewShape(null); setToolPaletteOpen(false);
            setEdgeAppearance({ label: source.label, lineStyle: source.lineStyle, endMarker: source.endMarker }); }}
          onSelectionChange={({ nodes: chosen }) => { const ids = chosen.map(node => node.id).filter(id => snapshot.nodes.some(item => item.id === id)).sort();
            // The canvas repeats its old selection before it shows the boxes of a new one.
            if (comparing || applying || followed?.created.some(id => selectedIds.includes(id) && !flowApi.current?.getNode(id))) return;
            if (batchOpen || connector.picking || (unsaved && selectedIds.join('\0') !== ids.join('\0'))) return;
            if (ids.length) clearColumnSelection();
            if (ids.length > 1) setEditing('');
            setSelectedIds((current) => current.join('\0') === ids.join('\0') ? current : ids); }}
          {...connector.flowProps}
          onPaneClick={() => {
            if (comparing) return;
            if (connector.picking) { connector.stop(); return; }
            if (edgeDraft && !busy && !pending && !edgeAppearance.label.trim() && edgeAppearance.lineStyle === 'solid' && edgeAppearance.endMarker === 'arrow') { cancelConnection(); return; }
            if (newShape && !newTitle.trim() && !newDescription.trim() && !pending && !busy) { setNewShape(null); setNewDescription(''); return; }
            clearSelection();
          }} nodesDraggable={writable && !unsaved && !busy && !connector.picking} deleteKeyCode={null} zoomOnDoubleClick={false}
          selectionOnDrag={!comparing} selectionMode={SelectionMode.Partial} panOnDrag={comparing ? true : [1, 2]}
          fitView fitViewOptions={openNodeId && selectedId === openNodeId
            ? { nodes: [{ id: openNodeId }], ...whiteboardFocus } : whiteboardFit}
          minZoom={0.1} maxZoom={2} attributionPosition="bottom-right">{selectionActions}<Background gap={22} size={1} />
          {snapshot.lines?.length ? <WhiteboardFreeLineLayer lines={snapshot.lines} /> : null}
          <Controls orientation="horizontal" showInteractive={false} fitViewOptions={whiteboardFit}>{canCompare && <WhiteboardUndo undo={shortcuts.undo} redo={shortcuts.redo} />}</Controls></ReactFlow></ProposedWhole>
          : <p className="team-wb-canvas-message">{t('Whiteboard nicht verfügbar. Lade den vollständigen Stand erneut.')}</p>}
        {boardId && snapshot && !comparing && !canvasNodes.length && !newShape && <div className="team-wb-canvas-message team-wb-empty-level">
          <strong>{levelText.emptyTitle(levels.path.at(-1)!.title)}</strong><p>{levelText.emptyText}</p></div>}
        {!boardId && canEdit && snapshot && !comparing && !canvasNodes.length && !newShape && <div className="team-wb-canvas-message team-wb-empty-level">
          <strong>{t('Gemeinsam skizzieren')}</strong><p>{tx('Per Klick in die Mitte setzen oder direkt auf die Fläche ziehen.')}</p></div>}
        {peers.length > 0 && <div className="team-wb-presence" role="group" aria-label={t('Andere Mitglieder am Whiteboard')}>
          {peers.map(({ memberId, displayName, nodeIds, elsewhere }) => {
            const color = projectMemberColor(memberId, colorMembers);
            if (!nodeIds.size && elsewhere.size) {
              const [[id, level]] = elsewhere as unknown as [[string, string | null]];
              const place = whole?.nodes.find(node => node.id === level)?.title ?? t('Whiteboard');
              const label = `${t('Zu {0}', displayName)} · ${place}`;
              return <button key={memberId} type="button" className="team-wb-presence-person" data-color={color}
                title={label} aria-label={label} onClick={() => goToLevel(level, id)}><bdi>{displayName}</bdi> · <bdi>{place}</bdi> <Layers2 size={14} aria-hidden="true" /></button>;
            }
            if (!nodeIds.size) return <span key={memberId} className="team-wb-presence-person" data-color={color}>
              {t.rich('{0} am Whiteboard', <bdi>{displayName}</bdi>)}</span>;
            const label = `${t('Auswahl von {0} anzeigen', displayName)} · ${t('{0} {0|Box|Boxen}', nodeIds.size)}`;
            return <button key={memberId} type="button" className="team-wb-presence-person" data-color={color}
              title={label} aria-label={label} onClick={() => {
                void flowApi.current?.fitView({ nodes: [...nodeIds].map((id) => ({ id })), ...whiteboardFocus });
              }}><bdi>{displayName}</bdi> · {t('{0} {0|Box|Boxen} ausgewählt', nodeIds.size)} <Focus size={14} aria-hidden="true" /></button>;
          })}
        </div>}
      </div>
      {detailsShown && <aside ref={inspectorRef} className="team-wb-inspector" aria-label={t('Whiteboard-Details')}>
        {levelMove.open && snapshot && whole ? <WhiteboardMove key={levelMove.open.fresh} move={levelMove} nodes={whole.nodes} busy={!canMove}
          refused={moveRefused ? levelText.moveProtected : undefined} onMove={() => void moveMarked()}
          onCancel={() => { levelMove.close(); setNotice(''); requestAnimationFrame(() => document.querySelector<HTMLElement>('.team-shared-whiteboard [data-wb-move]')?.focus()); }}
          boards={snapshot.nodes.filter(node => node.subBoard && !marked.includes(node.id)).map(({ id, title }) => ({ id, title, holds: levelText.count(whiteboardInside(whole, id)) }))}
          above={boardId ? { id: levels.path.at(-2)?.id ?? null, title: levels.path.at(-2)?.title ?? t('Whiteboard') } : undefined} /> : <>
        {!comparing && snapshot && selectedIds.length > 1 && (canAcceptPlan || canProposePlan) &&
          <button type="button" className="secondary-button wb-batch-trigger" data-wb-batch="open"
            disabled={batchDisabled}
            onClick={() => setBatchOpen(true)}>{tx('Sammelvorschau')} · {selectedIds.length}</button>}
        {batchOpen && snapshot && (canAcceptPlan || canProposePlan) &&
          <TeamWhiteboardBatch workspaceId={workspaceId} projectId={projectId} memberId={memberId}
            snapshot={snapshot} ids={selectedIds} accept={canAcceptPlan} disabled={stale || connection !== 'live' || busy}
            onClose={() => setBatchOpen(false)} onBusyChange={setBatchBusy} refresh={planned} />}
        {sketching ? <WhiteboardProposal review={{ ...review, discard: () => { if (placing) places.close(); else { review.discard(); if (!talking) handoff?.close(); } } }} team busy={applying} blocked={stale || connection !== 'live' || busy}
          onApply={() => void applyProposal()} onShow={showBoxes} {...(placing ? { reasons: places.reasons, note: places.notes }
            : { note: !talking && shownSketch.current?.describes ? teamSketchText.text(t.language, 'Die Boxen können Text aus Kartenbeschreibungen enthalten.') : undefined })} />
        : comparing && !dirtyDraft && !bundlePending ? null : edgeConflict ? <div role="alert">
          <h4>{t('Verbindung nicht mehr aktuell')}</h4>
          <p>{t('Die Verbindung oder deine Rechte haben sich geändert. Deine Beschriftung ist zum Kopieren verfügbar.')}</p>
          <label>{wbLabels.label}<input readOnly value={edgeAppearance.label} /></label>
          <EdgeAppearancePicker value={edgeAppearance} disabled onChange={() => {}} />
          <button type="button" disabled={busy || Boolean(pending)} onClick={discardAndReload}>{t('Entwurf verwerfen und Stand laden')}</button>
        </div> : draft && dirtyDraft && (!selected || !selectedEditable) && !pending ? <div role="alert">
          <h4>{t('Diese Box lässt sich gerade nicht bearbeiten.')}</h4><p>{t('Deine Änderungen sind hier noch zum Kopieren verfügbar.')}</p>
          <label>{t('Titel')}<input readOnly value={draft.title} /></label>
          <label>{t('Beschreibung')}<textarea readOnly value={draft.description} /></label>
          <button type="button" disabled={busy} onClick={discardAndReload}>{t('Entwurf verwerfen')}</button>
        </div> : newShape ? <form onSubmit={(event) => { event.preventDefault(); if (writable && !draftTargetLost && newTitle.trim()) void submit({ kind: 'create-node', shape: newShape,
          title: newTitle.trim(), description: newDescription.trim(), ...newPosition }, true); }}>
          <h4>{t('Neu: {0}', t(shapes.find((item) => item.id === newShape)?.label ?? 'Notiz'))}</h4>
          {draftTargetLost ? <div role="alert">
            <p>{draftLevelLost ? levelText.teamGone : t('Diese Spalte ist nicht mehr verfügbar. Dein Entwurf ist noch hier.')}</p>
            <div className="team-wb-actions"><button type="button" disabled={!writable || busy || !!pending}
              onClick={() => setNewPosition({ x: newPosition.x, y: newPosition.y, ...onLevel })}>{draftLevelLost ? levelText.teamStay : t('Auf der freien Fläche behalten')}</button></div>
          </div> : draftColumn ? <p>{tx('Spalte')} · <bdi>{draftColumn.title}</bdi></p>
            : <p>{t('Direkt auf der Fläche schreiben. Der Inhalt wird automatisch als Entwurf gespeichert.')}</p>}
          <label>{t('Titel')}<input value={newTitle} maxLength={120} disabled={!writable || Boolean(pending)} onChange={(event) => setNewTitle(event.currentTarget.value)} /></label>
          <label>{t('Beschreibung')}<textarea value={newDescription} maxLength={2000} disabled={!writable || Boolean(pending)} onChange={(event) => setNewDescription(event.currentTarget.value)} /></label>
          <p className="team-wb-save-status" role="status">{busy ? t('Speichert…') : pending ? t('Änderung nicht bestätigt') : draftTargetLost ? t('Speichern pausiert') : newTitle.trim() ? t('Speichert automatisch…') : newDescription.trim() ? wbLabels.needTitle : `${t('Noch leer')} · ${t('verschwindet beim Wegklicken')}`}</p>
          <div className="team-wb-actions"><button type="button" disabled={busy || Boolean(pending)} onClick={discardAndReload}>{t('Verwerfen')}</button></div>
        </form> : edgeDraft ? <div className="team-wb-connector"><h4>{t('Verbindung')} · {t('Entwurf')}</h4>
          <p>{firstEndpoint?.title} → {lastEndpoint?.title}</p>
          {!currentLink && <p role="alert">{t('Eine Box oder Verbindung hat sich geändert. Prüfe den aktuellen Stand und wähle die Boxen erneut.')}</p>}
          <label>{wbLabels.label}<input ref={connectionLabel} value={edgeAppearance.label} maxLength={120} disabled={busy || Boolean(pending)}
            onChange={event => setEdgeAppearance({ ...edgeAppearance, label: event.currentTarget.value })} /></label>
          <EdgeAppearancePicker value={edgeAppearance} disabled={busy || Boolean(pending)}
            onChange={patch => setEdgeAppearance({ ...edgeAppearance, ...patch })} />
          <p>{t('Nur die Skizze wird gespeichert. Aufgaben und Agentenstarts bleiben unverändert.')}</p>
          <div className="team-wb-actions"><button type="button" disabled={!writable || busy || Boolean(pending) || !currentLink}
            onClick={() => void submit({ kind: 'create-edge', sourceId: edgeDraft.sourceId, targetId: edgeDraft.targetId, ...edgeAppearance })}>
            {t('Verbindung speichern')}</button>
            <button type="button" disabled={busy || Boolean(pending)} onClick={cancelConnection}>{wbLabels.cancel}</button>
          </div></div>
          : selectedIds.length > 2 && snapshot ? <div className="team-wb-multi-selection">
            <h4>{tx('Auswahl')} · {selectedIds.length}</h4>
            {selectedIds.length > 20 && <p>{tx('Große Auswahlen sind nur auf deinem Gerät markiert.')}</p>}
            <button type="button" className="text-button" disabled={unsaved || busy} onClick={() => selectBoxes(false)}>{tx('Auswahl aufheben')}</button>
          </div>
          : selectedIds.length === 2 && snapshot ? <TeamPlanBundleComposer key={`${workspaceId}:${projectId}:${selectedIds.join(':')}`}
            workspaceId={workspaceId} projectId={projectId} snapshot={snapshot} board={board} selectedIds={selectedIds}
            canPropose={canProposePlan} canAccept={canAcceptPlan} unavailable={stale || Boolean(pending) || dirtyDraft || connection !== 'live'}
            onPendingChange={setBundlePending} onApplied={planned} />
          : selectedColumn ? <div className="team-wb-column-details">
            <h4>{tx('Spalte')} · <bdi>{selectedColumn.title}</bdi></h4>
            {writable && snapshot?.columnsEnabled ? <>
              {lockedColumns.has(selectedColumn.id)
                ? <p>{t('Geschützte Inhalte verhindern das Verschieben oder Entfernen dieser Spalte.')}</p>
                : <p>{t('Am Titel ziehen oder mit den Pfeiltasten verschieben.')}</p>}
              <p>{tx('Die Inhalte bleiben auf der Fläche.')}</p>
              <div className="team-wb-actions">
                {snapshot.levelsEnabled && moveButton}
                <ConfirmRemoval key={selectedColumn.id + '/' + selectedColumn.updatedAt} label={t('Spalte löschen')}
                  disabled={!canChangeColumns || lockedColumns.has(selectedColumn.id)}
                  onRemove={() => void submit({ kind: 'delete-column', id: selectedColumn.id, expectedUpdatedAt: selectedColumn.updatedAt })} />
              </div>
            </> : <p>{t('Diese Spalte ist schreibgeschützt.')}</p>}
          </div>
          : selected?.localAttachment ? <h4><LocalAttachmentLabel /></h4>
          : selected && draft ? <form onSubmit={(event) => { event.preventDefault(); if (!selectedEditable) return; void submit(nodeDraftOperation(draft)); }}>
            {selected.subBoard ? <h4>{levelText.board} {inside && <small>{levelText.count(inside)}</small>}</h4>
              : <h4>{selected.reference?.kind === 'card' ? t('Verknüpfte Aufgabe') : t('Box bearbeiten')} <small>{selected.planState === 'draft' ? t('Entwurf') : t('Freigegeben')}</small></h4>}
            {movedTo && <><p role="status">{levelText.teamMoved(movedTo)}</p>
              <button type="button" className="secondary-button team-wb-open-level" disabled={busy || !!pending} onClick={followDraft}><Layers2 size={15} aria-hidden="true" />{levelText.openNamed(movedTo)}</button></>}
            {inside && <button type="button" className="secondary-button team-wb-open-level" onClick={() => goToLevel(selected.id)}><Layers2 size={15} aria-hidden="true" />{levelText.open}</button>}
            {selected.contentKind === 'checklist' && <TeamWhiteboardChecklist items={selected.checklistItems} error={selected.checklistError} />}
            {remoteForSelected.length ? <p className="team-wb-editing">{t('Auch ausgewählt von {0}', remoteForSelected.map((member) => member.displayName).join(', '))}</p> : null}
            <label>{t('Titel')}<input value={linkedCardId ? board?.cards.find((card) => card.id === linkedCardId)?.title ?? selected.title : draft.title}
              disabled={!selectedEditable || Boolean(pending) || selected.reference?.kind === 'card'} maxLength={120} onChange={(event) => { const title = event.currentTarget.value;
                setDraft((current) => current?.id === draft.id ? { ...current, title } : current); }} /></label>
            <label>{selected.reference?.kind === 'card' ? t('Whiteboard-Plantext') : t('Beschreibung')}<textarea value={draft.description} disabled={!selectedEditable || Boolean(pending) || selected.reference?.kind === 'card'} maxLength={2000}
              onChange={(event) => { const description = event.currentTarget.value;
                setDraft((current) => current?.id === draft.id ? { ...current, description } : current); }} /></label>
            {here && snapshot?.columnsEnabled && columns.length > 0 && selectedEditable && (!selected.sectionId || memberColumn) ?
              <div className="team-wb-placement">
                <label>{tx('Spalte')}<select value={memberColumn?.id ?? ''} disabled={!canChangeColumns}
                  onChange={event => {
                    const target = columns.find(column => column.id === event.target.value);
                    if (target) placeNode(selected, target.id, columnAppend(snapshot, target));
                    else if (memberColumn) placeNode(selected, null, { x: memberColumn.x + memberColumn.width + 32, y: selected.y });
                  }}>
                  <option value="">{t('Freie Fläche')}</option>
                  {columns.map(column => <option value={column.id} key={column.id}>{column.title}</option>)}
                </select></label>
                {memberColumn && <div className="team-wb-actions">
                  <button type="button" disabled={!canChangeColumns || stackIndex <= 0} onClick={() => reorderItem(-1)}>
                    <ArrowUp size={15} aria-hidden="true" />{tx('Nach oben')}</button>
                  <button type="button" disabled={!canChangeColumns || stackIndex >= stack.length - 1} onClick={() => reorderItem(1)}>
                    <ArrowDown size={15} aria-hidden="true" />{tx('Nach unten')}</button>
                </div>}
              </div> : null}
            {here && !memberColumn && <div className="team-wb-coordinates"><label>X<input type="number" value={draft.x} disabled={!selectedEditable || Boolean(pending)} onChange={(event) => { const x = Number(event.currentTarget.value);
              setDraft((current) => current?.id === draft.id ? { ...current, x } : current); }} /></label>
              <label>Y<input type="number" value={draft.y} disabled={!selectedEditable || Boolean(pending)} onChange={(event) => { const y = Number(event.currentTarget.value);
                setDraft((current) => current?.id === draft.id ? { ...current, y } : current); }} /></label></div>}
            {selectedEditable ? <p className="team-wb-save-status" role="status">{busy ? t('Speichert…') : pending ? t('Änderung nicht bestätigt') : !draft.title.trim() ? wbLabels.needTitle : dirtyDraft ? t('Speichert automatisch…') : t('Alle Änderungen gespeichert')}</p> : null}
            <div className="team-wb-actions">
              {dirtyDraft && !pending && <button type="button" disabled={busy} onClick={discardAndReload}>{t('Entwurf verwerfen')}</button>}
              {linkedCardId && onOpenCard ? <button type="button" onClick={() => onOpenCard(linkedCardId)}>{t('Karte öffnen')}</button> : null}
              {removable ? <ConfirmRemoval key={selected.id + '/' + selected.revision} disabled={busy || unsaved}
                  label={t('Entwurf löschen')} onRemove={removeSelected} /> : null}
              {boardRemovable ? removeBoard() : null}</div>
            {inside && selectedEditable && !boardRemovable && <p>{levelText.teamKept}</p>}
            {canPromote ? <section className="team-wb-promotion" aria-label={t('Skizze als Aufgabe freigeben')}><h5>{t('Als Aufgabe übernehmen')}</h5>
              <p>{t('Prüfe, ob eine neue Aufgabe entsteht oder diese Skizze mit einer bestehenden Karte verbunden wird. Es startet kein Agent.')}</p>
              {promotionTargetFields(promotionBusy || Boolean(promotionMutationId))}
              <button type="button" className="team-wb-preview-button" disabled={!selectedTargetColumnId || promotionBusy || Boolean(pending) || dirtyDraft} onClick={() => void previewPromotion()}>{t('Vorschau prüfen')}</button>
              {promotionPreview && promotionCurrent ? <div className="team-wb-promotion-preview">
                <strong>{promotionPreview.mode === 'link' ? `${t('Bestehende Karte')} · #${promotionPreview.cardId?.slice(0, 8)}` : t('Neue Karte')}</strong>
                <p>{promotionPreview.cardTitle}</p>
                <small>{t('Spalte: {0}', promotionPreview.columnName)}{promotionPreview.archived ? ` · ${t('archiviert')}` : ''}</small>
                <p tabIndex={0}>{t('Whiteboard-Plantext bleibt getrennt: {0}', promotionPreview.description || t('Kein Plantext'))}</p>
                <button type="button" disabled={promotionBusy} onClick={() => void acceptPromotion()}>{promotionBusy ? t('Übernimmt…') : promotionMutationId ? t('Dieselbe Freigabe erneut senden') : promotionPreview.mode === 'link' ? t('Mit Karte verbinden') : t('Als Karte übernehmen')}</button></div> : null}
              {promotionError ? <p className="team-wb-promotion-error" role="alert">{inWords(t, promotionError)}</p> : null}
            </section> : null}
            {existingRequest && !canAcceptPlan ? <section className="team-wb-promotion" aria-label={t('Eingereichter Planungsantrag')}>
              <h5>{t('Zur Entscheidung eingereicht')}</h5><p>{existingRequest.existingCardId
                ? t('{0} hat diese Box zur Verknüpfung mit Karte #{1} in „{2}“ vorgeschlagen. Ein Admin muss den aktuellen Stand prüfen.', existingRequest.requesterName, existingRequest.existingCardId.slice(0, 8), requestedColumn)
                : t('{0} hat diese Box als neue Karte in „{1}“ vorgeschlagen. Ein Admin muss den aktuellen Stand prüfen.', existingRequest.requesterName, requestedColumn)}</p>
            </section> : null}
            {canRequestPlan ? <section className="team-wb-promotion" aria-label={t('Skizze zur Freigabe einreichen')}><h5>{t('Als Aufgabe vorschlagen')}</h5>
              <p>{t('Ein Projekt-Admin prüft den Antrag. Bis dahin bleibt die Box ein Entwurf; es entsteht keine Karte.')}</p>
              {promotionTargetFields(requestBusy || Boolean(requestMutationId))}
              <button type="button" className="team-wb-preview-button" disabled={!selectedTargetColumnId || requestBusy || Boolean(requestMutationId) || Boolean(pending) || dirtyDraft}
                onClick={() => void previewPlanRequest()}>{requestBusy ? t('Prüft…') : t('Antrag prüfen')}</button>
              {requestPreview && requestPreviewCurrent ? <div className="team-wb-promotion-preview">
                <strong>{requestPreview.mode === 'link' ? `${t('Bestehende Karte')} · #${requestPreview.cardId?.slice(0, 8)}` : t('Neue Karte')}</strong>
                <p>{requestPreview.cardTitle}</p>
                <small>{t('Host-Stand')} · {t('Box-Revision {0}', requestPreview.sourceRevision)} · {requestPreview.columnName}{requestPreview.archived ? ` · ${t('archiviert')}` : ''}</small>
                <p tabIndex={0}>{t('Whiteboard-Plantext bleibt getrennt: {0}', requestPreview.description || t('Kein Plantext'))}</p>
                <button type="button" disabled={requestBusy} onClick={() => void submitPlanRequest()}>
                  {requestBusy ? t('Reicht ein…') : requestMutationId ? t('Denselben Antrag erneut senden') : t('Zur Admin-Prüfung einreichen')}</button></div> : null}
              {requestError ? <p className="team-wb-promotion-error" role="alert">{inWords(t, requestError)}</p> : null}
            </section> : null}
          </form> : selectedEdge ? <div><h4>{t('Verbindung')} <small>{selectedEdge.planState === 'draft' ? t('Entwurf') : t('Freigegeben')}</small></h4><p>{snapshot?.nodes.find((node) => node.id === selectedEdge.sourceId)?.title} → {snapshot?.nodes.find((node) => node.id === selectedEdge.targetId)?.title}</p>
            {selectedEdge.cardId || selectedEdge.planState === 'accepted' ? <p>{t('Diese freigegebene Verbindung ist hier schreibgeschützt.')}</p> : writable ? <>
              <label>{t('Beschriftung')}<input disabled={busy || Boolean(pending)} value={edgeAppearance.label} maxLength={120} onChange={(event) => setEdgeAppearance({ ...edgeAppearance, label: event.currentTarget.value })} /></label>
              <EdgeAppearancePicker value={edgeAppearance} disabled={busy || Boolean(pending)}
                onChange={patch => setEdgeAppearance({ ...edgeAppearance, ...patch })} />
              <div className="team-wb-actions"><button type="button" disabled={busy || Boolean(pending) || !edgeAppearanceDirty || edgeConflict} onClick={() => void submit({ kind: 'update-edge', id: selectedEdge.id, expectedRevision: edgeBase!.revision, ...edgeAppearance })}>{t('Verbindung speichern')}</button>
                {edgeAppearanceDirty && <button type="button" disabled={busy || Boolean(pending)} onClick={discardAndReload}>{t('Entwurf verwerfen')}</button>}
                <ConfirmRemoval key={selectedEdge.id + '/' + selectedEdge.revision} disabled={busy || unsaved}
                  label={t('Verbindung löschen')} onRemove={() => void submit({ kind: 'delete-edge', id: selectedEdge.id, expectedRevision: selectedEdge.revision })} /></div>
            </> : null}</div>
          : null}
        </>}
        {snapshot && selectedIds.length >= 1 ? <TeamWhiteboardAiDiscussion
          key={`${workspaceId}:${projectId}:${memberId}:${talkKey}`}
          workspaceId={workspaceId} projectId={projectId} memberId={memberId} snapshot={snapshot} nodeIds={selectedIds}
          canShare={canEdit} unavailable={stale || Boolean(pending) || dirtyDraft || connection !== 'live'}
          proposal={canCompare ? { review, busy: applying, applied: followed?.selection === selectionKey ? proposalApplied : '', onAsk: () => setProposalApplied(''),
            onApply: () => void applyProposal(),
            onShow: showBoxes } : undefined} /> : null}
      </aside>}
    </div>
  </section>;
}

import { ChatStamp } from './ChatStamp';
import { useWorkspaceText, type WorkspacePhrase } from '../workspace-language';
import { useSketchEditor, NoteText, SketchTextEditor } from './SketchTextEditor';
import { EdgeAppearancePicker, useWhiteboardConnector, useWhiteboardLabels, whiteboardPorts } from './WhiteboardConnector';
import { WhiteboardFullHandle, WhiteboardFullToggle } from './WhiteboardFull';
import { WhiteboardSelectAll, WhiteboardTools } from './WhiteboardTools';
import { useChatBesideCard } from './useChatPlacement';
import { useSelectionChat, WhiteboardChatPanel } from './WhiteboardChat';
import { useArrivingProposal, useOwnWhiteboardTalk, WhiteboardTalk, WhiteboardTalkButtons } from './WhiteboardTalk';
import { useWhiteboardRecipient, WhiteboardRecipient } from './WhiteboardRecipient';
import { useWhiteboardLeaveNotice } from './WhiteboardLeaveNotice';
import { WhiteboardUndo } from './WhiteboardUndo';
import { WhiteboardSelectionBar } from './WhiteboardSelectionBar';
import { WhiteboardProposal, useProposalView, useWhiteboardProposal } from './WhiteboardProposal';
import { sketchChanges, type SketchRequest } from '../chat-sketch-layout';
import { useProposalText } from './whiteboard-proposal-language';
import { WHITEBOARD_CHANGES_CONFLICT } from '../../shared/whiteboard-changes';
import { BOARD_TILE, CARD_BOX_WIDTH, cardBoxHeight, cardSpot, newBoxSpot } from '../../shared/whiteboard-places';
import { useWhiteboardHints } from './whiteboard-tool-language';
import { WhiteboardBoardMap } from './WhiteboardBoardMap';
import { besideInbox, cardDragType, useWhiteboardInbox, WhiteboardInbox, WhiteboardInboxButton } from './WhiteboardInbox';
import { useArrivingPlaces, useWhiteboardPlaces, WhiteboardPlaces } from './WhiteboardPlaces';
import { useWhiteboardInboxText } from './whiteboard-inbox-language';
import { SubBoardFoot, WhiteboardPath, type PathDrop } from './WhiteboardPath';
import { ProposedWhole, SubBoardPreview } from './SubBoardPreview';
import { WhiteboardMove } from './WhiteboardMove';
import { useWhiteboardLevelText } from './whiteboard-level-language';
import { changedLevels, heldOverPath, useLevelArrival, useWhiteboardLevels } from '../whiteboard-levels';
import { useWhiteboardMove, type MarkedItems } from '../whiteboard-move';
import { MAX_WHITEBOARD_DEPTH, whiteboardInside, whiteboardLevel, whiteboardPath } from '../../shared/whiteboard-levels';
import { whiteboardMoveKey, whiteboardMovePlan } from '../../shared/whiteboard-move';
import { WhiteboardLocalBatch } from './WhiteboardLocalBatch';
import { useKeyHints } from './ShortcutKeys';
import { whiteboardFit, whiteboardFocus, WhiteboardShortcuts, useWhiteboardKeys } from './WhiteboardShortcuts';
import { whiteboardEdgeTypes } from './WhiteboardLine';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ReactFlow, Background, Controls, MiniMap, MarkerType, NodeChangeset, NodeResizer, Position, SelectionMode, useNodesState, type Connection, type Edge, type Node, type ReactFlowInstance } from '@xyflow/react';
import { ArrowLeft, ArrowRight, CheckSquare2, Columns2, ExternalLink, FileText, Folder, FolderInput, FolderTree, Image as ImageIcon, LassoSelect, Layers2, LayoutList, Link2, Minus, Plus, Ruler, Search, Spline, StickyNote, Trash2 } from 'lucide-react';
import type { ProjectSnapshot, WhiteboardEdge, WhiteboardEdgeDependencyPreview, WhiteboardFreeLine, WhiteboardNode, WhiteboardNodeShape, WhiteboardReference, WhiteboardSection, WhiteboardSnapshot, WhiteboardTaskPromotionPreview } from '../../shared/types';
import { MAX_WHITEBOARD_IMAGE_SOURCE_BYTES } from '../../shared/types';
import type { RepoMapProposal, RepoMapImportResult } from '../../shared/repo-map';
import { WHITEBOARD_STEP_CONFLICT } from '../../shared/whiteboard-history';
import type { WhiteboardDirectImporter, WhiteboardImpact } from '../../shared/whiteboard-impact';
import type { WhiteboardDiscussionReply, WhiteboardDiscussionDraft } from '../../shared/whiteboard-discussion';
import type { Idea } from '../../shared/ideas';
import type { Mutate } from './shared';
import { WHITEBOARD_MAX_HEIGHT, WHITEBOARD_MAX_WIDTH, WHITEBOARD_MIN_HEIGHT, WHITEBOARD_MIN_WIDTH, validWhiteboardResizeGeometry } from '../../shared/whiteboard-geometry';
import { RepoMapPreview } from './RepoMapPreview';
import { repoMapOverview } from '../repo-map-overview';
import { discussionNotePosition } from '../whiteboard-selection';
import { useSectionNames } from '../whiteboard-names';
import { keepMeasured, measuredSizes, useBesideDetails, useCanvasGlide, useSoftSwap, motionTime } from '../whiteboard-motion';
import { useWhiteboardFull } from '../whiteboard-full';
import { discussionConnectionsCurrent, discussionIdeaSourceState, discussionSourceState, stageWhiteboardRevision, type StagedWhiteboardRevision, type WhiteboardRevisionParts } from '../whiteboard-proposal';
import { WhiteboardImpactResult } from './WhiteboardImpactResult';
import { WhiteboardLineDetails } from './WhiteboardLineDetails';
import { WhiteboardFreeLineLayer, type WhiteboardFreeLineDraftView } from './WhiteboardFreeLineLayer';
import { WHITEBOARD_COLUMN_PADDING, WHITEBOARD_COLUMN_WIDTH, WHITEBOARD_COLUMN_MIN_HEIGHT,
  whiteboardColumnNodeSize } from '../../shared/whiteboard-geometry';
import { columnDrop, columnEnd, columnMembers, previewColumns, type ColumnDrop, type ColumnMove } from '../whiteboard-column';
import { createWhiteboardSectionNodes, WhiteboardSectionNode } from './WhiteboardSectionLayer';
import { MAX_WHITEBOARD_FREE_LINE_LENGTH } from '../../shared/whiteboard-free-line';
import { failureText as message } from '../failure-text';
import { canvasLabels, namedEdges } from './canvas-language';
import { useWhiteboardPhrases, type WhiteboardPhrase, type WhiteboardPhrases } from './whiteboard-phrases-language';
import '@xyflow/react/dist/style.css';
import './whiteboard.css';

type ChecklistItem = { id: string; text: string; done: boolean };
type EditDraft = { title: string; description: string; shape: WhiteboardNodeShape; contentKind: 'plain' | 'checklist' | 'image'; checklistItems: ChecklistItem[]; materialUrl: string; sectionId: string | null; referenceKind: 'none' | 'card' | 'folder' | 'file' | 'idea'; cardId: string; folderPath: string; ideaId: string };
type CardDraft = { title: string; description: string; columnId: string };
type ImpactCardDraft = CardDraft & { site: WhiteboardDirectImporter; nodeId: string; referencePath: string };
type NewNodeDraft = EditDraft & { projectId: string; clientId: string; x: number; y: number; widthText: string; heightText: string; requiresReview?: boolean };
type EdgeAppearanceDraft = Pick<WhiteboardEdge, 'label' | 'lineStyle' | 'endMarker'>;
type NewEdgeDraft = EdgeAppearanceDraft & { projectId: string; sourceId: string; targetId: string; expectedSourceUpdatedAt: string; expectedTargetUpdatedAt: string };
type MoveDraft = { projectId: string; id: string; x: number; y: number; sectionId: string | null; expectedUpdatedAt: string };
const emptyDraft = (): EditDraft => ({ title: '', description: '', shape: 'card', contentKind: 'plain', checklistItems: [], materialUrl: '', sectionId: null, referenceKind: 'none', cardId: '', folderPath: '', ideaId: '' });
const dimensionText = (value: number | null): string => value === null ? '' : String(value);
const parsedDimension = (value: string, min: number, max: number): number | null | undefined => {
  if (value.trim() === '') return null;
  const number = Number(value);
  return Number.isInteger(number) && number >= min && number <= max ? number : undefined;
};
const draftSizeStyle = (widthText: string, heightText: string): { width?: number; height?: number } => {
  const width = parsedDimension(widthText, WHITEBOARD_MIN_WIDTH, WHITEBOARD_MAX_WIDTH);
  const height = parsedDimension(heightText, WHITEBOARD_MIN_HEIGHT, WHITEBOARD_MAX_HEIGHT);
  return { ...(width !== null && width !== undefined ? { width } : {}),
    ...(height !== null && height !== undefined ? { height } : {}) };
};
const shapeDragType = 'application/x-branchloom-whiteboard-shape';
const whiteboardNodeTypes = { whiteboardSection: WhiteboardSectionNode };
const materialHost = (value: string): string => {
  try { return new URL(value).hostname.replace(/^www\./, ''); } catch { return value; }
};
const imageKey = (node: WhiteboardNode): string => `${node.id}:${node.updatedAt}`;
const validMaterialUrl = (value: string): boolean => {
  if (!value.trim()) return true;
  if (/[\x00-\x1f\x7f]/.test(value)) return false;
  try { const url = new URL(value.trim()); return value.length <= 2048 && (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password; }
  catch { return false; }
};
const validFreeLine = (line: WhiteboardFreeLineDraftView): boolean => {
  const values = [line.x1, line.y1, line.x2, line.y2];
  const length = Math.hypot(line.x2 - line.x1, line.y2 - line.y1);
  return values.every((value) => Number.isFinite(value) && Math.abs(value) <= 100000) && length >= 8 && length <= MAX_WHITEBOARD_FREE_LINE_LENGTH;
};
const baseShapeOptions: Array<{ shape: WhiteboardNodeShape; label: WorkspacePhrase; group: 'Ablauf' | 'Inhalt' }> = [
  { shape: 'card', label: 'Box', group: 'Inhalt' },
  { shape: 'step', label: 'Prozess', group: 'Ablauf' },
  { shape: 'decision', label: 'Entscheidung', group: 'Ablauf' },
  { shape: 'terminator', label: 'Start / Ende', group: 'Ablauf' },
  { shape: 'document', label: 'Dokument', group: 'Ablauf' },
  { shape: 'data', label: 'Daten', group: 'Ablauf' },
  { shape: 'note', label: 'Notiz', group: 'Inhalt' },
  { shape: 'text', label: 'Text', group: 'Inhalt' },
];
function ShapeSelect({ value, onChange }: { value: WhiteboardNodeShape; onChange: (shape: WhiteboardNodeShape) => void }) {
  const tx = useWorkspaceText();
  return <label>{tx('Form')}<select data-wb-field="shape" value={value} onChange={(event) => onChange(event.target.value as WhiteboardNodeShape)}>
    {baseShapeOptions.map((option) => <option key={option.shape} value={option.shape}>{tx(option.label)}</option>)}
  </select></label>;
}
const visibleNodeTitle = (node: WhiteboardNode, cardTitles: ReadonlyMap<string, string>): string =>
  node.reference?.kind === 'card' ? cardTitles.get(node.reference.cardId) ?? node.title : node.title;
const promotionSourceOutcome = (source: NonNullable<WhiteboardTaskPromotionPreview['synthesisSources']>[number]): WhiteboardPhrase => {
  if (source.currentDisposition === 'missing') return 'nicht mehr vorhanden';
  if (source.currentDisposition === 'processed') return 'bereits verarbeitet · bleibt dort';
  if (source.currentDisposition === 'merged') return 'bereits verbunden · bleibt dort';
  return source.currentUpdatedAt === source.reviewedUpdatedAt
    ? 'wird mit dieser Karte verbunden und verarbeitet' : 'seit dem Syntheseentwurf geändert · bleibt offen';
};
const currentDiscussionSourceState = (source: WhiteboardDiscussionReply['sources'][number],
  board: WhiteboardSnapshot, snapshot: ProjectSnapshot) => {
  const node = board.nodes.find((item) => item.id === source.id);
  const linkedCardId = node?.reference?.kind === 'card' ? node.reference.cardId : null;
  const card = linkedCardId ? snapshot.cards.find((item) => item.id === linkedCardId) : null;
  const column = card ? snapshot.columns?.find((item) => item.id === card.columnId) : null;
  const cardStatus = card ? `${column?.name ?? 'Unknown column'}${card.archivedAt ? ' · archived' : ''}` : null;
  return discussionSourceState(source, node, node ? card?.title ?? node.title : undefined, cardStatus);
};
const referenceSummary = (t: WhiteboardPhrases, node: WhiteboardNode | undefined, snapshot: ProjectSnapshot): string => {
  if (!node) return t('Box fehlt');
  if (node.reference?.kind === 'card') {
    const cardId = node.reference.cardId;
    return t('Karte: {0}', snapshot.cards.find((card) => card.id === cardId)?.title ?? cardId);
  }
  if (node.reference?.kind === 'idea') return t('Idee aus dem Ideenraum');
  if (node.reference?.kind === 'folder') return t('Ordner: {0}', node.reference.path);
  if (node.reference?.kind === 'file') return t('Datei: {0}', node.reference.path);
  return t('Keine Verknüpfung');
};
const draftOf = (node: WhiteboardNode): EditDraft => ({ title: node.title, description: node.description, shape: node.shape,
  contentKind: node.contentKind ?? 'plain', checklistItems: (node.checklistItems ?? []).map((item) => ({ ...item })),
  materialUrl: node.materialUrl ?? '', sectionId: node.sectionId ?? null, referenceKind: node.reference?.kind ?? 'none', cardId: node.reference?.kind === 'card' ? node.reference.cardId : '',
  folderPath: node.reference?.kind === 'folder' || node.reference?.kind === 'file' ? node.reference.path : '', ideaId: node.reference?.kind === 'idea' ? node.reference.ideaId : '' });

/** A change saved without reading the board again is already the step that undo takes back. */
const justSaved = (board: WhiteboardSnapshot) => board.history && { history: { undo: true, redo: false } };

function referenceOf(draft: EditDraft): WhiteboardReference | null {
  if (draft.referenceKind === 'card') return { kind: 'card', cardId: draft.cardId };
  if (draft.referenceKind === 'idea') return { kind: 'idea', ideaId: draft.ideaId };
  if (draft.referenceKind === 'folder' || draft.referenceKind === 'file') return { kind: draft.referenceKind, path: draft.folderPath };
  return null;
}

function ChecklistEditor({ items, onChange, disabled }: { items: ChecklistItem[]; onChange: (items: ChecklistItem[]) => void; disabled: boolean }) {
  const t = useWhiteboardPhrases();
  const add = () => {
    if (items.length >= 50) return;
    const id = crypto.randomUUID();
    onChange([...items, { id, text: '', done: false }]);
    setTimeout(() => document.querySelector<HTMLInputElement>(`[data-wb-checklist-id="${id}"]`)?.focus(), 0);
  };
  return <section className="wb-checklist-editor" aria-label={t('Aufgaben der Liste')}>
    <div className="wb-checklist-editor-head"><span>{t('Aufgaben')}</span><small>{t('{0} erledigt', `${items.filter((item) => item.done).length}/${items.length}`)}</small></div>
    {items.map((item, index) => <div className="wb-checklist-edit-row" key={item.id}>
      <label className="wb-checklist-check"><input type="checkbox" checked={item.done} disabled={disabled} aria-label={t('Aufgabe {0} erledigt', index + 1)} onChange={(event) => onChange(items.map((entry) => entry.id === item.id ? { ...entry, done: event.target.checked } : entry))} /></label>
      <input data-wb-checklist-id={item.id} maxLength={160} value={item.text} disabled={disabled} aria-label={t('Aufgabe {0}', index + 1)} placeholder={t('Aufgabe beschreiben')} onChange={(event) => onChange(items.map((entry) => entry.id === item.id ? { ...entry, text: event.target.value } : entry))} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); add(); } }} />
      <button type="button" className="wb-checklist-remove" disabled={disabled} aria-label={t('Aufgabe {0} entfernen', index + 1)} onClick={() => onChange(items.filter((entry) => entry.id !== item.id))}><Trash2 size={14} aria-hidden="true" /></button>
    </div>)}
    <button className="wb-checklist-add" data-wb-field="checklist-add" type="button" disabled={disabled || items.length >= 50} onClick={add}><Plus size={14} aria-hidden="true" /> {t('Aufgabe hinzufügen')}</button>
    {!items.length ? <small>{t('Beginne mit einem Schritt. Die Liste startet keinen Agenten.')}</small> : null}
  </section>;
}

/** A placed synthesis keeps its reviewed inputs readable without accepting them as tasks. */
function IdeaLineage({ projectId, sourceIdeaId, onOpenIdea }: { projectId: string; sourceIdeaId: string; onOpenIdea?: (id: string) => void }) {
  const t = useWhiteboardPhrases();
  const [ideas, setIdeas] = useState<Idea[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  useEffect(() => {
    let active = true;
    setIdeas(null); setLoadError(false);
    if (typeof window.studio?.ideas !== 'function') { setLoadError(true); return () => { active = false; }; }
    void window.studio.ideas(projectId).then((items) => { if (active) setIdeas(items); })
      .catch(() => { if (active) setLoadError(true); });
    return () => { active = false; };
  }, [projectId, sourceIdeaId]);
  if (loadError) return <p className="wb-idea-lineage-error" role="status">{t('Weitere Herkunftsquellen konnten nicht geladen werden. Öffne den Ursprung im Ideenraum.')}</p>;
  const source = ideas?.find((item) => item.projectId === projectId && item.id === sourceIdeaId);
  if (!source?.synthesisSources?.length) return null;
  const current = new Map(ideas?.filter((item) => item.projectId === projectId).map((item) => [item.id, item]));
  return <details className="wb-idea-lineage" aria-label={t('Ausgewählte Eingangsnotizen dieser Synthese')}>
    <summary>{t('Herkunft')} · {t('{0} ausgewählte Eingangsnotizen', source.synthesisSources.length)}</summary>
    <ol>{source.synthesisSources.map((item) => {
      const saved = current.get(item.id);
      return <li key={item.id}>
        {saved && onOpenIdea ? <button className="text-button" type="button" onClick={() => onOpenIdea(item.id)}>{item.title}<ExternalLink size={13} aria-hidden="true" /></button>
          : <span>{item.title}</span>}
        <small>{!saved ? t('Quelle nicht mehr vorhanden') : saved.updatedAt === item.reviewedUpdatedAt ? t('Stand beim Syntheseentwurf') : t('Seit dem Syntheseentwurf geändert')} · ID {item.id}</small>
      </li>;
    })}</ol>
    <p>{t('Die Ursprünge bleiben eigene Ideen; diese Anzeige übernimmt sie nicht in den Plan.')}</p>
  </details>;
}

export function WhiteboardView({ snapshot, mutate, onOpenCard, onOpenIdea, onOpenAgents, openNodeId, registerLeaveGuard, sketch, onSketchClosed }: { sketch?: SketchRequest | null; onSketchClosed?: () => void; snapshot: ProjectSnapshot; mutate: Mutate; onOpenCard: (id: string) => void; onOpenIdea?: (id: string) => void; onOpenAgents?: () => void; openNodeId?: string | null; registerLeaveGuard?: (guard: () => boolean) => () => void }) {
  const t = useWhiteboardPhrases();
  const tx = useWorkspaceText();
  const shapeOptions = useMemo(() => baseShapeOptions.map(item => ({ ...item, label: tx(item.label) })), [tx]);
  const projectId = snapshot.project.id;
  const promotionQueueState = snapshot.queue?.state ?? 'idle';
  const [whole, setBoard] = useState<WhiteboardSnapshot>({ nodes: [], edges: [] });
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  const [imageErrors, setImageErrors] = useState<Record<string, boolean>>({});
  const [allLines, setFreeLines] = useState<WhiteboardFreeLine[]>([]);
  const [loading, setLoading] = useState(true);
  const canvasRef = useRef<HTMLDivElement>(null);
  const flowApi = useRef<ReactFlowInstance<Node, Edge> | null>(null);
  const full = useWhiteboardFull(canvasRef, flowApi);
  // Everything below works on the open level. Only saving, undo and the box finder look at the whole Whiteboard.
  const levels = useWhiteboardLevels({ nodes: whole.nodes, loaded: !loading, canvas: canvasRef, flow: flowApi });
  const { boardId } = levels;
  const board = useMemo(() => whiteboardLevel(whole, boardId), [whole, boardId]);
  const freeLines = useMemo(() => allLines.filter(line => (line.boardId ?? null) === boardId), [allLines, boardId]);
  const contents = useMemo(() => new Map(whole.nodes.filter(node => node.subBoard && ((node.boardId ?? null) === boardId || node.id === boardId))
    .map(node => [node.id, whiteboardInside({ ...whole, lines: allLines }, node.id)])), [whole, allLines, boardId]);
  const levelText = useWhiteboardLevelText();
  const inbox = useWhiteboardInbox(snapshot, whole, !loading, canvasRef);
  const inboxText = useWhiteboardInboxText();
  const [placedCard, setPlacedCard] = useState<{ id: string; title: string; where?: string } | null>(null);
  const onLevel = boardId ? { boardId } : {};
  const [waitingLevel, setWaitingLevel] = useState<{ next: string | null; focus?: string } | null>(null);
  const [lineMode, setLineMode] = useState(false);
  const [freeLineDraft, setFreeLineDraft] = useState<WhiteboardFreeLineDraftView | null>(null);
  const [selectedFreeLineId, setSelectedFreeLineId] = useState<string | null>(null);
  const [flowNodes, setFlowNodes, changeSaved] = useNodesState<Node>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [insertion, setInsertion] = useState<ColumnDrop | null>(null);
  /** The sub-board a dragged box would go into. */
  const [dropBoardId, setDropBoardId] = useState<string | null>(null);
  const [pathDrop, setPathDrop] = useState<PathDrop>('');
  const parentId = levels.path.at(-2)?.id ?? null;
  const [movingColumn, setMovingColumn] = useState<ColumnMove | null>(null);
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const [sectionFields, setSectionFields] = useState({ title: '', width: '', height: '' });
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [cardDraft, setCardDraft] = useState<CardDraft | null>(null);
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [promoteColumnId, setPromoteColumnId] = useState('');
  const [promotionPreview, setPromotionPreview] = useState<{ value: WhiteboardTaskPromotionPreview; requestedColumnId: string; queueState: ProjectSnapshot['queue']['state'] } | null>(null);
  const [promotionBusy, setPromotionBusy] = useState(false);
  const [promotionError, setPromotionError] = useState('');
  const promotionRequest = useRef(0);
  const completedCardNavigation = useRef<'impact' | 'edge' | 'promotion' | null>(null);
  useEffect(() => { promotionRequest.current++; setPromotionPreview(null); setPromotionError(''); }, [promotionQueueState]);
  const [draft, setDraft] = useState<EditDraft>(emptyDraft);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const inspectorRef = useRef<HTMLElement | null>(null);
  const connectionIndexFocus = useRef(false);
  const [newNodeDraft, setNewNodeDraft] = useState<NewNodeDraft | null>(null);
  const newNodeDraftRef = useRef<NewNodeDraft | null>(null);
  newNodeDraftRef.current = newNodeDraft;
  const creatingNodeRef = useRef(false);
  const [autoSaving, setAutoSaving] = useState(false);
  const [toolPaletteOpen, setToolPaletteOpen] = useState(false);
  const boardRef = useRef(whole);
  boardRef.current = whole;
  const autoSaveTail = useRef<Promise<void>>(Promise.resolve());
  const autoSaveCount = useRef(0);
  const handoffDraft = useRef<{ id: string; value: EditDraft } | null>(null);
  const [newEdgeDraft, setNewEdgeDraft] = useState<NewEdgeDraft | null>(null);
  const [edgeAppearance, setEdgeAppearance] = useState<EdgeAppearanceDraft>({ label: '', lineStyle: 'solid', endMarker: 'none' });
  const [edgeDependencyDirection, setEdgeDependencyDirection] = useState<'source-before-target' | 'target-before-source'>('source-before-target');
  const [edgeDependencyPreview, setEdgeDependencyPreview] = useState<WhiteboardEdgeDependencyPreview | null>(null);
  const [edgeDependencyBusy, setEdgeDependencyBusy] = useState(false);
  const [edgeDependencyError, setEdgeDependencyError] = useState('');
  const edgeDependencyRequest = useRef(0);
  const [moveDraft, setMoveDraft] = useState<MoveDraft | null>(null);
  /** A box dropped into or out of a column waits where it was released until its place is saved. */
  const [dropped, setDropped] = useState<{ id: string; x: number; y: number } | null>(null);
  const [sizeFields, setSizeFields] = useState({ width: '', height: '' });
  const [connectTargetId, setConnectTargetId] = useState('');
  const [selectArea, setSelectArea] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [areaIds, setAreaIds] = useState<string[]>([]);
  const markedItems: MarkedItems = selectArea ? { nodeIds: areaIds, sectionIds: [], lineIds: [] }
    : { nodeIds: selected ? [selected] : [], sectionIds: selectedSectionId ? [selectedSectionId] : [], lineIds: selectedFreeLineId ? [selectedFreeLineId] : [] };
  const wholeWithLines = useMemo(() => ({ ...whole, lines: allLines }), [whole, allLines]);
  const levelMove = useWhiteboardMove({ whole: wholeWithLines, from: boardId, marked: markedItems });
  const selectionChat = useSelectionChat(selectArea && areaIds.length > 0);
  const [areaFilter, setAreaFilter] = useState('');
  const [nodeQuery, setNodeQuery] = useState('');
  const [nodeFocusId, setNodeFocusId] = useState<string | null>(null);
  const [areaQuestion, setAreaQuestion] = useState(t('Wie hängen diese Boxen zusammen, und was ist noch offen?'));
  const [areaReply, setAreaReply] = useState<WhiteboardDiscussionReply | null>(null);
  const [revisionParts, setRevisionParts] = useState<WhiteboardRevisionParts>({ title: true, description: true });
  const [ideaSourceCheck, setIdeaSourceCheck] = useState<{ reply: WhiteboardDiscussionReply; states: Record<string, 'current' | 'changed' | 'removed'>; failed: boolean } | null>(null);
  const [ideaSourceCheckBusy, setIdeaSourceCheckBusy] = useState(false);
  const [areaHistory, setAreaHistory] = useState<Array<{ role: 'user' | 'assistant'; text: string; sentAt: string; agent?: string }>>([]);
  const recipient = useWhiteboardRecipient(areaHistory.length > 0);
  const [pendingRevision, setPendingRevision] = useState<StagedWhiteboardRevision | null>(null);
  const [revisionNotice, setRevisionNotice] = useState(false);
  const [areaFocusId, setAreaFocusId] = useState<string | null>(null);
  const [areaBusy, setAreaBusy] = useState(false);
  const [areaError, setAreaError] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [mapProposal, setMapProposal] = useState<RepoMapProposal | null>(null);
  const [mapError, setMapError] = useState('');
  const [mapBusy, setMapBusy] = useState(false);
  const [mapResult, setMapResult] = useState<RepoMapImportResult | null>(null);
  const [automaticProposal, setAutomaticProposal] = useState<RepoMapProposal | null>(null);
  const [automaticProposalProjectId, setAutomaticProposalProjectId] = useState<string | null>(null);
  const [automaticMapError, setAutomaticMapError] = useState('');
  const [automaticMapBusy, setAutomaticMapBusy] = useState(false);
  const [canvasMode, setCanvasMode] = useState<'board' | 'repository'>('board');
  const previousMode = useRef(canvasMode);
  useLayoutEffect(() => {
    const returning = previousMode.current === 'repository' && canvasMode === 'board';
    previousMode.current = canvasMode;
    if (!returning && !selectArea) return;
    // A source in the stacked inspector may have scrolled the page. Restore
    // the board on entry only, preserving the user's pan, zoom and focus.
    const canvas = canvasRef.current;
    const page = canvas?.closest<HTMLElement>('.view-area');
    if (canvas && page && canvas.getBoundingClientRect().top < page.getBoundingClientRect().top)
      page.scrollTop = 0;
  }, [canvasMode, selectArea]);
  const [repoRevision, setRepoRevision] = useState(0);
  const [selectedProposal, setSelectedProposal] = useState<string | null>(null);
  const [impact, setImpact] = useState<WhiteboardImpact | null>(null);
  const [impactBusy, setImpactBusy] = useState(false);
  const [impactError, setImpactError] = useState('');
  const [impactCardDraft, setImpactCardDraft] = useState<ImpactCardDraft | null>(null);
  const impactRequest = useRef(0);
  const areaRequest = useRef(0);
  const activeAreaRequest = useRef<number | null>(null);
  const areaSelectionKey = useRef('');
  const canvasSelectionKey = useRef('');
  const impactTitleRef = useRef<HTMLInputElement | null>(null);
  const impactReturnFocus = useRef<HTMLButtonElement | null>(null);
  const { editing, setEditing, focusEditor, continueEditing, editAll, typed, onNodesChange, measured, moving } = useSketchEditor(flowApi, 'whiteboard-unsaved-draft', changeSaved);
  const nodeIndexRef = useRef<HTMLDetailsElement | null>(null);
  const fittedCanvas = useRef<string | null>(null);
  const focusedOpenNode = useRef<string | null>(null);
  const [flowReady, setFlowReady] = useState(false);
  const linePointer = useRef<number | null>(null);
  const lineSaves = useRef(Promise.resolve());
  const lineVersions = useRef(new Map<string, string>());
  const latestProjectId = useRef(projectId);
  latestProjectId.current = projectId;
  const latestDiscussionEvidence = useRef({ board, snapshot });
  latestDiscussionEvidence.current = { board, snapshot };

  const cardTitles = useMemo(() => new Map(snapshot.cards.map((card) => [card.id, card.title])), [snapshot.cards]);
  const titleOf = useCallback((node: WhiteboardNode) => visibleNodeTitle(node, cardTitles), [cardTitles]);
  const proposalText = useProposalText();
  const openCards = useMemo(() => new Map(snapshot.cards.filter(card => !card.archivedAt).map(card => [card.id, card.title])), [snapshot.cards]);
  const areaReview = useWhiteboardProposal([projectId, ...[...areaIds].sort()].join('|'), useMemo(() => ({ ...board, cards: openCards }), [board, openCards]), titleOf);
  const places = useWhiteboardPlaces({ projectId, boardId, whole: wholeWithLines, board, waiting: inbox.waiting, titleOf });
  const levelName = levels.path.at(-1)?.title ?? levelText.main;
  const talk = useOwnWhiteboardTalk({ projectId, boardId, where: levelName, titleOf, goTo: next => goToLevel(next),
    board: useMemo(() => ({ ...board, cards: openCards, whole: wholeWithLines, boardId }), [board, openCards, wholeWithLines, boardId]) });
  const review = places.review.open ? places.review : talk.review.open ? talk.review : areaReview;
  const [proposalNotice, setProposalNotice] = useState<'applied' | 'present' | null>(null);
  /** A sketch from the project chat and places for waiting cards are compared without a selection. */
  const sketching = review.open && !selectArea;
  /** While the conversation is open, its proposal is decided there. */
  const inChat = talk.review.open && talk.chat.active;
  const firstView = sketching ? { nodes: [...new Set(review.parts.flatMap(part => part.boxes))].map(id => ({ id })), padding: whiteboardFocus.padding, maxZoom: 1 } as const : whiteboardFit;
  const shownSketch = useRef<SketchRequest | null>(null);
  const citedSourceState = (id: string) => {
    const source = areaReply?.sources.find((item) => item.id === id);
    const savedState = source ? currentDiscussionSourceState(source, board, snapshot) : 'changed';
    return savedState === 'current' && ideaSourceCheck?.reply === areaReply
      ? ideaSourceCheck.states[id] ?? 'current' : savedState;
  };
  const staleAreaSources = Boolean(areaReply && (areaReply.sources.some((source) => citedSourceState(source.id) !== 'current')
    || !discussionConnectionsCurrent(areaReply.connections, board.edges, areaIds)));
  const ideaSourceCheckPending = Boolean(areaReply?.sources.some((source) => source.ideaSource) && ideaSourceCheck?.reply !== areaReply);
  const proposalSourceBlocked = staleAreaSources || ideaSourceCheckPending || ideaSourceCheckBusy
    || Boolean(ideaSourceCheck && ideaSourceCheck.reply === areaReply && ideaSourceCheck.failed);
  const nodeTitleById = (id: string) => {
    const node = board.nodes.find((item) => item.id === id);
    return node ? visibleNodeTitle(node, cardTitles) : t('Entfernte Box');
  };
  const nodeMatches = useMemo(() => {
    const query = nodeQuery.trim().toLocaleLowerCase('de-DE').normalize('NFKD').replace(/\p{M}/gu, '');
    if (!query) return [];
    return whole.nodes.map((node) => {
      const level = node.boardId ?? null;
      const where = level === boardId ? '' : whiteboardPath(whole.nodes, level).map(item => item.title).join(' / ') || levelText.main;
      return { id: node.id, title: visibleNodeTitle(node, cardTitles), planState: node.planState, where };
    }).filter((node) => node.title.toLocaleLowerCase('de-DE').normalize('NFKD').replace(/\p{M}/gu, '').includes(query));
  }, [whole.nodes, boardId, nodeQuery, cardTitles]);

  useEffect(() => { areaRequest.current++; setAreaReply(null); setAreaFocusId(null); setAreaError(''); },
    [newNodeDraft?.title, newNodeDraft?.description, newEdgeDraft?.label]);
  useEffect(() => { setAreaHistory([]); }, [newNodeDraft?.title, newNodeDraft?.description, newEdgeDraft?.label]);
  useEffect(() => {
    if (!areaReply?.sources.some((source) => source.ideaSource)) { setIdeaSourceCheckBusy(false); return; }
    void verifyIdeaSources(areaReply);
  }, [areaReply, projectId]);

  const reload = useCallback(async () => {
    const [next, lines] = await Promise.all([window.studio.whiteboard(projectId), window.studio.whiteboardFreeLines(projectId)]);
    if (latestProjectId.current === projectId) { setBoard(next); setFreeLines(lines); areaRequest.current++; setAreaReply(null); setAreaHistory([]); }
  }, [projectId]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setEditing(''); setToolPaletteOpen(false); setBatchOpen(false);
    setSelected(null); setSelectedSectionId(null); setAreaHistory([]); setPendingRevision(null); setRevisionNotice(false);
    setNodeQuery(''); setNodeFocusId(null);
    setFreeLines([]); setFreeLineDraft(null); setSelectedFreeLineId(null); setLineMode(false); linePointer.current = null;
    setSelectedEdge(null);
    connectionIndexFocus.current = false;
    promotionRequest.current++; setCardDraft(null); setPromoteOpen(false); setPromoteColumnId(''); setPromotionPreview(null); setPromotionError(''); setPromotionBusy(false);
    setNewNodeDraft(null); setNewEdgeDraft(null); setMoveDraft(null); setSelectArea(false); setAreaIds([]); setAreaFilter(''); setAreaReply(null); setAreaFocusId(null); setAreaError(''); setAreaBusy(false); areaRequest.current++; activeAreaRequest.current = null; areaSelectionKey.current = '';
    setBoard({ nodes: [], edges: [] }); levels.reset(); setWaitingLevel(null);
    setImageUrls({}); setImageErrors({});
    setMapProposal(null); setMapError(''); setMapResult(null); setMapBusy(false);
    setCanvasMode('board');
    setRepoRevision(0);
    setAutomaticProposal(null); setAutomaticProposalProjectId(null); setAutomaticMapError(''); setAutomaticMapBusy(false); setSelectedProposal(null);
    impactRequest.current++; setImpact(null); setImpactError(''); setImpactBusy(false); setImpactCardDraft(null);
    Promise.all([window.studio.whiteboard(projectId), window.studio.whiteboardFreeLines(projectId)]).then(([next, lines]) => { if (live) { setBoard(next); setFreeLines(lines); } })
      .catch((reason: unknown) => { if (live) setError(message(reason)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [projectId]);

  useEffect(() => {
    let live = true;
    const pending = board.nodes.filter((node) => node.contentKind === 'image' && !imageUrls[imageKey(node)] && !imageErrors[imageKey(node)]);
    if (pending.length) void Promise.allSettled(pending.map((node) => window.studio.whiteboardImage({ projectId, nodeId: node.id })))
      .then((results) => {
        if (!live || latestProjectId.current !== projectId) return;
        const loaded: Record<string, string> = {};
        const failed: Record<string, boolean> = {};
        results.forEach((result, index) => {
          const node = pending[index];
          if (!node) return;
          if (result.status === 'fulfilled' && /^data:image\/png;base64,[a-zA-Z0-9+/]+=*$/.test(result.value)) loaded[imageKey(node)] = result.value;
          else failed[imageKey(node)] = true;
        });
        if (Object.keys(loaded).length) setImageUrls((current) => ({ ...current, ...loaded }));
        if (Object.keys(failed).length) setImageErrors((current) => ({ ...current, ...failed }));
      });
    return () => { live = false; };
  }, [board.nodes, projectId, imageUrls, imageErrors]);

  useEffect(() => {
    if (!openNodeId) return;
    let live = true;
    void window.studio.whiteboard(projectId).then((next) => {
      if (!live) return;
      setBoard(next);
      const target = next.nodes.find((item) => item.id === openNodeId);
      if (target) {
        setCanvasMode('board');
        levels.show(target.boardId ?? null, { selected: selectedRef.current, focus: target.id, all: next.nodes });
        setSelected(openNodeId);
        setSelectedSectionId(null);
        setSelectedEdge(null);
        setCardDraft(null);
      }
    }).catch((reason: unknown) => { if (live) setError(message(reason)); });
    return () => { live = false; };
  }, [projectId, openNodeId]);

  useEffect(() => {
    if (canvasMode !== 'repository' || loading || automaticProposal || automaticMapBusy || automaticMapError) return;
    let live = true;
    setAutomaticMapBusy(true);
    void window.studio.previewRepoMap(projectId)
      .then((proposal) => { if (live) { setAutomaticProposal(proposal); setAutomaticProposalProjectId(projectId); } })
      .catch((reason: unknown) => { if (live) setAutomaticMapError(message(reason)); })
      .finally(() => { if (live) setAutomaticMapBusy(false); });
    return () => { live = false; };
  }, [projectId, loading, canvasMode, repoRevision]);

  const showRepository = canvasMode === 'repository';
  const hasInbox = !showRepository && !snapshot.team && !selectArea && !sketching;
  const hasNodeDraft = Boolean(newNodeDraft);
  const overview = useMemo(() => showRepository && automaticProposalProjectId === projectId && automaticProposal ? repoMapOverview(automaticProposal) : null,
    [showRepository, automaticProposalProjectId, projectId, automaticProposal]);
  const previewNode = overview?.nodes.find((node) => node.id === selectedProposal) ?? null;

  const names = useSectionNames(whole.sections ?? [], !busy && !autoSaving && !loading, (section, title) =>
    run(() => window.studio.updateWhiteboardSection({ projectId, id: section.id, title, expectedUpdatedAt: section.updatedAt })));
  useEffect(() => {
    if (showRepository) {
      setFlowNodes(overview?.nodes.map((item) => ({ id: item.id, position: { x: item.x, y: item.y }, data: {
        label: <div className="wb-node-content"><span className="wb-node-kind"><Folder size={13} aria-hidden="true" /> {item.kind === 'package' ? t('Paketordner') : item.kind === 'folder' ? tx('Ordner') : t('Mögliche UI-Komponente')}</span><strong>{item.title}</strong><small>{item.path}</small></div>,
      }, className: `wb-node wb-proposal-node wb-node-${item.kind === 'component-candidate' ? 'file' : 'folder'}` })) ?? []);
      return;
    }
    const sectionNodes = createWhiteboardSectionNodes({ sections: board.sections ?? [], nodes: board.nodes, selectedSectionId,
      t, columnLabel: tx('Spalte'), disabled: busy || autoSaving || hasNodeDraft || selectArea || sketching || !!newEdgeDraft || lineMode,
      names,
      onNote: section => { if (!newNodeDraft && mayLeaveNode()) addNode('note', undefined, 340, section); },
      onResize: (id, width, height, x, y) => { const section = board.sections?.find((item) => item.id === id); if (!section) return;
        void run(() => window.studio.updateWhiteboardSection({ projectId, id, width, height, x, y, expectedUpdatedAt: section.updatedAt })); } });
    const ports = whiteboardPorts(board.nodes, newEdgeDraft ? [...board.edges, newEdgeDraft] : board.edges);
    setFlowNodes(current => keepMeasured(current, [...sectionNodes, ...board.nodes.map((item) => {
      const cardId = item.reference?.kind === 'card' ? item.reference.cardId : null;
      const editingText = selected === item.id && editing === item.id && !selectArea && !cardId
        && item.contentKind !== 'image' && item.contentKind !== 'checklist' && (item.planState === 'draft' || item.subBoard);
      const inside = contents.get(item.id);
      const linkedCard = cardId ? snapshot.cards.find((card) => card.id === cardId) : null;
      const linkedColumn = linkedCard ? snapshot.columns?.find((column) => column.id === linkedCard.columnId) : null;
      const { sourcePosition, targetPosition } = ports.get(item.id)!;
      const inColumn = board.sections?.some(section => section.id === item.sectionId && section.layout === 'column');
      const { x, y } = [dropped, moveDraft].find(place => place?.id === item.id) ?? item;
      const pendingPosition = { x, y };
      const pendingWidth = selected === item.id ? parsedDimension(sizeFields.width, WHITEBOARD_MIN_WIDTH, WHITEBOARD_MAX_WIDTH) : item.width;
      const pendingHeight = selected === item.id ? parsedDimension(sizeFields.height, WHITEBOARD_MIN_HEIGHT, WHITEBOARD_MAX_HEIGHT) : item.height;
      const columnSize = inColumn ? whiteboardColumnNodeSize({ ...item, width: pendingWidth, height: pendingHeight }) : {};
      return { id: item.id, position: pendingPosition, sourcePosition, targetPosition,
        style: { ...columnSize, ...(pendingWidth !== null && pendingWidth !== undefined ? { width: pendingWidth } : {}), ...(pendingHeight !== null && pendingHeight !== undefined ? { height: pendingHeight } : {}) },
        selected: (selectArea || hasNodeDraft) ? areaIds.includes(item.id) : selected === item.id, data: {
      label: <><NodeResizer nodeId={item.id} isVisible={selected === item.id && !busy && !selectArea} minWidth={WHITEBOARD_MIN_WIDTH} maxWidth={WHITEBOARD_MAX_WIDTH} minHeight={WHITEBOARD_MIN_HEIGHT} maxHeight={WHITEBOARD_MAX_HEIGHT}
        handleClassName="wb-resize-handle" lineClassName="wb-resize-outline" shouldResize={(_event, params) => validWhiteboardResizeGeometry(params)} onResizeEnd={(_event, params) => {
          if (!validWhiteboardResizeGeometry(params)) {
            // A viewport change during a drag can leave React Flow with invalid dimensions.
            // Restore the existing draft after its final internal resize event; never offer an invalid save.
            queueMicrotask(() => setFlowNodes((nodes) => nodes.map((node) => node.id === item.id ? { ...node,
              position: pendingPosition, width: pendingWidth ?? undefined, height: pendingHeight ?? undefined,
              style: { ...node.style, width: pendingWidth ?? undefined, height: pendingHeight ?? undefined } } : node)));
            return;
          }
          const width = Math.round(params.width); const height = Math.round(params.height);
          if (width === pendingWidth && height === pendingHeight
            && Math.abs(params.x - pendingPosition.x) < 0.01 && Math.abs(params.y - pendingPosition.y) < 0.01) return;
          setMoveDraft({ projectId, id: item.id, x: params.x, y: params.y, sectionId: item.sectionId ?? null, expectedUpdatedAt: item.updatedAt });
          setSizeFields({ width: String(width), height: String(height) });
          setFlowNodes((nodes) => nodes.map((node) => node.id === item.id ? { ...node, position: { x: params.x, y: params.y }, width, height,
            style: { ...node.style, width, height } } : node));
        }} /><div className="wb-node-content">{inside && <SubBoardPreview whole={wholeWithLines} boardId={item.id} />}<span className="wb-node-kind">{inside ? <Layers2 size={13} aria-hidden="true" /> : item.contentKind === 'checklist' ? <CheckSquare2 size={13} aria-hidden="true" /> : item.contentKind === 'image' ? <ImageIcon size={13} aria-hidden="true" /> : item.materialUrl ? <Link2 size={13} aria-hidden="true" /> : item.reference?.kind === 'card' ? <LayoutList size={13} aria-hidden="true" /> : item.reference?.kind === 'folder' ? <Folder size={13} aria-hidden="true" /> : item.reference?.kind === 'file' ? <FileText size={13} aria-hidden="true" /> : <StickyNote size={13} aria-hidden="true" />}{inside ? levelText.board : item.contentKind === 'checklist' ? tx('Aufgabenliste') + (item.planState === 'draft' ? ` · ${tx('Entwurf')}` : '') : item.contentKind === 'image' ? tx('Bild') + (item.planState === 'draft' ? ` · ${tx('Entwurf')}` : '') : item.planState === 'draft' ? item.reference?.kind === 'idea' ? tx('Ideenraum · Entwurf') : tx('Entwurf') : item.reference?.kind === 'idea' ? tx('Aus dem Ideenraum') : item.materialUrl ? tx('Weblink') : item.reference?.kind === 'card' ? tx('Board-Karte') : item.reference?.kind === 'folder' ? tx('Ordner') : item.reference?.kind === 'file' ? tx('Datei') : item.shape === 'note' ? '' : shapeOptions.find((option) => option.shape === item.shape)?.label ?? tx('Skizze')}</span>{item.contentKind === 'checklist' && selected === item.id && !selectArea ? <input className="wb-checklist-title nodrag nopan" aria-label={tx('Titel der Aufgabenliste')} maxLength={120} value={draft.title} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))} /> : editingText
          ? <SketchTextEditor focusEditor={focusEditor} typed={typed} value={draft} multiline={draft.shape === 'note'}
              onChange={(fields) => setDraft((current) => ({ ...current, ...fields }))} onFinish={() => setEditing('')} />
          : <strong>{linkedCard?.title ?? item.title}</strong>}{item.description && !(editingText && draft.shape === 'note') ? <span className="wb-node-description">{item.description}</span> : null}
        {item.contentKind === 'image' ? <div className="wb-image-preview">{imageUrls[imageKey(item)] ? <img src={imageUrls[imageKey(item)]} alt={item.title} draggable={false} /> : <span>{imageErrors[imageKey(item)] ? t('Bild nicht verfügbar') : t('Bild wird geladen…')}</span>}</div> : null}
        {item.contentKind === 'checklist' ? selected === item.id && !selectArea ? <div className="wb-checklist-inline nodrag nopan" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>{item.checklistError ? <p role="alert">{t('Diese Liste ist beschädigt. Die gespeicherten Aufgaben bleiben unangetastet.')}</p> : <ChecklistEditor items={draft.checklistItems} onChange={(items) => setDraft((current) => ({ ...current, checklistItems: items }))} disabled={busy} />}<span className="wb-checklist-unsaved" role="status">{autoSaving ? tx('Speichert…') : contentDirty ? t('Speichert automatisch…') : ''}</span></div>
          : <div className="wb-checklist-preview">{item.checklistError ? <span>{t('Aufgaben nicht lesbar')}</span> : null}{!item.checklistError ? (item.checklistItems ?? []).slice(0, 5).map((task) => <span key={task.id} className={task.done ? 'is-done' : ''}><i aria-hidden="true">{task.done ? '✓' : ''}</i>{task.text}</span>) : null}{!item.checklistError && !(item.checklistItems ?? []).length ? <span>{t('Aufgabe hinzufügen…')}</span> : null}{(item.checklistItems ?? []).length > 5 ? <small>{t('+{0} weitere', (item.checklistItems ?? []).length - 5)}</small> : null}</div> : null}
        {item.reference?.kind === 'card' ? <small>{linkedCard ? `${t('Board')} · ${linkedColumn?.name ?? t('Spalte unbekannt')}${linkedCard.archivedAt ? ` · ${tx('Archiviert')}` : ''}` : item.linkedTask ? `${t('Board')} · ${item.linkedTask.columnName}${item.linkedTask.archived ? ` · ${tx('Archiviert')}` : ''}` : t('Karte entfernt')}</small> : null}
        {item.materialUrl ? <small className="wb-node-material">{materialHost(item.materialUrl)} <ExternalLink size={12} aria-hidden="true" /></small> : null}
        {item.reference?.kind === 'folder' || item.reference?.kind === 'file' ? <small>{item.reference.path}</small> : null}
        {inside && <SubBoardFoot title={item.title} inside={inside} />}</div></>,
    }, className: `wb-node${inColumn ? ' wb-column-member' : ''} wb-node-${item.materialUrl ? 'material' : item.reference?.kind ?? 'note'} wb-shape-${item.shape}${inside ? ' wb-node-board' : item.contentKind === 'checklist' ? ' wb-node-checklist' : item.contentKind === 'image' ? ' wb-node-image' : ''}${item.reference ? ' wb-node-linked' : ''}${item.planState === 'draft' ? ' wb-node-draft' : ''}${areaFocusId === item.id ? ' wb-node-discussion-focus' : ''}${nodeFocusId === item.id ? ' wb-node-search-focus' : ''}` };
    })]));
  }, [t, tx, shapeOptions, board.nodes, board.edges, newEdgeDraft, lineMode, board.sections, names, overview, showRepository, snapshot.cards, snapshot.columns, selected, editing, focusEditor, typed, selectedSectionId, busy, autoSaving, selectArea, hasNodeDraft, areaIds, areaFocusId, nodeFocusId, draft, moveDraft, dropped, sizeFields, imageUrls, imageErrors, contents, levelText]);

  const expectedIds = useMemo(() => showRepository ? (overview?.nodes ?? []).map((node) => node.id)
    : [...(board.sections ?? []).map((section) => `whiteboard-section:${section.id}`), ...board.nodes.map((node) => node.id)],
  [showRepository, overview, board.nodes, board.sections]);
  const drawn = flowNodes.length === expectedIds.length && flowNodes.every((node, index) => node.id === expectedIds[index]);
  useEffect(() => {
    if (!drawn) return;
    if (!flowNodes.length && !boardId) { fittedCanvas.current = null; return; }
    const canvas = `${projectId}:${showRepository ? 'repository' : 'board'}`;
    if (fittedCanvas.current === canvas) return;
    fittedCanvas.current = canvas;
    // Another level brings its own camera.
    if (boardId || levels.move.current) return;
    const see = () => { if (!showRepository && levels.at() === null) levels.seen.current.add(null); };
    const frame = requestAnimationFrame(() => { void flowApi.current?.fitView({ ...firstView, duration: 0 }); see(); });
    // A click can come before the first frame. The person has then seen this board, unless a link led straight into a sub-board.
    return () => { cancelAnimationFrame(frame); see(); };
  }, [projectId, showRepository, drawn, flowNodes]);
  useLevelArrival({ levels, canvas: canvasRef, flow: flowApi, ready: drawn && flowReady && !loading && !showRepository, ids: expectedIds, lines: freeLines });

  useEffect(() => {
    if (!openNodeId || !flowReady || canvasMode !== 'board' || loading || focusedOpenNode.current === openNodeId) return;
    if (!flowNodes.some((node) => node.id === openNodeId)) return;
    const frame = requestAnimationFrame(() => {
      if (!flowApi.current) return;
      void flowApi.current.fitView({ nodes: [{ id: openNodeId }], ...whiteboardFocus, duration: 0 });
      focusedOpenNode.current = openNodeId;
    });
    return () => cancelAnimationFrame(frame);
  }, [openNodeId, flowReady, canvasMode, loading, flowNodes]);

  // A large window resize can leave the entire stack beyond the new viewport.
  // Keep the user's pan and zoom whenever there is still content in view.
  useEffect(() => {
    if (!flowReady || showRepository || !board.sections?.some(section => section.layout === 'column')) return;
    let frame = 0;
    function revealBoard() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const flow = canvasRef.current?.querySelector('.react-flow');
        const rect = flow?.getBoundingClientRect();
        if (!flow || !rect?.width || !rect.height || flow.querySelector('.dragging')) return;
        const visible = Array.from(flow.querySelectorAll('.react-flow__node')).some(node => {
          const box = node.getBoundingClientRect();
          return box.right > rect.left + 20 && box.left < rect.right - 20 &&
            box.bottom > rect.top + 20 && box.top < rect.bottom - 20;
        });
        if (!visible) void flowApi.current?.fitView({ ...whiteboardFit, duration: 0 });
      });
    }
    window.addEventListener('resize', revealBoard);
    return () => { window.removeEventListener('resize', revealBoard); cancelAnimationFrame(frame); };
  }, [flowReady, showRepository, board.sections]);

  const positionedNodes = useMemo(() => showRepository ? flowNodes : previewColumns(flowNodes, board, movingColumn, insertion)
    .map(node => node.id === dropBoardId ? { ...node, className: node.className + ' wb-board-drop' } : node),
    [flowNodes, board, movingColumn, insertion, dropBoardId, showRepository]);
  const canvasNodes = useMemo<Node[]>(() => newNodeDraft && !showRepository ? [...positionedNodes, { id: 'whiteboard-unsaved-draft', measured, position: moving ?? { x: newNodeDraft.x, y: newNodeDraft.y },
    style: draftSizeStyle(newNodeDraft.widthText, newNodeDraft.heightText),
    sourcePosition: Position.Right, targetPosition: Position.Left, data: { label: <div className="wb-node-content">
      <span className="wb-node-kind">{newNodeDraft.contentKind === 'checklist' ? <CheckSquare2 size={13} aria-hidden="true" /> : <StickyNote size={13} aria-hidden="true" />} {tx('Entwurf')}</span>
      {newNodeDraft.contentKind === 'checklist' ? <>
        <input ref={focusEditor} className="wb-checklist-title nodrag nopan" aria-label={tx('Titel der Aufgabenliste')} placeholder={tx('Aufgabenliste benennen…')} maxLength={120} value={newNodeDraft.title} onChange={(event) => setNewNodeDraft((current) => current ? { ...current, title: event.target.value } : current)} />
        <div className="wb-checklist-inline nodrag nopan" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}><ChecklistEditor items={newNodeDraft.checklistItems} onChange={(items) => setNewNodeDraft((current) => current ? { ...current, checklistItems: items } : current)} disabled={busy} /></div>
      </> : newNodeDraft.shape === 'note' ? <NoteText ref={focusEditor} className="wb-inline-draft-input nodrag nopan" aria-label={tx('Gedanke')} placeholder={t('Gedanke festhalten…')} rows={3} value={newNodeDraft} onChange={(fields) => setNewNodeDraft((current) => current ? { ...current, ...fields } : current)} />
        : <><input ref={focusEditor} className="wb-inline-draft-input nodrag nopan" aria-label={`${tx('{shape} beschriften').replace('{shape}', shapeOptions.find((option) => option.shape === newNodeDraft.shape)?.label ?? tx('Element'))}`} placeholder={`${tx('{shape} beschriften').replace('{shape}', shapeOptions.find((option) => option.shape === newNodeDraft.shape)?.label ?? tx('Element'))}…`} maxLength={120} value={newNodeDraft.title} onChange={(event) => setNewNodeDraft((current) => current ? { ...current, title: event.target.value } : current)} />
          {newNodeDraft.description ? <span className="wb-node-description">{newNodeDraft.description}</span> : null}</>}
      <small>{newNodeDraft.requiresReview ? tx('AI-Vorschlag · erst nach deiner Prüfung speichern') : autoSaving ? tx('Wird gespeichert…') : tx('Speichert automatisch, sobald du schreibst')}</small>
    </div> },
    className: `wb-node wb-node-note wb-shape-${newNodeDraft.shape}${newNodeDraft.contentKind === 'checklist' ? ' wb-node-checklist' : ''} wb-unsaved-node`, selectable: false, connectable: false }] : positionedNodes, [positionedNodes, newNodeDraft, showRepository, busy, measured, moving, focusEditor, autoSaving, tx, shapeOptions]);
  const flowEdges = useMemo<Edge[]>(() => showRepository ? namedEdges(t.language, overview?.edges.map((item) => ({ id: `${item.sourceId}>${item.targetId}`, source: item.sourceId, target: item.targetId,
    type: 'straight', className: 'wb-proposal-edge' })) ?? [], overview?.nodes ?? []) : namedEdges(t.language, [...board.edges.map((item) => ({ id: item.id, source: item.sourceId, target: item.targetId, label: item.label || undefined,
    type: 'boxLine', style: { strokeDasharray: item.lineStyle === 'dashed' ? '6 4' : 'none' },
    markerEnd: item.endMarker === 'arrow' ? { type: MarkerType.ArrowClosed, width: 16, height: 16, color: 'var(--muted)' } : undefined,
    className: `wb-edge${item.planState === 'draft' ? ' wb-edge-draft' : ''}${areaIds.includes(item.sourceId) && areaIds.includes(item.targetId) ? ' wb-edge-selection' : ''}${levelMove.changing.has(item.id) ? ' wb-edge-changing' : ''}` })), ...(newEdgeDraft ? [{ id: 'whiteboard-unsaved-edge', source: newEdgeDraft.sourceId, target: newEdgeDraft.targetId,
    label: newEdgeDraft.label || undefined, type: 'boxLine', style: { strokeDasharray: newEdgeDraft.lineStyle === 'dashed' ? '6 4' : 'none' },
    markerEnd: newEdgeDraft.endMarker === 'arrow' ? { type: MarkerType.ArrowClosed, width: 16, height: 16, color: 'var(--accent)' } : undefined,
    className: 'wb-unsaved-edge' }] : [])], board.nodes), [t.language, board.edges, board.nodes, overview, showRepository, newEdgeDraft, areaIds, levelMove.changing]);
  const { open: comparing, preview: previewReview } = review;
  // A floating chat would hide what is being compared. It moves beside the canvas and stays there for the rest of this conversation.
  const [comparedInChat, setComparedInChat] = useState(false);
  useEffect(() => { setComparedInChat(old => selectionChat.active && (old || comparing)); }, [selectionChat.active, comparing]);
  // Whoever talks about the whole whiteboard wants to see it.
  const chatCovers = !useChatBesideCard(comparedInChat || talk.chat.active) && (selectionChat.active || talk.chat.active);
  const shownFlow = useMemo(() => comparing && !showRepository ? previewReview({ nodes: canvasNodes, edges: flowEdges }) : { nodes: canvasNodes, edges: flowEdges },
    [comparing, previewReview, showRepository, canvasNodes, flowEdges]);
  useProposalView(review, canvasRef, flowApi);
  const spots = useMemo(() => comparing && !showRepository
    ? shownFlow.nodes.map(({ id, position }) => ({ id, ...position })) : [...board.sections ?? [], ...board.nodes],
  [comparing, showRepository, shownFlow.nodes, board.sections, board.nodes]);
  useCanvasGlide(canvasRef, spots);
  useSoftSwap(inspectorRef, [selected, selectedSectionId, selectedEdge, selectedFreeLineId].join('|'));
  const selectedNode = board.nodes.find((item) => item.id === selected) ?? null;
  const selectedCardId = selectedNode?.reference?.kind === 'card' ? selectedNode.reference.cardId : null;
  const selectedCard = selectedCardId ? snapshot.cards.find((card) => card.id === selectedCardId) : null;
  const canPromoteSelectedNode = Boolean(selectedNode && !selectedNode.subBoard && selectedNode.planState !== 'draft' &&
    (!selectedNode.reference || selectedNode.reference.kind === 'idea') &&
    (selectedNode.shape === 'card' || selectedNode.shape === 'step' ||
      (selectedNode.shape === 'note' && selectedNode.reference?.kind === 'idea' && selectedNode.sourceIdeaId)));
  const sourceIdeaId = selectedNode?.sourceIdeaId ?? (selectedNode?.reference?.kind === 'idea' ? selectedNode.reference.ideaId : null);
  const selectedSection = board.sections?.find((item) => item.id === selectedSectionId) ?? null;
  const previousPlacement = useRef<{ id: string; sectionId: string | null } | null>(null);
  useEffect(() => {
    const before = previousPlacement.current;
    const after = selectedNode ? { id: selectedNode.id, sectionId: selectedNode.sectionId ?? null } : null;
    previousPlacement.current = after;
    // A drag changes membership independently of the text editor. Never let a queued
    // text save silently undo that move or overwrite a newer manual selection.
    if (after && before?.id === after.id && before.sectionId !== after.sectionId)
      setDraft(current => current.sectionId === before.sectionId ? { ...current, sectionId: after.sectionId } : current);
  }, [selectedNode?.id, selectedNode?.sectionId]);
  const contentDirty = Boolean(selectedNode && (draft.title !== selectedNode.title || draft.description !== selectedNode.description || draft.shape !== selectedNode.shape || draft.contentKind !== (selectedNode.contentKind ?? 'plain') || JSON.stringify(draft.checklistItems) !== JSON.stringify(selectedNode.checklistItems ?? []) || draft.materialUrl !== (selectedNode.materialUrl ?? '') || draft.sectionId !== (selectedNode.sectionId ?? null) || JSON.stringify(referenceOf(draft)) !== JSON.stringify(selectedNode.reference)));
  const widthValue = parsedDimension(sizeFields.width, WHITEBOARD_MIN_WIDTH, WHITEBOARD_MAX_WIDTH);
  const heightValue = parsedDimension(sizeFields.height, WHITEBOARD_MIN_HEIGHT, WHITEBOARD_MAX_HEIGHT);
  const sizeDirty = Boolean(selectedNode && (sizeFields.width !== dimensionText(selectedNode.width) || sizeFields.height !== dimensionText(selectedNode.height)));
  const geometryPending = Boolean(selectedNode && (moveDraft?.id === selectedNode.id || sizeDirty));
  const edge = board.edges.find((item) => item.id === selectedEdge) ?? null;
  useEffect(() => {
    if (!connectionIndexFocus.current || !edge) return;
    inspectorRef.current?.querySelector<HTMLElement>('h3')?.focus();
    connectionIndexFocus.current = false;
  }, [edge?.id]);
  const selectedFreeLine = freeLines.find((item) => item.id === selectedFreeLineId) ?? null;
  useEffect(() => { setEdgeAppearance(edge ? { label: edge.label, lineStyle: edge.lineStyle, endMarker: edge.endMarker } : { label: '', lineStyle: 'solid', endMarker: 'none' }); }, [edge?.id, edge?.updatedAt]);
  useEffect(() => { edgeDependencyRequest.current++; setEdgeDependencyDirection('source-before-target'); setEdgeDependencyPreview(null); setEdgeDependencyError(''); setEdgeDependencyBusy(false); }, [edge?.id, edge?.updatedAt]);
  const edgeAppearanceDirty = Boolean(edge && (edgeAppearance.label !== edge.label || edgeAppearance.lineStyle !== edge.lineStyle || edgeAppearance.endMarker !== edge.endMarker));
  const currentEdgeDependencyPreview = edge && edgeDependencyPreview?.projectId === projectId && edgeDependencyPreview.edgeId === edge.id &&
    edgeDependencyPreview.edgeUpdatedAt === edge.updatedAt && edgeDependencyPreview.direction === edgeDependencyDirection &&
    !edgeAppearanceDirty && !edge.runDependency ? edgeDependencyPreview : null;
  const selectedColumn = selectedSection?.layout === 'column' ? selectedSection : null;
  const memberColumn = board.sections?.find(section => section.layout === 'column' && section.id === selectedNode?.sectionId);
  const stack = memberColumn ? columnMembers(board.nodes, memberColumn.id) : [];
  const stackIndex = stack.findIndex(node => node.id === selectedNode?.id);
  const inspectorVisible = showRepository || Boolean((sketching && !inChat) || newNodeDraft || newEdgeDraft || selectedNode || (selectedSection && !selectedColumn) || edge || selectArea || lineMode || freeLineDraft || selectedFreeLine || levelMove.open);
  useBesideDetails(inspectorVisible, selected, flowApi, canvasRef);
  const sectionDirty = Boolean(selectedSection && (sectionFields.title !== selectedSection.title
    || sectionFields.width !== String(selectedSection.width) || sectionFields.height !== String(selectedSection.height)));
  const canMove = !snapshot.team && !busy && !loading && !areaBusy && !autoSaving && !contentDirty && !geometryPending && !sectionDirty
    && !newNodeDraft && !newEdgeDraft && !freeLineDraft && !review.open && !showRepository;
  const wbLabels = useWhiteboardLabels();
  const extraDraft = Boolean(newNodeDraft && (newNodeDraft.description.trim() || newNodeDraft.materialUrl.trim()
    || newNodeDraft.checklistItems.some(item => item.text.trim()) || newNodeDraft.referenceKind !== 'none'));
  const readyForCanvasAction = !busy && !loading && !autoSaving && !showRepository && !selectArea && !sketching && !lineMode
    && !newNodeDraft && !newEdgeDraft && !freeLineDraft && !contentDirty && !geometryPending
    && !edgeAppearanceDirty && !sectionDirty && !cardDraft && !impactCardDraft;
  /** Text that is still open is saved or asked about when a card is placed. These edits have to end first. */
  const inboxBlocked = loading || areaBusy || lineMode || batchOpen || review.open || !!levelMove.open
    || Boolean(newEdgeDraft || freeLineDraft || cardDraft || impactCardDraft);
  const overInbox = ({ target }: { target: EventTarget }) => target instanceof Element && target.closest('.wb-inbox') !== null;
  function cancelConnection() {
    if (busy) return;
    setNewEdgeDraft(null); setAreaIds([]); setAreaReply(null); setAreaError(''); setConnectTargetId('');
  }
  const connector = useWhiteboardConnector({
    projectId, enabled: readyForCanvasAction, edges: board.edges,
    nodes: board.nodes.map(item => ({ id: item.id, title: visibleNodeTitle(item, cardTitles) })),
    onReady: connect, draft: newEdgeDraft, flowApi, focusLabel: () => focusDetail('title'),
    cancelDraft: newEdgeDraft && !busy ? () => {
      if ((!newEdgeDraft.label.trim() && newEdgeDraft.lineStyle === 'solid' && newEdgeDraft.endMarker === 'none') || window.confirm(tx('Entwurf verwerfen') + '?')) cancelConnection();
    } : undefined,
  });
  const unsavedWhiteboardWorkOutsideCardDraft = Boolean(extraDraft || (contentDirty && revisionNotice) || geometryPending || edgeAppearanceDirty || sectionDirty
    || (newNodeDraft && newNodeDraft.title.trim()) || newEdgeDraft || freeLineDraft);
  const unsavedWhiteboardWork = Boolean(unsavedWhiteboardWorkOutsideCardDraft || cardDraft || impactCardDraft);
  const canvasFree = readyForCanvasAction && !inboxBlocked && !unsavedWhiteboardWork && !editing && !connector.picking;
  useArrivingPlaces(places, canvasFree);
  useArrivingProposal(talk, canvasFree, boardId);
  const canLeaveWhiteboard = useCallback(() => {
    if (batchOpen) return false;
    const completed = completedCardNavigation.current;
    if ((busy || autoSaving) && !completed) return false;
    if (newNodeDraft?.requiresReview) return window.confirm(t('AI-Vorschlag als lokalen Entwurf verwerfen?'));
    if (newNodeDraft?.title.trim()) { void saveNewNode(); return false; }
    if (extraDraft) { setError(wbLabels.needTitle); return false; }
    if (geometryPending && !busy) { saveGeometry(); return false; }
    if (selectedNode && contentDirty && !revisionNotice) { queueNodeSave(selectedNode, draft); return false; }
    const pending = completed
      ? unsavedWhiteboardWorkOutsideCardDraft || (completed !== 'edge' && Boolean(cardDraft)) || (completed !== 'impact' && Boolean(impactCardDraft))
      : unsavedWhiteboardWork;
    return !pending || window.confirm(t('Ungespeicherte Whiteboard-Änderungen verwerfen?'));
  }, [batchOpen, busy, autoSaving, newNodeDraft, extraDraft, wbLabels.needTitle, selectedNode, contentDirty, revisionNotice, draft, unsavedWhiteboardWork, unsavedWhiteboardWorkOutsideCardDraft, cardDraft, impactCardDraft]);
  const leaveSaves = busy || autoSaving || geometryPending
    || (contentDirty && !revisionNotice) || Boolean(newNodeDraft?.title.trim() && !newNodeDraft.requiresReview);
  const { hold, notice: leaveNotice } = useWhiteboardLeaveNotice(leaveSaves, Boolean(error));
  useLayoutEffect(() => registerLeaveGuard?.(() => {
    if (canLeaveWhiteboard()) return true;
    hold();
    return false;
  }), [registerLeaveGuard, canLeaveWhiteboard, hold]);

  /** Shows another level at once. Whoever calls this has dealt with open drafts. */
  function showLevel(next: string | null, focus?: string, all: readonly WhiteboardNode[] = whole.nodes) {
    connector.stop();
    const marked = levels.show(next, { selected: selectArea ? null : selected, focus, all });
    setToolPaletteOpen(false); setEditing(''); setLineMode(false); setFreeLineDraft(null); setNewNodeDraft(null); setNewEdgeDraft(null);
    discardMoveDraft(); setSelectArea(false); clearAreaSelection(); setNodeFocusId(null);
    setSelected(marked); setSelectedSectionId(null); setSelectedEdge(null); setSelectedFreeLineId(null);
    setCardDraft(null); setImpactCardDraft(null); setRevisionNotice(false);
  }

  /** Opens another level. Text that is still being saved goes first, then the level opens by itself. */
  function goToLevel(next: string | null, focus?: string) {
    // The proposal of the conversation stays there and can be looked at again.
    if (loading || areaBusy || batchOpen || (review.open && review !== talk.review)) return;
    if (canLeaveWhiteboard()) { setWaitingLevel(null); showLevel(next, focus); if (focus) setNodeFocusId(focus); }
    else if (leaveSaves) setWaitingLevel({ next, focus });
  }
  useEffect(() => {
    if (!waitingLevel || (leaveSaves && !error)) return;
    setWaitingLevel(null);
    if (!error) goToLevel(waitingLevel.next, waitingLevel.focus);
  }, [waitingLevel, leaveSaves, error]);

  function openCompletedCard(cardId: string, source: 'impact' | 'edge' | 'promotion') {
    completedCardNavigation.current = source;
    try { onOpenCard(cardId); }
    finally { completedCardNavigation.current = null; }
  }

  useEffect(() => { setSectionFields({ title: selectedSection?.title ?? '', width: selectedSection ? String(selectedSection.width) : '', height: selectedSection ? String(selectedSection.height) : '' }); }, [selectedSection?.id, selectedSection?.updatedAt]);

  function discardMoveDraft() {
    if (!moveDraft && !sizeDirty) return;
    const original = board.nodes.find((item) => item.id === (moveDraft?.id ?? selected));
    if (original) {
      setFlowNodes((nodes) => nodes.map((node) => node.id === original.id ? { ...node,
        position: { x: original.x, y: original.y },
        width: original.width ?? undefined, height: original.height ?? undefined,
        style: { ...(original.width !== null ? { width: original.width } : {}), ...(original.height !== null ? { height: original.height } : {}) } } : node));
      setSizeFields({ width: dimensionText(original.width), height: dimensionText(original.height) });
    }
    setMoveDraft(null);
  }

  useEffect(() => {
    setDraft(selectedNode ? handoffDraft.current?.id === selectedNode.id ? handoffDraft.current.value : draftOf(selectedNode) : emptyDraft());
    handoffDraft.current = null;
    setSizeFields({ width: dimensionText(selectedNode?.width ?? null), height: dimensionText(selectedNode?.height ?? null) });
    setPromoteOpen(false);
    const manualColumns = snapshot.columns?.filter((column) => !column.autoStart) ?? [];
    const preferred = promotionQueueState === 'running'
      ? manualColumns.find((column) => column.name.trim().toLocaleLowerCase('de-DE') !== 'to do')
      : null;
    setPromoteColumnId((preferred ?? manualColumns[0])?.id ?? '');
    promotionRequest.current++; setPromotionPreview(null); setPromotionError(''); setPromotionBusy(false);
  }, [selectedNode?.id]);

  useEffect(() => {
    if (!pendingRevision || !selectedNode || selectedNode.id !== pendingRevision.id) return;
    if (selectedNode.updatedAt !== pendingRevision.expectedUpdatedAt) { setError(t('Der Whiteboard-Vorschlag ist veraltet. Bitte erneut besprechen.')); setPendingRevision(null); return; }
    setDraft({ ...draftOf(selectedNode), title: pendingRevision.title, description: pendingRevision.description });
    setRevisionNotice(true);
    setPendingRevision(null);
  }, [pendingRevision, selectedNode?.id, selectedNode?.updatedAt]);

  function editSize(axis: 'width' | 'height', value: string) {
    const next = { ...sizeFields, [axis]: value };
    setSizeFields(next);
    if (!selectedNode) return;
    const width = parsedDimension(next.width, WHITEBOARD_MIN_WIDTH, WHITEBOARD_MAX_WIDTH);
    const height = parsedDimension(next.height, WHITEBOARD_MIN_HEIGHT, WHITEBOARD_MAX_HEIGHT);
    if (width === undefined || height === undefined) return;
    setFlowNodes((nodes) => nodes.map((node) => node.id === selectedNode.id ? { ...node,
      width: width ?? undefined, height: height ?? undefined,
      style: { ...(width !== null ? { width } : {}), ...(height !== null ? { height } : {}) } } : node));
  }
  useEffect(() => {
    impactRequest.current++;
    setImpact(null); setImpactError(''); setImpactBusy(false); setImpactCardDraft(null);
  }, [selectedNode?.id, selectedNode?.reference?.kind, selectedNode?.reference?.kind === 'file' || selectedNode?.reference?.kind === 'folder' ? selectedNode.reference.path : null]);
  useEffect(() => {
    impactRequest.current++;
    setImpact(null); setImpactError(''); setImpactBusy(false); setImpactCardDraft(null);
  }, [draft.referenceKind, draft.folderPath]);

  useEffect(() => { if (impactCardDraft) impactTitleRef.current?.focus(); }, [impactCardDraft?.site.path, impactCardDraft?.site.line]);

  async function inspectImpact() {
    if (!selectedNode || (selectedNode.reference?.kind !== 'file' && selectedNode.reference?.kind !== 'folder')) return;
    const request = ++impactRequest.current;
    setImpactBusy(true); setImpactError(''); setImpact(null); setImpactCardDraft(null);
    try {
      const result = await window.studio.whiteboardImpact({ projectId, nodeId: selectedNode.id });
      if (request === impactRequest.current && latestProjectId.current === projectId) setImpact(result);
    } catch (reason) { if (request === impactRequest.current && latestProjectId.current === projectId) setImpactError(message(reason)); }
    finally { if (request === impactRequest.current && latestProjectId.current === projectId) setImpactBusy(false); }
  }

  function suggestImpactCard(site: WhiteboardDirectImporter, button: HTMLButtonElement) {
    if (!impact || !selectedNode || selectedNode.id !== impact.nodeId) return;
    const safeColumns = snapshot.columns.filter((column) => !column.autoStart);
    const todo = safeColumns.find((column) => column.name.trim().toLocaleLowerCase('de-DE') === 'to do');
    impactReturnFocus.current = button;
    setImpactCardDraft({ site, nodeId: impact.nodeId, referencePath: impact.referencePath,
      title: t('Änderung an {0} prüfen', site.targetPath).slice(0, 200), description: '', columnId: (todo ?? safeColumns[0])?.id ?? '' });
  }

  async function createImpactCard(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!impactCardDraft || busy || snapshot.queue.state === 'running') return;
    setBusy(true); setImpactError('');
    try {
      const created = await mutate(() => window.studio.createCardFromWhiteboardImpact({ projectId, ...impactCardDraft }));
      if (!created || latestProjectId.current !== projectId) return;
      setImpactCardDraft(null);
      openCompletedCard(created.id, 'impact');
    } catch (reason) {
      if (latestProjectId.current === projectId) {
        const detail = message(reason);
        setImpactError(detail);
        if (detail.includes('veraltet')) { setImpact(null); setImpactCardDraft(null); }
      }
    } finally { if (latestProjectId.current === projectId) setBusy(false); }
  }

  async function run(action: () => Promise<unknown>): Promise<void> {
    setBusy(true); setError('');
    try { await action(); await reload(); }
    catch (reason) { setError(message(reason)); }
    finally { setBusy(false); }
  }

  async function step(direction: 'undo' | 'redo'): Promise<void> {
    connector.stop();
    setBusy(true); setError('');
    let failure = '';
    try { await window.studio.stepWhiteboard({ projectId, direction }); }
    catch (reason) { failure = message(reason); }
    try {
      const [next, lines] = await Promise.all([window.studio.whiteboard(projectId), window.studio.whiteboardFreeLines(projectId)]);
      if (latestProjectId.current !== projectId) return;
      // The open editor follows the board in the same update. Otherwise its old text would be saved again.
      const returned = next.nodes.filter(item => !boardRef.current.nodes.some(old => old.id === item.id));
      // A sub-board returns with everything in it. The person removed one box, so one box is marked.
      const restored = returned.filter(item => !returned.some(other => other.id === item.boardId));
      const node = restored.length === 1 ? restored[0] : next.nodes.find(item => item.id === selectedRef.current);
      const nearest = levels.nearest(next.nodes).at(-1)?.id ?? null;
      const changed = changedLevels({ ...boardRef.current, lines: allLines }, { ...next, lines });
      const level = !changed.length || changed.includes(nearest) ? nearest : changed[0]!;
      const elsewhere = level !== boardId;
      if (elsewhere) showLevel(level, node && (node.boardId ?? null) === level ? node.id : undefined, next.nodes);
      setBoard(next); setFreeLines(lines); setMoveDraft(null);
      setDraft(node ? draftOf(node) : emptyDraft());
      setSizeFields({ width: dimensionText(node?.width ?? null), height: dimensionText(node?.height ?? null) });
      setSelected(selectArea && !elsewhere ? null : node?.id ?? null); setEditing('');
      setSelectedSectionId(id => !node && next.sections?.some(item => item.id === id) ? id : null);
      setSelectedEdge(id => !node && next.edges.some(item => item.id === id) ? id : null);
      setSelectedFreeLineId(id => !node && lines.some(item => item.id === id) ? id : null);
      setProposalNotice(null);
      if (selectArea && !elsewhere) followArea(whiteboardLevel(next, boardId));
      else { areaRequest.current++; setAreaReply(null); setAreaHistory([]); }
    } catch (reason) { failure ||= message(reason); }
    finally { if (latestProjectId.current === projectId) { setBusy(false); setError(failure.includes(WHITEBOARD_STEP_CONFLICT) ? hints.stepConflict : failure); } }
  }

  /** Opens the preview. Nothing moves before the person confirms it. */
  function beginMove(items = markedItems, to?: string | null) {
    if (!canMove) return;
    const area = board.sections?.find(item => item.id === items.sectionIds[0]);
    setToolPaletteOpen(false); setEditing('');
    levelMove.begin(items, area && !items.nodeIds.length ? area.title : levelText.moveNew, to);
  }

  async function moveMarked(input = levelMove.input): Promise<void> {
    if (!input || !canMove) return;
    connector.stop(); setBusy(true); setError('');
    let failure = '';
    try { await window.studio.moveWhiteboardItems({ projectId, ...input }); }
    catch (reason) { failure = message(reason); }
    try {
      const [next, lines] = await Promise.all([window.studio.whiteboard(projectId), window.studio.whiteboardFreeLines(projectId)]);
      if (latestProjectId.current !== projectId) return;
      setBoard(next); setFreeLines(lines);
      if (!failure) {
        levelMove.close(); setSelectArea(false); clearAreaSelection();
        // The sub-board that took the items is marked. Opening it or taking the step back is close by.
        const door = next.nodes.find(node => node.id === input.boardId && (node.boardId ?? null) === boardId);
        setSelected(door?.id ?? null); setDraft(door ? draftOf(door) : emptyDraft());
        setSizeFields({ width: dimensionText(door?.width ?? null), height: dimensionText(door?.height ?? null) });
        setSelectedSectionId(null); setSelectedFreeLineId(null);
      }
    } catch (reason) { failure ||= message(reason); }
    finally { if (latestProjectId.current === projectId) { setBusy(false); setError(failure); } }
  }

  /** The dropped point, or the middle of what the person sees. */
  function canvasPoint(dropPoint?: { x: number; y: number }) {
    const canvas = document.querySelector('.wb-canvas .react-flow');
    const rect = besideInbox(canvas?.getBoundingClientRect());
    const workspace = canvas?.closest('.wb-workspace');
    const inspectorWidth = workspace ? parseFloat(getComputedStyle(workspace).getPropertyValue('--inspector-reserve')) || 0 : 0;
    return flowApi.current?.screenToFlowPosition(dropPoint ?? { x: rect.left + (rect.width - inspectorWidth) / 2, y: rect.top + rect.height / 2 });
  }

  /** A free place close to the wanted one, if a box already lies there. */
  function freePlace(wanted: { x: number; y: number; width: number; height: number }, sectionId: string | undefined, near: { x: number; y: number } | undefined) {
    return newBoxSpot(wholeWithLines, wanted, { boardId, sectionId, near, sizes: measuredSizes(flowNodes) });
  }

  /** Where a new box goes. It covers another one only if the person dropped it there. `moved`: that is not the middle of the view. */
  function placeFor(dropPoint: { x: number; y: number } | undefined, width: number, into?: WhiteboardSection, height = 110) {
    const index = board.nodes.length;
    const center = canvasPoint(dropPoint);
    const section = into ?? (!dropPoint ? board.sections?.find((item) => item.id === selectedSectionId) : undefined);
    const column = section?.layout === 'column' ? { ...columnEnd(board, section), id: section.id }
      : center && !section ? columnDrop(board, center) : null;
    if (column) return { place: { x: column.x, y: column.y, sectionId: column.id }, inColumn: true, moved: false };
    const x = section ? section.x + 18 : center ? Math.round(center.x - width / 2) : (index % 3) * 260;
    const y = section ? section.y + 64 : center ? Math.round(center.y - 50) : Math.floor(index / 3) * 180;
    const free = dropPoint ? null : freePlace({ x, y, width, height }, section?.id, center);
    return { place: free ? { x: free.x, y: free.y, sectionId: free.sectionId ?? null } : { x, y, sectionId: section?.id ?? sectionAt(x, y, width) }, inColumn: false, moved: !!free };
  }

  function addNode(shape: WhiteboardNodeShape = 'card', dropPoint?: { x: number; y: number }, width = 222, into?: WhiteboardSection, height = 110) {
    const { place, inColumn, moved } = placeFor(dropPoint, width, into, height);
    if (moved) followBox({ ...place, width, height });
    setEditing('');
    setNewNodeDraft({ ...emptyDraft(), shape, projectId, clientId: crypto.randomUUID(), title: '', ...place,
      widthText: inColumn ? String(WHITEBOARD_COLUMN_WIDTH - 2 * WHITEBOARD_COLUMN_PADDING) : '', heightText: '' });
    setToolPaletteOpen(false);
    discardMoveDraft(); setCanvasMode('board'); setSelected(null); setSelectedSectionId(null); setSelectedEdge(null); setSelectedFreeLineId(null); setLineMode(false); setCardDraft(null); setSelectArea(false); setAreaReply(null); setAreaError('');
    setAutomaticProposal(null); setAutomaticProposalProjectId(null); setSelectedProposal(null);
  }

  /** A sub-board exists at once, like a column. Its name is ready to be overwritten. */
  async function addSubBoard(dropPoint?: { x: number; y: number }) {
    if (snapshot.team || busy || loading || freeLineDraft || !leaveNewDraft() || !mayLeaveNode()) return;
    const { width, height } = BOARD_TILE, { place, moved } = placeFor(dropPoint, width, undefined, height);
    const count = board.nodes.filter(node => node.subBoard && node.title.startsWith(levelText.moveNew)).length;
    const title = levelText.moveNew + (count ? ' ' + (count + 1) : '');
    setToolPaletteOpen(false);
    await run(async () => {
      const created = await window.studio.createWhiteboardNode({ projectId, title, description: '', ...place, subBoard: true, ...onLevel });
      if (latestProjectId.current !== projectId) return;
      // The editor opens with the name already in it. Otherwise the marking would be lost when the name arrives.
      handoffDraft.current = { id: created.id, value: draftOf(created) };
      setDraft(draftOf(created));
      setBoard(current => ({ ...current, nodes: [...current.nodes, created] }));
      setSelected(created.id); setSelectedSectionId(null); setSelectedEdge(null); setSelectedFreeLineId(null);
      editAll(created.id, title);
      if (moved) followBox({ ...place, width, height });
    });
  }

  function addMaterialNode(dropPoint?: { x: number; y: number }) {
    addNode('document', dropPoint);
    setNewNodeDraft((current) => current ? { ...current, title: '', materialUrl: '' } : null);
  }

  function addChecklistNode(dropPoint?: { x: number; y: number }) {
    const width = 340;
    addNode('note', dropPoint, width, undefined, 220);
    setNewNodeDraft((current) => current ? { ...current, title: '', contentKind: 'checklist', checklistItems: [], widthText: String(width) } : null);
  }

  async function chooseImage(dropPoint?: { x: number; y: number }, file?: File) {
    if (busy || loading || newNodeDraft || freeLineDraft || lineMode || !mayLeaveNode()) return;
    const section = !dropPoint ? selectedSection : null;
    const canvas = document.querySelector('.wb-canvas .react-flow')?.getBoundingClientRect();
    const point = flowApi.current?.screenToFlowPosition(dropPoint ?? { x: (canvas?.left ?? 0) + (canvas?.width ?? 700) / 2,
      y: (canvas?.top ?? 0) + (canvas?.height ?? 500) / 2 });
    const x = section ? section.x + 18 : Math.round((point?.x ?? 350) - 150);
    const y = section ? section.y + 64 : Math.round((point?.y ?? 250) - 100);
    setBusy(true); setError('');
    try {
      const column = section?.layout === 'column' ? { ...columnEnd(board, section), id: section.id }
        : point && !section ? columnDrop(board, point) : null;
      const size = whiteboardColumnNodeSize({ contentKind: 'image' });
      const free = dropPoint || column ? null : freePlace({ x, y, ...size }, section?.id, point);
      const placement = { projectId, x: (column ?? free)?.x ?? x, y: (column ?? free)?.y ?? y, sectionId: free ? free.sectionId : column?.id ?? section?.id ?? sectionAt(x, y), ...onLevel };
      const transferredPng = file ? new Uint8Array(await file.arrayBuffer()) : undefined;
      if (transferredPng && (transferredPng.byteLength !== file?.size || transferredPng.byteLength > MAX_WHITEBOARD_IMAGE_SOURCE_BYTES))
        throw new Error(tx('Wähle eine einzelne PNG-Datei bis 4 MiB.'));
      if (latestProjectId.current !== projectId || !canvasRef.current) return;
      const created = await window.studio.chooseWhiteboardImage(transferredPng ? { ...placement, transferredPng } : placement);
      if (!created || latestProjectId.current !== projectId) return;
      await reload();
      if (latestProjectId.current !== projectId) return;
      setSelected(created.id); setSelectedSectionId(null); setSelectedEdge(null); setSelectedFreeLineId(null);
      if (free) followBox({ ...free, ...size });
    } catch (reason) { if (latestProjectId.current === projectId) setError(message(reason)); }
    finally { if (latestProjectId.current === projectId) setBusy(false); }
  }

  async function replaceImage() {
    if (!selectedNode || selectedNode.contentKind !== 'image' || busy || contentDirty || geometryPending) return;
    setBusy(true); setError('');
    try {
      const replaced = await window.studio.replaceWhiteboardImage({ projectId, nodeId: selectedNode.id, expectedUpdatedAt: selectedNode.updatedAt });
      if (!replaced || latestProjectId.current !== projectId) return;
      setImageUrls((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith(`${selectedNode.id}:`))));
      setImageErrors((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith(`${selectedNode.id}:`))));
      await reload();
    } catch (reason) { if (latestProjectId.current === projectId) setError(message(reason)); }
    finally { if (latestProjectId.current === projectId) setBusy(false); }
  }

  const canImportImage = readyForCanvasAction && !connector.picking;
  function importImage(event: React.SyntheticEvent, files: FileList, point?: { x: number; y: number }) {
    if (!canImportImage) return;
    if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role="textbox"]')) return;
    event.preventDefault();
    const file = files[0];
    if (!file || files.length !== 1 || !(file.type === 'image/png' || (!file.type && /\.png$/i.test(file.name)))
      || file.size < 33 || file.size > MAX_WHITEBOARD_IMAGE_SOURCE_BYTES) {
      setError(tx('Wähle eine einzelne PNG-Datei bis 4 MiB.'));
      return;
    }
    setToolPaletteOpen(false);
    void chooseImage(point, file);
  }

  function pasteOnCanvas(event: React.ClipboardEvent<HTMLDivElement>) {
    // Read only what this paste event provides. Native text editors own their paste.
    if (event.defaultPrevented || !event.clipboardData?.files?.length) return;
    importImage(event, event.clipboardData.files);
  }

  /** The box shows the card itself, so nothing is copied. */
  async function placeCard(cardId: string, dropPoint?: { x: number; y: number }) {
    const card = inbox.waiting.find(item => item.id === cardId);
    if (!card || busy || autoSaving || inboxBlocked || !mayLeaveNode() || !leaveNewDraft()) return;
    const point = canvasPoint(dropPoint);
    const into = dropPoint && point ? subBoardAt(point) : null;
    const exact = dropPoint && !into && placeFor(dropPoint, CARD_BOX_WIDTH);
    const spot = exact ? { ...exact.place, width: exact.inColumn ? WHITEBOARD_COLUMN_WIDTH - 2 * WHITEBOARD_COLUMN_PADDING : CARD_BOX_WIDTH, ...onLevel }
      : cardSpot(wholeWithLines, card, { boardId: into ?? boardId, ...(!into && { sectionId: selectedSectionId, near: point }) });
    setBusy(true); setError(''); setPlacedCard(null);
    let failure = '', id = '';
    try {
      // Another window may have given it a place by now, perhaps on another level.
      const { nodes } = await window.studio.whiteboard(projectId);
      if (nodes.some(({ reference }) => reference?.kind === 'card' && reference.cardId === cardId)) throw new Error(WHITEBOARD_CHANGES_CONFLICT);
      ({ id } = await window.studio.createWhiteboardNode({ projectId, title: card.title.trim().slice(0, 120), reference: { kind: 'card', cardId }, planState: 'draft',
        x: spot.x, y: spot.y, width: spot.width, sectionId: spot.sectionId, boardId: spot.boardId }));
    } catch (reason) { failure = message(reason); }
    try {
      await reload();
      if (latestProjectId.current !== projectId || failure) return;
      setPlacedCard({ id: cardId, title: card.title, where: (into ? board.nodes : board.sections)?.find(item => item.id === (into ?? spot.sectionId))?.title });
      if (!into) { setNodeFocusId(id); if (!dropPoint) follow({ x: spot.x + spot.width / 2, y: spot.y + cardBoxHeight(card.title) / 2 }); }
    } catch (reason) { failure ||= message(reason); }
    finally { if (latestProjectId.current === projectId) { setBusy(false); setError(failure.includes(WHITEBOARD_CHANGES_CONFLICT) ? inboxText.changed : failure); } }
  }

  /** Moves the view only if the point would be out of sight. */
  function follow(point: { x: number; y: number }, center = point) {
    const api = flowApi.current, canvas = document.querySelector('.wb-canvas .react-flow')?.getBoundingClientRect(), free = besideInbox(canvas);
    const p = api?.flowToScreenPosition?.(point);
    if (api && canvas && p && (p.x < free.left + 100 || p.x > canvas.right - 40 || p.y < canvas.top || p.y > canvas.bottom))
      void api.setCenter(center.x - (free.left - canvas.left) / 2 / api.getZoom(), center.y, { zoom: api.getZoom(), duration: motionTime(180) });
  }

  /** A new box gets its text where it lies, so all of it has to be in sight. */
  function followBox({ x, y, width, height }: { x: number; y: number; width: number; height: number }) {
    for (const corner of [{ x, y }, { x: x + width, y: y + height }]) follow(corner, { x: x + width / 2, y: y + height / 2 });
  }

  function dropOnCanvas(event: React.DragEvent<HTMLDivElement>) {
    setInsertion(null); setDropBoardId(null);
    // Never let a URI or a dropped file navigate the Electron window.
    event.preventDefault();
    if (overInbox(event)) return;
    if (event.dataTransfer.types?.includes(cardDragType)) { void placeCard(event.dataTransfer.getData(cardDragType), { x: event.clientX, y: event.clientY }); return; }
    if (event.dataTransfer.files?.length && !event.dataTransfer.types.includes(shapeDragType)) {
      importImage(event, event.dataTransfer.files, { x: event.clientX, y: event.clientY });
      return;
    }
    if (busy || loading || showRepository || newEdgeDraft || freeLineDraft || !mayLeaveNode()) return;
    if (!leaveNewDraft()) return;
    setToolPaletteOpen(false);
    const shape = event.dataTransfer.getData(shapeDragType);
    if (shape === 'material') { event.preventDefault(); addMaterialNode({ x: event.clientX, y: event.clientY }); return; }
    if (shape === 'column' && !snapshot.team) { void addSection({ x: event.clientX, y: event.clientY }, true); return; }
    if (shape === 'board') { void addSubBoard({ x: event.clientX, y: event.clientY }); return; }
    if (shape === 'section') { event.preventDefault(); void addSection({ x: event.clientX, y: event.clientY }); return; }
    if (shape === 'image') { event.preventDefault(); void chooseImage({ x: event.clientX, y: event.clientY }); return; }
    if (shape === 'line') { event.preventDefault(); startLineAt({ x: event.clientX, y: event.clientY }); return; }
    if (shape === 'checklist') { event.preventDefault(); addChecklistNode({ x: event.clientX, y: event.clientY }); return; }
    if (shapeOptions.some((option) => option.shape === shape)) { event.preventDefault(); addNode(shape as WhiteboardNodeShape, { x: event.clientX, y: event.clientY }); return; }
    const url = (event.dataTransfer.getData('text/uri-list').split('\n').find((line) => line && !line.startsWith('#')) || event.dataTransfer.getData('text/plain')).trim();
    if (!url || !validMaterialUrl(url)) return;
    event.preventDefault();
    addNode('document', { x: event.clientX, y: event.clientY });
    setNewNodeDraft((current) => current ? { ...current, title: materialHost(url).slice(0, 120), materialUrl: url } : null);
  }

  async function addSection(dropPoint?: { x: number; y: number }, column = false) {
    if (column && snapshot.team) return;
    if (busy || loading || newNodeDraft || freeLineDraft || !mayLeaveNode()) return;
    const canvas = document.querySelector('.wb-canvas .react-flow')?.getBoundingClientRect();
    const center = flowApi.current?.screenToFlowPosition(dropPoint ?? { x: (canvas?.left ?? 0) + (canvas?.width ?? 700) / 2, y: (canvas?.top ?? 0) + (canvas?.height ?? 500) / 2 });
    const width = column ? WHITEBOARD_COLUMN_WIDTH : 340;
    const height = column ? WHITEBOARD_COLUMN_MIN_HEIGHT : 400;
    const base = { x: Math.round((center?.x ?? 350) - width / 2),
      y: Math.round((center?.y ?? 250) - (column && dropPoint ? 22 : height / 2)) };
    const candidates = dropPoint ? [base] : [base, { x: base.x + width + 32, y: base.y }, { x: base.x - width - 32, y: base.y },
      { x: base.x, y: base.y + 450 }, { x: base.x, y: base.y - 450 }];
    const location = candidates.find((candidate) => !board.nodes.some((node) =>
      node.x < candidate.x + width + 20 && node.x + (node.width ?? 220) > candidate.x - 20
      && node.y < candidate.y + height + 20 && node.y + (node.height ?? 110) > candidate.y - 20)
      && !(board.sections ?? []).some((section) => section.x < candidate.x + width + 20 && section.x + section.width > candidate.x - 20
        && section.y < candidate.y + height + 20 && section.y + section.height > candidate.y - 20))
      // Never on top of what is there already.
      ?? (dropPoint ? base : { x: base.x, y: Math.max(...[...board.nodes, ...board.sections ?? []].map(item => item.y + (item.height ?? 110))) + 32 });
    await run(async () => {
      const existing = board.sections?.filter(item => item.layout === 'column').length ?? 0;
      const created = await window.studio.createWhiteboardSection(column
        ? { projectId, layout: 'column', title: existing ? tx('Spalte') + ' ' + (existing + 1) : tx('Neue Spalte'), ...location, ...onLevel }
        : { projectId, title: t('Neuer Bereich'), ...location, ...onLevel });
      if (latestProjectId.current !== projectId) return;
      setToolPaletteOpen(false);
      const middle = location.x + width / 2;
      if (!dropPoint) for (const y of [location.y + 20, location.y + height]) follow({ x: middle, y }, { x: middle, y: location.y + height / 2 });
      setSelectedSectionId(created.id); setSelected(null); setSelectedEdge(null); setCanvasMode('board');
      names.startNaming(created.id);
    });
  }

  function saveSection() {
    if (!selectedSection || !sectionFields.title.trim()) return;
    const width = Number(sectionFields.width); const height = Number(sectionFields.height);
    if (!Number.isInteger(width) || width < 260 || width > 1400 || !Number.isInteger(height) || height < 180 || height > 1800) return;
    void run(() => window.studio.updateWhiteboardSection({ projectId, id: selectedSection.id, title: sectionFields.title, width, height, expectedUpdatedAt: selectedSection.updatedAt }));
  }

  function deleteSection() {
    if (!selectedSection || !window.confirm(selectedSection.layout === 'column'
      ? tx('Spalte entfernen') + ' · ' + selectedSection.title + '? ' + tx('Die Inhalte bleiben auf der Fläche.')
      : t('Bereich „{0}“ entfernen? Die enthaltenen Elemente bleiben auf dem Whiteboard.', selectedSection.title))) return;
    void run(async () => { await window.studio.deleteWhiteboardSection({ projectId, id: selectedSection.id }); setSelectedSectionId(null); });
  }

  function sectionAt(x: number, y: number, width = 220): string | null {
    const centerX = x + width / 2; const centerY = y + 50;
    return [...(board.sections ?? [])].reverse().find((item) => item.layout !== 'column' && centerX >= item.x && centerX <= item.x + item.width && centerY >= item.y && centerY <= item.y + item.height)?.id ?? null;
  }

  function dragPoint(event: unknown, node: Node) {
    const mouse = event as { clientX?: number; clientY?: number; changedTouches?: TouchList } | null;
    const source = mouse?.changedTouches?.[0] ?? mouse;
    const point = typeof source?.clientX === 'number' && typeof source.clientY === 'number'
      ? flowApi.current?.screenToFlowPosition({ x: source.clientX, y: source.clientY }) : null;
    return point ?? { x: node.position.x + (node.measured?.width ?? 220) / 2, y: node.position.y + (node.measured?.height ?? 100) / 2 };
  }

  function columnTarget(event: unknown, node: Node) {
    if (!board.sections?.some(section => section.layout === 'column')) return null;
    return columnDrop(board, dragPoint(event, node), node.id);
  }

  /** The sub-board under the pointer while a saved box is dragged. */
  function boardTarget(event: unknown, node: Node): string | null {
    if (snapshot.team || showRepository || !board.nodes.some(item => item.id === node.id)) return null;
    return subBoardAt(dragPoint(event, node), node.id);
  }

  /** Inside another whiteboard, its name leads out of it: for a click and for a dragged box. */
  function held(event: unknown, node: Node): PathDrop {
    if (!boardId || !canMove || !board.nodes.some(item => item.id === node.id)) return '';
    return heldOverPath(event) ? 'over' : 'ready';
  }

  function subBoardAt({ x, y }: { x: number; y: number }, except?: string): string | null {
    return board.nodes.find(item => {
      if (!item.subBoard || item.id === except) return false;
      const { width, height } = { ...whiteboardColumnNodeSize(item), ...flowNodes.find(drawn => drawn.id === item.id)?.measured };
      return x >= item.x && x <= item.x + width && y >= item.y && y <= item.y + height;
    })?.id ?? null;
  }

  async function moveSection(section: WhiteboardSection, point: { x: number; y: number }) {
    const position = { id: section.id, x: Math.round(point.x), y: Math.round(point.y) };
    if (section.layout === 'column') setMovingColumn(position);
    await run(() => window.studio.updateWhiteboardSection({ projectId, ...position, expectedUpdatedAt: section.updatedAt }));
    setMovingColumn(null);
  }

  function finishDrag(event: unknown, node: Node) {
    setInsertion(null); setDropBoardId(null); setPathDrop('');
    const section = board.sections?.find(item => 'whiteboard-section:' + item.id === node.id);
    const original = board.nodes.find(item => item.id === node.id);
    if (!mayLeaveNode(node.id)) {
      const start = section ?? original;
      if (start) setFlowNodes(nodes => nodes.map(item => item.id === node.id
        ? { ...item, position: { x: start.x, y: start.y }, selected: false }
        : { ...item, selected: item.id === selectedNode?.id }));
      return;
    }
    if (section) { void moveSection(section, node.position); return; }
    if (showRepository) return;
    const up = held(event, node);
    const into = up === 'over' ? parentId : canMove ? boardTarget(event, node) : null;
    if (original && (into || up === 'over')) {
      // Until it is certain, the box stays where it was.
      setFlowNodes(nodes => nodes.map(item => item.id === node.id ? { ...item, position: { x: original.x, y: original.y } } : item));
      setSelected(node.id); setSelectedSectionId(null); setSelectedEdge(null); setSelectedFreeLineId(null); setMoveDraft(null);
      const items = { nodeIds: [node.id], sectionIds: [], lineIds: [], boardId: into };
      const plan = whiteboardMovePlan(wholeWithLines, items);
      if (typeof plan === 'string' || plan.joined.length || plan.removed.length || plan.blocked.length) beginMove(items, into);
      else void moveMarked({ ...items, expected: whiteboardMoveKey(plan) });
      return;
    }
    const target = columnTarget(event, node);
    const { x, y } = target ?? node.position;
    const sectionId = target?.id ?? sectionAt(x, y, node.measured?.width);
    if (node.id === 'whiteboard-unsaved-draft') {
      setNewNodeDraft(current => current ? { ...current, x, y, sectionId } : null);
      return;
    }
    if (!original) return;
    if (moveDraft?.id !== node.id) discardMoveDraft();
    setSelected(node.id); setSelectedSectionId(null);
    const placement = { projectId, id: node.id, x, y, sectionId, expectedUpdatedAt: original.updatedAt };
    if (!contentDirty && !geometryPending && !autoSaving && (target ||
      board.sections?.some(item => item.id === original.sectionId && item.layout === 'column'))) {
      setDropped({ id: node.id, ...node.position });
      void run(() => window.studio.updateWhiteboardNode(placement)).finally(() => setDropped(null));
    } else setMoveDraft(placement);
  }

  function reorderItem(direction: 1 | -1) {
    const neighbor = stack[stackIndex + direction];
    if (!neighbor || !selectedNode || !memberColumn || !mayLeaveNode()) return;
    const y = direction === -1 ? neighbor.y : neighbor.y + 1;
    void run(() => window.studio.updateWhiteboardNode({ projectId, id: selectedNode.id,
      sectionId: memberColumn.id, x: selectedNode.x, y, expectedUpdatedAt: selectedNode.updatedAt }));
  }

  function toggleLineMode() {
    if (busy || newNodeDraft || newEdgeDraft || freeLineDraft || !mayLeaveNode()) return;
    discardMoveDraft();
    setToolPaletteOpen(false); setCanvasMode('board'); setLineMode((value) => !value);
    setSelected(null); setSelectedSectionId(null); setSelectedEdge(null); setSelectedFreeLineId(null); setSelectArea(false); setCardDraft(null); setError('');
  }

  function startKeyboardLine() {
    const rect = document.querySelector('.wb-canvas .react-flow')?.getBoundingClientRect();
    startLineAt({ x: (rect?.left ?? 0) + (rect?.width ?? 400) / 2, y: (rect?.top ?? 0) + (rect?.height ?? 300) / 2 });
  }

  function startLineAt(dropPoint: { x: number; y: number }) {
    const { x, y } = onGrid(flowApi.current?.screenToFlowPosition(dropPoint) ?? { x: 0, y: 0 });
    void addFreeLine({ x1: x - 70, y1: y, x2: x + 70, y2: y, lineStyle: 'solid', endMarker: 'none', label: '' });
  }

  function onGrid({ x, y }: { x: number; y: number }) { return { x: Math.round(x), y: Math.round(y) }; }

  function linePoint(event: React.PointerEvent<HTMLDivElement>) {
    const point = flowApi.current?.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    return point && onGrid(point);
  }

  function startLinePointer(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || busy) return;
    const point = linePoint(event);
    if (!point) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    linePointer.current = event.pointerId;
    setFreeLineDraft({ x1: point.x, y1: point.y, x2: point.x, y2: point.y, lineStyle: 'solid', endMarker: 'none', label: '' });
  }

  function moveLinePointer(event: React.PointerEvent<HTMLDivElement>) {
    if (linePointer.current !== event.pointerId) return;
    const point = linePoint(event);
    if (point) setFreeLineDraft((current) => current ? { ...current, x2: point.x, y2: point.y } : null);
  }

  function endLinePointer(event: React.PointerEvent<HTMLDivElement>) {
    if (linePointer.current !== event.pointerId) return;
    linePointer.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    const point = linePoint(event);
    const next = freeLineDraft && point ? { ...freeLineDraft, x2: point.x, y2: point.y } : null;
    if (!next || !validFreeLine(next)) { setFreeLineDraft(null); setError(t('Linie zu kurz oder zu lang. Erlaubt sind 8–{0} px.', MAX_WHITEBOARD_FREE_LINE_LENGTH)); return; }
    void addFreeLine(next);
  }

  /** A line is there as soon as it is drawn. The drawn one stays in sight until the saved one takes its place. */
  async function addFreeLine(line: WhiteboardFreeLineDraftView) {
    if (busy) return;
    let saved = false;
    setFreeLineDraft(line); setLineMode(false);
    await run(async () => {
      const { id } = await window.studio.createWhiteboardFreeLine({ projectId, ...line, ...onLevel });
      saved = true;
      if (latestProjectId.current === projectId) setSelectedFreeLineId(id);
    });
    if (saved && latestProjectId.current === projectId) setFreeLineDraft(null);
  }

  /** Shown at once and saved one after the other, so that a quick second change does not collide with the first. */
  function updateFreeLine(patch: Partial<WhiteboardFreeLineDraftView>): boolean {
    if (!selectedFreeLine) return false;
    const { id } = selectedFreeLine;
    if (!validFreeLine({ ...selectedFreeLine, ...patch })) { setError(t('Linie zu kurz oder zu lang. Erlaubt sind 8–{0} px.', MAX_WHITEBOARD_FREE_LINE_LENGTH)); return false; }
    setFreeLines(lines => lines.map(line => line.id === id ? { ...line, ...patch } : line)); setError('');
    const version = lineVersions.current.get(id) ?? selectedFreeLine.updatedAt;
    lineVersions.current.set(id, version);
    lineSaves.current = lineSaves.current.then(async () => {
      try {
        const saved = await window.studio.updateWhiteboardFreeLine({ projectId, id, expectedUpdatedAt: lineVersions.current.get(id) ?? version, ...patch });
        lineVersions.current.set(id, saved.updatedAt);
      } catch (reason) { if (latestProjectId.current === projectId) setError(message(reason)); }
    });
    const last = lineSaves.current;
    void last.then(async () => {
      if (lineSaves.current !== last || latestProjectId.current !== projectId) return;
      await reload().catch(() => { /* Keep the original error visible. */ });
      if (lineSaves.current === last) lineVersions.current.clear();
    });
    return true;
  }

  async function deleteFreeLine() {
    if (!selectedFreeLine || busy || !window.confirm(t('Freie Linie entfernen?'))) return;
    const id = selectedFreeLine.id;
    setBusy(true); setError('');
    // Leaving a field for this button saves the field first.
    await lineSaves.current;
    const expectedUpdatedAt = lineVersions.current.get(id) ?? selectedFreeLine.updatedAt;
    try { await window.studio.deleteWhiteboardFreeLine({ projectId, id, expectedUpdatedAt }); setSelectedFreeLineId(null); await reload(); }
    catch (reason) { setError(message(reason)); if (message(reason).includes('changed since the draft')) { try { await reload(); } catch { /* Keep the original error visible. */ } } }
    finally { if (latestProjectId.current === projectId) setBusy(false); }
  }

  function clearAreaSelection() {
    setAreaIds([]);
    setAreaFocusId(null);
    setFlowNodes((nodes) => nodes.map((node) => ({ ...node, selected: false })));
    areaSelectionKey.current = ''; areaRequest.current++;
    setAreaReply(null); setAreaHistory([]); setAreaError(''); setProposalNotice(null);
  }

  function switchCanvasMode() {
    if (freeLineDraft || lineMode || !leaveNewDraft() || !mayLeaveNode()) return;
    discardMoveDraft();
    setCanvasMode(canvasMode === 'repository' ? 'board' : 'repository');
    setSelected(null); setSelectedSectionId(null); setSelectedEdge(null); setSelectedFreeLineId(null); setLineMode(false); setSelectedProposal(null); setSelectArea(false);
    clearAreaSelection();
  }

  function toggleAreaMode() {
    if (!leaveNewDraft() || !mayLeaveNode()) return;
    discardMoveDraft();
    setSelectArea((value) => !value);
    setSelected(null); setSelectedSectionId(null); setSelectedEdge(null); setSelectedFreeLineId(null); setLineMode(false);
    clearAreaSelection();
  }

  function connect(connection: Connection) {
    if (!readyForCanvasAction || !connection.source || !connection.target || connection.source === connection.target) return;
    if (!mayLeaveNode()) return;
    if (!board.nodes.some((node) => node.id === connection.source) || !board.nodes.some((node) => node.id === connection.target)) return;
    const source = board.nodes.find((node) => node.id === connection.source)!;
    const target = board.nodes.find((node) => node.id === connection.target)!;
    setNewEdgeDraft({ projectId, sourceId: source.id, targetId: target.id, label: '', lineStyle: 'solid', endMarker: 'none', expectedSourceUpdatedAt: source.updatedAt, expectedTargetUpdatedAt: target.updatedAt });
    setNewNodeDraft(null); setSelected(null); setSelectedSectionId(null); setSelectedEdge(null); setSelectedFreeLineId(null); setAreaIds([connection.source, connection.target]); setAreaReply(null); setAreaError('');
  }

  async function saveNewNode() {
    const pending = newNodeDraftRef.current;
    if (!pending || pending.projectId !== projectId || creatingNodeRef.current || !pending.title.trim()
      || pending.checklistItems.some((item) => !item.text.trim()) || !validMaterialUrl(pending.materialUrl)) return;
    const width = parsedDimension(pending.widthText, WHITEBOARD_MIN_WIDTH, WHITEBOARD_MAX_WIDTH);
    const height = parsedDimension(pending.heightText, WHITEBOARD_MIN_HEIGHT, WHITEBOARD_MAX_HEIGHT);
    if (width === undefined || height === undefined) return;
    creatingNodeRef.current = true;
    setAutoSaving(true); setError('');
    try {
      const created = await window.studio.createWhiteboardNode({ projectId, title: pending.title, description: pending.description,
        x: pending.x, y: pending.y, width, height, shape: pending.shape, contentKind: pending.contentKind, checklistItems: pending.checklistItems, reference: referenceOf(pending), materialUrl: pending.materialUrl.trim() || null, sectionId: pending.sectionId,
        planState: 'draft', ...onLevel });
      // Inserting into a column can move other notes. Never retry a successful creation on a read error.
      const reflowed = board.sections?.some(section => section.layout === 'column' && section.id === created.sectionId)
        ? await window.studio.whiteboard(projectId).catch(reason => {
          if (latestProjectId.current === projectId) setError(message(reason));
          return null;
        }) : null;
      if (latestProjectId.current === projectId && newNodeDraftRef.current?.clientId === pending.clientId) {
        handoffDraft.current = { id: created.id, value: newNodeDraftRef.current };
        if (created.contentKind !== 'checklist') continueEditing(created.id);
        setDraft(newNodeDraftRef.current);
        setBoard((current) => reflowed ?? ({ ...current, nodes: [...current.nodes, created], ...justSaved(current) }));
        setNewNodeDraft(null); setSelected(created.id);
      }
    } catch (reason) { if (latestProjectId.current === projectId) setError(t('Entwurf konnte nicht automatisch gespeichert werden: {0}', t.message(reason))); }
    finally { creatingNodeRef.current = false; if (latestProjectId.current === projectId) setAutoSaving(false); }
  }

  function leaveNewDraft(): boolean {
    if (!newNodeDraft) return true;
    if (newNodeDraft.requiresReview) {
      if (!window.confirm(t('AI-Vorschlag als lokalen Entwurf verwerfen?'))) return false;
    } else if (newNodeDraft.title.trim()) { void saveNewNode(); return false; }
    else if (extraDraft) { setError(wbLabels.needTitle); return false; }
    setNewNodeDraft(null);
    return true;
  }

  useEffect(() => {
    if (!newNodeDraft?.title.trim() || newNodeDraft.requiresReview || creatingNodeRef.current || newNodeDraft.checklistItems.some((item) => !item.text.trim())
      || !validMaterialUrl(newNodeDraft.materialUrl)) return;
    const timer = window.setTimeout(() => { void saveNewNode(); }, 650);
    return () => window.clearTimeout(timer);
  }, [newNodeDraft, projectId]);

  async function saveNewEdge() {
    if (!newEdgeDraft || newEdgeDraft.projectId !== projectId || busy) return;
    const pending = newEdgeDraft;
    await run(async () => {
      const created = await window.studio.createWhiteboardEdge({ projectId, sourceId: pending.sourceId, targetId: pending.targetId,
        label: pending.label, lineStyle: pending.lineStyle, endMarker: pending.endMarker,
        expectedSourceUpdatedAt: pending.expectedSourceUpdatedAt, expectedTargetUpdatedAt: pending.expectedTargetUpdatedAt, planState: 'draft' });
      if (latestProjectId.current === projectId) { setNewEdgeDraft(null); setSelectedEdge(created.id); setAreaIds([]); }
    });
  }

  function saveEdgeAppearance() {
    if (!edge || busy) return;
    void run(() => window.studio.updateWhiteboardEdge({ projectId, id: edge.id, ...edgeAppearance, expectedUpdatedAt: edge.updatedAt }));
  }

  function dependencyCardName(id: string): string {
    const title = cardTitles.get(id);
    const shortId = `#${id.slice(0, 8)}`;
    if (!title) return shortId;
    return snapshot.cards.some(card => card.id !== id && card.title === title) ? `${title} (${shortId})` : title;
  }

  function deleteEdge() {
    if (!edge || busy || edgeDependencyBusy) return;
    if ((edgeAppearanceDirty || cardDraft) && !window.confirm(t('Ungespeicherte Whiteboard-Änderungen verwerfen?'))) return;
    if (edge.runDependency && !window.confirm(t('Verbindung und Startbedingung entfernen? „{0}“ muss dann nicht mehr auf „{1}“ warten und kann möglicherweise sofort starten.',
      dependencyCardName(edge.runDependency.childCardId), dependencyCardName(edge.runDependency.prerequisiteCardId)))) return;
    void run(async () => {
      const remove = () => window.studio.deleteWhiteboardEdge({ projectId, id: edge.id, expectedUpdatedAt: edge.updatedAt,
        confirmDependencyRemoval: Boolean(edge.runDependency) });
      if (edge.runDependency) {
        if (await mutate(remove) === null) return;
      } else await remove();
      if (latestProjectId.current !== projectId) return;
      setSelectedEdge(null);
      setCardDraft(null);
    });
  }

  async function reviewEdgeDependency() {
    if (!edge || edge.planState !== 'accepted' || edge.runDependency || edgeAppearanceDirty || busy || edgeDependencyBusy) return;
    const request = ++edgeDependencyRequest.current;
    const edgeId = edge.id; const edgeUpdatedAt = edge.updatedAt; const direction = edgeDependencyDirection;
    setEdgeDependencyBusy(true); setEdgeDependencyError(''); setEdgeDependencyPreview(null);
    try {
      const preview = await window.studio.previewWhiteboardEdgeDependency({ projectId, edgeId, direction });
      if (request !== edgeDependencyRequest.current || latestProjectId.current !== projectId) return;
      if (preview.projectId !== projectId || preview.edgeId !== edgeId || preview.edgeUpdatedAt !== edgeUpdatedAt || preview.direction !== direction)
        throw new Error(t('Die Verbindung wurde geändert. Erneut prüfen.'));
      setEdgeDependencyPreview(preview);
    } catch (reason) { if (request === edgeDependencyRequest.current && latestProjectId.current === projectId) setEdgeDependencyError(message(reason)); }
    finally { if (request === edgeDependencyRequest.current && latestProjectId.current === projectId) setEdgeDependencyBusy(false); }
  }

  async function confirmEdgeDependency() {
    if (!edge || !currentEdgeDependencyPreview || busy || edgeDependencyBusy) return;
    setEdgeDependencyBusy(true); setEdgeDependencyError('');
    try {
      const saved = await mutate(() => window.studio.confirmWhiteboardEdgeDependency({ projectId, edgeId: edge.id,
        direction: edgeDependencyDirection, previewToken: currentEdgeDependencyPreview.previewToken }));
      if (saved && latestProjectId.current === projectId) { setEdgeDependencyPreview(null); await reload(); }
    } catch (reason) { if (latestProjectId.current === projectId) { setEdgeDependencyPreview(null); setEdgeDependencyError(t('{0} Erneut prüfen.', t.message(reason))); } }
    finally { if (latestProjectId.current === projectId) setEdgeDependencyBusy(false); }
  }

  async function explainArea(draft: WhiteboardDiscussionDraft | null = null) {
    const recipientKey = recipient.key;
    if (activeAreaRequest.current !== null || areaIds.length === 0 || !recipientKey) return;
    recipient.accept();
    const ids = [...areaIds];
    const request = ++areaRequest.current;
    activeAreaRequest.current = request;
    setAreaBusy(true); setAreaError(''); setAreaReply(null); setAreaFocusId(null); setProposalNotice(null);
    try {
      const askedAt = new Date().toISOString();
      const reply = await window.studio.discussWhiteboardSelection({ projectId, nodeIds: ids, question: areaQuestion, recipientKey, draft,
        history: areaHistory.slice(-6).map(({ role, text }) => ({ role, text })),
        ...(review.chosen.length && { proposal: review.chosen }) });
      if (latestProjectId.current === projectId && request === areaRequest.current) {
        setAreaReply(reply);
        review.offer(reply.proposal ?? []);
        setRevisionParts({ title: true, description: true });
        if (selectionChat.active) setAreaQuestion('');
        const repliedAt = new Date().toISOString();
        setAreaHistory((current) => [...current, { role: 'user' as const, text: areaQuestion.slice(0, 1500), sentAt: askedAt },
          { role: 'assistant' as const, text: reply.answer.slice(0, 1500), sentAt: repliedAt, agent: recipient.recipient?.name }].slice(-6));
      }
    } catch (reason) { if (latestProjectId.current === projectId && request === areaRequest.current) setAreaError(recipient.refused(message(reason)) ?? message(reason)); }
    finally { if (activeAreaRequest.current === request) { activeAreaRequest.current = null; if (latestProjectId.current === projectId) setAreaBusy(false); } }
  }

  async function verifyIdeaSources(reply: WhiteboardDiscussionReply): Promise<boolean> {
    const sources = reply.sources.filter((source) => source.ideaSource);
    if (!sources.length) return true;
    const request = areaRequest.current;
    setIdeaSourceCheckBusy(true);
    try {
      const ideas = await window.studio.ideas(projectId);
      if (latestProjectId.current !== projectId || request !== areaRequest.current) return false;
      const states = Object.fromEntries(sources.map((source) => [source.id,
        discussionIdeaSourceState(source, board.nodes.find((node) => node.id === source.id), ideas)])) as Record<string, 'current' | 'changed' | 'removed'>;
      setIdeaSourceCheck({ reply, states, failed: false });
      return Object.values(states).every((state) => state === 'current');
    } catch {
      if (latestProjectId.current === projectId && request === areaRequest.current)
        setIdeaSourceCheck({ reply, states: {}, failed: true });
      return false;
    } finally {
      if (latestProjectId.current === projectId && request === areaRequest.current) setIdeaSourceCheckBusy(false);
    }
  }

  async function stageWithCurrentSources(reply: WhiteboardDiscussionReply, stage: () => void) {
    if (proposalSourceBlocked) return;
    const request = areaRequest.current;
    if (!await verifyIdeaSources(reply) || request !== areaRequest.current) return;
    const latest = latestDiscussionEvidence.current;
    if (reply.sources.some((source) => currentDiscussionSourceState(source, latest.board, latest.snapshot) !== 'current')
      || !discussionConnectionsCurrent(reply.connections, latest.board.edges, areaIds)) return;
    stage();
  }

  /** The selection follows the result, with the boxes that appear through it, so the conversation about it can go on. */
  function followArea(next: WhiteboardSnapshot) {
    const known = new Set(board.nodes.map(node => node.id));
    const ids = next.nodes.map(node => node.id).filter(id => areaIds.includes(id) || !known.has(id));
    areaSelectionKey.current = [...ids].sort().join('|'); areaRequest.current++;
    setAreaIds(ids); setAreaReply(null); setAreaFocusId(null);
  }

  async function applyProposal() {
    if (busy || !review.chosen.length) return;
    const changes = review.chosen;
    setBusy(true); setError('');
    let failure = '';
    try {
      // A card gets one place on the whole whiteboard, and saving only looks at the level it goes to.
      if (places.review.open) {
        const { nodes } = await window.studio.whiteboard(projectId);
        const placed = new Set(nodes.flatMap(({ reference }) => reference?.kind === 'card' ? [reference.cardId] : []));
        if (changes.some(change => change.kind === 'create-node' && placed.has(change.cardId ?? ''))) throw new Error(WHITEBOARD_CHANGES_CONFLICT);
      }
      await window.studio.applyWhiteboardChanges({ projectId, changes });
    } catch (reason) { failure = message(reason); }
    try {
      const next = await window.studio.whiteboard(projectId);
      if (latestProjectId.current !== projectId) return;
      setBoard(next);
      if (!failure) {
        if (places.review.open) places.saved();
        else if (talk.review.open) talk.applied();
        else {
          if (sketching) { shownSketch.current?.onSaved?.(); onSketchClosed?.(); }
          else followArea(whiteboardLevel(next, boardId));
          review.discard();
        }
        // The conversation says it below the answer.
        if (!inChat) setProposalNotice('applied');
      }
    } catch (reason) { failure ||= message(reason); }
    finally { if (latestProjectId.current === projectId) { setBusy(false); setError(failure.includes(WHITEBOARD_CHANGES_CONFLICT) ? proposalText.conflict : failure); } }
  }

  // The app asked about unsaved work here before it handed the sketch over.
  useEffect(() => {
    if (!sketch || sketch.projectId !== projectId || shownSketch.current === sketch || loading || busy) return;
    if (selectArea) { setSelectArea(false); clearAreaSelection(); return; }
    if (boardId) { showLevel(null); return; }
    shownSketch.current = sketch;
    setNewNodeDraft(null); setNewEdgeDraft(null); setCardDraft(null); setImpactCardDraft(null); setFreeLineDraft(null); setLineMode(false); discardMoveDraft();
    setSelected(null); setSelectedSectionId(null); setSelectedEdge(null); setSelectedFreeLineId(null);
    setCanvasMode('board'); setProposalNotice(null); places.close();
    const changes = sketchChanges(sketch, { ...board, sections: [...board.sections ?? [], ...freeLines.map(line => ({ x: Math.min(line.x1, line.x2),
      y: Math.min(line.y1, line.y2), width: Math.abs(line.x2 - line.x1), height: Math.abs(line.y2 - line.y1) }))] }, openCards);
    if (changes.length) { areaReview.offer(changes); return; }
    // Every card of the sketch has its box and every line is drawn.
    const there = board.nodes.find(({ reference }) => reference?.kind === 'card' && reference.cardId === sketch.sketch.boxes[0]!.cardId)!;
    setSelected(there.id); setProposalNotice('present'); onSketchClosed?.();
  }, [sketch, projectId, loading, busy, selectArea, boardId]);

  function toggleAreaNode(id: string, checked: boolean) {
    const next = checked ? [...areaIds, id] : areaIds.filter((item) => item !== id);
    areaSelectionKey.current = [...next].sort().join('|'); areaRequest.current++;
    setAreaIds(next); setAreaReply(null); setAreaHistory([]); setAreaFocusId(null); setAreaError('');
    setFlowNodes((nodes) => nodes.map((node) => ({ ...node, selected: next.includes(node.id) })));
  }

  function focusDiscussionSource(id: string) {
    if (!board.nodes.some((node) => node.id === id)) return;
    setAreaFocusId(id);
    void flowApi.current?.fitView({ nodes: [{ id }], ...whiteboardFocus, duration: motionTime(280) });
  }

  function focusFoundNode(id: string) {
    const found = whole.nodes.find((node) => node.id === id);
    if (!found) return;
    if (nodeIndexRef.current) nodeIndexRef.current.open = false;
    nodeIndexRef.current?.querySelector<HTMLElement>('summary')?.focus();
    goToBox(found);
  }

  function goToBox({ id, boardId: level }: WhiteboardNode) {
    if ((level ?? null) !== boardId) { goToLevel(level ?? null, id); return; }
    setNodeFocusId(id);
    void flowApi.current?.fitView({ nodes: [{ id }], ...whiteboardFocus, duration: motionTime(180) });
  }

  function stageDiscussionNote(reply: WhiteboardDiscussionReply) {
    if (newNodeDraft || newEdgeDraft || !reply.suggestedTitle.trim() || !areaIds.length) return;
    const position = discussionNotePosition(board.nodes, areaIds);
    if (!position) return;
    selectionChat.finish();
    setNewNodeDraft({ ...emptyDraft(), projectId, clientId: crypto.randomUUID(), requiresReview: true, shape: 'note', title: reply.suggestedTitle, description: reply.suggestedDescription,
      ...position, widthText: '', heightText: '' });
    setSelectArea(false);
    setAreaFocusId(null);
  }

  function stageDiscussionRevision(reply: WhiteboardDiscussionReply, parts: WhiteboardRevisionParts) {
    const revision = stageWhiteboardRevision(reply, board.nodes, areaIds, parts);
    if (!revision) return;
    selectionChat.finish();
    setPendingRevision(revision);
    setSelectArea(false);
    setSelected(revision.id);
    setSelectedEdge(null);
  }

  function saveNode() {
    if (!selectedNode || (draft.contentKind === 'checklist' && draft.checklistItems.some((item) => !item.text.trim()))) return;
    void run(async () => { await window.studio.updateWhiteboardNode({ projectId, id: selectedNode.id, title: selectedCardId ? undefined : draft.title, description: draft.description, shape: draft.shape, contentKind: draft.contentKind, checklistItems: draft.contentKind === 'checklist' && !selectedNode.checklistError ? draft.checklistItems : undefined, reference: referenceOf(draft), materialUrl: draft.materialUrl.trim() || null, sectionId: draft.sectionId, expectedUpdatedAt: selectedNode.updatedAt }); setRevisionNotice(false); });
  }

  function queueNodeSave(node: WhiteboardNode, value: EditDraft) {
    const pendingProjectId = projectId;
    autoSaveCount.current++;
    setAutoSaving(true);
    autoSaveTail.current = autoSaveTail.current.catch(() => undefined).then(async () => {
      const current = boardRef.current.nodes.find((item) => item.id === node.id) ?? node;
      const saved = await window.studio.updateWhiteboardNode({ projectId: pendingProjectId, id: node.id,
        title: current.reference?.kind === 'card' ? undefined : value.title, description: value.description, shape: value.shape,
        contentKind: value.contentKind, checklistItems: value.contentKind === 'checklist' && !current.checklistError ? value.checklistItems : undefined,
        reference: referenceOf(value), materialUrl: value.materialUrl.trim() || null, sectionId: value.sectionId,
        expectedUpdatedAt: current.updatedAt });
      if (latestProjectId.current !== pendingProjectId) return;
      const regrouped = current.sectionId !== saved.sectionId && boardRef.current.sections?.some(section =>
        section.layout === 'column' && (current.sectionId === section.id || saved.sectionId === section.id));
      const next = regrouped ? await window.studio.whiteboard(pendingProjectId) : null;
      if (latestProjectId.current !== pendingProjectId) return;
      boardRef.current = next ?? { ...boardRef.current, nodes: boardRef.current.nodes.map((item) => item.id === saved.id ? saved : item),
        ...justSaved(boardRef.current) };
      // A new card link gives this box the card's canonical title. Rebase only the
      // draft we just saved; leave newer typing or another selection untouched.
      if (selectedRef.current === node.id) setDraft((current) => JSON.stringify(current) === JSON.stringify(value) ? draftOf(saved) : current);
      setBoard(boardRef.current);
    }).catch((reason: unknown) => {
      if (latestProjectId.current !== pendingProjectId) return;
      // A newer edit on this node must survive a failed earlier save.
      if (selectedRef.current !== node.id) {
        handoffDraft.current = { id: node.id, value };
        setSelected(node.id);
        setDraft(value);
      }
      setError(t('Automatisches Speichern fehlgeschlagen: {0}', t.message(reason)));
    }).finally(() => {
      autoSaveCount.current--;
      if (latestProjectId.current === pendingProjectId && autoSaveCount.current === 0 && !creatingNodeRef.current) setAutoSaving(false);
    });
  }

  useEffect(() => {
    if (!selectedNode || !contentDirty || revisionNotice || busy || geometryPending || !draft.title.trim()
      || draft.checklistItems.some((item) => !item.text.trim()) || !validMaterialUrl(draft.materialUrl)
      || (draft.referenceKind === 'card' && !draft.cardId)
      || ((draft.referenceKind === 'folder' || draft.referenceKind === 'file') && !draft.folderPath.trim())) return;
    const timer = window.setTimeout(() => queueNodeSave(selectedNode, draft), 650);
    return () => window.clearTimeout(timer);
  }, [selectedNode?.id, selectedNode?.updatedAt, draft, contentDirty, revisionNotice, busy, geometryPending, projectId]);

  function focusDetail(field: string) {
    const target = inspectorRef.current?.querySelector<HTMLElement>(`[data-wb-field="${field}"]`);
    target?.closest('details')?.setAttribute('open', '');
    target?.scrollIntoView?.({ block: 'nearest' });
    target?.focus();
  }

  function mayLeaveNode(nextNodeId: string | null = null): boolean {
    if (newEdgeDraft || edgeAppearanceDirty || sectionDirty || cardDraft || impactCardDraft) {
      if (busy || !window.confirm(t('Ungespeicherte Whiteboard-Änderungen verwerfen?'))) return false;
      if (newEdgeDraft) cancelConnection();
      setCardDraft(null); setImpactCardDraft(null);
    }
    if (!selectedNode || selectedNode.id === nextNodeId || (!contentDirty && !geometryPending)) return true;
    if (autoSaving) return false;
    if (contentDirty && !revisionNotice && !geometryPending && draft.title.trim() && validMaterialUrl(draft.materialUrl)
      && !draft.checklistItems.some((item) => !item.text.trim())) { queueNodeSave(selectedNode, draft); return false; }
    if (geometryPending && !busy && !contentDirty) { saveGeometry(); return false; }
    if (window.confirm(t(selectedNode.contentKind === 'checklist' ? 'Ungespeicherte Änderungen an der Aufgabenliste verwerfen?' : 'Ungespeicherte Änderungen an der Box verwerfen?'))) return true;
    setFlowNodes((nodes) => nodes.map((node) => ({ ...node, selected: node.id === selectedNode.id })));
    return false;
  }

  function backToLibrary() {
    if (!leaveNewDraft()) return;
    if (!mayLeaveNode()) return;
    setNewNodeDraft(null); setSelected(null); setSelectedSectionId(null); setSelectedEdge(null); setSelectedFreeLineId(null);
    setCardDraft(null); discardMoveDraft();
  }

  function addContextTask() {
    if ((newNodeDraft?.checklistItems.length ?? draft.checklistItems.length) >= 50) return;
    const id = crypto.randomUUID();
    if (newNodeDraft?.contentKind === 'checklist') setNewNodeDraft((current) => current ? { ...current, checklistItems: [...current.checklistItems, { id, text: '', done: false }] } : current);
    else if (selectedNode?.contentKind === 'checklist' && !selectedNode.checklistError) setDraft((current) => ({ ...current, checklistItems: [...current.checklistItems, { id, text: '', done: false }] }));
    setTimeout(() => document.querySelector<HTMLInputElement>(`[data-wb-checklist-id="${id}"]`)?.focus(), 0);
  }

  function focusChecklistTitle() {
    const input = document.querySelector<HTMLInputElement>('.wb-node-checklist.selected .wb-checklist-title, .wb-unsaved-node.wb-node-checklist .wb-checklist-title');
    if (input) input.focus(); else focusDetail('title');
  }

  function acceptNodeDraft() {
    if (!selectedNode || selectedNode.planState !== 'draft' || contentDirty || geometryPending) return;
    void run(() => window.studio.acceptWhiteboardNodeDraft({ projectId, nodeId: selectedNode.id, expectedUpdatedAt: selectedNode.updatedAt }));
  }

  const currentPromotionPreview = promotionPreview?.requestedColumnId === promoteColumnId && promotionPreview.queueState === promotionQueueState &&
    promotionPreview.value.projectId === projectId && promotionPreview.value.nodeId === selectedNode?.id &&
    promotionPreview.value.nodeUpdatedAt === selectedNode.updatedAt && !contentDirty && !geometryPending
    ? promotionPreview.value : null;

  async function previewPromotion() {
    if (!selectedNode || !canPromoteSelectedNode || !promoteColumnId || promotionBusy || busy || contentDirty || geometryPending) return;
    const request = ++promotionRequest.current;
    const nodeId = selectedNode.id;
    const nodeUpdatedAt = selectedNode.updatedAt;
    const requestedColumnId = promoteColumnId;
    const queueState = promotionQueueState;
    setPromotionBusy(true); setPromotionError(''); setPromotionPreview(null);
    try {
      const value = await window.studio.previewWhiteboardTaskPromotion({ projectId, nodeId, columnId: requestedColumnId });
      if (promotionRequest.current !== request || latestProjectId.current !== projectId) return;
      if (value.projectId !== projectId || value.nodeId !== nodeId || value.nodeUpdatedAt !== nodeUpdatedAt)
        throw new Error(t('Das Planelement hat sich geändert. Bitte neu laden und die Vorschau erneut prüfen.'));
      setPromotionPreview({ value, requestedColumnId, queueState });
    } catch (reason) { if (promotionRequest.current === request && latestProjectId.current === projectId) setPromotionError(message(reason)); }
    finally { if (promotionRequest.current === request && latestProjectId.current === projectId) setPromotionBusy(false); }
  }

  async function promoteNode() {
    if (!selectedNode || !canPromoteSelectedNode || !promoteColumnId || !currentPromotionPreview || promotionBusy || busy || contentDirty || geometryPending) return;
    setBusy(true); setError('');
    try {
      const card = await mutate(() => window.studio.promoteWhiteboardNodeToCard({ projectId, nodeId: selectedNode.id, columnId: promoteColumnId, expectedUpdatedAt: selectedNode.updatedAt, previewToken: currentPromotionPreview.previewToken }));
      if (!card || latestProjectId.current !== projectId) return;
      setPromoteOpen(false);
      await reload();
      openCompletedCard(card.id, 'promotion');
    } catch (reason) { if (latestProjectId.current === projectId) { setPromotionPreview(null); setPromotionError(t('{0} Bitte Vorschau erneut prüfen.', t.message(reason))); } }
    finally { if (latestProjectId.current === projectId) setBusy(false); }
  }

  async function openMaterial() {
    if (!selectedNode?.materialUrl) return;
    setError('');
    try { await window.studio.openWhiteboardMaterialUrl({ projectId, nodeId: selectedNode.id }); }
    catch (reason) { setError(message(reason)); }
  }

  function saveGeometry() {
    if (!selectedNode || !geometryPending || widthValue === undefined || heightValue === undefined) return;
    const pending = moveDraft?.id === selectedNode.id ? moveDraft : null;
    void run(async () => {
      await window.studio.updateWhiteboardNode({ projectId, id: selectedNode.id, x: pending?.x, y: pending?.y,
        sectionId: pending?.sectionId,
        width: sizeDirty ? widthValue : undefined, height: sizeDirty ? heightValue : undefined,
        expectedUpdatedAt: pending?.expectedUpdatedAt ?? selectedNode.updatedAt });
      setMoveDraft(null);
    });
  }

  useEffect(() => {
    if (!selectedNode || !geometryPending || busy || contentDirty || widthValue === undefined || heightValue === undefined) return;
    const timer = window.setTimeout(saveGeometry, 650);
    return () => window.clearTimeout(timer);
  }, [selectedNode?.id, selectedNode?.updatedAt, geometryPending, moveDraft, sizeFields, busy, contentDirty, projectId]);

  function deleteNode() {
    if (!selectedNode) return;
    const inside = contents.get(selectedNode.id);
    if (!window.confirm(inside ? levelText.removal(selectedNode.title, inside) : t('Box „{0}“ und ihre Verbindungen entfernen?', selectedNode.title))) return;
    void run(async () => { await window.studio.deleteWhiteboardNode({ projectId, id: selectedNode.id, ...(inside && { contents: inside.total }) }); setSelected(null); });
  }

  function suggestCard() {
    if (!edge) return;
    const source = board.nodes.find((item) => item.id === edge.sourceId);
    const target = board.nodes.find((item) => item.id === edge.targetId);
    if (!source || !target) { setError(t('Die Boxen dieser Verbindung sind nicht mehr vorhanden. Whiteboard neu laden.')); return; }
    const manualColumns = snapshot.columns.filter((item) => !item.autoStart);
    const todo = manualColumns.find((item) => item.name.trim().toLocaleLowerCase('de-DE') === 'to do');
    setCardDraft({ title: `${visibleNodeTitle(source, cardTitles)} → ${visibleNodeTitle(target, cardTitles)}`.slice(0, 200), description: '', columnId: (todo ?? manualColumns[0])?.id ?? '' });
  }

  async function createCard(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!edge || !cardDraft || busy) return;
    setBusy(true); setError('');
    try {
      const created = await mutate(() => window.studio.createCardFromWhiteboardEdge({ projectId, edgeId: edge.id, ...cardDraft }));
      if (!created || latestProjectId.current !== projectId) return;
      await reload();
      setCardDraft(null);
      openCompletedCard(created.id, 'edge');
    } catch (reason) { if (latestProjectId.current === projectId) setError(message(reason)); }
    finally { if (latestProjectId.current === projectId) setBusy(false); }
  }

  async function acceptMap(nodeIds: string[]) {
    if (!mapProposal || mapBusy) return;
    setMapBusy(true); setMapError('');
    try {
      const result = await window.studio.acceptRepoMap({ projectId, fingerprint: mapProposal.fingerprint, nodeIds });
      if (latestProjectId.current !== projectId) return;
      await reload();
      setMapResult(result); setMapProposal(null); setAutomaticProposal(null); setAutomaticProposalProjectId(null); setSelectedProposal(null); setCanvasMode('board');
    } catch (reason) { if (latestProjectId.current === projectId) setMapError(message(reason)); }
    finally { if (latestProjectId.current === projectId) setMapBusy(false); }
  }

  function reviewSelectedBox(id: string) {
    if (busy || areaBusy || !selectArea || !board.nodes.some(item => item.id === id)) return;
    clearAreaSelection();
    setSelectArea(false);
    setSelected(id); setSelectedSectionId(null); setSelectedEdge(null); setSelectedFreeLineId(null);
    void flowApi.current?.fitView({ nodes: [{ id }], ...whiteboardFocus });
  }

  function showProposed(boxes: string[]) {
    void flowApi.current?.fitView({ nodes: boxes.map(id => ({ id })), ...whiteboardFocus, duration: motionTime(280) });
  }

  function discussionPanel(pending: WhiteboardDiscussionDraft | null) {
    const selectedIds = new Set(areaIds);
    const selectedConnections = board.edges.filter((item) => selectedIds.has(item.sourceId) && selectedIds.has(item.targetId));
    const revision = !pending && areaReply ? stageWhiteboardRevision(areaReply, board.nodes, areaIds) : null;
    const revisionSource = revision ? board.nodes.find((item) => item.id === revision.id) : null;
    const titleChanged = Boolean(revision && revisionSource && revision.title !== revisionSource.title);
    const descriptionChanged = Boolean(revision && revisionSource && revision.description !== revisionSource.description);
    const proposalPanel = <WhiteboardProposal review={review} busy={busy} blocked={areaBusy || proposalSourceBlocked}
        onReveal={chatCovers ? selectionChat.finish : undefined}
        onApply={() => { if (areaReply) void stageWithCurrentSources(areaReply, () => void applyProposal()); else void applyProposal(); }}
        onShow={showProposed} />;
    const appliedNotice = proposalNotice && <p className="wb-discussion-stale" role="status">{proposalText[proposalNotice]}</p>;
    const conversation = <>
      {areaHistory.length ? <div className="wb-conversation" aria-label={t('Gesprächsverlauf')}>{(areaReply ? areaHistory.slice(0, selectionChat.active ? -1 : -2) : areaHistory).map((turn, index) =>
        <div key={`${index}-${turn.role}`}><ChatStamp role={turn.role === 'user' ? 'user' : 'agent'}
          name={turn.role === 'user' ? t('Du') : turn.agent || t('Projektagent')} at={turn.sentAt} before={areaHistory[index - 1]?.sentAt} />
          <p className={turn.role === 'user' ? 'is-user' : 'is-agent'}>{turn.text}</p></div>)}</div> : null}
      {areaError ? <p className="wb-impact-error" role="alert">{t.message(areaError)}</p> : null}
      {areaReply ? <div className="wb-discussion-answer" role="status">
        <ChatStamp role="agent" name={areaHistory.at(-1)?.agent || t('Projektagent')} at={areaHistory.at(-1)?.sentAt} before={areaHistory.at(-2)?.sentAt} />
        <p>{areaReply.answer}</p><div className="wb-cited-sources"><small>{t('Whiteboard-Belege')}</small>{areaReply.citedNodeIds.length ? areaReply.citedNodeIds.map((id) => {
        const state = citedSourceState(id);
        return <button key={id} type="button" className={areaFocusId === id ? 'is-focused' : ''} aria-pressed={areaFocusId === id} onClick={() => focusDiscussionSource(id)} disabled={state === 'removed'} title={t('Box auf der Arbeitsfläche hervorheben')}>{areaReply.sources.find((item) => item.id === id)?.title ?? id}{state !== 'current' ? <small> · {state === 'removed' ? t('Quelle entfernt') : t('Quelle geändert')}</small> : null}</button>;
      }) : <small>{t('Keine Box zitiert')}</small>}</div>
        {staleAreaSources ? <p className="wb-discussion-stale">{t('Eine ausgewählte Quelle oder Verbindung hat sich seit der Antwort geändert. Stelle die Frage erneut, bevor du den Vorschlag vorbereitest.')}</p> : ideaSourceCheckPending || ideaSourceCheckBusy ? <p className="wb-discussion-stale">{t('Ideenquellen werden vor dem Vorschlag geprüft…')}</p> : ideaSourceCheck?.reply === areaReply && ideaSourceCheck.failed ? <p className="wb-discussion-stale">{t('Ideenquellen konnten nicht geprüft werden. Stelle die Frage erneut.')}</p> : null}
        {areaReply.citedProjectSourceIds.length ? <small>{t('{0} Projektindex-Beleg(e)', areaReply.citedProjectSourceIds.length)}</small> : null}
        {areaReply.citedProjectSourceIds.length ? <details><summary>{t('Projektindex-Belege ansehen')}</summary><ol>{areaReply.projectSources.filter((source) => areaReply.citedProjectSourceIds.includes(source.id)).map((source) => <li key={source.id}><strong>{source.title}</strong><small>{source.kind} · {source.updatedAt}</small><span>{source.snippet}</span></li>)}</ol></details> : null}
        {pending?.kind === 'node' && areaReply.suggestedTitle ? <button className="text-button" type="button" disabled={proposalSourceBlocked} onClick={() => void stageWithCurrentSources(areaReply, () => setNewNodeDraft((current) => current ? { ...current, title: areaReply.suggestedTitle, description: areaReply.suggestedDescription } : null))}>{t('Vorschlag in Entwurf übernehmen')}</button> : null}
        {revision ? <fieldset className="wb-revision-parts"><legend>{t('Änderung an Box auswählen')}</legend>
          {titleChanged ? <label><input type="checkbox" checked={revisionParts.title} onChange={(event) => setRevisionParts((current) => ({ ...current, title: event.target.checked }))} /><span>{tx('Titel')}</span><small>{t('Aktuell: {0}', revisionSource?.title ?? '')}<br />{t('Vorschlag: {0}', revision.title)}</small></label> : null}
          {descriptionChanged ? <label><input type="checkbox" checked={revisionParts.description} onChange={(event) => setRevisionParts((current) => ({ ...current, description: event.target.checked }))} /><span>{tx('Beschreibung')}</span><small>{t('Aktuell: {0}', revisionSource?.description ?? '')}<br />{t('Vorschlag: {0}', revision.description)}</small></label> : null}
          <button className="secondary-button" type="button" disabled={proposalSourceBlocked || !stageWhiteboardRevision(areaReply, board.nodes, areaIds, revisionParts)} onClick={() => void stageWithCurrentSources(areaReply, () => stageDiscussionRevision(areaReply, revisionParts))}>{t('Ausgewählte Änderung vorbereiten')}</button>
          <small>{t('Die Auswahl ändert zunächst nur den lokalen Entwurf. Speichere die Box danach ausdrücklich.')}</small>
        </fieldset> : null}
        {!pending && areaReply.suggestedTitle ? <button className="secondary-button" type="button" disabled={proposalSourceBlocked} onClick={() => void stageWithCurrentSources(areaReply, () => stageDiscussionNote(areaReply))}>{t('Vorschlag als Notiz entwerfen')}</button> : null}
        {areaReply.proposalRefused && <p className="wb-discussion-stale">{proposalText.refused}</p>}
      </div> : null}
      {!pending && proposalPanel}
      {!pending && appliedNotice}
      <label className="wb-chat-question">{areaHistory.length ? t('Nachfrage an den Projektagenten') : t('Frage an den Projektagenten')}
        <textarea disabled={areaBusy} rows={selectionChat.active ? 2 : 3} maxLength={2000} value={areaQuestion}
          placeholder={areaHistory.length ? t('Wie soll es weitergehen?') : t('Wie hängen diese Boxen zusammen?')}
          onChange={event => {
            setAreaQuestion(event.target.value);
            setAreaError('');
            if (!selectionChat.active) { setAreaReply(null); setAreaFocusId(null); }
          }}
          onKeyDown={event => {
            if (!selectionChat.active || event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (!areaBusy && areaQuestion.trim()) void explainArea(pending);
          }} /></label>
      <WhiteboardRecipient state={recipient} agents={snapshot.agents ?? []} disabled={areaBusy} onOpenAgents={onOpenAgents} />
      <button className="secondary-button wb-chat-submit" type="button" disabled={areaBusy || !recipient.key || !areaIds.length || !areaQuestion.trim()}
        onClick={() => void explainArea(pending)}>{areaBusy ? t('Antwortet…') : areaHistory.length ? t('Nachfrage stellen') : pending ? t('Entwurf besprechen') : t('Diesen Bereich erklären')}</button>
      <details className="wb-source-scope"><summary>{tx('Was erhält der Agent?')}</summary>
        <small>{t('Ausgewählte Boxen, bis zu 24 Verbindungen und bis zu vier Treffer aus dem Projektindex. Bei höchstens zwölf Boxen zusätzlich kurze Auszüge aus verknüpften Ideen. Vorschläge bleiben Entwürfe.')}</small>
      </details>
    </>;
    return <section className="wb-discussion" aria-label={t('Ausgewählten Bereich besprechen')}>
      {!pending && areaIds.length > 0 && selectionChat.hosted && <WhiteboardChatPanel chat={selectionChat}
        titles={areaIds.map(id => nodeTitleById(id))} onOpen={() => {
          if (!areaHistory.length && areaQuestion === t('Wie hängen diese Boxen zusammen, und was ist noch offen?')) setAreaQuestion('');
        }}><div className="wb-discussion">{conversation}</div></WhiteboardChatPanel>}
      {!pending && selectionChat.hosted && !selectionChat.active && <>
        {review.open && staleAreaSources && <p className="wb-discussion-stale">{proposalText.conflict}</p>}{proposalPanel}{appliedNotice}</>}
      <h4>{t('Ausgewählte Quellen')} · {areaIds.length}</h4>
      {areaIds.length ? <ol className="wb-selected-evidence">{areaIds.map(id => {
        const node = board.nodes.find(item => item.id === id);
        const title = node ? visibleNodeTitle(node, cardTitles) : t('Nicht mehr vorhanden');
        const label = node?.reference?.kind === 'card' ? tx('Verknüpfte Aufgabe') : node?.planState === 'draft' ? tx('Entwurf') : tx('Plan');
        return <li key={id}>{selectArea && !pending && node ?
          <button type="button" disabled={areaBusy || busy} onClick={() => reviewSelectedBox(id)} title={tx('Box prüfen')}>
            <strong>{title}</strong><small>{label}</small><ArrowRight size={14} />
          </button> : <><strong>{title}</strong><small>{label}</small></>}</li>;
      })}</ol>
        : <p>{t('„Bereich wählen“ einschalten und auf der Arbeitsfläche ein Rechteck um gespeicherte Boxen ziehen.')}</p>}
      {selectedConnections.length ? <details className="wb-discussion-connections"><summary>{t('Verbindungen im Bereich')} · {Math.min(selectedConnections.length, 24)}{selectedConnections.length > 24 ? ` ${t('von {0}', selectedConnections.length)}` : ''}</summary>
        <ol>{selectedConnections.slice(0, 24).map((item) => <li key={item.id}><strong>{nodeTitleById(item.sourceId)} → {nodeTitleById(item.targetId)}</strong><small>{item.label ? `${item.label} · ` : ''}{item.planState === 'draft' ? tx('Entwurf') : item.runDependency ? `${tx('Plan')} · ${t('bestätigte Startbedingung')}` : `${tx('Plan')} · ${t('nur erklärend')}`}</small></li>)}</ol>
        {selectedConnections.length > 24 ? <small>{t('Nur die ersten 24 Verbindungen werden an den Agenten gegeben.')}</small> : null}</details> : null}
      {areaIds.length > 12 ? <small>{tx('Große Auswahl. Der Agent erhält eine kompakte Übersicht aller ausgewählten Boxen.')}</small> : null}
      {selectArea && !pending ? <details className="wb-area-list"><summary>{t('Boxen per Tastatur wählen')}</summary><label>{t('Box suchen')}<input value={areaFilter} onChange={(event) => setAreaFilter(event.target.value)} placeholder={t('Titel filtern')} /></label><div role="group" aria-label={t('Gespeicherte Boxen')}>{board.nodes.filter((node) => visibleNodeTitle(node, cardTitles).toLocaleLowerCase().includes(areaFilter.trim().toLocaleLowerCase())).slice(0, 40).map((node) => <label key={node.id}><input type="checkbox" checked={areaIds.includes(node.id)} onChange={(event) => toggleAreaNode(node.id, event.target.checked)} />{visibleNodeTitle(node, cardTitles)}</label>)}</div><small>{t('Bis zu 40 Treffer sichtbar; die Suche filtert alle gespeicherten Boxen.')}</small></details> : null}
      {pending || !selectionChat.hosted ? conversation : null}
    </section>;
  }

  function selectAllBoxes() {
    if (!board.nodes.length || areaBusy || (!selectArea && !readyForCanvasAction) || connector.picking) return;
    if (!selectArea) {
      if (!mayLeaveNode()) return;
      discardMoveDraft();
      setSelected(null); setSelectedSectionId(null); setSelectedEdge(null); setSelectedFreeLineId(null);
      setSelectArea(true);
    }
    const ids = board.nodes.map(item => item.id);
    const key = [...ids].sort().join('|');
    if (selectArea && key === areaSelectionKey.current) return;
    areaSelectionKey.current = key;
    areaRequest.current++;
    setAreaIds(ids); setAreaReply(null); setAreaHistory([]); setAreaError(''); setAreaFocusId(null);
    setFlowNodes(nodes => nodes.map(node => ({ ...node, selected: ids.includes(node.id) })));
    setToolPaletteOpen(false);
  }
  const batchDisabled = busy || areaBusy || loading || autoSaving || unsavedWhiteboardWork || !areaIds.length;
  async function refreshBatch() {
    // Keep the conversation visible. Changed sources are marked by the normal citation checks.
    const next = await mutate(() => window.studio.whiteboard(projectId));
    if (!next) throw new Error(tx('Bitte das Whiteboard neu öffnen.'));
    if (latestProjectId.current === projectId) setBoard(next);
  }
  const hints = useWhiteboardHints();
  const { hint, aria } = useKeyHints();
  const shortcutsEnabled = readyForCanvasAction && !connector.picking && !toolPaletteOpen;
  // Applied edits can be taken back while their selection is still open.
  const stepsEnabled = shortcutsEnabled || (selectArea && !busy && !loading && !autoSaving && !areaBusy && !batchOpen && !review.open);
  function toggleConnector() {
    setToolPaletteOpen(false);
    if (connector.picking) connector.stop();
    else connector.begin(selectedNode?.id);
  }
  const shortcuts = {
    selectAll: (shortcutsEnabled || selectArea) && board.nodes.length && !areaBusy ? selectAllBoxes : undefined,
    fit: () => { void flowApi.current?.fitView(whiteboardFit); },
    note: shortcutsEnabled ? () => addNode('note') : undefined,
    text: shortcutsEnabled ? () => addNode('text') : undefined,
    list: shortcutsEnabled ? () => addChecklistNode() : undefined,
    column: shortcutsEnabled && !snapshot.team ? () => void addSection(undefined, true) : undefined,
    line: shortcutsEnabled ? toggleLineMode : undefined,
    connect: connector.available && !toolPaletteOpen ? toggleConnector : undefined,
    escape: selectArea && !areaBusy ? toggleAreaMode : lineMode ? toggleLineMode : undefined,
    undo: stepsEnabled && board.history?.undo ? () => void step('undo') : undefined,
    redo: stepsEnabled && board.history?.redo ? () => void step('redo') : undefined,
    full: full.toggle,
  };
  const keys = useWhiteboardKeys(shortcuts, !showRepository && !loading && !batchOpen);
  const selectAll = <><WhiteboardSelectAll total={board.nodes.length} selected={selectArea ? areaIds.length : 0}
    onSelect={shortcuts.selectAll} onClear={clearAreaSelection} />
    {selectArea && <button type="button" onClick={toggleAreaMode} title={tx('Auswahl beenden') + ' (Esc)'}
      aria-label={tx('Auswahl beenden')} disabled={areaBusy} data-key={t('Esc')}><ArrowLeft /><span className="sketch-name">{tx('Auswahl beenden')}</span></button>}</>;
  // A new note is written in place. Only a list draft has more to offer beside it.
  const selectionVisible = !review.open && !showRepository && !loading && !connector.picking && !batchOpen && (selectArea ? areaIds.length > 0
    : Boolean(newNodeDraft ? newNodeDraft.contentKind === 'checklist' : selectedNode || selectedSection || edge || selectedFreeLine));
  const selectionKind = selectedNode?.subBoard && !newNodeDraft ? levelText.board : newNodeDraft?.contentKind === 'checklist' || selectedNode?.contentKind === 'checklist' ? tx('Aufgabenliste') : selectedNode?.contentKind === 'image' ? tx('Bild') : newNodeDraft ? tx('Entwurf') : selectedColumn ? tx('Spalte') : selectedSection ? tx('Bereich') : edge ? tx('Verbindung') : selectedFreeLine ? tx('Linie') : selectedNode?.materialUrl ? tx('Weblink') : selectedNode?.shape === 'note' ? tx('Notiz') : tx('Element');
  const markedIds = selectArea ? areaIds : newNodeDraft ? ['whiteboard-unsaved-draft'] : selectedNode ? [selectedNode.id]
    : selectedSection ? ['whiteboard-section:' + selectedSection.id] : edge ? [edge.sourceId, edge.targetId] : [];
  const moveAction = !snapshot.team && <button type="button" data-wb-move="open" aria-pressed={Boolean(levelMove.open)} disabled={!canMove}
    onClick={() => levelMove.open ? levelMove.close() : beginMove()}><FolderInput size={18} aria-hidden="true" /><span>{levelText.move}</span></button>;
  const selectionActions = selectionVisible && <WhiteboardSelectionBar ids={markedIds} count={selectArea ? areaIds.length : 0}
    label={selectArea ? tx('Auswahl') : selectionKind}
    box={selectedFreeLine ? { x: Math.min(selectedFreeLine.x1, selectedFreeLine.x2), y: Math.min(selectedFreeLine.y1, selectedFreeLine.y2),
      width: Math.abs(selectedFreeLine.x2 - selectedFreeLine.x1), height: Math.abs(selectedFreeLine.y2 - selectedFreeLine.y1) } : undefined}
    onClear={selectArea ? clearAreaSelection : backToLibrary}>
    {selectArea ? !snapshot.team && <><button type="button" disabled={batchDisabled} onClick={() => setBatchOpen(true)}>
      <LayoutList size={18} aria-hidden="true" /><span>{tx('Sammelvorschau')}</span></button>{moveAction}</> : <>
            {(newNodeDraft?.contentKind === 'checklist' || selectedNode?.contentKind === 'checklist') ? <>
              <button type="button" onClick={focusChecklistTitle}><StickyNote size={18} aria-hidden="true" /><span>{tx('Titel')}</span></button>
              <button type="button" disabled={busy || Boolean(selectedNode?.checklistError) || (newNodeDraft?.checklistItems.length ?? draft.checklistItems.length) >= 50} onClick={addContextTask}><Plus size={18} aria-hidden="true" /><span>{tx('Aufgabe')}</span></button>
            </> : selectedCardId ? <button type="button" onClick={() => focusDetail('plan-description')}><StickyNote size={18} aria-hidden="true" /><span>{tx('Plantext')}</span></button> : newNodeDraft || selectedNode ? <button type="button" onClick={() => focusDetail('title')}><StickyNote size={18} aria-hidden="true" /><span>{tx('Text')}</span></button> : selectedSection ? <button type="button" onClick={() => {
              if (selectedColumn) canvasRef.current?.querySelector<HTMLButtonElement>('.wb-column-node.selected .wb-rename-column')?.click();
              else focusDetail('title');
            }}><StickyNote size={18} aria-hidden="true" /><span>{tx('Titel')}</span></button> : edge || selectedFreeLine ? <button type="button" onClick={() => focusDetail('title')}><StickyNote size={18} aria-hidden="true" /><span>{tx('Text')}</span></button> : null}
            {selectedColumn && <button type="button" disabled={busy} onClick={() => void addSection(undefined, true)}>
              <Columns2 size={18} aria-hidden="true" /><span>{tx('Spalte')}</span></button>}
            {(newNodeDraft || selectedNode || (selectedSection && !selectedColumn)) ? <button type="button" onClick={() => focusDetail('size')}><Ruler size={18} aria-hidden="true" /><span>{tx('Größe')}</span></button> : null}
            {selectedFreeLine ? <button type="button" onClick={() => focusDetail('coordinates')}><Ruler size={18} aria-hidden="true" /><span>{tx('Punkte')}</span></button> : null}
            {selectedNode?.contentKind === 'image' ? <button type="button" disabled={busy || contentDirty || geometryPending} onClick={() => void replaceImage()}><ImageIcon size={18} aria-hidden="true" /><span>{tx('Ersetzen')}</span></button> : null}
            {selectedSection ? <><button type="button" disabled={busy} draggable={!busy} onDragStart={(event) => { event.dataTransfer.setData(shapeDragType, 'note'); event.dataTransfer.effectAllowed = 'copy'; }} onClick={() => addNode('note')}><StickyNote size={18} aria-hidden="true" /><span>{tx('Notiz')}</span></button><button type="button" disabled={busy} draggable={!busy} onDragStart={(event) => { event.dataTransfer.setData(shapeDragType, 'checklist'); event.dataTransfer.effectAllowed = 'copy'; }} onClick={() => addChecklistNode()}><CheckSquare2 size={18} aria-hidden="true" /><span>{tx('Liste')}</span></button><button type="button" disabled={busy} draggable={!busy} onDragStart={(event) => { event.dataTransfer.setData(shapeDragType, 'image'); event.dataTransfer.effectAllowed = 'copy'; }} onClick={() => void chooseImage()}><ImageIcon size={18} aria-hidden="true" /><span>{tx('Bild')}</span></button></> : null}
            {selectedNode && board.nodes.length > 1 && <button type="button" disabled={!connector.available} aria-pressed={connector.picking}
              onClick={toggleConnector} aria-keyshortcuts={aria('wb:connect')} title={tx('Verbinden') + hint('wb:connect') + ' · ' + hints.connect}><Link2 size={18} /><span>{tx('Verbinden')}</span></button>}
            {selectedNode?.subBoard && <button type="button" onClick={() => goToLevel(selectedNode.id)}><Layers2 size={18} aria-hidden="true" /><span>{levelText.open}</span></button>}
            {selectedNode?.materialUrl ? <button type="button" onClick={() => void openMaterial()}><ExternalLink size={18} aria-hidden="true" /><span>{tx('Öffnen')}</span></button> : null}
            {selectedNode?.planState === 'draft' ? <button type="button" disabled={busy || contentDirty || geometryPending} onClick={acceptNodeDraft}><CheckSquare2 size={18} aria-hidden="true" /><span>{tx('Plan')}</span></button> : null}
            {selectedNode?.reference?.kind === 'card' ? <button type="button" onClick={() => { if (selectedNode.reference?.kind === 'card') onOpenCard(selectedNode.reference.cardId); }}><ArrowRight size={18} aria-hidden="true" /><span>{tx('Karte')}</span></button> : canPromoteSelectedNode ? <button type="button" onClick={() => { setPromoteOpen(true); setTimeout(() => focusDetail('promote'), 0); }}><ArrowRight size={18} aria-hidden="true" /><span>{t('Board')}</span></button> : null}
            {edge ? <><button type="button" onClick={() => focusDetail('line-style')}><Minus size={18} aria-hidden="true" /><span>{tx('Stil')}</span></button>{edge.cardId ? <button type="button" onClick={() => onOpenCard(edge.cardId!)}><ArrowRight size={18} aria-hidden="true" /><span>{tx('Karte')}</span></button> : null}</> : null}
            {selectedFreeLine ? <button type="button" onClick={() => focusDetail('line-style')}><Minus size={18} aria-hidden="true" /><span>{tx('Stil')}</span></button> : null}
            {(selectedNode || selectedSection || selectedFreeLine) && !newNodeDraft && moveAction}
            {selectedNode ? <button type="button" className="is-danger" disabled={busy} onClick={deleteNode}><Trash2 size={18} aria-hidden="true" /><span>{tx('Entfernen')}</span></button> : selectedSection ? <button type="button" className="is-danger" disabled={busy} onClick={deleteSection}><Trash2 size={18} aria-hidden="true" /><span>{tx('Entfernen')}</span></button> : edge ? <button type="button" className="is-danger" disabled={busy || edgeDependencyBusy} onClick={deleteEdge}><Trash2 size={18} aria-hidden="true" /><span>{tx('Entfernen')}</span></button> : selectedFreeLine ? <button type="button" className="is-danger" disabled={busy} onClick={() => void deleteFreeLine()}><Trash2 size={18} aria-hidden="true" /><span>{tx('Entfernen')}</span></button> : null}
    </>}
  </WhiteboardSelectionBar>;
  return <div className="wb-view" {...keys}>
    <div className="view-header wb-heading">{boardId ? <WhiteboardPath path={levels.path} inside={contents.get(boardId)!} drop={pathDrop} onOpen={next => goToLevel(next)} />
      : <div><h2>{t('Whiteboard')}</h2><p>{t('Gedanken sammeln, im Raum ordnen und gemeinsam zu einem Plan formen.')}</p></div>}
      <div className="wb-heading-actions">
        {!showRepository && <WhiteboardTalkButtons talk={talk} disabled={loading} />}
        {selectArea && !snapshot.team && areaIds.length > 0 ? <button className="secondary-button wb-batch-trigger" type="button"
          data-wb-batch="open" disabled={batchDisabled} onClick={() => setBatchOpen(true)}>
          {tx('Sammelvorschau')} · {areaIds.length}</button> : null}
        {hasInbox ? <WhiteboardInboxButton inbox={inbox} /> : null}
        {!loading && !showRepository && !selectArea && whole.nodes.length > 0 ? <details ref={nodeIndexRef} className="wb-node-index" onKeyDown={(event) => { if (event.key === 'Escape') { event.currentTarget.open = false; event.currentTarget.querySelector<HTMLElement>('summary')?.focus(); } }}>
          <summary title={tx('Box finden')}><Search size={16} aria-hidden="true" /><span>{tx('Box finden')}</span></summary>
          <div className="wb-node-index-panel">
            <label>{t('Boxentitel')}<input type="search" value={nodeQuery} onChange={(event) => { setNodeQuery(event.target.value); setNodeFocusId(null); }} placeholder={t('Titel suchen')} /></label>
            {nodeQuery.trim() ? <>
              <div className="wb-node-index-results" role="group" aria-label={t('Gefundene Boxen')}>
                {nodeMatches.slice(0, 12).map((node) => <button key={node.id} type="button" onClick={() => focusFoundNode(node.id)}>
                  <span>{node.title}</span><small>{node.planState === 'draft' ? tx('Entwurf') : tx('Plan')} · {node.where || '#' + node.id.slice(0, 8)}</small>
                </button>)}
              </div>
              {nodeMatches.length === 0 ? <small>{tx('Keine Box gefunden.')}</small> : nodeMatches.length > 12 ? <small>{t('{0} weitere Treffer. Suche genauer.', nodeMatches.length - 12)}</small> : null}
            </> : <small>{t('Suche nach einer gespeicherten Box oder einem verknüpften Kartentitel.')}</small>}
          </div>
        </details> : null}
        {!loading && !inspectorVisible && board.edges.length > 0 ? <details className="wb-connection-index"><summary title={tx('Verbindungen')}><Spline size={16} aria-hidden="true" /><span className="sr-only">{tx('Verbindungen')} · </span>{board.edges.length}</summary><div>{board.edges.map((item) => <button type="button" key={item.id} onClick={() => { if (!mayLeaveNode()) return; connectionIndexFocus.current = true; setSelectedEdge(item.id); setSelected(null); setCardDraft(null); }}><span>{nodeTitleById(item.sourceId)} → {nodeTitleById(item.targetId)}</span></button>)}</div></details> : null}
        {!selectArea && !boardId ? <button className={'secondary-button wb-view-toggle' + (canvasMode === 'repository' ? ' is-open' : '')} type="button" disabled={loading || Boolean(freeLineDraft) || lineMode}
          aria-label={canvasMode === 'repository' ? tx('Arbeitsfläche ansehen') : tx('Git-Struktur ansehen')}
          title={canvasMode === 'repository' ? tx('Arbeitsfläche ansehen') : tx('Git-Struktur ansehen')}
          onClick={switchCanvasMode}><FolderTree size={16} /><span>{canvasMode === 'repository' ? tx('Arbeitsfläche ansehen') : tx('Git-Struktur ansehen')}</span></button> : null}
        {!showRepository && board.nodes.length ? <button className={'secondary-button wb-select-toggle' + (selectArea ? ' wb-select-active' : '')} type="button" aria-pressed={selectArea}
          title={selectArea ? tx('Auswahl beenden') : tx('Bereich wählen')} disabled={areaBusy || sketching || connector.picking} onClick={toggleAreaMode}><LassoSelect size={16} aria-hidden="true" /><span>{selectArea ? tx('Auswahl beenden') : tx('Bereich wählen')}</span></button> : null}
        {!showRepository ? <WhiteboardShortcuts actions={shortcuts} /> : null}
        <WhiteboardFullToggle full={full} />
      </div></div>
    {batchOpen && <WhiteboardLocalBatch key={projectId} snapshot={snapshot} nodes={board.nodes} ids={areaIds}
      disabled={batchDisabled || !selectArea} onClose={() => setBatchOpen(false)} onSettled={refreshBatch} />}
    {error ? <div className="error-banner" role="alert"><span>{t.message(error)}</span><button type="button" aria-label={tx('Fehler schließen')} onClick={() => setError('')}>×</button></div> : null}
    {leaveNotice}
    {proposalNotice && !selectArea ? <p className="wb-import-result" role="status">{proposalText[proposalNotice]}</p> : null}
    {mapResult ? <p className="wb-import-result" role="status">{t('Repo-Struktur übernommen: {0} neue Boxen, {1} vorhandene Boxen, {2} neue Verbindungen.', mapResult.createdNodes, mapResult.reusedNodes, mapResult.createdEdges)}</p> : null}
    <WhiteboardTalk talk={talk} where={levelName} free={canvasFree} saving={busy} onApply={() => void applyProposal()} onShow={showProposed} onReveal={chatCovers ? talk.chat.finish : undefined}
      onOpenBox={id => {
        const found = whole.nodes.find(node => node.id === id);
        if (!found) return;
        if (chatCovers) talk.chat.finish();
        goToBox(found);
      }}>
      <WhiteboardRecipient state={talk.recipient} agents={snapshot.agents ?? []} disabled={talk.talk.busy} onOpenAgents={onOpenAgents} /></WhiteboardTalk>
    <div className={`wb-workspace${inspectorVisible ? '' : ' wb-workspace-full'}`}>
      <WhiteboardFullHandle full={full} />
      <div ref={canvasRef} {...connector.canvasProps} className={`wb-canvas${canvasMode !== 'repository' && !loading ? ' wb-canvas-has-rail' : ''}`} aria-label={t('Whiteboard-Arbeitsfläche')}
        tabIndex={showRepository ? undefined : 0} aria-keyshortcuts={canImportImage ? 'Control+V Meta+V' : undefined} onPaste={pasteOnCanvas}
        onKeyDownCapture={event => {
          if (!(event.target instanceof HTMLElement) || !event.target.matches('.wb-column-node') ||
            !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
          const flowId = event.target.getAttribute('data-id');
          const section = board.sections?.find(item => 'whiteboard-section:' + item.id === flowId);
          if (!section || section.layout !== 'column') return;
          event.preventDefault(); event.stopPropagation();
          if (!readyForCanvasAction || connector.picking) return;
          const step = event.shiftKey ? 40 : 10;
          void moveSection(section, { x: section.x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0),
            y: section.y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0) });
        }}
        onDragLeave={event => {
          if (!(event.relatedTarget instanceof Element) || !event.currentTarget.contains(event.relatedTarget)) { setInsertion(null); setDropBoardId(null); }
        }}
        onDragEnd={() => { setInsertion(null); setDropBoardId(null); }}
        onDragOver={(event) => {
          const types = event.dataTransfer.types;
          if (overInbox(event)) { setInsertion(null); setDropBoardId(null); return; }
          if (types.includes(cardDragType)) {
            event.preventDefault();
            const point = flowApi.current?.screenToFlowPosition({ x: event.clientX, y: event.clientY });
            const into = point ? subBoardAt(point) : null, target = point && !into ? columnDrop(board, point) : null;
            setDropBoardId(into);
            setInsertion(previous => previous?.id === target?.id && previous?.top === target?.top ? previous : target);
            event.dataTransfer.dropEffect = busy || inboxBlocked ? 'none' : 'move';
            return;
          }
          if (types.includes('Files') || (!showRepository && (types.includes(shapeDragType) || types.includes('text/uri-list') || types.includes('text/plain')))) {
            event.preventDefault();
            if (canImportImage && board.sections?.some(s => s.layout === 'column')) {
              const point = flowApi.current?.screenToFlowPosition({ x: event.clientX, y: event.clientY });
              const target = point ? columnDrop(board, point) : null;
              setInsertion(previous => previous?.id === target?.id && previous?.top === target?.top ? previous : target);
            }
            event.dataTransfer.dropEffect = types.includes('Files') && !canImportImage ? 'none' : 'copy';
          }
        }} onDrop={dropOnCanvas}>
        {connector.preview}{connector.chooser}{connector.navigation}
        {loading ? <div className="wb-loading">{tx('Whiteboard wird geladen…')}</div> : <ProposedWhole value={review.whole}><ReactFlow ariaLabelConfig={canvasLabels(t.language)} nodes={shownFlow.nodes} edges={shownFlow.edges} nodeTypes={whiteboardNodeTypes} edgeTypes={whiteboardEdgeTypes} {...connector.flowProps}
          onNodesChange={changes => {
            // While edits are compared, a click on the canvas must not change the selection they belong to.
            if (review.open) review.measure(changes);
            onNodesChange(review.open ? new NodeChangeset([...changes].filter(change => change.type !== 'select')) : changes);
          }}
          onInit={(instance) => { flowApi.current = instance; setFlowReady(true); }}
          onNodeDrag={(event, node) => {
            if (node.type === 'whiteboardSection') return;
            const up = held(event, node);
            setPathDrop(up);
            const inside = canMove && up !== 'over' ? boardTarget(event, node) : null;
            setDropBoardId(inside);
            const target = inside || up === 'over' ? null : columnTarget(event, node);
            setInsertion(previous => previous?.id === target?.id && previous?.top === target?.top ? previous : target);
          }}
          // Over the names the canvas would otherwise run away under the box.
          onNodeDragStop={finishDrag} autoPanOnNodeDrag={pathDrop !== 'over'}
          onNodeClick={(event, node) => { if (sketching || connector.pick(node.id)) return;
            const subBoard = !selectArea && !showRepository && board.nodes.find(item => item.id === node.id)?.subBoard;
            if (subBoard && event.target instanceof Element && !event.target.closest('textarea') && (event.detail === 2 || event.target.closest('.wb-sub-board-open'))) { goToLevel(node.id); return; }
            if (newNodeDraft && node.id !== 'whiteboard-unsaved-draft' && !leaveNewDraft()) return; if (!mayLeaveNode(node.id)) return; if (overview) setSelectedProposal(node.id); else if (node.id.startsWith('whiteboard-section:')) { setSelectedSectionId(node.id.slice('whiteboard-section:'.length)); setSelected(null); setRevisionNotice(false); } else if (node.id !== 'whiteboard-unsaved-draft' && !selectArea) { if (moveDraft?.id !== node.id) discardMoveDraft();
            if (!subBoard && event.target instanceof HTMLElement && (event.target.tagName === 'STRONG' || event.detail === 2)) setEditing(node.id);
            setSelected(node.id); setSelectedSectionId(null); setRevisionNotice(false); } setSelectedEdge(null); setSelectedFreeLineId(null); setCardDraft(null); }}
          onEdgeClick={(_event, clicked) => { if (overview || newEdgeDraft || review.open || !leaveNewDraft() || !mayLeaveNode()) return; connector.stop(); discardMoveDraft(); setSelectedEdge(clicked.id); setSelected(null); setSelectedSectionId(null); setSelectedFreeLineId(null); setCardDraft(null); }}
          onPaneClick={(event) => { setToolPaletteOpen(false); if (connector.picking) { connector.stop(); return; } if (!leaveNewDraft()) return; if (!selectArea && !mayLeaveNode()) return; if (event.detail === 2 && !busy && !showRepository && !selectArea && !freeLineDraft && !lineMode) { addNode('note', { x: event.clientX, y: event.clientY }); return; } if (!selectArea) { discardMoveDraft(); setSelected(null); setSelectedSectionId(null); setSelectedEdge(null); setSelectedFreeLineId(null); setSelectedProposal(null); setCardDraft(null); } }}
          onSelectionChange={({ nodes }) => {
            // The canvas repeats its old selection before it shows the boxes of a new one.
            if (!selectArea || showRepository || batchOpen || review.open || areaIds.some(id => !flowApi.current?.getNode(id))) return;
            const selected = new Set(nodes.map(item => item.id));
            const ids = board.nodes.filter(item => selected.has(item.id)).map(item => item.id);
            const key = [...ids].sort().join('|');
            // It also repeats it with every render. Such a report can arrive after somebody changed the list and must not count as a new choice.
            const repeated = key === canvasSelectionKey.current;
            canvasSelectionKey.current = key;
            if (repeated || key === areaSelectionKey.current) return;
            areaSelectionKey.current = key; areaRequest.current++; setAreaIds(ids);
            // Both in the same step. One render apart, the list and the canvas would correct each other without an end.
            setFlowNodes(current => current.map(node => ({ ...node, selected: ids.includes(node.id) })));
            setAreaReply(null); setAreaHistory([]); setAreaError('');
          }}
          nodesDraggable={!busy && !showRepository && !selectArea && !sketching && !newEdgeDraft && !connector.picking} minZoom={0.1} fitView fitViewOptions={firstView} zoomOnDoubleClick={false}
          selectionOnDrag={selectArea && !review.open} selectionMode={SelectionMode.Partial} panOnDrag={selectArea && !review.open ? [1, 2] : true} elementsSelectable={!review.open}
          deleteKeyCode={null} selectionKeyCode={selectArea ? null : 'Shift'} attributionPosition="bottom-right">
          {selectionActions}
          <Background color="var(--border)" gap={24} size={1} /><Controls orientation="horizontal" showInteractive={false} fitViewOptions={whiteboardFit}>{!showRepository && board.history && <WhiteboardUndo undo={shortcuts.undo} redo={shortcuts.redo} />}</Controls>{!showRepository ? <WhiteboardFreeLineLayer lines={freeLines} draft={freeLineDraft} selectedId={selectedFreeLineId} onSelect={(id) => { if (!mayLeaveNode()) return; discardMoveDraft(); setSelectedFreeLineId(id); setSelected(null); setSelectedEdge(null); setSelectedSectionId(null); setCardDraft(null); }} /> : null}{(overview?.nodes.length ?? board.nodes.length) > 8 ? <MiniMap pannable zoomable maskColor="var(--surface-2)" /> : null}
        </ReactFlow></ProposedWhole>}
        {lineMode && !loading ? <div className="wb-line-draw-surface" aria-label={t('Linie auf der Arbeitsfläche zeichnen')} onPointerDown={startLinePointer} onPointerMove={moveLinePointer} onPointerUp={endLinePointer} onPointerCancel={(event) => { if (linePointer.current === event.pointerId) { linePointer.current = null; setFreeLineDraft(null); } }} /> : null}
        {canvasMode !== 'repository' && !loading ? <WhiteboardTools selection={selectAll} connecting={connector.picking} connectDisabled={!connector.available}
          onConnect={toggleConnector} open={toolPaletteOpen} onOpenChange={setToolPaletteOpen}
          disabled={busy || selectArea || sketching || Boolean(newEdgeDraft || freeLineDraft)} dragType={shapeDragType} onShape={addNode} drawing={lineMode}
          lineDisabled={busy || selectArea || sketching || Boolean(newEdgeDraft || freeLineDraft)} onLine={toggleLineMode} onChecklist={() => addChecklistNode()} onImage={() => void chooseImage()}
          onColumn={snapshot.team ? undefined : () => void addSection(undefined, true)}
          onBoard={snapshot.team ? undefined : () => void addSubBoard()} boardDisabled={levels.path.length >= MAX_WHITEBOARD_DEPTH}>
          {(['Inhalt', 'Ablauf'] as const).map((group) => <div className="wb-tool-palette-group" key={group} role="group" aria-label={tx(group)}><small>{tx(group)}</small>
            {shapeOptions.filter((option) => option.group === group).map((option) => <button key={option.shape} data-wb-shape={option.shape} type="button" draggable={!busy && !lineMode} disabled={busy || lineMode} onDragStart={(event) => { event.dataTransfer.setData(shapeDragType, option.shape); event.dataTransfer.effectAllowed = 'copy'; }} onClick={() => addNode(option.shape)}><span className={`wb-shape-glyph wb-shape-glyph-${option.shape}`} aria-hidden="true" />{option.label}</button>)}
          </div>)}
          <div className="wb-tool-palette-group" role="group" aria-label={tx('Weitere Inhalte')}><small>{tx('Weitere Inhalte')}</small>
            <button data-wb-tool="checklist" type="button" draggable={!busy} onDragStart={(event) => { event.dataTransfer.setData(shapeDragType, 'checklist'); event.dataTransfer.effectAllowed = 'copy'; }} onClick={() => addChecklistNode()}><CheckSquare2 size={17} aria-hidden="true" />{tx('Aufgabenliste')}</button>
            <button data-wb-tool="image" type="button" draggable={!busy} onDragStart={(event) => { event.dataTransfer.setData(shapeDragType, 'image'); event.dataTransfer.effectAllowed = 'copy'; }} onClick={() => void chooseImage()}><ImageIcon size={17} aria-hidden="true" />{tx('Bild')}</button>
            <button data-wb-tool="material" type="button" draggable={!busy} onDragStart={(event) => { event.dataTransfer.setData(shapeDragType, 'material'); event.dataTransfer.effectAllowed = 'copy'; }} onClick={() => addMaterialNode()}><Link2 size={17} aria-hidden="true" />{tx('Weblink')}</button>
            {!snapshot.team && <button data-wb-tool="column" type="button" draggable={!busy && !lineMode} disabled={busy || lineMode}
              onDragStart={event => { event.dataTransfer.setData(shapeDragType, 'column'); event.dataTransfer.effectAllowed = 'copy'; }}
              onClick={() => void addSection(undefined, true)}><Columns2 size={17} aria-hidden="true" />{tx('Spalte')}</button>}
            {!snapshot.team && <button data-wb-tool="board" type="button" title={levelText.about} draggable={!busy && !lineMode} disabled={busy || lineMode || levels.path.length >= MAX_WHITEBOARD_DEPTH}
              onDragStart={event => { event.dataTransfer.setData(shapeDragType, 'board'); event.dataTransfer.effectAllowed = 'copy'; }}
              onClick={() => void addSubBoard()}><Layers2 size={17} aria-hidden="true" />{levelText.board}</button>}
            <button data-wb-tool="section" type="button" draggable={!busy} onDragStart={(event) => { event.dataTransfer.setData(shapeDragType, 'section'); event.dataTransfer.effectAllowed = 'copy'; }} onClick={() => void addSection()}><FolderTree size={17} aria-hidden="true" />{tx('Bereich')}</button>
          </div>
        </WhiteboardTools> : null}
        {hasInbox ? <WhiteboardInbox inbox={inbox} blocked={inboxBlocked || connector.picking ? tx('Zuerst die aktuelle Bearbeitung abschließen.') : ''} busy={busy || autoSaving} placed={placedCard} onOpenCard={onOpenCard}
          onPlace={cardId => void placeCard(cardId)} onHide={(cardIds, hidden) => { setPlacedCard(null); void run(() => window.studio.hideWhiteboardCards({ projectId, cardIds, hidden })); }}>
          {found => <><WhiteboardPlaces places={places} cards={found} blocked={!readyForCanvasAction || inboxBlocked || connector.picking}>
            <WhiteboardRecipient state={places.recipient} agents={snapshot.agents ?? []} disabled={places.busy} onOpenAgents={onOpenAgents} /></WhiteboardPlaces>
            {!boardId && <WhiteboardBoardMap key={projectId} snapshot={snapshot} board={whole} label={inboxText.byColumn}
            disabled={!readyForCanvasAction || unsavedWhiteboardWork || !!areaReply || connector.picking}
            onBusyChange={setBusy} onReload={async (focus) => { if (focus) fittedCanvas.current = null; await reload(); }} />}</>}
        </WhiteboardInbox> : null}
        {!loading && overview && overview.nodes.length > 0 ? <div className="wb-source-banner" role="status"><strong>{t('Vorschau aus Git')}</strong><span>{t('{0} von {1} Pfaden', overview.nodes.length, automaticProposal?.nodes.length ?? 0)} · {t('nicht gespeichert')}</span></div> : null}
        {!loading && !showRepository && !review.open && !board.nodes.length && !(board.sections?.length ?? 0) && !newNodeDraft && !freeLineDraft && !freeLines.length && !lineMode ? <div className="wb-welcome"><strong>{boardId ? levelText.emptyTitle(levels.path.at(-1)!.title) : tx('Hier beginnt der Plan.')}</strong><p>{boardId ? levelText.emptyText : tx('Eine Notiz reicht. Ordne Gedanken frei an, verbinde sie später oder besprich einen ausgewählten Bereich.')}</p><div><button type="button" className="primary-button" onClick={() => addNode('note')}><Plus size={16} aria-hidden="true" /> {t('Notiz beginnen')}</button>{!boardId && <button type="button" className="text-button" onClick={switchCanvasMode}>{tx('Git-Struktur ansehen')}</button>}</div><small>{t('Doppelklick auf die Fläche fügt ebenfalls eine Notiz hinzu.')}</small></div> : null}
        {!loading && showRepository && !overview?.nodes.length ? <div className="wb-empty"><strong>{automaticMapBusy ? t('Git-Struktur wird gelesen…') : automaticMapError ? t('Git-Struktur nicht verfügbar.') : t('Keine geeigneten Git-Pfade.')}</strong><span>{automaticMapError ? t('Die Arbeitsfläche bleibt erhalten. Du kannst zu ihr zurückkehren oder eigene Boxen anlegen.') : t('Nur versionierte Projektpfade erscheinen in dieser Vorschau. Es wird nichts gespeichert.')}</span></div> : null}
      </div>
      {inspectorVisible ? <aside ref={inspectorRef} className="wb-inspector" aria-label={t('Whiteboard-Details')}>
        {sketching && !inChat ? <WhiteboardProposal review={{ ...review, discard: () => { if (places.review.open) places.close(); else { review.discard(); if (!talk.review.open) onSketchClosed?.(); } } }} busy={busy} blocked={false}
          onApply={() => void applyProposal()} onShow={showProposed} {...(places.review.open && { reasons: places.reasons, note: places.notes })} />
        : showRepository ? <section className="wb-source-inspector"><h3>{t('Git-Struktur')}</h3><p>{t('Die Vorschau liest nur versionierte Pfade. Linien bedeuten „liegt im Ordner“; Importbeziehungen sind damit nicht belegt. Deine Arbeitsfläche wird dabei nicht verändert.')}</p>
          {automaticProposal?.truncated ? <p className="wb-source-warning">{t('Der Scan ist begrenzt. Die vollständige Auswahl zeigt alle erfassten Pfade.')}</p> : null}
          {automaticMapError ? <p className="wb-source-warning" role="status">{t.message(automaticMapError)}</p> : null}
          {overview?.nodes.length ? <><div className="wb-source-list" aria-label={t('Git-Pfade auswählen')}>{overview.nodes.map((item) => <button key={item.id} type="button" className={selectedProposal === item.id ? 'is-selected' : ''} onClick={() => { setSelectedProposal(item.id); void flowApi.current?.fitView({ nodes: [{ id: item.id }], padding: 0.5, maxZoom: 1.25, duration: 160 }); }}><strong>{item.title}</strong><small>{item.path}</small></button>)}</div>
            {previewNode ? <dl className="wb-source-detail"><div><dt>{t('Pfad')}</dt><dd>{previewNode.path}</dd></div><div><dt>{t('Quelle im Git-Index')}</dt><dd>{previewNode.evidence.path}</dd></div><div><dt>{t('Einordnung')}</dt><dd>{previewNode.kind === 'component-candidate' ? t('Mögliche UI-Komponente (Dateiname)') : previewNode.kind === 'package' ? t('Paketordner (Manifestpfad)') : t('Ordner (versionierter Pfad)')}</dd></div></dl> : null}
            {overview.omittedNodes > 0 ? <p>{t('{0} weitere Pfade stehen in der vollständigen Auswahl.', overview.omittedNodes)}</p> : null}
            <button className="primary-button" type="button" disabled={mapBusy} onClick={() => setMapProposal(automaticProposal)}>{t('Struktur prüfen und übernehmen')}</button></> : null}
          <button className="secondary-button" type="button" disabled={automaticMapBusy} onClick={() => { setAutomaticProposal(null); setAutomaticProposalProjectId(null); setAutomaticMapError(''); setSelectedProposal(null); setRepoRevision((value) => value + 1); }}>{t('Git-Stand neu lesen')}</button>
          <p>{t('Erst nach deiner Auswahl wird ein Vorschlag lokal gespeichert.')}</p></section>
        : levelMove.open ? <WhiteboardMove key={levelMove.open.fresh} move={levelMove} nodes={whole.nodes} busy={!canMove} onMove={() => void moveMarked()}
          onCancel={() => { levelMove.close(); canvasRef.current?.querySelector<HTMLElement>('[data-wb-move]')?.focus(); }}
          boards={board.nodes.filter(node => node.subBoard && !markedItems.nodeIds.includes(node.id)).map(({ id, title }) => ({ id, title, holds: levelText.count(contents.get(id)!) }))}
          above={boardId ? { id: parentId, title: levels.path.at(-2)?.title ?? levelText.main } : undefined} />
        : lineMode ? <><h3>{tx('Linie zeichnen')}</h3><p>{t('Ziehe eine gerade Linie auf der Fläche.')}</p>
          <button type="button" className="secondary-button" onClick={startKeyboardLine}>{t('Linie in der Mitte anlegen')}</button><button type="button" className="text-button" onClick={() => { setLineMode(false); setFreeLineDraft(null); }}>{t('Zeichnen beenden')}</button></>
        : freeLineDraft ? <><h3>{t('Freie Linie')}</h3>{!busy && <><p>{t('Die Linie ist noch nicht gespeichert.')}</p>
          <div className="wb-actions"><button className="primary-button" type="button" onClick={() => void addFreeLine(freeLineDraft)}>{tx('Erneut versuchen')}</button><button className="text-button" type="button" onClick={() => setFreeLineDraft(null)}>{tx('Entwurf verwerfen')}</button></div></>}</>
        : selectedFreeLine ? <WhiteboardLineDetails key={selectedFreeLine.id} line={selectedFreeLine} disabled={busy} onSave={updateFreeLine} onRemove={() => void deleteFreeLine()} />
        : newNodeDraft ? <><h3>{newNodeDraft.contentKind === 'checklist' ? tx('Aufgabenliste') : newNodeDraft.shape === 'note' ? tx('Notiz') : tx('Neues Element')} · {tx('Entwurf')}</h3><p>{newNodeDraft.requiresReview ? t('Prüfe den Vorschlag. Erst beim Speichern entsteht eine Notiz auf dem Whiteboard.') : t('Schreibe direkt auf der Fläche. Dein Inhalt wird automatisch als Entwurf gespeichert. Die Übernahme in den Plan bleibt eine eigene Entscheidung.')}</p>
          {newNodeDraft.contentKind === 'checklist' ? null : newNodeDraft.shape === 'note' ? <label>{tx('Gedanke')}<NoteText data-wb-field="title" rows={6} value={newNodeDraft} onChange={(fields) => setNewNodeDraft({ ...newNodeDraft, ...fields })} placeholder={t('Ein Gedanke genügt. Weitere Zeilen bleiben in derselben Notiz.')} /></label> : <><label>{tx('Titel')}<input data-wb-field="title" maxLength={120} value={newNodeDraft.title} onChange={(event) => setNewNodeDraft({ ...newNodeDraft, title: event.target.value })} /></label><label>{tx('Beschreibung')}<textarea maxLength={2000} rows={4} value={newNodeDraft.description} onChange={(event) => setNewNodeDraft({ ...newNodeDraft, description: event.target.value })} /></label></>}
          {newNodeDraft.requiresReview && (
            <div className="wb-actions"><button className="primary-button" type="button" disabled={busy || !newNodeDraft.title.trim()} onClick={() => void saveNewNode()}>{t('Vorschlag als Entwurf speichern')}</button><button className="text-button" type="button" disabled={busy || autoSaving} onClick={() => { setNewNodeDraft(null); setError(''); }}>{t('Verwerfen')}</button></div>
          )}
          {newNodeDraft.contentKind !== 'checklist' ? <ShapeSelect value={newNodeDraft.shape} onChange={(shape) => setNewNodeDraft({ ...newNodeDraft, shape })} /> : <p className="wb-checklist-guidance">{t('Titel und Aufgaben direkt auf der Arbeitsfläche bearbeiten.')}</p>}
          <div className="wb-size-fields" role="group" aria-label={t('Größe des Entwurfs')}><label>{tx('Breite')}<input data-wb-field="size" type="number" min={WHITEBOARD_MIN_WIDTH} max={WHITEBOARD_MAX_WIDTH} step="1" value={newNodeDraft.widthText} placeholder={t('Automatisch')} onChange={(event) => setNewNodeDraft({ ...newNodeDraft, widthText: event.target.value })} /></label><label>{tx('Höhe')}<input type="number" min={WHITEBOARD_MIN_HEIGHT} max={WHITEBOARD_MAX_HEIGHT} step="1" value={newNodeDraft.heightText} placeholder={t('Automatisch')} onChange={(event) => setNewNodeDraft({ ...newNodeDraft, heightText: event.target.value })} /></label></div>
          <small className="wb-size-hint">{t('Leer = automatisch')} · {t('Ziehe an den Ecken.')}</small>
          <label>{t('Weblink, optional')}<input type="url" maxLength={2048} value={newNodeDraft.materialUrl} onChange={(event) => { const url = event.target.value; setNewNodeDraft({ ...newNodeDraft, materialUrl: url, title: !newNodeDraft.title && url && validMaterialUrl(url) ? materialHost(url).slice(0, 120) : newNodeDraft.title }); }} placeholder="https://…" /></label>
          {newNodeDraft.materialUrl && !validMaterialUrl(newNodeDraft.materialUrl) ? <small className="wb-impact-error">{t('Nur vollständige HTTP- oder HTTPS-Adressen ohne Zugangsdaten.')}</small> : null}
          {(board.sections?.length ?? 0) > 0 ? <label>{tx('Bereich')}<select value={newNodeDraft.sectionId ?? ''} onChange={(event) => setNewNodeDraft({ ...newNodeDraft, sectionId: event.target.value || null })}><option value="">{t('Freie Fläche')}</option>{board.sections?.map((section) => <option key={section.id} value={section.id}>{section.title}</option>)}</select></label> : null}
          <label>{tx('Verknüpfung')}<select value={newNodeDraft.referenceKind} onChange={(event) => setNewNodeDraft({ ...newNodeDraft, referenceKind: event.target.value as EditDraft['referenceKind'] })}><option value="none">{tx('Keine')}</option><option value="card">{tx('Karte')}</option><option value="folder">{tx('Projektordner')}</option><option value="file">{t('Projektdatei')}</option></select></label>
          {newNodeDraft.referenceKind === 'card' ? <label>{tx('Karte')}<select value={newNodeDraft.cardId} onChange={(event) => setNewNodeDraft({ ...newNodeDraft, cardId: event.target.value })}><option value="">{t('Karte auswählen')}</option>{snapshot.cards.map((card) => <option key={card.id} value={card.id}>{card.title}</option>)}</select></label> : null}
          {newNodeDraft.referenceKind === 'card' && newNodeDraft.shape === 'note' ? <small>{t('Die Box zeigt danach den Kartentitel. Dein Notiztext bleibt als Planbeschreibung erhalten.')}</small> : null}
          {newNodeDraft.referenceKind === 'folder' || newNodeDraft.referenceKind === 'file' ? <label>{tx('Relativer Projektpfad')}<input value={newNodeDraft.folderPath} onChange={(event) => setNewNodeDraft({ ...newNodeDraft, folderPath: event.target.value })} /></label> : null}
          {discussionPanel({ kind: 'node', title: newNodeDraft.title, description: newNodeDraft.description })}
          {!newNodeDraft.requiresReview && <>
            <p className="wb-draft-status" role="status">{autoSaving ? tx('Speichert…') : newNodeDraft.title.trim() ? t('Speichert automatisch…') : extraDraft ? wbLabels.needTitle : `${t('Noch leer')} · ${t('verschwindet beim Wegklicken')}`}</p>
            <div className="wb-actions"><button className="text-button" type="button" disabled={busy || autoSaving} onClick={() => { setNewNodeDraft(null); setError(''); }}>{t('Verwerfen')}</button></div>
          </>}</>
        : newEdgeDraft ? <><h3>{tx('Verbindung')} · {tx('Entwurf')}</h3><p>{t('{0} → {1}. Die Linie ist noch nicht gespeichert.', nodeTitleById(newEdgeDraft.sourceId), nodeTitleById(newEdgeDraft.targetId))}</p>
          <label>{t('Bezeichnung, optional')}<input data-wb-field="title" disabled={busy} maxLength={120} value={newEdgeDraft.label} onChange={(event) => setNewEdgeDraft({ ...newEdgeDraft, label: event.target.value })} /></label>
          <EdgeAppearancePicker value={newEdgeDraft} onChange={(patch) => setNewEdgeDraft((current) => current ? { ...current, ...patch } : current)} disabled={busy} />
          <p className="wb-edge-style-note">{t('Linienart und Pfeilrichtung beschreiben die Skizze. Sie legen keine Aufgabenabhängigkeit fest.')}</p>
          {discussionPanel({ kind: 'edge', sourceId: newEdgeDraft.sourceId, targetId: newEdgeDraft.targetId, label: newEdgeDraft.label })}
          <div className="wb-actions"><button className="primary-button" type="button" disabled={busy} onClick={() => void saveNewEdge()}>{t('Verbindung übernehmen')}</button><button className="text-button" type="button" disabled={busy} onClick={cancelConnection}>{tx('Entwurf verwerfen')}</button></div></>
        : selectArea ? <><h3>{tx('Mit Agent besprechen')}</h3>
          {areaIds.length ? <button type="button" className="text-button" disabled={areaBusy} onClick={clearAreaSelection}>{tx('Auswahl aufheben')}</button> : null}
          {discussionPanel(null)}</>
        : selectedSection ? <><h3>{tx('Bereich')}</h3><p>{t('Gruppiert Elemente auf der Fläche. Verschieben bewegt zugeordnete Elemente mit; Größe und Name kannst du hier ändern.')}</p>
          <label>{t('Name')}<input data-wb-field="title" maxLength={120} value={sectionFields.title} onChange={(event) => setSectionFields({ ...sectionFields, title: event.target.value })} /></label>
          <div className="wb-size-fields" role="group" aria-label={t('Bereichsgröße')}><label>{tx('Breite')}<input data-wb-field="size" type="number" min={260} max={1400} step="1" value={sectionFields.width} onChange={(event) => setSectionFields({ ...sectionFields, width: event.target.value })} /></label><label>{tx('Höhe')}<input type="number" min={180} max={1800} step="1" value={sectionFields.height} onChange={(event) => setSectionFields({ ...sectionFields, height: event.target.value })} /></label></div>
          <small>{t('{0} zugeordnete Elemente', board.nodes.filter((item) => item.sectionId === selectedSection.id).length)}</small>
          <div className="wb-actions"><button className="primary-button" type="button" disabled={busy || !sectionFields.title.trim() || Number(sectionFields.width) < 260 || Number(sectionFields.width) > 1400 || Number(sectionFields.height) < 180 || Number(sectionFields.height) > 1800} onClick={saveSection}>{t('Bereich speichern')}</button><button className="secondary-button wb-danger" type="button" disabled={busy} onClick={deleteSection}><Trash2 size={14} /> {t('Bereich entfernen')}</button></div></>
        : selectedNode ? <><h3>{selectedNode.subBoard ? levelText.board : selectedNode.contentKind === 'checklist' ? tx('Aufgabenliste') : selectedNode.contentKind === 'image' ? tx('Bild') : selectedNode.planState === 'draft' ? t('Entwurf bearbeiten') : t('Element bearbeiten')}</h3>{selectedNode.planState === 'draft' ? <p className="wb-draft-status">{t('Dieser gespeicherte Entwurf ist noch kein freigegebener Plankontext für Kartenagenten.')}</p> : null}{selectedNode.checklistError ? <p className="wb-draft-status" role="alert">{t('Die gespeicherten Aufgaben sind beschädigt. Branchloom zeigt sie nicht an und überschreibt sie nicht. Stelle die Daten aus einer Sicherung wieder her.')}</p> : null}{revisionNotice ? <p className="wb-draft-status" role="status">{t('AI-Vorschlag als lokale Änderung vorbereitet. Prüfe den Text und speichere ihn erst dann.')}</p> : null}
          {selectedCardId ? <div className="wb-linked-task"><strong>{selectedCard?.title ?? selectedNode.title}</strong><small>#{selectedCardId.slice(0, 8)} · {selectedCard ? snapshot.columns.find((column) => column.id === selectedCard.columnId)?.name ?? t('Spalte unbekannt') : selectedNode.linkedTask?.columnName ?? t('Karte entfernt')}{(selectedCard ? selectedCard.archivedAt : selectedNode.linkedTask?.archived) ? ` · ${tx('Archiviert')}` : ''} · {t('Titel und Status stammen aus dem Board.')}</small><label>{t('Planbeschreibung')}<textarea data-wb-field="plan-description" maxLength={2000} rows={4} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label></div>
            : selectedNode.contentKind === 'checklist' ? null : selectedNode.contentKind === 'image' ? <><label>{t('Bildtitel / Alternativtext')}<input data-wb-field="title" maxLength={120} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label><label>{t('Beschreibung, optional')}<textarea maxLength={2000} rows={3} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label></> : draft.shape === 'note' ? <label>{tx('Gedanke')}<NoteText key={selectedNode.id} data-wb-field="title" rows={6} value={draft} onChange={(fields) => setDraft({ ...draft, ...fields })} /></label> : <><label>{tx('Titel')}<input data-wb-field="title" maxLength={120} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label><label>{tx('Beschreibung')}<textarea maxLength={2000} rows={4} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label></>}
          {selectedNode.contentKind === 'checklist' ? <p className="wb-checklist-guidance">{t('Titel und Aufgaben direkt auf der Arbeitsfläche bearbeiten.')}</p> : selectedNode.contentKind === 'image' ? <p className="wb-checklist-guidance">{t('Das Bild liegt nur in diesem Projekt. Über „Ersetzen“ wählst du eine neue lokale PNG-Datei. Der Bildinhalt wird derzeit nicht an AI-Agenten übergeben.')}</p> : selectedNode.subBoard ? <><p className="wb-checklist-guidance">{levelText.about}</p>
            <button type="button" className="secondary-button" onClick={() => goToLevel(selectedNode.id)}><Layers2 size={15} aria-hidden="true" /> {levelText.open}</button></> : <ShapeSelect value={draft.shape} onChange={(shape) => setDraft({ ...draft, shape })} />}
          <div className="wb-size-fields" role="group" aria-label={t('Boxgröße')}><label>{tx('Breite')}<input data-wb-field="size" type="number" min={WHITEBOARD_MIN_WIDTH} max={WHITEBOARD_MAX_WIDTH} step="1" value={sizeFields.width} placeholder={t('Automatisch')} onChange={(event) => editSize('width', event.target.value)} /></label><label>{tx('Höhe')}<input type="number" min={WHITEBOARD_MIN_HEIGHT} max={WHITEBOARD_MAX_HEIGHT} step="1" value={sizeFields.height} placeholder={t('Automatisch')} onChange={(event) => editSize('height', event.target.value)} /></label></div>
          <small className="wb-size-hint">{t('Leer = automatisch')} · {t('Ziehe an den Ecken.')}</small>
          {geometryPending ? <div className="wb-move-draft" role="status"><p>{busy ? t('Position und Größe werden gespeichert…') : t('Position und Größe speichern automatisch…')}</p><div className="wb-actions"><button className="text-button" type="button" disabled={busy} onClick={discardMoveDraft}>{t('Verwerfen')}</button></div></div> : null}
          {selectedNode.contentKind !== 'image' && !selectedNode.subBoard ? <label>{t('Weblink, optional')}<input type="url" maxLength={2048} value={draft.materialUrl} onChange={(event) => setDraft({ ...draft, materialUrl: event.target.value })} placeholder="https://…" /></label> : null}
          {draft.materialUrl && !validMaterialUrl(draft.materialUrl) ? <small className="wb-impact-error">{t('Nur vollständige HTTP- oder HTTPS-Adressen ohne Zugangsdaten.')}</small> : null}
          {selectedNode.materialUrl ? <button className="text-button wb-open-material" type="button" onClick={() => void openMaterial()}><ExternalLink size={14} aria-hidden="true" /> {t('Link im Standardbrowser öffnen')}</button> : null}
          {memberColumn && stack.length > 1 && <div className="wb-actions">
            <button type="button" className="secondary-button" disabled={busy || autoSaving || stackIndex < 1} onClick={() => reorderItem(-1)}>{tx('Nach oben')}</button>
            <button type="button" className="secondary-button" disabled={busy || autoSaving || stackIndex >= stack.length - 1} onClick={() => reorderItem(1)}>{tx('Nach unten')}</button>
          </div>}
          {(board.sections?.length ?? 0) > 0 ? <label>{memberColumn ? tx('Spalte') : tx('Bereich')}<select value={draft.sectionId ?? ''} onChange={(event) => setDraft({ ...draft, sectionId: event.target.value || null })}><option value="">{t('Freie Fläche')}</option>{board.sections?.map((section) => <option key={section.id} value={section.id}>{section.title}</option>)}</select></label> : null}
          {sourceIdeaId ? <div className="wb-source-origin">{t('Ursprung: Idee aus dem Ideenraum')} · {sourceIdeaId.slice(0, 8)}{selectedNode.reference?.kind === 'card' ? ` · ${t('mit Board-Karte verbunden')}` : ''}</div>
            : selectedNode.subBoard ? null : <label>{tx('Verknüpfung')}<select value={draft.referenceKind} onChange={(event) => setDraft({ ...draft, referenceKind: event.target.value as EditDraft['referenceKind'] })}><option value="none">{tx('Keine')}</option><option value="card">{tx('Karte')}</option><option value="folder">{tx('Projektordner')}</option><option value="file">{t('Projektdatei')}</option></select></label>}
          {sourceIdeaId && onOpenIdea ? <button className="text-button wb-open-material" type="button" onClick={() => onOpenIdea(sourceIdeaId)}><ExternalLink size={14} aria-hidden="true" /> {t('Ursprung im Ideenraum öffnen')}</button> : null}
          {sourceIdeaId ? <IdeaLineage key={`${projectId}:${sourceIdeaId}`} projectId={projectId} sourceIdeaId={sourceIdeaId} onOpenIdea={onOpenIdea} /> : null}
          {draft.referenceKind === 'card' && !sourceIdeaId ? <label>{tx('Karte')}<select value={draft.cardId} onChange={(event) => setDraft({ ...draft, cardId: event.target.value })}><option value="">{t('Karte auswählen')}</option>{snapshot.cards.map((card) => <option key={card.id} value={card.id}>{card.title}</option>)}</select></label> : null}
          {draft.referenceKind === 'card' && selectedNode.reference?.kind !== 'card' && selectedNode.shape === 'note' && selectedNode.planState === 'draft' ? <small>{t('Die Box zeigt danach den Kartentitel. Dein Notiztext bleibt als Planbeschreibung erhalten.')}</small> : null}
          {draft.referenceKind === 'folder' || draft.referenceKind === 'file' ? <label>{draft.referenceKind === 'file' ? tx('Relativer Dateipfad') : tx('Relativer Ordnerpfad')}<input value={draft.folderPath} onChange={(event) => setDraft({ ...draft, folderPath: event.target.value })} placeholder={draft.referenceKind === 'file' ? 'src/renderer/App.tsx' : 'src/renderer'} /></label> : null}
          <p className="wb-draft-status" role="status">{revisionNotice ? t('AI-Vorschlag wartet auf deine Prüfung.') : autoSaving ? tx('Speichert…') : contentDirty ? t('Speichert automatisch…') : t('Alle Änderungen gespeichert')}</p>
          <div className="wb-actions">{revisionNotice ? <button className="primary-button" type="button" disabled={busy || !draft.title.trim() || !validMaterialUrl(draft.materialUrl)} onClick={saveNode}>{t('Vorschlag speichern')}</button> : null}
            {selectedNode.planState === 'draft' ? <button className="secondary-button" type="button" disabled={busy || contentDirty || geometryPending} onClick={acceptNodeDraft}>{tx('In Plan übernehmen')}</button> : null}
            {selectedCard ? <button className="secondary-button" type="button" onClick={() => onOpenCard(selectedCard.id)}>{tx('Karte öffnen')} · #{selectedCard.id.slice(0, 8)}</button> : null}
            <button className="secondary-button wb-danger" type="button" disabled={busy} onClick={deleteNode}><Trash2 size={14} /> {tx('Entfernen')}</button></div>
          {canPromoteSelectedNode ? <div className="wb-promotion">
            <button type="button" className="text-button" disabled={busy} aria-expanded={promoteOpen} onClick={() => { promotionRequest.current++; setPromotionPreview(null); setPromotionError(''); setPromoteOpen((value) => !value); }}>{t('Als Aufgabe ins Board')} <ArrowRight size={14} aria-hidden="true" /></button>
            {promoteOpen ? <div className="wb-promotion-form"><p>{t('Prüfe, welche Board-Karte mit diesem Planelement verbunden wird. Es startet kein Agent.')}</p><label>{t('Startspalte')}<select data-wb-field="promote" value={promoteColumnId} onChange={(event) => { promotionRequest.current++; setPromoteColumnId(event.target.value); setPromotionPreview(null); setPromotionError(''); }}>{snapshot.columns.filter((column) => !column.autoStart).map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label>
              {!snapshot.columns.some((column) => !column.autoStart) ? <small>{t('Erstelle zuerst eine Spalte ohne automatischen Agentenstart.')}</small> : null}
              {snapshot.queue.state === 'running' ? <small>{t('Während die Warteschlange läuft, kann eine neue Aufgabe nur in einer manuellen Spalte außerhalb von To Do entstehen. Die Vorschau prüft auch bestehende Karten.')}</small> : null}
              {contentDirty || geometryPending ? <small>{t('Änderungen an der Box zuerst speichern.')}</small> : null}
              <button type="button" className="secondary-button" disabled={busy || promotionBusy || !promoteColumnId || contentDirty || geometryPending} onClick={() => void previewPromotion()}>{promotionBusy ? t('Prüfe…') : t('Übernahmevorschau prüfen')}</button>
              {currentPromotionPreview ? <div className="wb-promotion-preview" aria-label={t('Übernahmevorschau')}><strong>{currentPromotionPreview.title}</strong>{currentPromotionPreview.description ? <p>{currentPromotionPreview.description}</p> : null}
                <dl><div><dt>{t('Board')}</dt><dd>{currentPromotionPreview.mode === 'create' ? t('Neue Aufgabe') : `${t('Bestehende Aufgabe')} · #${currentPromotionPreview.cardId?.slice(0, 8)}`}</dd></div><div><dt>{tx('Spalte')}</dt><dd>{currentPromotionPreview.columnName}</dd></div>{currentPromotionPreview.sourceIdeaId ? <div><dt>{t('Ursprung')}</dt><dd>{t('Ideenraum')}</dd></div> : null}</dl>
                {currentPromotionPreview.synthesisSources?.length ? <div className="wb-promotion-sources"><strong>{t('Quellen der Synthese')}</strong><ul>{currentPromotionPreview.synthesisSources.map((source) => <li key={source.id}><span>{source.title}</span><small>{t(promotionSourceOutcome(source))}</small></li>)}</ul><small>{t('Nur unveränderte offene Eingangsnotizen wechseln nach der Bestätigung zu „Verarbeitet“. Ihre Texte bleiben erhalten.')}</small></div> : null}
                <small>{t('Whiteboard und Board verweisen danach auf dieselbe Karten-ID. Ein Agent wird nicht gestartet.')}</small>
                <button type="button" className="primary-button" disabled={busy || promotionBusy} onClick={() => void promoteNode()}>{currentPromotionPreview.mode === 'create' ? t('Aufgabe anlegen') : t('Mit Karte verbinden')}</button></div> : null}
              {promotionError ? <p className="wb-promotion-error" role="alert">{t.message(promotionError)}</p> : null}</div> : null}
          </div> : null}
          <div className="wb-connect-from-node"><label>{t('Mit Box verbinden')}<select value={connectTargetId} onChange={(event) => setConnectTargetId(event.target.value)}><option value="">{t('Zielbox wählen')}</option>{board.nodes.filter((item) => item.id !== selectedNode.id && !board.edges.some(link => link.sourceId === selectedNode.id && link.targetId === item.id)).map((item) => <option key={item.id} value={item.id}>{visibleNodeTitle(item, cardTitles)}</option>)}</select></label>
            <button className="secondary-button" type="button" disabled={!connector.available || !connectTargetId} onClick={() => connector.flowProps.onConnect({ source: selectedNode.id, target: connectTargetId, sourceHandle: null, targetHandle: null })}>{t('Verbindung entwerfen')}</button></div>
          {selectedNode.reference?.kind === 'file' || selectedNode.reference?.kind === 'folder' ? <section className="wb-impact" aria-label={t('Änderungswirkung')}>
            <h4>{t('Änderungswirkung')}</h4><p>{t(selectedNode.reference.kind === 'file' ? 'Direkte relative Imports zur gespeicherten Datei suchen. Keine Agentenaktion.' : 'Direkte relative Imports zur gespeicherten Ordnerstruktur suchen. Keine Agentenaktion.')}</p>
            <button className="secondary-button" type="button" disabled={impactBusy || busy || draft.referenceKind !== selectedNode.reference.kind || draft.folderPath !== selectedNode.reference.path} onClick={() => void inspectImpact()}>{impactBusy ? t('Prüfe Imports…') : t('Direkte Imports prüfen')}</button>
            {draft.referenceKind !== selectedNode.reference.kind || draft.folderPath !== selectedNode.reference.path ? <p className="wb-impact-note">{t('Verknüpfung zuerst speichern.')}</p> : null}
            {impactError ? <p className="wb-impact-error" role="alert">{t.message(impactError)}</p> : null}
            {impact ? <WhiteboardImpactResult impact={impact} onDraft={suggestImpactCard} /> : null}
            {impactCardDraft && impact?.nodeId === impactCardDraft.nodeId ? <form className="wb-card-form wb-impact-card-form" aria-label={t('Karte aus Importbeleg')} onSubmit={(event) => void createImpactCard(event)}>
              <h4>{t('Kartenentwurf')}</h4><p>{t('Beleg:')} <code>{impactCardDraft.site.path}:{impactCardDraft.site.line}</code> → <code>{impactCardDraft.site.targetPath}</code></p>
              <p className="wb-impact-note">{t('Der Beleg wird vor der Anlage erneut geprüft. Erst der Klick auf „Karte anlegen“ speichert die Aufgabe; ein Agent startet dadurch nicht.')}</p>
              <label>{t('Kartentitel')}<input ref={impactTitleRef} required maxLength={200} value={impactCardDraft.title} onChange={(event) => setImpactCardDraft({ ...impactCardDraft, title: event.target.value })} /></label>
              <label>{t('Auftrag')}<textarea rows={5} maxLength={28000} value={impactCardDraft.description} onChange={(event) => setImpactCardDraft({ ...impactCardDraft, description: event.target.value })} placeholder={t('Was soll geprüft oder geändert werden?')} /></label>
              <label>{tx('Spalte')}<select value={impactCardDraft.columnId} onChange={(event) => setImpactCardDraft({ ...impactCardDraft, columnId: event.target.value })}>{snapshot.columns.filter((column) => !column.autoStart).map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label>
              {snapshot.queue.state === 'running' ? <p className="wb-impact-note" role="status">{t('Warteschlange vor dem Anlegen pausieren.')}</p> : null}
              {!snapshot.columns.some((column) => !column.autoStart) ? <p className="wb-impact-note" role="status">{t('Eine Spalte ohne automatischen Agentenstart anlegen oder einstellen.')}</p> : null}
              <div className="wb-actions"><button className="primary-button" type="submit" disabled={busy || snapshot.queue.state === 'running' || !impactCardDraft.title.trim() || !impactCardDraft.columnId}>{t('Karte anlegen')}</button>
                <button className="secondary-button" type="button" onClick={() => { setImpactCardDraft(null); impactReturnFocus.current?.focus(); }}>{tx('Abbrechen')}</button></div>
            </form> : null}
          </section> : null}</>
        : edge ? <><h3 tabIndex={-1}>{tx('Verbindung')}{edge.planState === 'draft' ? ` · ${tx('Entwurf')}` : ''}</h3><p>{nodeTitleById(edge.sourceId)} → {nodeTitleById(edge.targetId)}</p>
          <dl className="wb-edge-refs"><div><dt>{tx('Von')}</dt><dd>{referenceSummary(t, board.nodes.find((item) => item.id === edge.sourceId), snapshot)}</dd></div><div><dt>{tx('Nach')}</dt><dd>{referenceSummary(t, board.nodes.find((item) => item.id === edge.targetId), snapshot)}</dd></div></dl>
          <label>{t('Bezeichnung, optional')}<input data-wb-field="title" maxLength={120} value={edgeAppearance.label} onChange={(event) => setEdgeAppearance({ ...edgeAppearance, label: event.target.value })} /></label>
          <EdgeAppearancePicker value={edgeAppearance} onChange={(patch) => setEdgeAppearance((current) => ({ ...current, ...patch }))} disabled={busy} />
          <p className="wb-edge-style-note">{t('Linienart und Pfeilrichtung sind nur Darstellung. Eine Startbedingung braucht eine eigene Bestätigung.')}</p>
          <button className="secondary-button" type="button" disabled={busy || edgeAppearance.label === edge.label && edgeAppearance.lineStyle === edge.lineStyle && edgeAppearance.endMarker === edge.endMarker} onClick={saveEdgeAppearance}>{tx('Verbindung speichern')}</button>
          {edge.planState === 'draft' ? <div className="wb-draft-status"><p>{t('Dieser Pfeil ist noch eine Skizze. Beide verbundenen Elemente müssen zuerst im Plan sein.')}</p><button className="secondary-button" type="button" disabled={busy || board.nodes.some((node) => (node.id === edge.sourceId || node.id === edge.targetId) && node.planState === 'draft')} onClick={() => void run(() => window.studio.acceptWhiteboardEdgeDraft({ projectId, edgeId: edge.id, expectedUpdatedAt: edge.updatedAt }))}>{t('Verbindung in Plan übernehmen')}</button></div> : null}
          {edge.runDependency ? <p className="wb-edge-note" role="status">{t('Bestätigte Startabhängigkeit · „{0}“ wartet auf das Ergebnis oder die Freigabe von „{1}“. Wenn du die Linie entfernst, entfällt diese Bedingung.',
            dependencyCardName(edge.runDependency.childCardId), dependencyCardName(edge.runDependency.prerequisiteCardId))}</p>
            : edge.planState === 'accepted' ? <div className="wb-edge-dependency">
              <p className="wb-edge-note">{t('Diese Linie erklärt bisher nur den Plan und beeinflusst keinen Agentenstart.')}</p>
              {board.nodes.find((node) => node.id === edge.sourceId)?.reference?.kind === 'card' &&
                board.nodes.find((node) => node.id === edge.targetId)?.reference?.kind === 'card' ? <>
                <label>{t('Startreihenfolge')}<select value={edgeDependencyDirection} disabled={busy || edgeDependencyBusy} onChange={(event) => { setEdgeDependencyDirection(event.target.value as typeof edgeDependencyDirection); setEdgeDependencyPreview(null); setEdgeDependencyError(''); }}>
                  <option value="source-before-target">{t('Von-Box vor Nach-Box')}</option><option value="target-before-source">{t('Nach-Box vor Von-Box')}</option>
                </select></label>
                <button className="secondary-button" type="button" disabled={busy || edgeDependencyBusy || edgeAppearanceDirty || snapshot.queue.state === 'running'} onClick={() => void reviewEdgeDependency()}>{edgeDependencyBusy ? t('Prüfe…') : t('Startabhängigkeit prüfen')}</button>
                {edgeAppearanceDirty ? <p className="wb-edge-note">{t('Verbindung zuerst speichern.')}</p> : null}
                {currentEdgeDependencyPreview ? <div className="wb-promotion-preview" aria-label={t('Startabhängigkeit übernehmen')}><strong>{currentEdgeDependencyPreview.direction === 'source-before-target' ? currentEdgeDependencyPreview.sourceTitle : currentEdgeDependencyPreview.targetTitle} → {currentEdgeDependencyPreview.direction === 'source-before-target' ? currentEdgeDependencyPreview.targetTitle : currentEdgeDependencyPreview.sourceTitle}</strong>
                  <p>{t('„{0}“ wartet dann auf das Ergebnis oder die Freigabe von „{1}“. Das Bestätigen startet keinen Agenten.',
                    dependencyCardName(currentEdgeDependencyPreview.childCardId), dependencyCardName(currentEdgeDependencyPreview.prerequisiteCardId))}</p>
                  <button type="button" className="primary-button" disabled={busy || edgeDependencyBusy || snapshot.queue.state === 'running'} onClick={() => void confirmEdgeDependency()}>{t('Startabhängigkeit bestätigen')}</button></div> : null}
              </> : <p className="wb-edge-note">{t('Eine Startbedingung ist erst möglich, wenn beide Boxen übernommene Board-Aufgaben sind.')}</p>}
              {edgeDependencyError ? <p className="wb-promotion-error" role="alert">{t.message(edgeDependencyError)}</p> : null}
            </div> : null}
          {edge.cardId ? <><p className="wb-edge-note">{t('Diese Verbindung hat bereits eine Karte. Änderungen an der Karte bleiben im Board.')}</p><button className="secondary-button" type="button" onClick={() => onOpenCard(edge.cardId!)}>{tx('Karte öffnen')}</button></>
            : edge.planState === 'draft' ? null : cardDraft ? <form className="wb-card-form" onSubmit={(event) => void createCard(event)}>
              <p className="wb-edge-note">{t('Die Verbindung und ihre Boxen werden beim Anlegen geprüft. Ihre Verknüpfungen werden als Whiteboard-Bezug auf der Karte gespeichert. Ein Agent startet dadurch nicht.')}</p>
              <label>{t('Kartentitel')}<input required maxLength={200} value={cardDraft.title} onChange={(event) => setCardDraft({ ...cardDraft, title: event.target.value })} /></label>
              <label>{t('Auftrag')}<textarea rows={5} maxLength={29000} value={cardDraft.description} onChange={(event) => setCardDraft({ ...cardDraft, description: event.target.value })} placeholder={t('Ziel und prüfbares Ergebnis beschreiben')} /></label>
              <label>{tx('Spalte')}<select value={cardDraft.columnId} onChange={(event) => setCardDraft({ ...cardDraft, columnId: event.target.value })}>{snapshot.columns.filter((item) => !item.autoStart).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
              {snapshot.queue.state === 'running' ? <p className="wb-edge-note" role="status">{t('Pausiere die Warteschlange vor dem Anlegen der Karte.')}</p> : null}
              {!snapshot.columns.some((item) => !item.autoStart) ? <p className="wb-edge-note" role="status">{t('Für diese Aufgabe zuerst eine Spalte ohne automatischen Agentenstart anlegen.')}</p> : null}
              <div className="wb-actions"><button className="primary-button" type="submit" disabled={busy || snapshot.queue.state === 'running' || !cardDraft.title.trim() || !cardDraft.columnId}>{t('Karte anlegen')}</button><button className="secondary-button" type="button" onClick={() => setCardDraft(null)}>{tx('Abbrechen')}</button></div>
            </form> : <button className="secondary-button" type="button" disabled={busy} onClick={suggestCard}><Plus size={14} /> {t('Kartenentwurf aus Verbindung')}</button>}
          <button className="secondary-button wb-danger" type="button" disabled={busy || edgeDependencyBusy} onClick={deleteEdge}>
            <Trash2 size={14} /> {edge.runDependency ? t('Verbindung und Startbedingung entfernen') : tx('Verbindung entfernen')}
          </button></>
        : board.nodes.length === 0 ? <section className="wb-source-inspector"><h3>{t('Leere Arbeitsfläche')}</h3>
          <p>{automaticMapBusy ? t('Branchloom liest die versionierten Projektpfade. Es werden keine Dateien verändert.') : t('Du kannst eine eigene Box anlegen oder die Projektstruktur aus Git prüfen.')}</p>
          {automaticMapError ? <p className="wb-source-warning" role="status">{t('Git-Vorschau nicht verfügbar: {0}', t.message(automaticMapError))}</p> : null}
        </section>
        : <><h3>{tx('Arbeitsfläche')}</h3><p>{t('Box anklicken und bearbeiten. Eine Verbindung direkt zwischen den Griffen ziehen oder an einer ausgewählten Box per Tastatur vorbereiten. „Bereich wählen“ markiert mehrere Quellen für eine Erklärung.')}</p>
          {board.edges.length ? <div className="wb-edge-list"><h4>{tx('Verbindungen')}</h4>{board.edges.map((item) => <button className="secondary-button wb-edge-list-item" type="button" key={item.id} onClick={() => { if (!mayLeaveNode()) return; setSelectedEdge(item.id); setCardDraft(null); }}><span>{nodeTitleById(item.sourceId)} → {nodeTitleById(item.targetId)}</span><small>{item.cardId ? t('Karte vorhanden') : tx('Öffnen')}</small></button>)}</div> : null}</>}
      </aside> : null}
    </div>
    {mapProposal ? <RepoMapPreview proposal={mapProposal} busy={mapBusy} error={mapError} onClose={() => { setMapProposal(null); setMapError(''); }} onAccept={(ids) => void acceptMap(ids)} /> : null}
    <p className="sr-only" aria-live="polite">{boardId ? levelText.opened(levels.path.at(-1)!.title) : ''}</p>
  </div>;
}

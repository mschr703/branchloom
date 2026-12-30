import { boardCount, boardLabels } from '../board-language';
import { knownFilters, matchesKnown, type KnownFilter } from '../idea-filters';
import { groupIdeas, ideaGroupings, readIdeaSorting, saveIdeaSorting, type IdeaGrouping } from '../idea-groups';
import { useUiLanguage } from '../ui-language';
import { ActiveFilters, FilterChoice } from './FilterMenu';
import { hasSelectionTalk } from '../idea-selection-talks';
import { awaitingIdeaAnswer, useIdeaQuestion } from '../idea-questions';
import { talkStore } from '../talk-store';
import { ideaFilters } from './IdeaFilters';
import { ideasCopy } from './ideas-language';
import { ideaPlacement, ideaRoomPhrases } from './idea-room-phrases-language';
import { failureText } from '../failure-text';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowDownToLine, ArrowRight, ArrowUp, GripVertical, X } from 'lucide-react';
import type { DraftTurn } from '../../shared/task-draft';
import { compareIdeas, currentIdeaPlacement, IDEA_NOTES_LIMIT, ideaText, ideaTextParts, titleFromNote, type Idea, type IdeaCategory, type IdeaReply, type IdeaSort } from '../../shared/ideas';
import type { IdeaCardConversionPreview, ProjectSnapshot } from '../../shared/types';
import { languageLocale, type LanguagePreference } from '../language';
import type { Mutate } from './shared';
import { ProjectPlanningButton } from './ProjectPlanning';
import { planningText } from './project-planning-language';
import { TrelloImportPanel } from './TrelloImportPanel';
import { IdeaGroups } from './IdeaGroups';
import { IdeaMatchPanel } from './IdeaMatchPanel';
import { IdeaSplitPanel } from './IdeaSplitPanel';
import { IdeaTransferUndo } from './IdeaTransferUndo';
import { IdeaSelectionDiscussion, type ReviewedDiscussion, type SelectionQuestion } from './IdeaSelectionDiscussion';
import { ConversationPlanButton } from './ConversationPlan';
import { taskText } from './idea-task-language';
import { IdeaComposer, IdeaTurns } from './IdeaComposer';
import { BrainstormConversation, hasNoteTalk, useBrainstorm } from './BrainstormConversation';
import { IdeaTaskPlan, type StarterPlan } from './IdeaTaskPlan';
import { BRAINSTORM_QUESTION } from '../../shared/brainstorm';
import type { PlanningView } from './ProjectViewTabs';
import { HostedDraftPreview } from './HostedDraftPreview';
import { placeIdeaOnWhiteboard } from '../idea-whiteboard';
import './ideas.css';

type Draft = Pick<Idea, 'id' | 'title' | 'body' | 'category' | 'turns' | 'cardId'>;
const emptyDraft = (): Draft => ({ id: '', title: '', body: '', category: 'idea', turns: [], cardId: null });
const categories: IdeaCategory[] = ['idea', 'backlog', 'roadmap'];
/** To compare only. A text field turns stored Windows line endings into plain ones, that alone is no change. */
const signature = (value: Draft): string => JSON.stringify({ ...value, body: value.body.replace(/\r\n?/g, '\n') });
const IDEA_DRAG_TYPE = 'application/x-branchloom-idea';
const NOTES_PER_PAGE = 24;
const lowerHalf = ({ currentTarget, clientY }: React.DragEvent): boolean => {
  const { top, height } = currentTarget.getBoundingClientRect();
  return clientY >= top + height / 2;
};
/** Unaccepted suggestions stay private to this window and to one revision of a note. */
const answers = talkStore<{
  suggestion?: Pick<IdeaReply, 'suggestedTitle' | 'suggestedBody' | 'suggestedCategory'>;
  delivery?: { before: DraftTurn[]; turns: DraftTurn[]; stored: boolean };
}>({});
const waitingNotes = new Map<string, string>();
const roomFor = (item: Idea) => 'note:' + JSON.stringify([item.projectId, item.id, item.updatedAt]);
function draftOf({ id, title, body, category, turns, cardId }: Idea): Draft {
  return { id, title, body, category, turns, cardId };
}
type IdeaStage = 'open' | 'processed' | 'merged' | 'all';
/** The notes that were checked last, by project. */
const lastChecked = new Map<string, string[]>();
/** The talk about checked notes stays in this window, so its notes are checked again on return. Without a talk nothing is. */
function notesInTalk(projectId: string, ideas: Idea[]): string[] {
  const ids = lastChecked.get(projectId) ?? [];
  const notes = ids.flatMap((id) => ideas.filter((item) => item.id === id && stageOf(item) === 'open'));
  return notes.length === ids.length && (notes.length === 1 ? hasNoteTalk(projectId, notes[0]!) : hasSelectionTalk(projectId, ids)) ? ids : [];
}
const stageOf = (item: Idea): Exclude<IdeaStage, 'all'> => item.cardId ? 'processed' : item.mergedIntoIdeaId ? 'merged' : item.acceptedPlanNodeId ? 'processed' : 'open';

function synthesisSourceOutcome(source: NonNullable<IdeaCardConversionPreview['synthesisSources']>[number], t: typeof ideasCopy.de): string {
  if (source.currentDisposition === 'missing') return t.gone;
  if (source.currentDisposition === 'processed') return t.alreadyDone;
  if (source.currentDisposition === 'merged') return t.alreadyLinked;
  return source.currentUpdatedAt === source.reviewedUpdatedAt
    ? t.withCard : t.changed;
}

export { titleFromNote };

export function noteExcerpt(item: Pick<Idea, 'title' | 'body' | 'trelloList'>): string {
  const body = ideaText(item).trim();
  return item.title === titleFromNote(body) ? body.split(/\r?\n/).slice(1).join('\n').trim() : body;
}

export function ideaFromDrop(ideas: Idea[], projectId: string, id: string): Idea | null {
  return ideas.find((item) => item.id === id && item.projectId === projectId) ?? null;
}

interface Props { starterPlan?: StarterPlan; onPlanApplied?: () => unknown; workspaceId?: string; snapshot: ProjectSnapshot; mutate: Mutate; onOpenCard: (id: string) => void; onOpenWhiteboard?: (nodeId: string) => void; openIdeaId?: string | null; openPlacement?: NonNullable<IdeaReply['suggestedPlacement']> | null; onIdeaOpened?: () => void; onNavigate?: (view: PlanningView) => void; onOpenAgents?: () => void; registerLeaveGuard?: (guard: () => boolean) => () => void; language?: LanguagePreference }

export function IdeasView({ starterPlan, onPlanApplied, workspaceId, snapshot, mutate, onOpenCard, onOpenWhiteboard, openIdeaId, openPlacement, onIdeaOpened, onNavigate, onOpenAgents, registerLeaveGuard, language: explicitLanguage }: Props) {
  const uiLanguage = useUiLanguage();
  const language = explicitLanguage ?? uiLanguage;
  const t = ideasCopy[language];
  const told = (reason: unknown) => ideaRoomPhrases.message(language, reason);
  const locale = languageLocale(language);
  const p = planningText(language, true);
  const knownText = ({ review, labels }: Idea) => [review?.kind && p(review.kind), review?.area, review?.priority && boardLabels(language)(review.priority), labels].filter(Boolean).join(' · ');
  const projectId = snapshot.project.id;
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [baseline, setBaseline] = useState(signature(emptyDraft()));
  const [filter, setFilter] = useState<IdeaCategory | 'all'>('all');
  const [stage, setStage] = useState<IdeaStage>('open');
  /** Everything, own notes only, or one Trello list by its name. */
  const [source, setSource] = useState<'all' | 'own' | { list: string }>('all');
  const [known, setKnown] = useState<KnownFilter>('all');
  /** Until the person chooses, several lists stand apart, and an arranged collection opens in its own order. */
  const [chosenSort, setSort] = useState(() => readIdeaSorting(projectId));
  const groupings = useMemo(() => ideaGroupings(ideas), [ideas]);
  const ownOrder = ideas.some((item) => item.position !== undefined);
  const sort: IdeaSort | IdeaGrouping = [...groupings, 'recent', 'own'].find((value) => value === chosenSort) as IdeaSort | undefined
    ?? groupings.find((value) => value === 'list') ?? (ownOrder ? 'own' : 'recent');
  const by = sort === 'own' || sort === 'recent' ? undefined : sort;
  const [dropPlace, setDropPlace] = useState<{ id: string; after: boolean } | null>(null);
  const [placed, setPlaced] = useState('');
  /** Right after a transfer the way back is also offered where the person is looking. */
  const [justTransferred, setJustTransferred] = useState(false);
  const [noteProblem, setNoteProblem] = useState<{ id: string; text: string } | null>(null);
  const moving = useRef(false);
  const focusMoved = useRef<{ id: string; step: 'up' | 'down' } | null>(null);
  const report = useRef<HTMLParagraphElement>(null);
  const shelf = useRef<HTMLElement>(null);
  const [query, setQuery] = useState('');
  const [writing, setWriting] = useState(false);
  const [page, setPage] = useState(1);
  const [message, setMessage] = useState('');
  const [selectionQuestion, setSelectionQuestion] = useState<SelectionQuestion>();
  // Only an unsent question can be lost when navigating away. Both states block planning.
  const selectionMessagePending = selectionQuestion === 'editing';
  const [reviewedDiscussion, setReviewedDiscussion] = useState<ReviewedDiscussion>();
  const [columnId, setColumnId] = useState(snapshot.columns.find((item) => !item.autoStart && item.name.toLocaleLowerCase('de-DE') === 'to do')?.id
    ?? snapshot.columns.find((item) => !item.autoStart)?.id ?? '');
  const [placement, setPlacement] = useState('end');
  const [loading, setLoading] = useState(true);
  const [ideasLoadFailed, setIdeasLoadFailed] = useState(false);
  const [saving, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [taskError, setTaskError] = useState('');
  const [notice, setNotice] = useState('');
  const [savedNotice, setSavedNotice] = useState('');
  const [conversionPreview, setConversionPreview] = useState<IdeaCardConversionPreview | null>(null);
  const [showTrelloImport, setShowTrelloImport] = useState(false);
  const [selectedIdeaIds, setSelectedIdeaIds] = useState<string[]>([]);
  const [draggingIdeaId, setDraggingIdeaId] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const messageField = useRef<HTMLTextAreaElement>(null);
  const panel = useRef<HTMLElement>(null);
  const freeTalk = useMemo(() => ({ role: 'ideas' as const, projectId }), [projectId]);
  const openedId = useRef('');
  /** A note that is opened from elsewhere. Its group unfolds, so the open block is in view. */
  const reveal = useRef<string>(undefined);
  const noteField = useRef<HTMLTextAreaElement>(null);
  const conversionPreviewField = useRef<HTMLElement>(null);
  const activeProject = useRef(true);
  const handledOpenId = useRef<string | null>(null);
  const dirty = signature(draft) !== baseline;
  const contextNote = selectedIdeaIds.length === 1 ? ideas.find(item => item.id === selectedIdeaIds[0]) : undefined;
  const contextDirty = Boolean(contextNote && contextNote.id === draft.id && dirty);
  const brainstorm = useBrainstorm({ projectId, ...(contextNote ? { note: { id: contextNote.id, updatedAt: contextNote.updatedAt } } : {}) },
    setBusy, async feature => {
      const saved = await window.studio.saveIdea({ projectId, createToken: feature.id, title: feature.title.trim(),
        body: feature.body.trim(), category: 'backlog', turns: [] });
      setIdeas(items => [saved, ...items.filter(item => item.id !== saved.id)]);
      setStage('open'); setFilter('all'); setSource('all'); setKnown('all'); setQuery(''); setPage(1);
      return saved.id;
    });
  const selectedIdea = ideas.find((item) => item.projectId === projectId && item.id === draft.id);
  const selectedLocked = Boolean(selectedIdea && stageOf(selectedIdea) !== 'open');
  /** The open note has its own conversation, unless somebody has selected notes for a joint one. */
  const noteKey = selectedIdea && !selectedLocked && !selectedIdeaIds.length ? roomFor(selectedIdea) : '';
  const noteChat = !!noteKey;
  const noteQuestion = useIdeaQuestion(noteKey);
  const { suggestion, delivery } = answers.use(noteKey);
  const currentQuestion = noteChat ? noteQuestion : brainstorm.question;
  const busy = saving || currentQuestion.pending;
  useLayoutEffect(() => registerLeaveGuard?.(() => !saving && !currentQuestion.choosing && (!(dirty || message.trim() || selectionMessagePending)
    || window.confirm(t.discard))),
  [registerLeaveGuard, saving, currentQuestion.choosing, dirty, message, selectionMessagePending, t]);
  useLayoutEffect(() => {
    if (!conversionPreview) return;
    conversionPreviewField.current?.focus({ preventScroll: true });
    conversionPreviewField.current?.scrollIntoView?.({ block: 'center' });
  }, [conversionPreview]);
  const manualColumns = snapshot.columns.filter((column) => !column.autoStart);
  const selectedColumnId = manualColumns.some((column) => column.id === columnId) ? columnId : manualColumns[0]?.id ?? '';
  const columnCards = snapshot.cards.filter((card) => card.columnId === selectedColumnId && !card.archivedAt);
  const selectedPlacement = placement === 'start' ? 'start' : placement.startsWith('after:')
    && columnCards.some((card) => card.id === placement.slice(6)) ? placement : 'end';
  const afterCardId = selectedPlacement === 'start' ? null : selectedPlacement === 'end' ? undefined : selectedPlacement.slice(6);
  const placementInput = afterCardId === undefined ? {} : { afterCardId };
  const review = reviewedDiscussion?.projectId === projectId && reviewedDiscussion.selected === selectedIdeaIds ? reviewedDiscussion : undefined;
  const planIds = noteChat ? [draft.id] : review?.reviewed ?? selectedIdeaIds;
  const noteDiscussion = draft.turns.map(turn => turn.text).join('\n\n');
  const handoff = noteChat || selectedIdeaIds.length >= 2
    ? { ...brainstorm.handoff, discussion: noteChat ? noteDiscussion : review?.discussion ?? '' }
    : !draft.id || contextNote ? brainstorm.handoff : undefined;
  const planBlocked = busy || dirty || loading || !!selectionQuestion || !!message.trim();
  const canSaveAndPlan = !snapshot.team && !draft.id && !selectedIdeaIds.length && dirty && !loading && !selectionQuestion &&
    !message.trim() && Boolean(draft.body.trim() || draft.title.trim());
  const savingNote = useRef<symbol | undefined>(undefined);
  useLayoutEffect(() => () => { savingNote.current = undefined; }, [projectId]);
  async function refreshTransfer() {
    setConversionPreview(null); setJustTransferred(true);
    await Promise.all([reloadIdeas(), onPlanApplied?.()]);
  }
  const afterPlanning = selectedIdeaIds.length >= 2 ? refreshTransfer : onPlanApplied;
  const notesPlan = !snapshot.team && <IdeaTaskPlan scope={{ projectId }} inRoom chosen={planIds} handoff={handoff}
    disabled={planBlocked} onApplied={afterPlanning} onOpenCard={onOpenCard} />;
  useLayoutEffect(() => () => {
    if (noteKey && awaitingIdeaAnswer(noteKey)) waitingNotes.set(projectId, noteKey);
  }, [projectId, noteKey]);
  useLayoutEffect(() => {
    if (!delivery) return;
    answers.change(noteKey, { delivery: undefined });
    // The note may already have loaded the stored answer, or a more recent conversation.
    if (JSON.stringify(delivery.before) !== JSON.stringify(draft.turns)) return;
    const { turns, stored } = delivery;
    setDraft(old => ({ ...old, turns }));
    if (stored) {
      // Keep other edits dirty. The conversation itself is already saved.
      setBaseline(saved => signature({ ...JSON.parse(saved) as Draft, turns }));
      setIdeas(items => items.map(item => roomFor(item) === noteKey ? { ...item, turns } : item));
    }
  }, [noteKey, delivery, draft.turns]);
  const savedPlacementDraft = selectedIdea?.placementDraft ?? null;
  const savedPlacementColumn = savedPlacementDraft && snapshot.columns.find((item) => item.id === savedPlacementDraft.columnId && !item.autoStart);
  const savedPlacementAnchor = savedPlacementDraft && snapshot.cards.find((item) => item.id === savedPlacementDraft.afterCardId
    && item.columnId === savedPlacementDraft.columnId && !item.archivedAt);
  const savedPlacementCurrent = Boolean(savedPlacementDraft && savedPlacementColumn && savedPlacementAnchor
    && currentIdeaPlacement(savedPlacementDraft, snapshot));
  const mergedIntoIdeaId = selectedIdea?.mergedIntoIdeaId ?? null;
  const acceptedPlanNodeId = selectedIdea?.acceptedPlanNodeId ?? null;
  const stageCounts = useMemo(() => ({
    open: ideas.filter((item) => stageOf(item) === 'open').length,
    processed: ideas.filter((item) => stageOf(item) === 'processed').length,
    merged: ideas.filter((item) => stageOf(item) === 'merged').length,
  }), [ideas]);
  const trelloLists = useMemo(() => {
    const counts = new Map<string, number>();
    let own = 0;
    for (const item of ideas) {
      const shown = stage === 'all' || stageOf(item) === stage ? 1 : 0;
      if (item.trelloList) counts.set(item.trelloList, (counts.get(item.trelloList) ?? 0) + shown);
      else own += shown;
    }
    return { own, items: [...counts].sort(([a], [b]) => a.localeCompare(b, locale)) };
  }, [ideas, stage, locale]);
  const knownOptions = useMemo(() => knownFilters(ideas, (item) => stage === 'all' || stageOf(item) === stage, known, locale), [ideas, stage, known, locale]);
  const arrange = useMemo(() => (items: Idea[]) => {
    const term = query.trim().toLocaleLowerCase('de-DE');
    const matching = items.filter((item) => (stage === 'all' || stageOf(item) === stage)
      && (source === 'all' || (source === 'own' ? !item.trelloList : item.trelloList === source.list))
      && (filter === 'all' || item.category === filter) && matchesKnown(item, known)
      && (!term || `${item.title} ${item.body} ${item.review?.area ?? ''}`.toLocaleLowerCase('de-DE').includes(term)));
    return sort === 'own' || by && ownOrder ? matching.sort(compareIdeas('own')) : matching;
  }, [stage, source, filter, known, query, sort, ownOrder]);
  const visible = useMemo(() => arrange(ideas), [arrange, ideas]);
  const categoryOptions = categories.map((value) => ({ value, name: t[value] }));
  const filters = ideaFilters({ language, known, options: knownOptions, onKnown(value) { setKnown(value); setPage(1); },
    source: typeof source === 'string' ? source : 'list:' + source.list, onSource(value) { setSource(value === 'all' || value === 'own' ? value : { list: value.slice(5) }); setPage(1); },
    sources: trelloLists.items.length ? [{ value: 'own', name: t.own, count: trelloLists.own }, ...trelloLists.items.map(([name, count]) => ({ value: 'list:' + name, name, count }))] : [],
    more: { active: { field: t.area, name: filter === 'all' ? '' : t[filter], clear: () => { setFilter('all'); setPage(1); } },
      control: <FilterChoice language={language} name={t.area} label={t.area} value={filter === 'all' ? '' : filter} options={categoryOptions}
        onChange={(value) => { setFilter(value || 'all'); setPage(1); }} /> } });
  const filtered = filters.active.length > 0 || Boolean(query.trim());
  const groups = useMemo(() => {
    if (!by) return undefined;
    // Lists stand as they were collected, so an edited idea never moves its whole list. What was written here comes first.
    const collected = [...ideas].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || (a.trelloList ?? '').localeCompare(b.trelloList ?? ''));
    const all = groupIdeas(visible, by, collected);
    return by === 'list' ? [...all.filter((group) => !group.key), ...all.filter((group) => group.key)] : all;
  }, [visible, by, ideas]);
  const groupName = (key: string) => by === 'list' ? key || t.own : by === 'kind' ? key ? p(key as 'task') : t.unsorted : key ? boardLabels(language)(key as 'high') : t.noPriority;
  const totalPages = Math.max(1, Math.ceil(visible.length / NOTES_PER_PAGE));
  const currentPage = Math.min(page, totalPages);
  const shown = visible.slice((currentPage - 1) * NOTES_PER_PAGE, currentPage * NOTES_PER_PAGE);

  useEffect(() => {
    let active = true;
    activeProject.current = true; setBusy(false);
    const blank = emptyDraft();
    setDraft(blank); setBaseline(signature(blank)); setSelectedIdeaIds([]); setMessage(''); setLoading(true); setIdeasLoadFailed(false); setConversionPreview(null); setPlacement('end');
    setStage('open'); setFilter('all'); setSource('all'); setKnown('all'); setSort(readIdeaSorting(projectId)); setPlaced(''); setQuery(''); setPage(1); setWriting(false);
    window.studio.ideas(projectId).then(items => {
      if (!active) return;
      setIdeas(items);
      const waiting = waitingNotes.get(projectId);
      waitingNotes.delete(projectId);
      if (openIdeaId || starterPlan) return;
      const note = waiting && items.find(item => stageOf(item) === 'open' && roomFor(item) === waiting);
      if (note) {
        const next = draftOf(note);
        setDraft(next); setBaseline(signature(next));
      } else setSelectedIdeaIds(notesInTalk(projectId, items));
    })
      .catch((reason: unknown) => { if (active) { setIdeasLoadFailed(true); setError(failureText(reason)); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; activeProject.current = false; };
  }, [projectId]);

  useEffect(() => { if (!loading && !ideasLoadFailed) lastChecked.set(projectId, selectedIdeaIds); }, [loading, ideasLoadFailed, projectId, selectedIdeaIds]);

  useEffect(() => { setConversionPreview(null); }, [draft.id, draft.title, draft.body, selectedColumnId, selectedPlacement, acceptedPlanNodeId]);

  useEffect(() => {
    setSelectedIdeaIds((current) => {
      const stillOpen = current.filter((id) => ideas.some((item) => item.id === id && stageOf(item) === 'open'));
      return stillOpen.length === current.length ? current : stillOpen;
    });
  }, [ideas]);

  useEffect(() => {
    if (!openIdeaId) { handledOpenId.current = null; return; }
    if (loading || busy || handledOpenId.current === openIdeaId) return;
    handledOpenId.current = openIdeaId;
    if (ideasLoadFailed) { onIdeaOpened?.(); return; }
    const item = ideas.find((entry) => entry.id === openIdeaId && entry.projectId === projectId);
    if (!item) {
      setError(t.missing);
      onIdeaOpened?.();
      return;
    }
    if ((dirty || message.trim() || selectionMessagePending)
      && !window.confirm(t.discard)) {
      setError(t.kept);
      onIdeaOpened?.();
      return;
    }
    const next = draftOf(item);
    setDraft(next); setBaseline(signature(next)); setMessage(''); setConversionPreview(null);
    const suggestedColumn = openPlacement && snapshot.columns.find((column) => column.id === openPlacement.columnId && !column.autoStart);
    const suggestedCard = openPlacement && snapshot.cards.find((card) => card.id === openPlacement.afterCardId
      && card.columnId === openPlacement.columnId && !card.archivedAt);
    const suggestedOrderCurrent = currentIdeaPlacement(openPlacement, snapshot);
    if (suggestedColumn && suggestedCard && suggestedOrderCurrent && !item.cardId && !item.acceptedPlanNodeId) {
      setColumnId(suggestedColumn.id); setPlacement(`after:${suggestedCard.id}`);
      setNotice(t.placement);
    } else {
      setPlacement('end');
      setNotice(openPlacement ? t.stale : '');
    }
    const targetStage = stageOf(item) === 'processed' ? 'processed' : 'all';
    setError(''); setTaskError(''); setSavedNotice(''); setStage(targetStage); setFilter('all'); setSource('all'); setKnown('all'); setQuery('');
    const listed = sort === 'own' ? [...ideas].sort(compareIdeas('own')) : ideas;
    setPage(Math.floor((targetStage === 'processed' ? listed.filter((entry) => stageOf(entry) === 'processed') : listed).indexOf(item) / NOTES_PER_PAGE) + 1);
    onIdeaOpened?.();
    bringIntoView(item.id);
  }, [openIdeaId, openPlacement, loading, ideasLoadFailed, ideas, projectId, onIdeaOpened, snapshot.cards, snapshot.columns,
    busy, dirty, message, selectionMessagePending]);

  function bringIntoView(id: string) {
    reveal.current = id;
    requestAnimationFrame(() => {
      block(id)?.scrollIntoView?.({ block: 'nearest' });
      noteField.current?.focus({ preventScroll: true });
    });
  }
  const block = (id: string) => [...shelf.current?.querySelectorAll<HTMLElement>('[data-idea]') ?? []].find((item) => item.dataset.idea === id);

  useLayoutEffect(() => {
    if (draft.id && draft.id !== openedId.current) panel.current?.focus({ preventScroll: true });
    else if (!draft.id && openedId.current) {
      if (writing) noteField.current?.focus();
      else block(openedId.current)?.querySelector<HTMLElement>('.ideas-note-open')?.focus();
    }
    openedId.current = draft.id;
  }, [draft.id]);

  function clearReports() { setError(''); setTaskError(''); setNoteProblem(null); setNotice(''); setSavedNotice(''); }

  // The list can be long, and what failed may have been started below it.
  useEffect(() => { if (error) report.current?.scrollIntoView?.({ block: 'nearest' }); }, [error]);

  function switchTo(item?: Idea, write = !item): boolean {
    if (busy) return false;
    if ((dirty || message.trim() || selectionMessagePending)
      && !window.confirm(t.discard)) return false;
    const next = item ? draftOf(item) : emptyDraft();
    setDraft(next);
    setBaseline(signature(next));
    setMessage('');
    clearReports();
    setConversionPreview(null);
    setWriting(write);
    return true;
  }

  /** The open note is discussed as it stands in its fields. */
  function openDiscussion(item: Idea) {
    if (item.projectId !== projectId || stageOf(item) !== 'open') return;
    if (item.id === draft.id ? selectionMessagePending && !window.confirm(t.discardMessage) : !switchTo(item)) return;
    setSelectedIdeaIds([]);
    requestAnimationFrame(() => messageField.current?.focus());
  }

  useLayoutEffect(() => {
    const moved = focusMoved.current;
    if (!moved) return;
    const buttons = [...shelf.current?.querySelectorAll<HTMLButtonElement>('[data-move]') ?? []].filter((button) => button.dataset.move === moved.id);
    if (!buttons.length) return;
    focusMoved.current = null;
    (buttons.find((button) => button.dataset.step === moved.step && !button.disabled) ?? buttons.find((button) => !button.disabled))?.focus();
  });

  /** Mouse, buttons and keys end here. The note goes next to a note that is shown, so a filter never hides the result. */
  async function moveIdea(item: Idea, target: Idea | undefined, after: boolean, step?: 'up' | 'down') {
    if (busy || moving.current || !target || target.id === item.id) return;
    moving.current = true; setNoteProblem(null);
    try {
      await window.studio.orderIdea({ projectId, ideaId: item.id, targetId: target.id, after });
      const next = await window.studio.ideas(projectId);
      if (!activeProject.current) return;
      const index = arrange(next).findIndex((entry) => entry.id === item.id);
      if (step) { focusMoved.current = { id: item.id, step }; if (index >= 0) setPage(Math.floor(index / NOTES_PER_PAGE) + 1); }
      setIdeas(next);
      setPlaced(t.placed.replace(/\{(title|n|total)\}/g, (_, name) => name === 'title' ? item.title : String(name === 'n' ? index + 1 : visible.length)));
    } catch (reason) { setPlaced(''); setNoteProblem({ id: item.id, text: failureText(reason) }); }
    finally { moving.current = false; }
  }

  function moveKey(event: React.KeyboardEvent, item: Idea) {
    const index = visible.indexOf(item);
    const target = { ArrowUp: visible[index - 1], ArrowDown: visible[index + 1], Home: visible[0], End: visible.at(-1) }[event.key];
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const down = event.key === 'ArrowDown' || event.key === 'End';
    void moveIdea(item, target, down, down ? 'down' : 'up');
  }

  function toggleIdeaSelection(item: Idea) {
    if (busy || stageOf(item) !== 'open') return;
    if ((message.trim() || selectionMessagePending) && !window.confirm(t.discardMessage)) return;
    setSelectedIdeaIds((current) => current.includes(item.id) ? current.filter((id) => id !== item.id) : [...current, item.id]);
    setMessage('');
  }

  function clearIdeaSelection() {
    if ((selectionMessagePending || message.trim()) && !window.confirm(t.discardMessage)) return;
    setMessage('');
    setSelectedIdeaIds([]);
  }

  function dropIdea(event: React.DragEvent<HTMLElement>) {
    event.preventDefault();
    setDropActive(false);
    setDraggingIdeaId(null);
    const id = event.dataTransfer.getData(IDEA_DRAG_TYPE);
    const item = ideaFromDrop(ideas, projectId, id);
    if (item) openDiscussion(item);
  }

  function submitNote(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save();
  }

  async function save(forPlan = false) {
    if (busy || savingNote.current || selectedLocked || !draft.title.trim() && !draft.body.trim()) return;
    if (forPlan && !canSaveAndPlan) return;
    if (selectionMessagePending && !window.confirm(t.discardMessage)) return;
    const token = savingNote.current = Symbol();
    setBusy(true); clearReports(); setConversionPreview(null);
    try {
      const saved = await window.studio.saveIdea({ projectId, id: draft.id || undefined, title: draft.title.trim() || titleFromNote(draft.body), body: draft.body, category: draft.category, turns: draft.turns });
      if (savingNote.current !== token || saved.projectId !== projectId) return;
      if (noteKey && saved.id === draft.id) {
        const savedKey = roomFor(saved);
        const suggestion = answers.get(noteKey)?.suggestion;
        if (suggestion && savedKey !== noteKey) answers.change(savedKey, { suggestion });
        noteQuestion.onNoteSaved(savedKey);
      }
      const next: Draft = { id: saved.id, title: saved.title, body: saved.body, category: saved.category, turns: saved.turns, cardId: saved.cardId };
      if (draft.id) { setDraft(next); setBaseline(signature(next)); }
      else { const blank = emptyDraft(); setDraft(blank); setBaseline(signature(blank)); }
      setSavedNotice(t.savedLocal);
      const refreshed = await window.studio.ideas(projectId);
      if (savingNote.current !== token) return;
      setIdeas(refreshed);
      if (!forPlan) { setSelectedIdeaIds([]); return; }
      const entry = refreshed.find(item => item.id === saved.id && item.projectId === projectId);
      if (!entry || stageOf(entry) !== 'open' || entry.updatedAt !== saved.updatedAt ||
          entry.title !== saved.title || entry.body !== saved.body) {
        setError(taskText(language)('noteChanged'));
        return;
      }
      setSelectedIdeaIds([entry.id]);
      return entry.id;
    } catch (reason) { if (savingNote.current === token) setError(failureText(reason)); }
    finally {
      if (savingNote.current === token) { savingNote.current = undefined; setBusy(false); }
    }
  }

  async function askNote(text: string, isCurrent: () => boolean) {
    if (busy || !noteChat || !text) return;
    const question: DraftTurn = { role: 'user', text, sentAt: new Date().toISOString() };
    const next = [...draft.turns.slice(-10), question];
    while (next.length > 1 && next.reduce((size, turn) => size + turn.text.length, 0) > 16_000) next.shift();
    clearReports();
    try {
      const answer = await window.studio.discussIdea({ projectId, ideaId: draft.id, turns: next.map(({ role, text }) => ({ role, text })),
        title: draft.title, body: draft.body, category: draft.category });
      if (!isCurrent()) return;
      const kept = answer.turns, turns = kept ?? [...draft.turns, question, { role: 'assistant' as const, text: answer.reply, sentAt: new Date().toISOString() }];
      const { suggestedTitle, suggestedBody, suggestedCategory } = answer;
      answers.change(noteKey, { suggestion: { suggestedTitle, suggestedBody, suggestedCategory },
        delivery: { before: draft.turns, turns, stored: !!kept } });
    } catch (reason) { return told(failureText(reason)); }
  }

  async function reviewConversion() {
    if (busy || !draft.id || dirty || draft.cardId || acceptedPlanNodeId) return;
    setBusy(true); clearReports(); setConversionPreview(null);
    try { setConversionPreview(await window.studio.previewIdeaCardConversion({ projectId, ideaId: draft.id, columnId: selectedColumnId, ...placementInput })); }
    catch (reason) { setTaskError(failureText(reason)); }
    finally { setBusy(false); }
  }

  async function convert() {
    if (busy || !draft.id || dirty || draft.cardId || acceptedPlanNodeId || !conversionPreview
      || conversionPreview.ideaId !== draft.id || conversionPreview.requestedColumnId !== selectedColumnId
      || conversionPreview.mode === 'create' && conversionPreview.afterCardId !== afterCardId) return;
    setBusy(true); clearReports();
    try {
      const card = await mutate(() => window.studio.convertIdeaToCard({ projectId, ideaId: draft.id, columnId: selectedColumnId, ...placementInput,
        previewToken: conversionPreview.previewToken }));
      if (!card) { setTaskError(t.createError); return; }
      const refreshed = await window.studio.ideas(projectId);
      setIdeas(refreshed);
      const selected = refreshed.find((item) => item.id === draft.id);
      if (selected) {
        const next = draftOf(selected);
        setDraft(next); setBaseline(signature(next));
      }
      setNotice(conversionPreview.mode === 'link' ? t.linkedCard.replace('{id}', () => card.id)
        : t.created);
      setStage('processed'); setPage(1);
    } catch (reason) { setTaskError(failureText(reason)); }
    finally { setConversionPreview(null); setBusy(false); }
  }

  const [preview, setPreview] = useState<{ workspaceId: string; idea: Idea } | null>(null);
  async function placeOnWhiteboard(item: Idea) {
    if (busy || !onOpenWhiteboard || item.projectId !== projectId) return;
    if (!canLeaveForWhiteboard(item)) return;
    if (workspaceId) {
      setPreview({ workspaceId, idea: item });
      return;
    }
    setBusy(true); clearReports();
    try {
      const placed = await placeIdeaOnWhiteboard(window.studio, projectId, item, () => activeProject.current);
      if (!activeProject.current) return;
      onOpenWhiteboard(placed.id);
    } catch (reason) { if (activeProject.current) setNoteProblem({ id: item.id, text: failureText(reason) }); }
    finally { if (activeProject.current) setBusy(false); }
  }

  function canLeaveForWhiteboard(item: Idea): boolean {
    if (dirty && item.id === draft.id) { setError(t.saveChanges); return false; }
    return !(dirty || message.trim() || selectionMessagePending)
      || window.confirm(t.discard);
  }

  function openAcceptedPlanSource(item: Idea) {
    if (busy || !onOpenWhiteboard || !item.acceptedPlanNodeId || item.projectId !== projectId) return;
    if (canLeaveForWhiteboard(item)) onOpenWhiteboard(item.acceptedPlanNodeId);
  }

  function openSynthesisDraft(saved: Idea) {
    const next: Draft = { id: saved.id, title: saved.title, body: saved.body,
      category: saved.category, turns: saved.turns, cardId: saved.cardId };
    setDraft(next); setBaseline(signature(next)); setSelectedIdeaIds([]);
    setStage('open'); setPage(1); clearReports(); setSavedNotice(t.savedRef);
    void window.studio.ideas(projectId).then(setIdeas).catch((reason: unknown) => setError(`${t.refreshError}: ${told(reason)}`));
    bringIntoView(saved.id);
  }

  async function reloadIdeas() {
    const refreshed = await window.studio.ideas(projectId);
    if (!activeProject.current) return;
    setIdeas(refreshed);
    const selected = refreshed.find((item) => item.id === draft.id);
    if (selected && !dirty) {
      const next: Draft = draftOf(selected);
      setDraft(next); setBaseline(signature(next));
    }
  }

  const note = (item: Idea) => <li className={`ideas-note ${item.id === draft.id ? 'selected' : ''} ${item.id === draggingIdeaId ? 'dragging' : ''} ${selectedIdeaIds.includes(item.id) ? 'in-selection' : ''} ${sort === 'own' ? 'arranging' : ''}`} data-drop={dropPlace?.id === item.id ? dropPlace.after ? 'after' : 'before' : undefined} draggable={!busy && stageOf(item) === 'open'} onDragStart={(event) => { event.dataTransfer.setData(IDEA_DRAG_TYPE, item.id); event.dataTransfer.effectAllowed = sort === 'own' ? 'copyMove' : 'copy'; setDraggingIdeaId(item.id); }} onDragEnd={() => { setDraggingIdeaId(null); setDropActive(false); setDropPlace(null); }}
    onDragOver={(event) => {
      if (sort !== 'own' || !draggingIdeaId || draggingIdeaId === item.id) return;
      event.preventDefault(); event.dataTransfer.dropEffect = 'move';
      const after = lowerHalf(event);
      setDropPlace((place) => place?.id === item.id && place.after === after ? place : { id: item.id, after });
    }}
    onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropPlace(null); }}
    onDrop={(event) => {
      if (sort !== 'own' || !draggingIdeaId) return;
      event.preventDefault();
      const moved = ideaFromDrop(ideas, projectId, event.dataTransfer.getData(IDEA_DRAG_TYPE));
      setDropPlace(null); setDraggingIdeaId(null);
      if (moved) void moveIdea(moved, item, lowerHalf(event));
    }} key={item.id} data-idea={item.id} data-glide><span className="ideas-note-marker" aria-hidden="true" />{stageOf(item) === 'open' ? <GripVertical className="ideas-note-grip" size={15} aria-hidden="true" /> : null}
    {stageOf(item) === 'open' ? <label className="ideas-note-select" title={t.select}><input type="checkbox" checked={selectedIdeaIds.includes(item.id)} disabled={busy} onChange={() => toggleIdeaSelection(item)} aria-label={t.selected.replace('{title}', () => item.title)} /></label> : null}
    <button className="ideas-note-open" type="button" disabled={busy} aria-current={item.id === draft.id ? 'true' : undefined}
      onClick={() => { if (item.id === draft.id) panel.current?.focus({ preventScroll: true }); else switchTo(item); }}><strong>{item.title}</strong>{knownText(item) ? <em className="ideas-note-known">{knownText(item)}</em> : null}{noteExcerpt(item) ? <span>{noteExcerpt(item)}</span> : null}</button>
    {sort === 'own' && stageOf(item) === 'open' ? <div className="ideas-note-move" onKeyDown={(event) => moveKey(event, item)}>
      <button className="icon-button" type="button" data-move={item.id} data-step="up" disabled={busy || item === visible[0]} aria-label={t.up.replace('{title}', () => item.title)}
        onClick={() => void moveIdea(item, visible[visible.indexOf(item) - 1], false, 'up')}><ArrowUp size={16} aria-hidden="true" /></button>
      <button className="icon-button" type="button" data-move={item.id} data-step="down" disabled={busy || item === visible.at(-1)} aria-label={t.down.replace('{title}', () => item.title)}
        onClick={() => void moveIdea(item, visible[visible.indexOf(item) + 1], true, 'down')}><ArrowDown size={16} aria-hidden="true" /></button></div> : null}
    <div className="ideas-note-foot"><small>{[by !== 'list' && item.trelloList, item.category !== 'backlog' && t[item.category], item.cardId ? t.inBoard : item.mergedIntoIdeaId ? t.linked : item.acceptedPlanNodeId ? t.inPlan : new Date(item.updatedAt).toLocaleDateString(locale)].filter(Boolean).join(' · ')}</small><div className="ideas-note-actions">
    {item.cardId && snapshot.cards.some(card => card.id === item.cardId) ? <button className="text-button" type="button" disabled={busy} aria-label={t.cardLink.replace('{title}', () => item.title)} onClick={() => onOpenCard(item.cardId!)}>{t.openCard} <ArrowRight size={14} /></button> : null}{stageOf(item) === 'open' ? <button className="text-button" type="button" disabled={busy} onClick={() => openDiscussion(item)}>{t.explore} <ArrowRight size={14} /></button> : null}{onOpenWhiteboard && item.acceptedPlanNodeId && !item.cardId ? <button className="text-button" type="button" disabled={busy || dirty && item.id === draft.id} title={dirty && item.id === draft.id ? t.saveHintFirst : undefined} aria-label={t.planLink.replace('{title}', () => item.title)} onClick={() => openAcceptedPlanSource(item)}>{t.openPlan} <ArrowRight size={14} /></button> : onOpenWhiteboard ? <button className="text-button" type="button" disabled={busy || dirty && item.id === draft.id} title={dirty && item.id === draft.id ? t.saveHintFirst : undefined} aria-label={workspaceId ? t.verifyTeam.replace('{title}', () => item.title) : t.placeNote.replace('{title}', () => item.title)} onClick={() => void placeOnWhiteboard(item)}>{workspaceId ? t.reviewTeam : t.whiteboard} <ArrowRight size={14} /></button> : null}</div></div>
    {noteProblem?.id === item.id ? <p role="alert" className="ideas-note-problem">{told(noteProblem.text)}</p> : null}</li>;
  const blank = !draft.id && !draft.title && !draft.body;
  // The collection is the main content. The writing field opens on use and never closes below the pointer.
  const compact = blank && !writing && (loading || ideas.length > 0);
  const areaChoice = <select aria-label={t.noteArea} value={draft.category} disabled={busy || selectedLocked}
    onChange={(event) => setDraft((old) => ({ ...old, category: event.target.value as IdeaCategory }))}>{categories.map((category) => <option key={category} value={category}>{t[category]}</option>)}</select>;
  // An imported note keeps its origin below the text. It is shown, but nobody has to write around it.
  const { text, source: origin } = selectedIdea ? ideaTextParts({ body: draft.body, trelloList: selectedIdea.trelloList }) : { text: draft.body, source: '' };
  const composer = { agents: snapshot.agents, onOpenAgents, field: messageField, label: t.message, send: t.discuss, value: message, busy, onChange: setMessage };
  const reports = <>
    {taskError ? <p role="alert" className="ideas-feedback error">{told(taskError)}</p> : null}
    {notice ? <p role="status" className="ideas-feedback">{notice}</p> : null}</>;
  const openNote = draft.id ? <section className="ideas-open" aria-label={selectedIdea?.title ?? draft.title} ref={panel} tabIndex={-1}
    onKeyDown={(event) => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.preventDefault(); switchTo(undefined, false); } }}>
    <form className="ideas-editor" onSubmit={submitNote}>
      <div className="ideas-editor-head"><h3 className={selectedLocked ? undefined : 'sr-only'}>{selectedLocked ? t.usedNote : t.edit}</h3>{areaChoice}
        <button className="icon-button ideas-open-close" type="button" disabled={busy} title={t.closeNote} aria-label={t.closeNote} onClick={() => switchTo(undefined, false)}><X size={17} aria-hidden="true" /></button></div>
      <input className="ideas-open-title" aria-label={t.title} maxLength={160} value={draft.title} disabled={busy || selectedLocked} placeholder={t.firstLine}
        onChange={(event) => setDraft((old) => ({ ...old, title: event.target.value }))} />
      <label className="ideas-note-field"><span className="sr-only">{t.note}</span><textarea ref={noteField} rows={3} maxLength={IDEA_NOTES_LIMIT - (origin ? origin.length + 2 : 0)} value={text} disabled={busy || selectedLocked}
        onChange={(event) => setDraft((old) => ({ ...old, body: [event.target.value, origin].filter(Boolean).join('\n\n') }))} placeholder={t.placeholder} /></label>
      <div className="ideas-editor-foot">{origin && selectedIdea ? <span className="ideas-open-origin">{['Trello', selectedIdea.trelloList, selectedIdea.labels].filter(Boolean).join(' · ')}</span> : null}
        <span className={dirty && !selectedLocked ? 'sr-only' : 'ideas-dirty'} role="status">{selectedLocked ? t.locked : dirty ? t.unsaved : savedNotice ? t.saved : ''}</span>
        {dirty && !selectedLocked ? <button className="primary-button" type="submit" disabled={busy || !draft.title.trim() && !draft.body.trim()}>{t.save}</button> : null}</div>
      {suggestion && (suggestion.suggestedTitle || suggestion.suggestedBody) ? <div className="ideas-suggestion"><strong>{t.suggestion}</strong>{suggestion.suggestedTitle ? <p>{suggestion.suggestedTitle}</p> : null}{suggestion.suggestedBody ? <small>{suggestion.suggestedBody}</small> : null}<button className="secondary-button" type="button" disabled={busy} onClick={() => { setDraft((old) => ({ ...old, title: suggestion.suggestedTitle || old.title, body: suggestion.suggestedBody || old.body, category: suggestion.suggestedCategory ?? old.category })); answers.change(noteKey, { suggestion: undefined }); }}>{t.apply}</button></div> : null}
    </form>
    {error ? <p ref={report} role="alert" className="ideas-feedback error">{told(error)}</p> : null}
    {noteChat ? <section className="ideas-conversation" aria-label={t.discussion}>
      {notesPlan}
      <h3>{taskText(language)('notesTalk')}</h3>
      {draft.turns.length ? <IdeaTurns turns={draft.turns} label={t.discussion} /> : null}
      <IdeaComposer key={JSON.stringify([projectId, draft.id])} {...composer} question={noteQuestion} onSend={askNote} continues={!!draft.turns.length} limit={4_000} placeholder={t.ask} />
      <div className="brainstorm-foot">{draft.turns.length && !snapshot.team ? <ConversationPlanButton scope={{ projectId }} disabled={busy || dirty}
        goal={[draft.title, draft.body, noteDiscussion].join('\n\n')} templateLabel={taskText(language)('workflow')} /> : null}
        <details className="ideas-disclosure"><summary>{t.disclosure}</summary><p>{t.disclosureInfo}</p></details></div>
    </section> : null}
    {selectedIdea?.synthesisSources?.length ? <section className="ideas-synthesis-sources" aria-label={t.draftSources}><h4>{t.sources}</h4><ol>{selectedIdea.synthesisSources.map((source) => {
      const current = ideas.find((item) => item.id === source.id);
      return <li key={source.id}><button className="text-button" type="button" disabled={busy || !current} onClick={() => current && switchTo(current)}>{source.title} <ArrowRight size={14} aria-hidden="true" /></button><small>{!current ? t.sourceGone : current.updatedAt !== source.reviewedUpdatedAt ? t.sourceChanged : t.asDrafted} · {new Date(source.reviewedUpdatedAt).toLocaleString(locale)} · ID {source.id}</small></li>;
    })}</ol><p>{t.draftHint}</p></section> : null}
      {selectedIdea?.split?.role === 'source' ? null : <section className="ideas-convert" aria-label={t.toBoard}><div><h3>{t.asTask}</h3>{acceptedPlanNodeId ? <p>{t.planHint}</p> : null}</div>{draft.cardId ? <button className="secondary-button" type="button" onClick={() => onOpenCard(draft.cardId!)}>{t.openCard} <ArrowRight size={16} /></button> : mergedIntoIdeaId ? <button className="secondary-button" type="button" onClick={() => switchTo(ideas.find((item) => item.id === mergedIntoIdeaId))}>{t.mainIdea} <ArrowRight size={16} /></button> : acceptedPlanNodeId ? <div className="ideas-convert-controls">{onOpenWhiteboard && selectedIdea ? <button className="secondary-button" type="button" disabled={busy || dirty} onClick={() => openAcceptedPlanSource(selectedIdea)}>{t.checkPlan} <ArrowRight size={16} /></button> : null}</div> : <div className="ideas-convert-controls"><label>{t.column}<select value={selectedColumnId} disabled={busy || dirty || !manualColumns.length} onChange={(event) => { setColumnId(event.target.value); setPlacement('end'); }}>{manualColumns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label><label>{t.position}<select aria-label={t.newPosition} value={selectedPlacement} disabled={busy || dirty || !manualColumns.length} onChange={(event) => setPlacement(event.target.value)}><option value="end">{t.end}</option>{columnCards.length ? <option value="start">{t.begin}</option> : null}{columnCards.map((card) => <option key={card.id} value={`after:${card.id}`}>{t.after} {card.title} · {card.id.slice(0, 8)}</option>)}</select></label><button className="secondary-button" type="button" onClick={() => void reviewConversion()} disabled={busy || dirty}>{t.preview} <ArrowRight size={16} /></button>{!manualColumns.length ? <small>{t.manual}</small> : dirty ? <small>{t.saveNote}</small> : null}</div>}</section>}
      {savedPlacementDraft && !draft.cardId && !mergedIntoIdeaId && !acceptedPlanNodeId ? <div className="ideas-placement-draft" role="status"><span>{savedPlacementCurrent
        ? t.placementInfo.replace(/\{(title|column)\}/g, (_, key) => (key === 'title' ? savedPlacementAnchor?.title : savedPlacementColumn?.name) ?? '')
        : t.outdated}</span>{savedPlacementCurrent ? <button className="text-button" type="button" disabled={busy || dirty} onClick={() => {
          setColumnId(savedPlacementDraft.columnId); setPlacement(`after:${savedPlacementDraft.afterCardId}`);
          setConversionPreview(null); setNotice(t.chosen);
        }}>{t.choose}</button> : null}</div> : null}
      {conversionPreview && !acceptedPlanNodeId && conversionPreview.ideaId === draft.id && conversionPreview.requestedColumnId === selectedColumnId && (conversionPreview.mode === 'link' || conversionPreview.afterCardId === afterCardId) && !dirty ? <section className="ideas-conversion-preview" aria-label={t.previewTitle} ref={conversionPreviewField} tabIndex={-1}><div><strong>{conversionPreview.mode === 'link' ? t.converted : t.newCard}</strong><p>{conversionPreview.title}</p>{conversionPreview.description ? <div className="ideas-conversion-description"><span>{t.description}</span><p tabIndex={0}>{conversionPreview.description}</p></div> : null}<span>{t.column}: {conversionPreview.columnName}{conversionPreview.archived ? ` · ${t.archived}` : ''}</span>{conversionPreview.placementLabel ? <span>{t.position}: {ideaPlacement(language, conversionPreview.placementLabel)}</span> : null}{conversionPreview.cardId ? <span>{t.cardId}: {conversionPreview.cardId}</span> : null}{conversionPreview.synthesisSources?.length ? <div className="ideas-conversion-sources"><strong>{t.synthesis}</strong><ul>{conversionPreview.synthesisSources.map((source) => <li key={source.id}>{source.title} · {synthesisSourceOutcome(source, t)}</li>)}</ul><small>{t.synthesisHint}</small></div> : null}{conversionPreview.mode === 'link' ? <small>{t.existing}</small> : <small>{t.createHint}</small>}</div><div className="ideas-conversion-actions"><button className="secondary-button" type="button" disabled={busy} onClick={() => setConversionPreview(null)}>{t.back}</button><button className="primary-button" type="button" disabled={busy} onClick={() => void convert()}>{conversionPreview.mode === 'link' ? t.confirmCard : t.createCard}</button></div></section> : null}
    {reports}
      {selectedIdea ? <IdeaSplitPanel key={`split-${draft.id}`} idea={selectedIdea} ideas={ideas} language={language} disabled={busy || dirty}
      onBusy={setBusy} onOpen={switchTo} onChanged={reloadIdeas} /> : null}
      <details className="ideas-similar"><summary>{t.similar}</summary><IdeaMatchPanel key={`matches-${draft.id}-${ideas.find((item) => item.id === draft.id)?.updatedAt ?? ''}`} projectId={projectId} ideaId={draft.id} dirty={dirty} onOpenIdea={(id) => { const item = ideas.find((entry) => entry.id === id); if (item) switchTo(item); }} onOpenCard={onOpenCard} onLinksChanged={async () => setIdeas(await window.studio.ideas(projectId))} /></details>
  </section> : null;
  return <section className="ideas-page" aria-label={t.ideas}>
    {workspaceId && preview?.workspaceId === workspaceId && preview.idea.projectId === projectId && onOpenWhiteboard &&
      <HostedDraftPreview key={workspaceId + '/' + preview.idea.id} workspaceId={workspaceId} projectId={projectId}
        title={preview.idea.title} body={preview.idea.body} onDismiss={() => setPreview(null)}
        onShared={id => { setPreview(null); onOpenWhiteboard(id); }} />}
    <header className="ideas-heading"><h2>{t.ideas}</h2>{!loading && !ideas.length && <p>{t.intro}</p>}
      <div className="ideas-import-actions">
        <button className="text-button ideas-trello-entry" type="button" aria-haspopup="dialog" onClick={() => setShowTrelloImport(true)}
          disabled={busy || dirty} title={dirty ? t.saveTrello : t.importTrello}><ArrowDownToLine size={15} aria-hidden="true" /> {t.trello}</button>
        {!snapshot.team && <IdeaTaskPlan scope={{ projectId }} chosen={planIds} handoff={handoff} starterPlan={starterPlan}
          roomHasEntry={!draft.id && !selectedIdeaIds.length}
          disabled={planBlocked} onApplied={afterPlanning} onOpenCard={onOpenCard} />}
        {!snapshot.team && <ProjectPlanningButton scope={{ projectId, source: 'ideas' }} ideaPicker language={language} className="text-button" chosen={selectedIdeaIds}
          disabled={planBlocked}
          onApplied={refreshTransfer} onOpenCard={onOpenCard} />}
      </div>
    </header>
    <div className="ideas-flow">
    <div className="ideas-main">
    {draft.id ? <button type="button" className="ideas-capture" disabled={busy} onClick={() => switchTo()}>{t.placeholder}</button>
    : <form className={'ideas-editor' + (compact ? ' compact' : '')} onSubmit={submitNote}>
      <div className="ideas-editor-head"><h3>{t.newNote}</h3><div className="ideas-editor-meta"><label>{t.area} {areaChoice}</label></div></div>
      <label className="ideas-note-field"><span className="sr-only">{t.note}</span><textarea ref={noteField} rows={compact ? 1 : 3} maxLength={IDEA_NOTES_LIMIT} value={draft.body} disabled={busy}
        onFocus={() => setWriting(true)} onKeyDown={event => { if (event.key === 'Escape' && blank) setWriting(false); }} onChange={(event) => setDraft((old) => ({ ...old, body: event.target.value }))} placeholder={t.placeholder} /></label>
      <div className="ideas-editor-foot"><details className="ideas-title-option"><summary>{t.optional}</summary><label>{t.short}<input maxLength={160} value={draft.title} disabled={busy} onChange={(event) => setDraft((old) => ({ ...old, title: event.target.value }))} placeholder={t.firstLine} /></label></details>
        {dirty ? <span className="ideas-dirty">{t.unsaved}</span> : null}<button className="primary-button" type="submit" disabled={busy || !draft.title.trim() && !draft.body.trim()}>{t.capture}</button></div>
    </form>}
    <nav className="ideas-stage-filter" aria-label={t.status}>
      {([['open', t.open, stageCounts.open], ['processed', t.processed, stageCounts.processed], ['merged', t.linked, stageCounts.merged], ['all', t.all, ideas.length]] as const).map(([value, name, count]) =>
        <button key={value} type="button" className={stage === value ? 'active' : ''} aria-current={stage === value ? 'true' : undefined}
          onClick={() => { setStage(value); setPage(1); }}>{name} <span>{count}</span></button>)}
    </nav>
    {error && !draft.id ? <p ref={report} role="alert" className="ideas-feedback error">{told(error)}</p> : null}
    {savedNotice && !draft.id ? <p role="status" className="ideas-feedback">{savedNotice}</p> : null}
      <section className="ideas-shelf" aria-label={t.savedNotes} ref={shelf}><div className="ideas-shelf-head"><h3>{t.notes} <span>{ideas.length}</span></h3><div className="ideas-shelf-controls"><label className="ideas-search-label"><span className="sr-only">{t.search}</span><input type="search" aria-label={t.search} value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder={t.search} /></label>{filters.menu}
          {ideas.length > 1 && <label>{t.order} <select aria-label={t.order} value={sort} onChange={(event) => { setSort(event.target.value); saveIdeaSorting(projectId, event.target.value); setPlaced(''); setPage(1); }}>
            {groupings.map((value) => <option key={value} value={value}>{value === 'list' ? t.byList : value === 'kind' ? t.type : boardLabels(language)('priority')}</option>)}
            <option value="recent">{t.recent}</option><option value="own">{t.ownOrder}</option></select></label>}</div></div>
        {filtered && <ActiveFilters language={language} count={visible.length} active={filters.active}
          reset={() => { setSource('all'); setKnown('all'); setFilter('all'); setQuery(''); setPage(1); }} />}
        <p className="sr-only" aria-live="polite">{placed}</p>
        {!snapshot.team && (stage === 'processed' || justTransferred && stage === 'open') ? <IdeaTransferUndo key={stage} projectId={projectId} language={language} ideas={ideas}
          disabled={busy || dirty} onBusy={setBusy} onUndone={() => Promise.all([reloadIdeas(), onPlanApplied?.()])} onOpenCard={onOpenCard}
          onShowOpen={stage === 'open' ? undefined : () => { setJustTransferred(false); setStage('open'); setPage(1); }} /> : null}
        {loading ? <p className="ideas-muted">{t.loading}</p> : visible.length === 0 ? ideasLoadFailed && !ideas.length ? null : <p className="ideas-muted">{ideas.length ? t.noMatches : t.empty}</p> : <>{groups ? <IdeaGroups key={by} groups={groups} name={groupName} next={reveal} heading="h4" className="ideas-note-grid">{note}</IdeaGroups> : <>{(!filtered || totalPages > 1) && <p className="ideas-result-count">{boardCount(language, 'matches', visible.length)} · {Math.min((currentPage - 1) * NOTES_PER_PAGE + 1, visible.length)}–{Math.min(currentPage * NOTES_PER_PAGE, visible.length)} {t.visible}</p>}<div className="idea-group"><ul className={'ideas-note-grid' + (sort === 'own' ? '' : ' idea-blocks')}>{shown.map(note)}</ul></div>{totalPages > 1 ? <nav className="ideas-pagination" aria-label={t.pages}><button className="text-button" type="button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>{t.back}</button><span>{t.page.replace('{page}', String(currentPage)).replace('{total}', String(totalPages))}</span><button className="text-button" type="button" disabled={currentPage === totalPages} onClick={() => setPage(currentPage + 1)}>{t.next}</button></nav> : null}</>}</>}
      </section>
    </div>
      <div className={`ideas-side ${dropActive ? 'drop-active' : ''} ${draft.id ? 'has-note' : ''}`} onDragOver={(event) => { if (event.dataTransfer.types.includes(IDEA_DRAG_TYPE)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setDropActive(true); } }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropActive(false); }} onDrop={dropIdea}>
      {openNote}
      {noteChat ? null : <section className="ideas-conversation" aria-label={t.discussion}>
        {selectedIdeaIds.length >= 2 ? <>{notesPlan}<h3>{taskText(language)('notesTalk')}</h3><IdeaSelectionDiscussion onOpenCard={onOpenCard} key={`${projectId}:${selectedIdeaIds.join('|')}`} projectId={projectId} agents={snapshot.agents} onOpenAgents={onOpenAgents}
          onReviewedDiscussion={setReviewedDiscussion}
          ideaIds={selectedIdeaIds} ideas={ideas} dirtySelected={dirty && selectedIdeaIds.includes(draft.id)} onQuestionState={setSelectionQuestion} onClear={clearIdeaSelection} onSynthesisSaved={openSynthesisDraft}
          onPlanApplied={!snapshot.team ? refreshTransfer : undefined} /></>
        : !draft.id || contextNote ? <>
          <BrainstormConversation chat={brainstorm} hasQuestion={!!message.trim()} chosen={selectedIdeaIds}
            planBlocked={planBlocked && !canSaveAndPlan} saveForPlan={canSaveAndPlan ? () => save(true) : undefined} onPlanApplied={onPlanApplied} onOpenCard={onOpenCard} canPlan={!snapshot.team} noteTitle={contextNote?.title} busy={busy} onForgetNote={clearIdeaSelection}
            onOpen={id => { const item = ideas.find(entry => entry.id === id); if (item) switchTo(item); }}>
            {contextDirty && <p className="ideas-muted">{t.saveFirst}</p>}
            <IdeaComposer key={brainstorm.conversation} {...composer} scope={freeTalk} question={brainstorm.question} onSend={brainstorm.ask} continues={!!brainstorm.rounds.length} limit={BRAINSTORM_QUESTION} placeholder={t.brainstorm}
              blocked={contextDirty || selectedIdeaIds.length === 1 && !contextNote} />
          </BrainstormConversation></> : null}
      </section>}
      </div>
    </div>
    {showTrelloImport ? <TrelloImportPanel key={`ideas-${projectId}`} projectId={projectId} columns={snapshot.columns} mutate={mutate} destination="ideas" onBoardImported={() => { setShowTrelloImport(false); onNavigate?.('board'); }} onIdeasImported={reloadIdeas} onClose={() => setShowTrelloImport(false)} /> : null}
  </section>;
}

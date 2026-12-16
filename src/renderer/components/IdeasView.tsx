import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowRight, GripVertical, MessageCircle, Plus, Send } from 'lucide-react';
import type { DraftTurn } from '../../shared/task-draft';
import { currentIdeaPlacement, type Idea, type IdeaCategory, type IdeaReply } from '../../shared/ideas';
import type { IdeaCardConversionPreview, ProjectSnapshot } from '../../shared/types';
import type { LanguagePreference } from '../language';
import type { Mutate } from './shared';
import { TrelloImportPanel } from './TrelloImportPanel';
import { IdeaMatchPanel } from './IdeaMatchPanel';
import { IdeaSelectionDiscussion } from './IdeaSelectionDiscussion';
import { IdeaAgentSetup } from './IdeaAgentSetup';
import { ConversationAgentSetup } from './ConversationAgentSetup';
import { BrainstormConversation, BrainstormDisclosure, useBrainstorm } from './BrainstormConversation';
import { BRAINSTORM_QUESTION } from '../../shared/brainstorm';
import { ProjectViewTabs, type PlanningView } from './ProjectViewTabs';
import { HostedDraftPreview } from './HostedDraftPreview';
import { placeIdeaOnWhiteboard } from '../idea-whiteboard';
import './ideas.css';

type Draft = Pick<Idea, 'id' | 'title' | 'body' | 'category' | 'turns' | 'cardId'>;
const emptyDraft = (): Draft => ({ id: '', title: '', body: '', category: 'idea', turns: [], cardId: null });
const labels: Record<IdeaCategory, string> = { idea: 'Idee', backlog: 'Backlog', roadmap: 'Roadmap' };
const categories: IdeaCategory[] = ['idea', 'backlog', 'roadmap'];
const signature = (value: Draft): string => JSON.stringify(value);
const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error);
const ideaCallError = (reason: unknown): string => {
  const detail = messageOf(reason);
  return detail.startsWith('Error invoking remote method') && detail.includes('Error: ')
    ? detail.slice(detail.lastIndexOf('Error: ') + 7) : detail;
};
const IDEA_DRAG_TYPE = 'application/x-branchloom-idea';
const NOTES_PER_PAGE = 24;
type IdeaStage = 'open' | 'processed' | 'merged' | 'all';
const stageOf = (item: Idea): Exclude<IdeaStage, 'all'> => item.cardId ? 'processed' : item.mergedIntoIdeaId ? 'merged' : item.acceptedPlanNodeId ? 'processed' : 'open';

function synthesisSourceOutcome(source: NonNullable<IdeaCardConversionPreview['synthesisSources']>[number]): string {
  if (source.currentDisposition === 'missing') return 'nicht mehr vorhanden';
  if (source.currentDisposition === 'processed') return 'bereits verarbeitet · bleibt dort';
  if (source.currentDisposition === 'merged') return 'bereits verbunden · bleibt dort';
  return source.currentUpdatedAt === source.reviewedUpdatedAt
    ? 'wird mit dieser Karte verarbeitet' : 'seit dem Entwurf geändert · bleibt offen';
}

/** A note can be captured in one field while the existing titled idea format stays intact. */
export function titleFromNote(body: string): string {
  const firstLine = body.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? '';
  return firstLine.replace(/\s+/g, ' ').slice(0, 100);
}

export function noteExcerpt(item: Pick<Idea, 'title' | 'body'>): string {
  const body = item.body.trim();
  return item.title === titleFromNote(body) ? body.split(/\r?\n/).slice(1).join('\n').trim() : body;
}

export function ideaFromDrop(ideas: Idea[], projectId: string, id: string): Idea | null {
  return ideas.find((item) => item.id === id && item.projectId === projectId) ?? null;
}

interface Props { workspaceId?: string; snapshot: ProjectSnapshot; mutate: Mutate; onOpenCard: (id: string) => void; onOpenWhiteboard?: (nodeId: string) => void; openIdeaId?: string | null; openPlacement?: NonNullable<IdeaReply['suggestedPlacement']> | null; onIdeaOpened?: () => void; onNavigate?: (view: PlanningView) => void; onOpenAgents?: () => void; registerLeaveGuard?: (guard: () => boolean) => () => void; language?: LanguagePreference }

export function IdeasView({ workspaceId, snapshot, mutate, onOpenCard, onOpenWhiteboard, openIdeaId, openPlacement, onIdeaOpened, onNavigate, onOpenAgents, registerLeaveGuard, language }: Props) {
  const projectId = snapshot.project.id;
  const [ideas, setIdeas] = useState<Idea[]>([]);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [baseline, setBaseline] = useState(signature(emptyDraft()));
  const [filter, setFilter] = useState<IdeaCategory | 'all'>('all');
  const [stage, setStage] = useState<IdeaStage>('open');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [message, setMessage] = useState('');
  const [agentReady, setAgentReady] = useState(false);
  const [selectionMessagePending, setSelectionMessagePending] = useState(false);
  const [suggestion, setSuggestion] = useState<IdeaReply | null>(null);
  const [columnId, setColumnId] = useState(snapshot.columns.find((item) => !item.autoStart && item.name.toLocaleLowerCase('de-DE') === 'to do')?.id
    ?? snapshot.columns.find((item) => !item.autoStart)?.id ?? '');
  const [placement, setPlacement] = useState('end');
  const [loading, setLoading] = useState(true);
  const [ideasLoadFailed, setIdeasLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [conversionPreview, setConversionPreview] = useState<IdeaCardConversionPreview | null>(null);
  const [showTrelloImport, setShowTrelloImport] = useState(false);
  const [discussionIdeaId, setDiscussionIdeaId] = useState<string | null>(null);
  const [selectedIdeaIds, setSelectedIdeaIds] = useState<string[]>([]);
  const [draggingIdeaId, setDraggingIdeaId] = useState<string | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const messageField = useRef<HTMLTextAreaElement>(null);
  const editor = useRef<HTMLFormElement>(null);
  const noteField = useRef<HTMLTextAreaElement>(null);
  const conversionPreviewField = useRef<HTMLElement>(null);
  const activeProject = useRef(true);
  const handledOpenId = useRef<string | null>(null);
  const dirty = signature(draft) !== baseline;
  const singleDiscussion = Boolean(discussionIdeaId && draft.id === discussionIdeaId);
  const contextNote = selectedIdeaIds.length === 1 ? ideas.find(item => item.id === selectedIdeaIds[0]) : undefined;
  const contextDirty = Boolean(contextNote && contextNote.id === draft.id && dirty);
  const brainstorm = useBrainstorm({ projectId, ...(contextNote ? { note: { id: contextNote.id, updatedAt: contextNote.updatedAt } } : {}) },
    setBusy, async feature => {
      const saved = await window.studio.saveIdea({ projectId, createToken: feature.id, title: feature.title.trim(),
        body: feature.body.trim(), category: 'backlog', turns: [] });
      setIdeas(items => [saved, ...items.filter(item => item.id !== saved.id)]);
      setStage('open'); setFilter('all'); setQuery(''); setPage(1);
      return saved.id;
    });
  useLayoutEffect(() => registerLeaveGuard?.(() => !busy && (!(dirty || message.trim() || selectionMessagePending)
    || window.confirm('Nicht gespeicherte Änderungen oder eine ungesendete Nachricht verwerfen?'))),
  [registerLeaveGuard, busy, dirty, message, selectionMessagePending]);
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
  const selectedIdea = ideas.find((item) => item.id === draft.id);
  const selectedLocked = Boolean(selectedIdea && stageOf(selectedIdea) !== 'open');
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
  const visible = useMemo(() => {
    const term = query.trim().toLocaleLowerCase('de-DE');
    return ideas.filter((item) => (stage === 'all' || stageOf(item) === stage)
      && (filter === 'all' || item.category === filter)
      && (!term || `${item.title} ${item.body}`.toLocaleLowerCase('de-DE').includes(term)));
  }, [ideas, stage, filter, query]);
  const totalPages = Math.max(1, Math.ceil(visible.length / NOTES_PER_PAGE));
  const currentPage = Math.min(page, totalPages);
  const shown = visible.slice((currentPage - 1) * NOTES_PER_PAGE, currentPage * NOTES_PER_PAGE);

  useEffect(() => {
    let active = true;
    activeProject.current = true;
    const blank = emptyDraft();
    setDraft(blank); setBaseline(signature(blank)); setDiscussionIdeaId(null); setSelectedIdeaIds([]); setMessage(''); setSuggestion(null); setLoading(true); setIdeasLoadFailed(false); setConversionPreview(null); setPlacement('end');
    setStage('open'); setFilter('all'); setQuery(''); setPage(1);
    window.studio.ideas(projectId).then((items) => { if (active) setIdeas(items); })
      .catch((reason: unknown) => { if (active) { setIdeasLoadFailed(true); setError(messageOf(reason)); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; activeProject.current = false; };
  }, [projectId]);

  useEffect(() => { setConversionPreview(null); }, [draft.id, draft.title, draft.body, selectedColumnId, selectedPlacement, acceptedPlanNodeId]);

  useEffect(() => {
    setSelectedIdeaIds((current) => {
      const stillOpen = current.filter((id) => ideas.some((item) => item.id === id && stageOf(item) === 'open'));
      return stillOpen.length === current.length ? current : stillOpen;
    });
  }, [ideas]);

  useEffect(() => {
    if (!openIdeaId) { handledOpenId.current = null; return; }
    if (loading || handledOpenId.current === openIdeaId) return;
    handledOpenId.current = openIdeaId;
    if (ideasLoadFailed) { onIdeaOpened?.(); return; }
    const item = ideas.find((entry) => entry.id === openIdeaId && entry.projectId === projectId);
    if (!item) {
      setError('Diese Notiz ist im aktuellen Projekt nicht mehr vorhanden.');
      onIdeaOpened?.();
      return;
    }
    if ((dirty || message.trim() || selectionMessagePending)
      && !window.confirm('Nicht gespeicherte Änderungen oder eine ungesendete Nachricht verwerfen?')) {
      setError('Die ungespeicherten Änderungen wurden beibehalten.');
      onIdeaOpened?.();
      return;
    }
    const next = { id: item.id, title: item.title, body: item.body, category: item.category, turns: item.turns, cardId: item.cardId };
    setDraft(next); setBaseline(signature(next)); setSuggestion(null); setMessage(''); setDiscussionIdeaId(null); setConversionPreview(null);
    const suggestedColumn = openPlacement && snapshot.columns.find((column) => column.id === openPlacement.columnId && !column.autoStart);
    const suggestedCard = openPlacement && snapshot.cards.find((card) => card.id === openPlacement.afterCardId
      && card.columnId === openPlacement.columnId && !card.archivedAt);
    const suggestedOrderCurrent = currentIdeaPlacement(openPlacement, snapshot);
    if (suggestedColumn && suggestedCard && suggestedOrderCurrent && !item.cardId && !item.acceptedPlanNodeId) {
      setColumnId(suggestedColumn.id); setPlacement(`after:${suggestedCard.id}`);
      setNotice('Agentenvorschlag als Position vorausgewählt. Prüfe die aktuelle Übernahmevorschau und bestätige erst dann die Karte.');
    } else {
      setPlacement('end');
      setNotice(openPlacement ? 'Der Platzierungsentwurf passt nicht mehr zum aktuellen Board. Wähle eine Position und prüfe sie erneut.' : '');
    }
    const targetStage = stageOf(item) === 'processed' ? 'processed' : 'all';
    setError(''); setStage(targetStage); setFilter('all'); setQuery('');
    setPage(Math.floor((targetStage === 'processed' ? ideas.filter((entry) => stageOf(entry) === 'processed') : ideas).indexOf(item) / NOTES_PER_PAGE) + 1);
    onIdeaOpened?.();
    requestAnimationFrame(() => { editor.current?.scrollIntoView?.({ block: 'start' }); noteField.current?.focus(); });
  }, [openIdeaId, openPlacement, loading, ideasLoadFailed, ideas, projectId, onIdeaOpened, snapshot.cards, snapshot.columns,
    dirty, message, selectionMessagePending]);

  function switchTo(item?: Idea): boolean {
    if (busy) return false;
    if ((dirty || message.trim() || selectionMessagePending)
      && !window.confirm('Nicht gespeicherte Änderungen oder eine ungesendete Nachricht verwerfen?')) return false;
    const next = item ? { id: item.id, title: item.title, body: item.body, category: item.category, turns: item.turns, cardId: item.cardId } : emptyDraft();
    setDraft(next);
    setBaseline(signature(next));
    setSuggestion(null);
    setMessage('');
    setError('');
    setNotice('');
    setConversionPreview(null);
    setDiscussionIdeaId(null);
    return true;
  }

  function navigateTo(view: PlanningView) {
    if (busy || !onNavigate) return;
    if (!registerLeaveGuard && (dirty || message.trim() || selectionMessagePending)
      && !window.confirm('Nicht gespeicherte Änderungen oder eine ungesendete Nachricht verwerfen?')) return;
    onNavigate(view);
  }

  function openDiscussion(item: Idea) {
    if (item.projectId !== projectId || stageOf(item) !== 'open') return;
    if (!switchTo(item)) return;
    setDiscussionIdeaId(item.id);
    setSelectedIdeaIds([]);
    requestAnimationFrame(() => messageField.current?.focus());
  }

  function toggleIdeaSelection(item: Idea) {
    if (busy || stageOf(item) !== 'open') return;
    if (!selectedIdeaIds.includes(item.id) && selectedIdeaIds.length >= 6) return;
    if ((message.trim() || selectionMessagePending) && !window.confirm('Ungesendete Nachricht verwerfen?')) return;
    setSelectedIdeaIds((current) => current.includes(item.id) ? current.filter((id) => id !== item.id)
      : current.length < 6 ? [...current, item.id] : current);
    setDiscussionIdeaId(null); setMessage(''); setSuggestion(null);
  }

  function clearIdeaSelection() {
    if ((selectionMessagePending || message.trim()) && !window.confirm('Ungesendete Nachricht verwerfen?')) return;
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

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || selectedLocked || !draft.title.trim() && !draft.body.trim()) return;
    if (selectionMessagePending && !window.confirm('Ungesendete Nachricht verwerfen?')) return;
    setBusy(true); setError(''); setNotice(''); setConversionPreview(null);
    try {
      const saved = await window.studio.saveIdea({ projectId, id: draft.id || undefined, title: draft.title.trim() || titleFromNote(draft.body), body: draft.body, category: draft.category, turns: draft.turns });
      const next: Draft = { id: saved.id, title: saved.title, body: saved.body, category: saved.category, turns: saved.turns, cardId: saved.cardId };
      if (draft.id) { setDraft(next); setBaseline(signature(next)); }
      else { const blank = emptyDraft(); setDraft(blank); setBaseline(signature(blank)); setDiscussionIdeaId(null); }
      setNotice('Notiz lokal gespeichert.');
      setIdeas(await window.studio.ideas(projectId));
      setSelectedIdeaIds([]);
    } catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function ask(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !agentReady || !message.trim()) return;
    if (!singleDiscussion) {
      if (contextDirty || selectedIdeaIds.length > 1 || selectedIdeaIds.length === 1 && !contextNote) return;
      if (await brainstorm.ask(message)) setMessage('');
      return;
    }
    const next: DraftTurn[] = [...draft.turns.slice(-10), { role: 'user', text: message.trim() }];
    while (next.length > 1 && next.reduce((size, turn) => size + turn.text.length, 0) > 16_000) next.shift();
    setBusy(true); setError(''); setNotice('');
    try {
      const answer = await window.studio.discussIdea({ projectId, turns: next, title: draft.title, body: draft.body, category: draft.category });
      setDraft((old) => ({ ...old, turns: [...next, { role: 'assistant', text: answer.reply }] }));
      setSuggestion(answer);
      setMessage('');
    } catch (reason) { setError(ideaCallError(reason)); }
    finally { setBusy(false); }
  }

  async function reviewConversion() {
    if (busy || !draft.id || dirty || draft.cardId || acceptedPlanNodeId) return;
    setBusy(true); setError(''); setNotice(''); setConversionPreview(null);
    try { setConversionPreview(await window.studio.previewIdeaCardConversion({ projectId, ideaId: draft.id, columnId: selectedColumnId, ...placementInput })); }
    catch (reason) { setError(messageOf(reason)); }
    finally { setBusy(false); }
  }

  async function convert() {
    if (busy || !draft.id || dirty || draft.cardId || acceptedPlanNodeId || !conversionPreview
      || conversionPreview.ideaId !== draft.id || conversionPreview.requestedColumnId !== selectedColumnId
      || conversionPreview.mode === 'create' && conversionPreview.afterCardId !== afterCardId) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const card = await mutate(() => window.studio.convertIdeaToCard({ projectId, ideaId: draft.id, columnId: selectedColumnId, ...placementInput,
        previewToken: conversionPreview.previewToken }));
      if (!card) { setError('Die Karte konnte nicht angelegt werden.'); return; }
      const refreshed = await window.studio.ideas(projectId);
      setIdeas(refreshed);
      const selected = refreshed.find((item) => item.id === draft.id);
      if (selected) {
        const next = { id: selected.id, title: selected.title, body: selected.body, category: selected.category, turns: selected.turns, cardId: selected.cardId };
        setDraft(next); setBaseline(signature(next));
      }
      setNotice(conversionPreview.mode === 'link' ? `Die Idee bleibt der bestehenden Karte ${card.id} zugeordnet.`
        : 'Karte angelegt. Ein Agent wurde dadurch nicht gestartet.');
      setStage('processed'); setPage(1);
    } catch (reason) { setError(messageOf(reason)); }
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
    setBusy(true); setError(''); setNotice('');
    try {
      const placed = await placeIdeaOnWhiteboard(window.studio, projectId, item, () => activeProject.current);
      if (!activeProject.current) return;
      onOpenWhiteboard(placed.id);
    } catch (reason) { if (activeProject.current) setError(messageOf(reason)); }
    finally { if (activeProject.current) setBusy(false); }
  }

  function canLeaveForWhiteboard(item: Idea): boolean {
    if (dirty && item.id === draft.id) { setError('Speichere die Änderungen an dieser Notiz zuerst.'); return false; }
    return !(dirty || message.trim() || selectionMessagePending)
      || window.confirm('Nicht gespeicherte Änderungen oder eine ungesendete Nachricht verwerfen?');
  }

  function openAcceptedPlanSource(item: Idea) {
    if (busy || !onOpenWhiteboard || !item.acceptedPlanNodeId || item.projectId !== projectId) return;
    if (canLeaveForWhiteboard(item)) onOpenWhiteboard(item.acceptedPlanNodeId);
  }

  function openSynthesisDraft(saved: Idea) {
    const next: Draft = { id: saved.id, title: saved.title, body: saved.body,
      category: saved.category, turns: saved.turns, cardId: saved.cardId };
    setDraft(next); setBaseline(signature(next)); setSelectedIdeaIds([]); setDiscussionIdeaId(null);
    setStage('open'); setPage(1); setError(''); setNotice('Neue Notiz mit Quellverweisen gespeichert. Die ursprünglichen Ideen bleiben offen.');
    void window.studio.ideas(projectId).then(setIdeas).catch((reason: unknown) => setError(`Notiz gespeichert, Liste nicht aktualisiert: ${messageOf(reason)}`));
    requestAnimationFrame(() => { editor.current?.scrollIntoView?.({ block: 'start' }); noteField.current?.focus(); });
  }

  return <section className="ideas-page" aria-label="Ideenraum">
    {workspaceId && preview?.workspaceId === workspaceId && preview.idea.projectId === projectId && onOpenWhiteboard &&
      <HostedDraftPreview key={workspaceId + '/' + preview.idea.id} workspaceId={workspaceId} projectId={projectId}
        title={preview.idea.title} body={preview.idea.body} onDismiss={() => setPreview(null)}
        onShared={id => { setPreview(null); onOpenWhiteboard(id); }} />}
    <ProjectViewTabs active="ideas" onNavigate={navigateTo} disabled={busy || !onNavigate} language={language} />
    <header className="ideas-heading"><p>Schreib den Gedanken auf oder sammle Trello-Karten. Unfertiges bleibt hier, bis du es bewusst in den Plan oder als Aufgabe übernimmst.</p><button className="secondary-button ideas-trello-entry" type="button" onClick={() => setShowTrelloImport(true)} disabled={busy || dirty} title={dirty ? 'Speichere die aktuelle Notiz vor dem Trello-Abgleich.' : 'Trello-Board auswählen und Karten als Notizen importieren'}><ArrowDownToLine size={15} aria-hidden="true" /> Trello-Karten sammeln</button></header>
    <form ref={editor} className="ideas-editor" onSubmit={(event) => void save(event)}>
      <div className="ideas-editor-head"><h3>{selectedLocked ? 'Übernommene Notiz' : draft.id ? 'Notiz bearbeiten' : 'Neue Notiz'}</h3><div className="ideas-editor-meta"><label>Bereich <select aria-label="Bereich der Notiz" value={draft.category} disabled={busy || selectedLocked} onChange={(event) => setDraft((old) => ({ ...old, category: event.target.value as IdeaCategory }))}>{categories.map((category) => <option key={category} value={category}>{labels[category]}</option>)}</select></label>{draft.id ? <button className="text-button" type="button" disabled={busy} onClick={() => switchTo()}><Plus size={15} /> Neue Notiz</button> : null}</div></div>
      <label className="ideas-note-field"><span className="sr-only">Notiz</span><textarea ref={noteField} rows={3} maxLength={8_000} value={draft.body} disabled={busy || selectedLocked} onChange={(event) => setDraft((old) => ({ ...old, body: event.target.value }))} placeholder="Was geht dir gerade durch den Kopf?" /></label>
      <div className="ideas-editor-foot"><details className="ideas-title-option"><summary>Kurztitel optional</summary><label>Kurztitel<input maxLength={160} value={draft.title} disabled={busy || selectedLocked} onChange={(event) => setDraft((old) => ({ ...old, title: event.target.value }))} placeholder="Sonst nehmen wir die erste Zeile" /></label></details><span className="ideas-dirty">{selectedLocked ? 'Übernommen · Quelle bleibt unverändert' : dirty ? 'Noch nicht gespeichert' : draft.id ? 'Gespeichert' : ''}</span><button className="primary-button" type="submit" disabled={busy || selectedLocked || Boolean(draft.id) && !dirty || !draft.title.trim() && !draft.body.trim()}>{draft.id ? 'Änderungen speichern' : 'Notiz festhalten'}</button></div>
      {suggestion && (suggestion.suggestedTitle || suggestion.suggestedBody) ? <div className="ideas-suggestion"><strong>Vorschlag des Agenten</strong>{suggestion.suggestedTitle ? <p>{suggestion.suggestedTitle}</p> : null}{suggestion.suggestedBody ? <small>{suggestion.suggestedBody}</small> : null}<button className="secondary-button" type="button" disabled={busy} onClick={() => { setDraft((old) => ({ ...old, title: suggestion.suggestedTitle || old.title, body: suggestion.suggestedBody || old.body, category: suggestion.suggestedCategory ?? old.category })); setSuggestion(null); }}>Vorschlag übernehmen</button></div> : null}
    </form>
    {selectedIdea?.synthesisSources?.length ? <section className="ideas-synthesis-sources" aria-label="Quellen des Entwurfs"><h4>Quellen dieser Notiz</h4><ol>{selectedIdea.synthesisSources.map((source) => {
      const current = ideas.find((item) => item.id === source.id);
      return <li key={source.id}><button className="text-button" type="button" disabled={busy || !current} onClick={() => current && switchTo(current)}>{source.title} <ArrowRight size={14} aria-hidden="true" /></button><small>{!current ? 'Quelle nicht mehr vorhanden' : current.updatedAt !== source.reviewedUpdatedAt ? 'Seit dem Entwurf geändert' : 'Stand beim Entwurf'} · {new Date(source.reviewedUpdatedAt).toLocaleString('de-DE')} · ID {source.id}</small></li>;
    })}</ol><p>Diese Notiz ist ein offener Entwurf. Die ursprünglichen Ideen bleiben eigenständig.</p></section> : null}
    <nav className="ideas-stage-filter" aria-label="Notizstatus">
      {([['open', 'Offen', stageCounts.open], ['processed', 'Verarbeitet', stageCounts.processed], ['merged', 'Verbunden', stageCounts.merged], ['all', 'Alle', ideas.length]] as const).map(([value, name, count]) =>
        <button key={value} type="button" className={stage === value ? 'active' : ''} aria-current={stage === value ? 'true' : undefined}
          onClick={() => { setStage(value); setPage(1); }}>{name} <span>{count}</span></button>)}
    </nav>
    <div className="ideas-flow">
      <section className="ideas-shelf" aria-label="Gespeicherte Notizen"><div className="ideas-shelf-head"><h3>Notizen <span>{ideas.length}</span></h3><div className="ideas-shelf-controls"><label className="ideas-search-label"><span className="sr-only">Notizen suchen</span><input type="search" aria-label="Notizen suchen" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder="Notizen suchen" /></label><label>Zeigen <select value={filter} onChange={(event) => { setFilter(event.target.value as IdeaCategory | 'all'); setPage(1); }}><option value="all">Alle</option>{categories.map((category) => <option key={category} value={category}>{labels[category]}</option>)}</select></label></div></div>
        {loading ? <p className="ideas-muted">Notizen werden geladen…</p> : visible.length === 0 ? <p className="ideas-muted">{ideas.length ? 'Keine Notizen für diese Suche.' : 'Hier erscheinen deine gespeicherten Notizen.'}</p> : <><p className="ideas-result-count">{visible.length} Treffer · {Math.min((currentPage - 1) * NOTES_PER_PAGE + 1, visible.length)}–{Math.min(currentPage * NOTES_PER_PAGE, visible.length)} sichtbar</p><div className="ideas-note-grid">{shown.map((item) => <article className={`ideas-note ${item.id === draft.id ? 'selected' : ''} ${item.id === draggingIdeaId ? 'dragging' : ''} ${selectedIdeaIds.includes(item.id) ? 'in-selection' : ''}`} draggable={!busy && stageOf(item) === 'open'} onDragStart={(event) => { event.dataTransfer.setData(IDEA_DRAG_TYPE, item.id); event.dataTransfer.effectAllowed = 'copy'; setDraggingIdeaId(item.id); }} onDragEnd={() => { setDraggingIdeaId(null); setDropActive(false); }} key={item.id}><span className="ideas-note-marker" aria-hidden="true" /><div className="ideas-note-top"><span>{labels[item.category]}</span>{stageOf(item) === 'open' ? <label className="ideas-note-select"><input type="checkbox" checked={selectedIdeaIds.includes(item.id)} disabled={busy || !selectedIdeaIds.includes(item.id) && selectedIdeaIds.length >= 6} onChange={() => toggleIdeaSelection(item)} aria-label={`Idee „${item.title}“ für gemeinsames Gespräch auswählen`} />Auswählen</label> : null}<GripVertical size={15} aria-hidden="true" /></div><button className="ideas-note-open" type="button" disabled={busy} aria-current={item.id === draft.id ? 'true' : undefined} onClick={() => switchTo(item)}><strong>{item.title}</strong>{noteExcerpt(item) ? <span>{noteExcerpt(item)}</span> : null}</button><div className="ideas-note-foot"><small>{item.cardId ? 'Im Board' : item.mergedIntoIdeaId ? 'Verbunden' : item.acceptedPlanNodeId ? 'Im Plan' : new Date(item.updatedAt).toLocaleDateString('de-DE')}</small>{stageOf(item) === 'open' ? <button className="text-button" type="button" disabled={busy} onClick={() => openDiscussion(item)}>Weiterdenken <ArrowRight size={14} /></button> : null}{onOpenWhiteboard && item.acceptedPlanNodeId && !item.cardId ? <button className="text-button" type="button" disabled={busy || dirty && item.id === draft.id} title={dirty && item.id === draft.id ? "Speichere die Änderungen zuerst." : undefined} aria-label={`Planstelle von „${item.title}“ öffnen`} onClick={() => openAcceptedPlanSource(item)}>Planstelle öffnen <ArrowRight size={14} /></button> : onOpenWhiteboard ? <button className="text-button" type="button" disabled={busy || dirty && item.id === draft.id} title={dirty && item.id === draft.id ? "Speichere die Änderungen zuerst." : undefined} aria-label={workspaceId ? `Notiz ${item.title} fürs Team-Whiteboard prüfen` : `Notiz ${item.title} auf Whiteboard platzieren`} onClick={() => void placeOnWhiteboard(item)}>{workspaceId ? 'Fürs Team prüfen' : 'Auf Whiteboard'} <ArrowRight size={14} /></button> : null}</div></article>)}</div>{totalPages > 1 ? <nav className="ideas-pagination" aria-label="Notizseiten"><button className="text-button" type="button" disabled={currentPage === 1} onClick={() => setPage(currentPage - 1)}>Zurück</button><span>Seite {currentPage} von {totalPages}</span><button className="text-button" type="button" disabled={currentPage === totalPages} onClick={() => setPage(currentPage + 1)}>Weiter</button></nav> : null}</>}
      </section>
      <section className={`ideas-conversation ${dropActive ? 'drop-active' : ''}`} aria-label="Idee besprechen" onDragOver={(event) => { if (event.dataTransfer.types.includes(IDEA_DRAG_TYPE)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setDropActive(true); } }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropActive(false); }} onDrop={dropIdea}>
        <div className="ideas-conversation-head"><MessageCircle size={20} aria-hidden="true" /><h3>Weiterdenken</h3></div>
        {singleDiscussion || selectedIdeaIds.length >= 2 ?
          <IdeaAgentSetup agents={snapshot.agents} onReadyChange={setAgentReady} onOpenAgents={onOpenAgents} disabled={busy} /> :
          <ConversationAgentSetup scope={{ role: 'ideas', projectId }} agents={snapshot.agents} onReadyChange={setAgentReady}
            onOpenAgents={onOpenAgents} disabled={busy} />}
        {selectedIdeaIds.length >= 2 ? <IdeaSelectionDiscussion key={`${projectId}:${selectedIdeaIds.join('|')}`} projectId={projectId}
          ideaIds={selectedIdeaIds} dirtySelected={dirty && selectedIdeaIds.includes(draft.id)} agentReady={agentReady} onMessagePendingChange={setSelectionMessagePending} onClear={clearIdeaSelection} onSynthesisSaved={openSynthesisDraft} /> : <>
        {singleDiscussion ? <>
          <p className="ideas-conversation-subject">{draft.title}</p>
          <button type="button" className="text-button" disabled={busy} onClick={() => {
            if (message.trim() && !window.confirm('Ungesendete Nachricht verwerfen?')) return;
            setDiscussionIdeaId(null); setMessage(''); setSuggestion(null);
          }}>Frei weiterdenken</button>
          <div className="ideas-turns" aria-live="polite">{draft.turns.length ? draft.turns.map((turn, index) => <div className={`ideas-turn ${turn.role}`} key={`${index}-${turn.role}`}><strong>{turn.role === 'user' ? 'Du' : 'Codex'}</strong><p>{turn.text}</p></div>) : <p className="ideas-muted">Was soll an dieser Idee genauer werden?</p>}</div>
        </> : <>
          {contextNote && <button className="text-button" type="button" disabled={busy} onClick={clearIdeaSelection}>Auswahl leeren</button>}
          {contextDirty && <p className="ideas-muted">Speichere die ausgewählte Notiz zuerst.</p>}
          <BrainstormConversation chat={brainstorm} noteTitle={contextNote?.title} busy={busy}
            onOpen={id => { const item = ideas.find(entry => entry.id === id); if (item && switchTo(item)) noteField.current?.focus(); }} />
        </>}
        <form className="ideas-ask" onSubmit={(event) => void ask(event)}>
          <label>Nachricht<textarea ref={messageField} rows={3} maxLength={singleDiscussion ? 4_000 : BRAINSTORM_QUESTION}
            value={message} disabled={busy} onChange={(event) => setMessage(event.target.value)}
            placeholder={singleDiscussion ? 'Stell eine Frage zur Notiz …' : 'Welche Funktionen könnten wir noch ergänzen?'} /></label>
          <button className="secondary-button" type="submit" disabled={busy || !agentReady || !message.trim() || contextDirty}>
            <Send size={16} /> {busy ? 'Bitte warten…' : 'Besprechen'}</button>
        </form>
        {singleDiscussion ? <details className="ideas-disclosure"><summary>Welche Daten gehen an Codex?</summary><p>„Besprechen“ sendet Gespräch, editierbaren Titel, Notizen, Bereich, Projektname, das reguläre Projekt-README (maximal 12 KB) und eine geordnete Übersicht der ersten 80 aktiven Board-Karten mit Titel, Spaltenname, Spalten- und Karten-ID sowie Position an den unter Workflows eingestellten Codex-Agenten. Bei mehr Karten ist die Übersicht unvollständig. Andere Projektdateien werden hier nicht mitgegeben. Antworten ändern nichts automatisch.</p></details> : <BrainstormDisclosure />}
        </>}
      </section>
    </div>
    {draft.id ? <><section className="ideas-convert" aria-label="Ins Board übernehmen"><div><h3>Als Aufgabe ins Board</h3><p>{acceptedPlanNodeId ? 'Diese Notiz ist bereits Teil des Plans. Prüfe die akzeptierte Fassung auf dem Whiteboard, bevor du sie zur Aufgabe machst.' : 'Prüfe die Übernahme, bevor du sie bestätigst. Ein Agent startet dadurch nicht.'}</p></div>{draft.cardId ? <button className="secondary-button" type="button" onClick={() => onOpenCard(draft.cardId!)}>Karte öffnen <ArrowRight size={16} /></button> : mergedIntoIdeaId ? <button className="secondary-button" type="button" onClick={() => switchTo(ideas.find((item) => item.id === mergedIntoIdeaId))}>Hauptidee öffnen <ArrowRight size={16} /></button> : acceptedPlanNodeId ? <div className="ideas-convert-controls">{onOpenWhiteboard && selectedIdea ? <button className="secondary-button" type="button" disabled={busy || dirty} onClick={() => openAcceptedPlanSource(selectedIdea)}>Planstelle prüfen <ArrowRight size={16} /></button> : null}</div> : <div className="ideas-convert-controls"><label>Spalte<select value={selectedColumnId} disabled={busy || dirty || !manualColumns.length} onChange={(event) => { setColumnId(event.target.value); setPlacement('end'); }}>{manualColumns.map((column) => <option key={column.id} value={column.id}>{column.name}</option>)}</select></label><label>Position<select aria-label="Position der neuen Karte" value={selectedPlacement} disabled={busy || dirty || !manualColumns.length} onChange={(event) => setPlacement(event.target.value)}><option value="end">Am Ende</option>{columnCards.length ? <option value="start">Am Anfang</option> : null}{columnCards.map((card) => <option key={card.id} value={`after:${card.id}`}>Nach {card.title} · {card.id.slice(0, 8)}</option>)}</select></label><button className="secondary-button" type="button" onClick={() => void reviewConversion()} disabled={busy || dirty}>Übernahme prüfen <ArrowRight size={16} /></button>{!manualColumns.length ? <small>Neue Karten brauchen eine Spalte ohne automatischen Agentenstart. Bereits übernommene Ideen kannst du trotzdem prüfen.</small> : dirty ? <small>Speichere die Notiz zuerst.</small> : null}</div>}</section>
      {savedPlacementDraft && !draft.cardId && !mergedIntoIdeaId && !acceptedPlanNodeId ? <div className="ideas-placement-draft" role="status"><span>{savedPlacementCurrent
        ? `Gespeicherter Platzierungsentwurf: nach „${savedPlacementAnchor?.title}“ in „${savedPlacementColumn?.name}“. Noch keine Board-Änderung.`
        : 'Der gespeicherte Platzierungsentwurf passt nicht mehr zum aktuellen Board. Wähle die Position neu.'}</span>{savedPlacementCurrent ? <button className="text-button" type="button" disabled={busy || dirty} onClick={() => {
          setColumnId(savedPlacementDraft.columnId); setPlacement(`after:${savedPlacementDraft.afterCardId}`);
          setConversionPreview(null); setNotice('Position vorausgewählt. Prüfe jetzt die aktuelle Übernahmevorschau; erst danach kannst du die Karte anlegen.');
        }}>Position auswählen</button> : null}</div> : null}
      {conversionPreview && !acceptedPlanNodeId && conversionPreview.ideaId === draft.id && conversionPreview.requestedColumnId === selectedColumnId && (conversionPreview.mode === 'link' || conversionPreview.afterCardId === afterCardId) && !dirty ? <section className="ideas-conversion-preview" aria-label="Übernahmevorschau" ref={conversionPreviewField} tabIndex={-1}><div><strong>{conversionPreview.mode === 'link' ? 'Bereits als Karte übernommen' : 'Neue Karte im Board'}</strong><p>{conversionPreview.title}</p>{conversionPreview.description ? <div className="ideas-conversion-description"><span>Beschreibung</span><p tabIndex={0}>{conversionPreview.description}</p></div> : null}<span>Spalte: {conversionPreview.columnName}{conversionPreview.archived ? ' · Archiviert' : ''}</span>{conversionPreview.placementLabel ? <span>Position: {conversionPreview.placementLabel}</span> : null}{conversionPreview.cardId ? <span>Karten-ID: {conversionPreview.cardId}</span> : null}{conversionPreview.synthesisSources?.length ? <div className="ideas-conversion-sources"><strong>Quellen der Synthese</strong><ul>{conversionPreview.synthesisSources.map((source) => <li key={source.id}>{source.title} · {synthesisSourceOutcome(source)}</li>)}</ul><small>Nur unveränderte offene Quellen wechseln nach der Bestätigung zu „Verarbeitet“ und verweisen auf diese Karten-ID. Ihre Texte bleiben unverändert.</small></div> : null}{conversionPreview.mode === 'link' ? <small>Die gewählte Zielspalte und Position werden nicht verwendet. Diese Idee gehört bereits zu dieser Karte.</small> : <small>Die Position wird erst mit „Karte anlegen“ übernommen. Es startet kein Agent.</small>}</div><div className="ideas-conversion-actions"><button className="secondary-button" type="button" disabled={busy} onClick={() => setConversionPreview(null)}>Zurück</button><button className="primary-button" type="button" disabled={busy} onClick={() => void convert()}>{conversionPreview.mode === 'link' ? 'Bestehende Karte bestätigen' : 'Karte anlegen'}</button></div></section> : null}
      <details className="ideas-similar"><summary>Ähnliche Einträge prüfen</summary><IdeaMatchPanel key={`matches-${draft.id}-${ideas.find((item) => item.id === draft.id)?.updatedAt ?? ''}`} projectId={projectId} ideaId={draft.id} dirty={dirty} onOpenIdea={(id) => { const item = ideas.find((entry) => entry.id === id); if (item) switchTo(item); }} onOpenCard={onOpenCard} onLinksChanged={async () => setIdeas(await window.studio.ideas(projectId))} /></details></> : null}
    {error ? <p role="alert" className="ideas-feedback error">{error}</p> : null}
    {notice ? <p role="status" className="ideas-feedback">{notice}</p> : null}
    {showTrelloImport ? <TrelloImportPanel key={`ideas-${projectId}`} projectId={projectId} columns={snapshot.columns} mutate={mutate} destination="ideas" onBoardImported={() => { setShowTrelloImport(false); onNavigate?.('board'); }} onIdeasImported={async () => {
      const refreshed = await window.studio.ideas(projectId);
      setIdeas(refreshed);
      const selected = refreshed.find((item) => item.id === draft.id);
      if (selected && !dirty) {
        const next: Draft = { id: selected.id, title: selected.title, body: selected.body, category: selected.category, turns: selected.turns, cardId: selected.cardId };
        setDraft(next); setBaseline(signature(next));
      }
    }} onClose={() => setShowTrelloImport(false)} /> : null}
  </section>;
}

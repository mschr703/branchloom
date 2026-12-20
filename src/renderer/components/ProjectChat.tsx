import { useUiLanguage } from '../ui-language';
import { projectChatText } from './project-chat-language';
import { languageLocale } from '../language';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, CornerDownLeft, Send } from 'lucide-react';
import type { ProjectSnapshot } from '../../shared/types';
import type { DraftTurn } from '../../shared/task-draft';
import { currentIdeaPlacement, type IdeaCategory, type IdeaReply } from '../../shared/ideas';
import type { ProjectChatReply, ProjectChatSuggestion, ProjectChatThreadSummary } from '../../shared/project-chat';
import type { ProjectMemoryHit } from '../../shared/project-memory-index';
import { prepareChatCanvasNode } from '../project-chat-canvas';
import { parseQueueDeadline } from '../../shared/queue-deadline';
import { HostedDraftPreview } from './HostedDraftPreview';
import { IdeaAgentSetup } from './IdeaAgentSetup';
import { ModelAnswerText } from './ModelAnswerText';
import './project-chat.css';
import { ProjectChatContext } from './ProjectChatContext';

interface Props {
  snapshot: ProjectSnapshot;
  onOpenCard?: (cardId: string) => void;
  onOpenSession?: (sessionId: string) => void;
  onOpenIdea?: (ideaId: string, placement?: NonNullable<IdeaReply['suggestedPlacement']>) => void;
  onSaveTask?: (title: string, description: string) => Promise<void>;
  workspaceId?: string;
  onSharedDraft?: (nodeId: string) => void;
  onSaveCanvas?: (title: string, description: string) => Promise<void>;
  onQueueCommand?: (text: string) => boolean | void;
  onOpenAgents?: () => void;
  active?: boolean;
  focusCard?: { cardId: string; token: number } | null;
}

interface ConversationTurn extends DraftTurn { sources?: ProjectMemoryHit[]; indexedAt?: string | null; restored?: boolean }
interface ChatIdeaDraft { answer: IdeaReply; title: string; body: string;
  category: IdeaCategory; turns: DraftTurn[]; createToken: string; saveAttempted: boolean }
const chatError = (reason: unknown): string => {
  const detail = reason instanceof Error ? reason.message : String(reason);
  return detail.startsWith('Error invoking remote method') && detail.includes('Error: ')
    ? detail.slice(detail.lastIndexOf('Error: ') + 7) : detail;
};

export function ProjectChat({ snapshot, workspaceId, onSharedDraft, focusCard, onOpenCard, onOpenSession, onOpenIdea, onSaveTask, onSaveCanvas, onQueueCommand, onOpenAgents, active = true }: Props) {
  const language = useUiLanguage();
  const t = projectChatText[language];
  const locale = languageLocale(language);
  const kindName = { task: t.task, conversation: t.agentRun, commit: t.commit, code: t.code } as const;
  const ideaCategories: Record<IdeaCategory, string> = { idea: t.idea, backlog: t.backlog, roadmap: t.roadmap };
  const projectId = snapshot.project.id;
  const [turns, setTurns] = useState<ConversationTurn[]>([]);
  const [message, setMessage] = useState('');
  const [agentReady, setAgentReady] = useState(false);
  const [reply, setReply] = useState<ProjectChatReply | null>(null);
  const [draft, setDraft] = useState<ProjectChatSuggestion | null>(null);
  const [draftReply, setDraftReply] = useState<ProjectChatReply | null>(null);
  const [draftEdited, setDraftEdited] = useState(false);
  const [pendingSuggestion, setPendingSuggestion] = useState<{ draft: ProjectChatSuggestion; reply: ProjectChatReply } | null>(null);
  const [ideaDraft, setIdeaDraft] = useState<ChatIdeaDraft | null>(null);
  const [savedIdeaId, setSavedIdeaId] = useState<string | null>(null);
  const [placementSaveNotice, setPlacementSaveNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [threads, setThreads] = useState<ProjectChatThreadSummary[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState<{ kind: 'new' } | { kind: 'open'; id: string } | null>(null);
  const [historyNote, setHistoryNote] = useState('');
  const savingCanvas = useRef<number | null>(null);
  const [reviewScope, setReviewScope] = useState<string | null>(null);
  const savingIdea = useRef<number | null>(null);
  const projectEpoch = useRef(0);
  const messageField = useRef<HTMLTextAreaElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const [usedFocus, setUsedFocus] = useState<number | null>(null);
  const card = focusCard && usedFocus !== focusCard.token
    ? snapshot.cards.find(item => item.id === focusCard.cardId && !item.archivedAt) : null;
  const cardIntro = card ? `Zur Karte „${card.title}“ (#${card.id.slice(0, 6)}): ` : '';
  const historyAvailable = typeof window !== 'undefined' && typeof window.studio?.listProjectChatThreads === 'function';
  const queueRequest = Boolean(onQueueCommand && /^(?:(?:hey[, ]*)?arbeite)\s+bis\b/i.test(message.trim()));
  let canvasProblem = '';
  if (draft?.kind === 'canvas') {
    try { prepareChatCanvasNode(projectId, draftReply, draft); }
    catch (reason) { canvasProblem = reason instanceof Error ? reason.message : String(reason); }
  }

  useLayoutEffect(() => {
    projectEpoch.current++;
    const epoch = projectEpoch.current;
    savingCanvas.current = null;
    setReviewScope(null);
    savingIdea.current = null;
    setUsedFocus(null); setTurns([]); setMessage(''); setReply(null); setDraft(null); setDraftReply(null);
    setDraftEdited(false); setPendingSuggestion(null); setError(''); setSaved(false); setBusy(false);
    setIdeaDraft(null); setSavedIdeaId(null); setPlacementSaveNotice('');
    setThreadId(null); setThreads([]); setConfirmDelete(false); setPendingNavigation(null); setHistoryNote('');
    if (historyAvailable) {
      setBusy(true);
      void (async () => {
        try {
          const available = await window.studio.listProjectChatThreads(projectId);
          const latest = available[0] ? await window.studio.getProjectChatThread({ projectId, id: available[0].id }) : null;
          if (epoch !== projectEpoch.current) return;
          setThreads(available);
          if (latest) { setThreadId(latest.id); setTurns(latest.turns.map((turn) => ({ ...turn, restored: true }))); setHistoryNote(t.savedHistory); }
        } catch (reason) {
          if (epoch === projectEpoch.current) setError(reason instanceof Error ? reason.message : String(reason));
        } finally { if (epoch === projectEpoch.current) setBusy(false); }
      })();
    }
    return () => { projectEpoch.current++; };
  }, [projectId]);
  useEffect(() => { if (turns.length && transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight; }, [turns]);

  function newConversation() {
    projectEpoch.current++;
    setThreadId(null); setTurns([]); setMessage(''); setReply(null); setDraft(null); setDraftReply(null);
    setDraftEdited(false); setPendingSuggestion(null); setError(''); setSaved(false); setBusy(false);
    setIdeaDraft(null); setSavedIdeaId(null); setPlacementSaveNotice('');
    savingIdea.current = null;
    setConfirmDelete(false); setPendingNavigation(null); setHistoryNote(t.newHint);
  }

  function navigateConversation(target: { kind: 'new' } | { kind: 'open'; id: string }) {
    if (busy) return;
    if (draft && draftEdited && !saved || ideaDraft && !savedIdeaId) { setPendingNavigation(target); return; }
    if (target.kind === 'new') newConversation();
    else void openConversation(target.id);
  }

  async function openConversation(id: string) {
    if (!historyAvailable || id === threadId) return;
    const epoch = ++projectEpoch.current;
    setBusy(true); setError(''); setConfirmDelete(false);
    try {
      const loaded = await window.studio.getProjectChatThread({ projectId, id });
      if (epoch !== projectEpoch.current) return;
      setThreadId(loaded.id); setTurns(loaded.turns.map((turn) => ({ ...turn, restored: true }))); setMessage(''); setReply(null); setDraft(null); setDraftReply(null);
      setDraftEdited(false); setPendingSuggestion(null); setSaved(false); setPendingNavigation(null); setHistoryNote(t.savedHistory);
      setIdeaDraft(null); setSavedIdeaId(null); setPlacementSaveNotice('');
    } catch (reason) { if (epoch === projectEpoch.current) setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { if (epoch === projectEpoch.current) setBusy(false); }
  }

  async function deleteConversation() {
    if (!historyAvailable || !threadId || !confirmDelete) return;
    const epoch = ++projectEpoch.current;
    setBusy(true); setError('');
    try {
      await window.studio.deleteProjectChatThread({ projectId, id: threadId });
      const available = await window.studio.listProjectChatThreads(projectId);
      const latest = available[0] ? await window.studio.getProjectChatThread({ projectId, id: available[0].id }) : null;
      if (epoch !== projectEpoch.current) return;
      setThreads(available); setThreadId(latest?.id ?? null); setTurns(latest?.turns.map((turn) => ({ ...turn, restored: true })) ?? []);
      setMessage(''); setReply(null); setDraft(null); setDraftReply(null); setDraftEdited(false);
      setPendingSuggestion(null); setSaved(false); setConfirmDelete(false); setPendingNavigation(null);
      setIdeaDraft(null); setSavedIdeaId(null); setPlacementSaveNotice('');
      setHistoryNote(latest ? t.savedHistory : t.noHistory);
    } catch (reason) { if (epoch === projectEpoch.current) setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { if (epoch === projectEpoch.current) setBusy(false); }
  }

  async function ask(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !message.trim()) return;
    if (queueRequest && onQueueCommand) {
      try {
        parseQueueDeadline(message.trim());
        if (onQueueCommand(message.trim()) === false) return;
        setMessage(''); setError('');
      } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
      return;
    }
    if (!agentReady) return;
    if (turns.length >= 200) { setError(t.full); return; }
    const next: ConversationTurn[] = [...turns.slice(-10), { role: 'user', text: message.trim() }];
    while (next.length > 1 && next.reduce((size, turn) => size + turn.text.length, 0) > 16_000) next.splice(0, 2);
    const epoch = projectEpoch.current;
    setBusy(true); setError('');
    try {
      const answer = await window.studio.discussProject({ projectId,
        turns: next.map(({ role, text }) => ({ role, text })) });
      if (epoch !== projectEpoch.current) return;
      const completed: ConversationTurn[] = [...turns, { role: 'user', text: message.trim() },
        { role: 'assistant', text: answer.answer, sources: answer.sources, indexedAt: answer.index.indexedAt }];
      setTurns(completed);
      setReply(answer);
      if (answer.suggestion) {
        if (draft && draftEdited && !saved) setPendingSuggestion({ draft: answer.suggestion, reply: answer });
        else { setDraft(answer.suggestion); setDraftReply(answer); setDraftEdited(false); setPendingSuggestion(null); setSaved(false); }
      }
      setMessage('');
      if (historyAvailable) {
        try {
          const stored = await window.studio.saveProjectChatThread({ projectId, id: threadId, turns: completed });
          if (epoch !== projectEpoch.current) return;
          setThreadId(stored.id);
          const available = await window.studio.listProjectChatThreads(projectId);
          if (epoch !== projectEpoch.current) return;
          setThreads(available);
          setHistoryNote(t.local);
        } catch (reason) {
          if (epoch === projectEpoch.current) {
            setHistoryNote(t.temporary);
            setError(`${t.saveError}: ${reason instanceof Error ? reason.message : String(reason)}`);
          }
        }
      }
    } catch (reason) { if (epoch === projectEpoch.current) setError(chatError(reason)); }
    finally { if (epoch === projectEpoch.current) setBusy(false); }
  }

  async function saveTask() {
    if (!onSaveTask || !draft || draft.kind !== 'task' || !draft.title.trim() || !draft.body.trim() || busy) return;
    setBusy(true); setError('');
    const steps = draft.steps.map((step) => step.trim()).filter(Boolean);
    const description = [draft.body.trim(), steps.length ? `Schritte:\n${steps.map((step) => `- ${step}`).join('\n')}` : '']
      .filter(Boolean).join('\n\n');
    const epoch = projectEpoch.current;
    try { await onSaveTask(draft.title.trim(), description); if (epoch === projectEpoch.current) setSaved(true); }
    catch (reason) { if (epoch === projectEpoch.current) setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { if (epoch === projectEpoch.current) setBusy(false); }
  }

  async function discussCurrentIdea() {
    if (busy || !agentReady || !message.trim()) return;
    if (ideaDraft && !savedIdeaId) { setError(t.reviewFirst); return; }
    const input = message.trim();
    const turns: DraftTurn[] = [{ role: 'user', text: input }];
    const epoch = projectEpoch.current;
    setBusy(true); setError('');
    try {
      const answer = await window.studio.discussIdea({ projectId, turns, title: '', body: '', category: 'idea' });
      if (epoch !== projectEpoch.current) return;
      const title = answer.suggestedTitle.trim() || input.split(/\r?\n/).map((line) => line.trim()).find(Boolean)?.slice(0, 100) || '';
      setIdeaDraft({ answer, title, body: answer.suggestedBody.trim() || input,
        category: answer.suggestedCategory ?? 'idea', turns: [...turns, { role: 'assistant', text: answer.reply }],
        createToken: crypto.randomUUID(), saveAttempted: false });
      setPlacementSaveNotice('');
      setConfirmDelete(false);
      setSavedIdeaId(null); setMessage('');
    } catch (reason) { if (epoch === projectEpoch.current) setError(chatError(reason)); }
    finally { if (epoch === projectEpoch.current) setBusy(false); }
  }

  async function saveCurrentIdea() {
    if (busy || savingIdea.current !== null || !ideaDraft || savedIdeaId || !ideaDraft.title.trim()) return;
    const epoch = projectEpoch.current;
    savingIdea.current = epoch;
    setIdeaDraft({ ...ideaDraft, saveAttempted: true });
    setBusy(true); setError('');
    try {
      const placement = ideaDraft.answer.suggestedPlacement;
      const placementDraft = placement && Array.isArray(placement.reviewedOrder) && placement.reviewedAnchorUpdatedAt
        && Array.isArray(placement.reviewedBoard)
        ? { columnId: placement.columnId, afterCardId: placement.afterCardId,
          reviewedOrder: placement.reviewedOrder, reviewedAnchorUpdatedAt: placement.reviewedAnchorUpdatedAt,
          reviewedBoard: placement.reviewedBoard }
        : null;
      const savedIdea = await window.studio.saveIdea({ projectId, title: ideaDraft.title.trim(),
        body: ideaDraft.body.trim(), category: ideaDraft.category, turns: ideaDraft.turns,
        createToken: ideaDraft.createToken, placementDraft });
      if (epoch !== projectEpoch.current) return;
      if (savedIdea.projectId !== projectId || savedIdea.cardId || !savedIdea.id)
        throw new Error(t.missing);
      setIdeaDraft((current) => current && current.createToken === ideaDraft.createToken
        ? { ...current, answer: { ...current.answer, suggestedPlacement: savedIdea.placementDraft ?? null } } : current);
      setPlacementSaveNotice(placementDraft && !savedIdea.placementDraft
        ? t.stale : '');
      setSavedIdeaId(savedIdea.id);
    } catch (reason) { if (epoch === projectEpoch.current) setError(
      `${reason instanceof Error ? reason.message : String(reason)} ${t.uncertain}`); }
    finally { if (savingIdea.current === epoch) savingIdea.current = null;
      if (epoch === projectEpoch.current) setBusy(false); }
  }

  async function saveCanvas() {
    if (!onSaveCanvas || busy || saved || savingCanvas.current !== null) return;
    setError('');
    let prepared;
    try { prepared = prepareChatCanvasNode(projectId, draftReply, draft); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); return; }
    const epoch = projectEpoch.current;
    savingCanvas.current = epoch;
    setBusy(true);
    try { await onSaveCanvas(prepared.title, prepared.description); if (epoch === projectEpoch.current) setSaved(true); }
    catch (reason) { if (epoch === projectEpoch.current) setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { if (savingCanvas.current === epoch) savingCanvas.current = null; if (epoch === projectEpoch.current) setBusy(false); }
  }

  function openSource(hit: ProjectMemoryHit) {
    if (hit.kind === 'task' && hit.cardId) onOpenCard?.(hit.cardId);
    if (hit.kind === 'conversation' && hit.sessionId) onOpenSession?.(hit.sessionId);
  }

  function suggestQuestion(question: string) {
    setMessage(question);
    messageField.current?.focus();
  }

  const proposedPlacement = ideaDraft?.answer.suggestedPlacement ?? null;
  const proposedAnchor = proposedPlacement ? snapshot.cards.find((card) => card.id === proposedPlacement.afterCardId
    && card.columnId === proposedPlacement.columnId && !card.archivedAt) : null;
  const proposedColumn = proposedPlacement ? snapshot.columns.find((column) => column.id === proposedPlacement.columnId && !column.autoStart) : null;
  const proposedOrderCurrent = currentIdeaPlacement(proposedPlacement, snapshot);
  return <section className="project-chat" aria-label={t.chat}>
    <header className="project-chat-heading">
      <div><h2>{t.privateChat}</h2><p>{t.privateHint}</p></div>
      <div className="project-chat-heading-actions">
        <span className="project-chat-project" title={snapshot.project.name}>{t.project} <strong>{snapshot.project.name}</strong></span>
        {historyAvailable ? <div className="project-chat-history-controls">
          <label>{t.history} <select aria-label={t.open} value={threadId ?? ''} disabled={busy} onChange={(event) => navigateConversation(event.target.value ? { kind: 'open', id: event.target.value } : { kind: 'new' })}>
            <option value="">{t.newChat}</option>
            {threads.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select></label>
          <button type="button" disabled={busy} onClick={() => navigateConversation({ kind: 'new' })}>{t.newAction}</button>
          {threadId ? <button type="button" disabled={busy || Boolean(ideaDraft && !savedIdeaId)}
            title={ideaDraft && !savedIdeaId ? t.saveFirst : undefined}
            onClick={() => { if (confirmDelete) void deleteConversation(); else setConfirmDelete(true); }}>{confirmDelete ? t.confirmDelete : t.delete}</button> : null}
          {confirmDelete ? <button type="button" onClick={() => setConfirmDelete(false)}>{t.cancel}</button> : null}
        </div> : null}
        {pendingNavigation ? <div className="project-chat-navigation-warning" role="alert"><span>{ideaDraft && !savedIdeaId ? t.unsaved : t.notApplied}</span><button type="button" onClick={() => {
          const target = pendingNavigation; setPendingNavigation(null);
          if (target.kind === 'new') newConversation(); else void openConversation(target.id);
        }}>{t.discardSwitch}</button><button type="button" onClick={() => setPendingNavigation(null)}>{t.back}</button></div> : null}
        {historyNote ? <small className="project-chat-history-note" role="status">{historyNote}</small> : null}
        {threads.length === 50 ? <small className="project-chat-history-note">{t.latest}</small> : null}
      </div>
    </header>
    <div className="project-chat-layout">
      <div className="project-chat-main">
        <div ref={transcript} className={`project-chat-transcript${turns.length ? '' : ' is-empty'}`} aria-live="polite">
          {turns.length ? turns.map((turn, index) => <article key={index} className={turn.role === 'user' ? 'project-chat-turn user' : 'project-chat-turn'}><small>{turn.role === 'user' ? t.you : t.projectAgent}</small><p>{turn.role === 'assistant' ? <ModelAnswerText text={turn.text} /> : turn.text}</p>
            {turn.role === 'assistant' && turn.sources?.length ? <details className="project-chat-turn-sources"><summary>{turn.sources.length} {turn.sources.length === 1 ? t.source : t.sources} {t.forAnswer}</summary><ul>{turn.sources.map((hit) => <li key={`${hit.kind}:${hit.sourceId}`}>
              {(hit.kind === 'task' && hit.cardId && onOpenCard) || (hit.kind === 'conversation' && hit.sessionId && onOpenSession)
                ? <button type="button" onClick={() => openSource(hit)}>{kindName[hit.kind]} · {hit.title}<ArrowUpRight size={13} aria-hidden="true" /></button>
                : <span>{kindName[hit.kind]} · {hit.title}</span>}
              <code title={t.sourceId}>{hit.sourceId}</code>
            </li>)}</ul>{turn.indexedAt || turn.restored ? <small>{turn.indexedAt ? `${t.index} ${new Date(turn.indexedAt).toLocaleString(locale)} · ` : ''}{turn.restored ? t.restored : t.atReply}</small> : null}</details> : null}
          </article>) : <div className="project-chat-empty">
            <p>{t.empty}</p>
            <div className="project-chat-prompts" aria-label={t.examples}>
              <button type="button" onClick={() => suggestQuestion('Welche offenen Karten brauchen meine Entscheidung?')}>{t.decisions}</button>
              <button type="button" onClick={() => suggestQuestion('Was ist zu den letzten Änderungen belegt?')}>{t.recent}</button>
            </div>
          </div>}
        </div>
        <form className="project-chat-compose" onSubmit={(event) => void ask(event)}>
          <IdeaAgentSetup agents={snapshot.agents} onReadyChange={setAgentReady} onOpenAgents={onOpenAgents} disabled={busy} context="project" active={active} />
          {card && focusCard && <button className="project-chat-card-reference" type="button"
            disabled={busy || cardIntro.length + message.length > 4_000} onClick={() => {
              setMessage(cardIntro + message); setUsedFocus(focusCard.token); messageField.current?.focus();
            }}>{t.reference} {card.title}</button>}
          <label htmlFor="project-chat-message">{t.question}</label>
          <textarea ref={messageField} id="project-chat-message" rows={3} maxLength={4_000} disabled={busy} value={message} onChange={(event) => setMessage(event.target.value)} onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }} placeholder={t.placeholder} />
          <details className="project-chat-disclosure"><summary>{t.disclosure}</summary>
          <small className="project-chat-idea-disclosure">{t.disclosureText}</small></details>
          <div><small>{queueRequest && t.queue}<span><CornerDownLeft size={12} aria-hidden="true" /> {t.shortcut}</span></small><div className="project-chat-compose-actions"><button type="button" className="secondary-button" disabled={busy || !agentReady || !message.trim()} onClick={() => void discussCurrentIdea()}>{t.discuss}</button><button type="submit" className="primary-button" disabled={busy || !message.trim() || !agentReady && !queueRequest}><Send size={15} aria-hidden="true" /> {busy ? t.checking : t.ask}</button></div></div>
        </form>
        {error ? <p className="inline-error" role="alert">{error}</p> : null}
      </div>
      <aside className="project-chat-evidence" aria-label={t.evidence}>
        {ideaDraft ? <div className="project-chat-idea-draft" aria-label={t.ideaPreview}>
          <div className="project-chat-draft-head"><h3>{t.ideaPreview}</h3><span>{savedIdeaId ? t.saved : t.draft}</span></div>
          <p role="status">{t.workflowReply} <ModelAnswerText text={ideaDraft.answer.reply} /></p>
          {proposedPlacement ? <p className="project-chat-idea-placement">{proposedAnchor && proposedColumn && proposedOrderCurrent
            ? t.placement.replace(/\{(card|column)\}/g, (_, key) => key === 'card' ? proposedAnchor.title : proposedColumn.name)
            : t.placementOld}</p> : null}
          {placementSaveNotice ? <p className="project-chat-idea-placement" role="status">{placementSaveNotice}</p> : null}
          <small>{t.ideaDisclosure}</small>
          <label>{t.title}<input value={ideaDraft.title} maxLength={160} disabled={busy || Boolean(savedIdeaId) || ideaDraft.saveAttempted} onChange={(event) => setIdeaDraft({ ...ideaDraft, title: event.target.value })} /></label>
          <label>{t.note}<textarea value={ideaDraft.body} maxLength={8_000} rows={5} disabled={busy || Boolean(savedIdeaId) || ideaDraft.saveAttempted} onChange={(event) => setIdeaDraft({ ...ideaDraft, body: event.target.value })} /></label>
          <label>{t.category}<select value={ideaDraft.category} disabled={busy || Boolean(savedIdeaId) || ideaDraft.saveAttempted} onChange={(event) => setIdeaDraft({ ...ideaDraft, category: event.target.value as IdeaCategory })}>
            {(Object.keys(ideaCategories) as IdeaCategory[]).map((value) => <option key={value} value={value}>{ideaCategories[value]}</option>)}</select></label>
          <small>{t.categoryHint}</small>
          {savedIdeaId ? <><p role="status">{t.noteSaved}</p>
            {onOpenIdea ? <><button type="button" className="text-button" onClick={() => {
              if (proposedAnchor && proposedColumn && proposedPlacement && proposedOrderCurrent) onOpenIdea(savedIdeaId, proposedPlacement);
              else onOpenIdea(savedIdeaId);
            }}>{t.openIdea} <ArrowUpRight size={14} aria-hidden="true" /></button><small>{t.reviewSimilar}</small></> : null}</>
            : <div className="project-chat-idea-actions"><button type="button" className="secondary-button" disabled={busy || !ideaDraft.title.trim()} onClick={() => void saveCurrentIdea()}>{ideaDraft.saveAttempted ? t.checkSave : t.saveInbox}</button>
              <button type="button" className="text-button" disabled={busy || ideaDraft.saveAttempted} onClick={() => { setIdeaDraft(null); setError(''); }}>{t.discardDraft}</button></div>}
        </div> : null}
        {draft ? <div className="project-chat-draft">
          <div className="project-chat-draft-head"><h3>{draft.kind === 'task' ? t.cardProposal : t.canvas}</h3><span>{t.draft}</span></div>
          {pendingSuggestion ? <div className="project-chat-new-proposal" role="status"><p>{t.proposal} <strong>{pendingSuggestion.draft.title}</strong>{t.retained}</p><div><button type="button" className="text-button" onClick={() => {
            setDraft(pendingSuggestion.draft); setDraftReply(pendingSuggestion.reply); setDraftEdited(false); setPendingSuggestion(null); setSaved(false);
          }}>{t.accept}</button><button type="button" className="text-button" onClick={() => setPendingSuggestion(null)}>{t.discard}</button></div></div> : null}
          <p>{t.editHint}</p>
          {draftReply?.sources.length ? <p className="project-chat-draft-origin">{t.from} {draftReply.sources.map((source) => `${source.kind}:${source.sourceId}`).join(', ')}</p> : null}
          <label>{t.title}<input value={draft.title} disabled={busy} maxLength={draft.kind === 'canvas' ? 120 : 160}
            onChange={(event) => { setDraft({ ...draft, title: event.target.value }); setDraftEdited(true); setSaved(false); }} /></label>
          <label>{t.description}<textarea rows={5} maxLength={8_000} disabled={busy} value={draft.body}
            onChange={(event) => { setDraft({ ...draft, body: event.target.value }); setDraftEdited(true); setSaved(false); }} /></label>
          <label>{t.steps}<textarea rows={4} disabled={busy} value={draft.steps.join('\n')}
            onChange={(event) => { setDraft({ ...draft, steps: event.target.value.split('\n').slice(0, 8) }); setDraftEdited(true); setSaved(false); }} /></label>
          {draft.kind === 'task' && onSaveTask ? <button type="button" className="secondary-button" disabled={busy || saved || !draft.title.trim() || !draft.body.trim()} onClick={() => void saveTask()}>{saved ? t.cardCreated : t.createCard}</button> : null}
          {draft.kind === 'canvas' && workspaceId && onSharedDraft ? <>
            <p className="project-chat-canvas-note">{t.reviewWhiteboard}</p>
            {canvasProblem ? <p className="project-chat-canvas-problem" role="status">{canvasProblem}</p> : null}
            <button type="button" className="secondary-button" disabled={busy || saved || Boolean(canvasProblem)}
              onClick={() => setReviewScope(workspaceId)}>{saved ? t.shared : t.checkWhiteboard}</button>
            {active && reviewScope === workspaceId && !canvasProblem && <HostedDraftPreview workspaceId={workspaceId}
              projectId={projectId} title={draft.title} body={[draft.body, ...draft.steps.filter(step => step.trim()).map(step => '- ' + step)].join('\n')}
              onDismiss={() => setReviewScope(null)}
              onShared={id => { setSaved(true); setReviewScope(null); onSharedDraft(id); }} />}
          </> : draft.kind === 'canvas' && onSaveCanvas ? <>
            <p className="project-chat-canvas-note">{t.whiteboardHint}</p>
            {canvasProblem ? <p className="project-chat-canvas-problem" role="status">{canvasProblem}</p> : null}
            <button type="button" className="secondary-button" disabled={busy || saved || Boolean(canvasProblem)} onClick={() => void saveCanvas()}>{saved ? t.savedBoard : t.saveBoard}</button>
          </> : null}
        </div> : null}
        <div className="project-chat-sources">
          <div className="project-chat-evidence-head"><h3>{t.lastSources}{reply ? ` · ${reply.sources.length}` : ''}</h3><small>{reply?.index.indexedAt ? `${t.index} ${new Date(reply.index.indexedAt).toLocaleString(locale)}` : t.noIndex}</small></div>
          {reply?.supplied && reply.index.projectId === projectId && <ProjectChatContext
            key={projectId + ':' + turns.length} language={language} supplied={reply.supplied}
            cited={reply.sources} kinds={kindName} />}
          {reply?.index.warning ? <p className="project-chat-warning">{reply.index.warning}</p> : null}
          {reply?.sources.length ? <ol>{reply.sources.map((hit) => <li key={`${hit.kind}:${hit.sourceId}`}><span>{kindName[hit.kind]} · {new Date(hit.updatedAt).toLocaleDateString(locale)}{hit.gitRef ? ` · ${hit.gitRef.slice(0, 8)}` : ''}</span><code className="project-chat-source-id">{hit.kind}:{hit.sourceId}</code><strong>{hit.title}</strong><p>{hit.snippet}</p>{(hit.kind === 'task' && onOpenCard || hit.kind === 'conversation' && onOpenSession) ? <button type="button" className="text-button" onClick={() => openSource(hit)}>{t.openSource} <ArrowUpRight size={14} aria-hidden="true" /></button> : null}</li>)}</ol> : <p className="project-chat-muted">{t.emptySources}</p>}
        </div>
      </aside>
    </div>
  </section>;
}

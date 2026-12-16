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

const kindName = { task: 'Aufgabe', conversation: 'Agentenlauf', commit: 'Commit', code: 'Code' } as const;
interface ConversationTurn extends DraftTurn { sources?: ProjectMemoryHit[]; indexedAt?: string | null; restored?: boolean }
interface ChatIdeaDraft { answer: IdeaReply; title: string; body: string;
  category: IdeaCategory; turns: DraftTurn[]; createToken: string; saveAttempted: boolean }
const ideaCategories: Record<IdeaCategory, string> = { idea: 'Idee', backlog: 'Backlog', roadmap: 'Roadmap' };
const chatError = (reason: unknown): string => {
  const detail = reason instanceof Error ? reason.message : String(reason);
  return detail.startsWith('Error invoking remote method') && detail.includes('Error: ')
    ? detail.slice(detail.lastIndexOf('Error: ') + 7) : detail;
};

export function ProjectChat({ snapshot, workspaceId, onSharedDraft, focusCard, onOpenCard, onOpenSession, onOpenIdea, onSaveTask, onSaveCanvas, onQueueCommand, onOpenAgents, active = true }: Props) {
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
          if (latest) { setThreadId(latest.id); setTurns(latest.turns.map((turn) => ({ ...turn, restored: true }))); setHistoryNote('Gespeicherter Verlauf'); }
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
    setConfirmDelete(false); setPendingNavigation(null); setHistoryNote('Neues Gespräch · nach der ersten Antwort lokal gespeichert');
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
      setDraftEdited(false); setPendingSuggestion(null); setSaved(false); setPendingNavigation(null); setHistoryNote('Gespeicherter Verlauf');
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
      setHistoryNote(latest ? 'Gespeicherter Verlauf' : 'Kein gespeicherter Verlauf');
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
    if (turns.length >= 200) { setError('Dieses Gespräch ist voll. Starte ein neues Gespräch.'); return; }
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
          setHistoryNote('Lokal gespeichert');
        } catch (reason) {
          if (epoch === projectEpoch.current) {
            setHistoryNote('Verlauf nur in dieser Sitzung');
            setError(`Antwort sichtbar, Verlauf nicht gespeichert: ${reason instanceof Error ? reason.message : String(reason)}`);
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
    if (ideaDraft && !savedIdeaId) { setError('Prüfe oder verwerfe zuerst die offene Ideenvorschau.'); return; }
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
        throw new Error('Der lokale Speicher bestätigte keine offene Idee in diesem Projekt.');
      setIdeaDraft((current) => current && current.createToken === ideaDraft.createToken
        ? { ...current, answer: { ...current.answer, suggestedPlacement: savedIdea.placementDraft ?? null } } : current);
      setPlacementSaveNotice(placementDraft && !savedIdea.placementDraft
        ? 'Notiz gespeichert. Der Platzierungsentwurf war beim Speichern veraltet und wurde nicht übernommen. Wähle die Position im Ideenraum neu.' : '');
      setSavedIdeaId(savedIdea.id);
    } catch (reason) { if (epoch === projectEpoch.current) setError(
      `${reason instanceof Error ? reason.message : String(reason)} Speicherstand unklar; mit denselben Daten erneut prüfen.`); }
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
  return <section className="project-chat" aria-label="Projektgespräch">
    <header className="project-chat-heading">
      <div><h2>Privates Projektgespräch</h2><p>Nur für dich. Dein Team sieht diese Nachrichten nicht.</p></div>
      <div className="project-chat-heading-actions">
        <span className="project-chat-project" title={snapshot.project.name}>Projekt <strong>{snapshot.project.name}</strong></span>
        {historyAvailable ? <div className="project-chat-history-controls">
          <label>Verlauf <select aria-label="Gespräch öffnen" value={threadId ?? ''} disabled={busy} onChange={(event) => navigateConversation(event.target.value ? { kind: 'open', id: event.target.value } : { kind: 'new' })}>
            <option value="">Neues Gespräch</option>
            {threads.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select></label>
          <button type="button" disabled={busy} onClick={() => navigateConversation({ kind: 'new' })}>Neu</button>
          {threadId ? <button type="button" disabled={busy || Boolean(ideaDraft && !savedIdeaId)}
            title={ideaDraft && !savedIdeaId ? 'Ideenvorschau zuerst bewusst verwerfen oder speichern' : undefined}
            onClick={() => { if (confirmDelete) void deleteConversation(); else setConfirmDelete(true); }}>{confirmDelete ? 'Löschen bestätigen' : 'Löschen'}</button> : null}
          {confirmDelete ? <button type="button" onClick={() => setConfirmDelete(false)}>Abbrechen</button> : null}
        </div> : null}
        {pendingNavigation ? <div className="project-chat-navigation-warning" role="alert"><span>{ideaDraft && !savedIdeaId ? 'Deine Ideenvorschau ist noch nicht gespeichert.' : 'Dein bearbeiteter Entwurf ist noch nicht übernommen.'}</span><button type="button" onClick={() => {
          const target = pendingNavigation; setPendingNavigation(null);
          if (target.kind === 'new') newConversation(); else void openConversation(target.id);
        }}>Entwurf verwerfen und wechseln</button><button type="button" onClick={() => setPendingNavigation(null)}>Zurück</button></div> : null}
        {historyNote ? <small className="project-chat-history-note" role="status">{historyNote}</small> : null}
        {threads.length === 50 ? <small className="project-chat-history-note">Es werden die 50 zuletzt bearbeiteten Gespräche gezeigt.</small> : null}
      </div>
    </header>
    <div className="project-chat-layout">
      <div className="project-chat-main">
        <div ref={transcript} className={`project-chat-transcript${turns.length ? '' : ' is-empty'}`} aria-live="polite">
          {turns.length ? turns.map((turn, index) => <article key={index} className={turn.role === 'user' ? 'project-chat-turn user' : 'project-chat-turn'}><small>{turn.role === 'user' ? 'Du' : 'Projektagent'}</small><p>{turn.role === 'assistant' ? <ModelAnswerText text={turn.text} /> : turn.text}</p>
            {turn.role === 'assistant' && turn.sources?.length ? <details className="project-chat-turn-sources"><summary>{turn.sources.length} {turn.sources.length === 1 ? 'Quelle' : 'Quellen'} zu dieser Antwort</summary><ul>{turn.sources.map((hit) => <li key={`${hit.kind}:${hit.sourceId}`}>
              {(hit.kind === 'task' && hit.cardId && onOpenCard) || (hit.kind === 'conversation' && hit.sessionId && onOpenSession)
                ? <button type="button" onClick={() => openSource(hit)}>{kindName[hit.kind]} · {hit.title}<ArrowUpRight size={13} aria-hidden="true" /></button>
                : <span>{kindName[hit.kind]} · {hit.title}</span>}
              <code title="Quellen-ID">{hit.sourceId}</code>
            </li>)}</ul>{turn.indexedAt || turn.restored ? <small>{turn.indexedAt ? `Index vom ${new Date(turn.indexedAt).toLocaleString('de-DE')} · ` : ''}{turn.restored ? 'Gespeicherter Verweis, nicht neu geprüft' : 'Quellenstand der Antwort'}</small> : null}</details> : null}
          </article>) : <div className="project-chat-empty">
            <p>Was möchtest du über dieses Projekt wissen?</p>
            <div className="project-chat-prompts" aria-label="Beispielfragen">
              <button type="button" onClick={() => suggestQuestion('Welche offenen Karten brauchen meine Entscheidung?')}>Offene Entscheidungen</button>
              <button type="button" onClick={() => suggestQuestion('Was ist zu den letzten Änderungen belegt?')}>Letzte Änderungen</button>
            </div>
          </div>}
        </div>
        <form className="project-chat-compose" onSubmit={(event) => void ask(event)}>
          <IdeaAgentSetup agents={snapshot.agents} onReadyChange={setAgentReady} onOpenAgents={onOpenAgents} disabled={busy} context="project" active={active} />
          {card && focusCard && <button className="project-chat-card-reference" type="button"
            disabled={busy || cardIntro.length + message.length > 4_000} onClick={() => {
              setMessage(cardIntro + message); setUsedFocus(focusCard.token); messageField.current?.focus();
            }}>Kartenbezug einfügen · {card.title}</button>}
          <label htmlFor="project-chat-message">Deine Frage</label>
          <textarea ref={messageField} id="project-chat-message" rows={3} maxLength={4_000} disabled={busy} value={message} onChange={(event) => setMessage(event.target.value)} onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }} placeholder="Frag nach einem Arbeitsstand oder besprich den nächsten Schritt …" />
          <details className="project-chat-disclosure"><summary>Welche Daten erhält Codex?</summary>
          <small className="project-chat-idea-disclosure">Für Projektfragen erhält Codex deine Nachricht mit Gesprächsverlauf und passenden Projektquellen. „Als Idee besprechen“ übergibt deine aktuelle Nachricht, den Projektnamen, das README (maximal 12 KB) und bis zu 80 aktive Board-Karten mit Titel, Spaltenname, Spalten- und Karten-ID sowie Position an die gewählte Codex CLI. Bei mehr Karten ist diese Übersicht unvollständig. Es wird dadurch keine Idee oder Karte gespeichert.</small></details>
          <div><small>{queueRequest && '„Arbeite bis 20 Uhr“ öffnet die Queue-Freigabe.'}<span><CornerDownLeft size={12} aria-hidden="true" /> Strg/⌘ + Enter zum Fragen</span></small><div className="project-chat-compose-actions"><button type="button" className="secondary-button" disabled={busy || !agentReady || !message.trim()} onClick={() => void discussCurrentIdea()}>Als Idee besprechen</button><button type="submit" className="primary-button" disabled={busy || !message.trim() || !agentReady && !queueRequest}><Send size={15} aria-hidden="true" /> {busy ? 'Prüfe Quellen…' : 'Fragen'}</button></div></div>
        </form>
        {error ? <p className="inline-error" role="alert">{error}</p> : null}
      </div>
      <aside className="project-chat-evidence" aria-label="Belege und Vorschlag">
        {ideaDraft ? <div className="project-chat-idea-draft" aria-label="Ideenvorschau">
          <div className="project-chat-draft-head"><h3>Ideenvorschau</h3><span>{savedIdeaId ? 'Gespeichert' : 'Entwurf'}</span></div>
          <p role="status">Antwort des gewählten Workflow-Agenten: <ModelAnswerText text={ideaDraft.answer.reply} /></p>
          {proposedPlacement ? <p className="project-chat-idea-placement">{proposedAnchor && proposedColumn && proposedOrderCurrent
            ? `Platzierungsentwurf des Agenten: nach „${proposedAnchor.title}“ in „${proposedColumn.name}“. Im Ideenraum zuerst die aktuelle Übernahmevorschau prüfen.`
            : 'Der Platzierungsentwurf des Agenten passt nicht mehr zum aktuellen Board. Wähle die Position im Ideenraum neu.'}</p> : null}
          {placementSaveNotice ? <p className="project-chat-idea-placement" role="status">{placementSaveNotice}</p> : null}
          <small>Dein Text, begrenzter README-Kontext und eine geordnete Übersicht der ersten 80 aktiven Board-Karten mit Titel, Spaltenname, Spalten- und Karten-ID sowie Position gehen an den gewählten Codex-Anbieter. Bei mehr Karten ist die Übersicht unvollständig. Die Antwort hat keinen geprüften Quellenverweis; prüfe die genannte Karten-ID und Position vor einer späteren Übernahme im Ideenraum. Deine aktuelle Nachricht und diese Antwort werden mit der Notiz gespeichert, ältere Projektgesprächsbeiträge nicht. Der Entwurf bleibt lokal und ist nicht im Team geteilt.</small>
          <label>Titel<input value={ideaDraft.title} maxLength={160} disabled={busy || Boolean(savedIdeaId) || ideaDraft.saveAttempted} onChange={(event) => setIdeaDraft({ ...ideaDraft, title: event.target.value })} /></label>
          <label>Notiz<textarea value={ideaDraft.body} maxLength={8_000} rows={5} disabled={busy || Boolean(savedIdeaId) || ideaDraft.saveAttempted} onChange={(event) => setIdeaDraft({ ...ideaDraft, body: event.target.value })} /></label>
          <label>Bereich<select value={ideaDraft.category} disabled={busy || Boolean(savedIdeaId) || ideaDraft.saveAttempted} onChange={(event) => setIdeaDraft({ ...ideaDraft, category: event.target.value as IdeaCategory })}>
            {(Object.keys(ideaCategories) as IdeaCategory[]).map((value) => <option key={value} value={value}>{ideaCategories[value]}</option>)}</select></label>
          <small>Bereich und Backlog ordnen nur die Notiz ein. Keine Karte, Arbeitsreihenfolge oder Queue wird dadurch geändert.</small>
          {savedIdeaId ? <><p role="status">Als offene Eingangsnotiz gespeichert. Keine Karte und kein Agentenlauf gestartet.</p>
            {onOpenIdea ? <><button type="button" className="text-button" onClick={() => {
              if (proposedAnchor && proposedColumn && proposedPlacement && proposedOrderCurrent) onOpenIdea(savedIdeaId, proposedPlacement);
              else onOpenIdea(savedIdeaId);
            }}>Gespeicherte Idee öffnen <ArrowUpRight size={14} aria-hidden="true" /></button><small>Dort kannst du ähnliche Einträge und eine frische Übernahmevorschau prüfen.</small></> : null}</>
            : <div className="project-chat-idea-actions"><button type="button" className="secondary-button" disabled={busy || !ideaDraft.title.trim()} onClick={() => void saveCurrentIdea()}>{ideaDraft.saveAttempted ? 'Speicherung prüfen' : 'Im Eingang speichern'}</button>
              <button type="button" className="text-button" disabled={busy || ideaDraft.saveAttempted} onClick={() => { setIdeaDraft(null); setError(''); }}>Entwurf verwerfen</button></div>}
        </div> : null}
        {draft ? <div className="project-chat-draft">
          <div className="project-chat-draft-head"><h3>{draft.kind === 'task' ? 'Kartenvorschlag' : 'Canvas-Skizze'}</h3><span>Entwurf</span></div>
          {pendingSuggestion ? <div className="project-chat-new-proposal" role="status"><p>Neuer Vorschlag: <strong>{pendingSuggestion.draft.title}</strong>. Dein bearbeiteter Entwurf bleibt erhalten.</p><div><button type="button" className="text-button" onClick={() => {
            setDraft(pendingSuggestion.draft); setDraftReply(pendingSuggestion.reply); setDraftEdited(false); setPendingSuggestion(null); setSaved(false);
          }}>Neue Fassung übernehmen</button><button type="button" className="text-button" onClick={() => setPendingSuggestion(null)}>Verwerfen</button></div></div> : null}
          <p>Bearbeiten und anschließend bewusst übernehmen.</p>
          {draftReply?.sources.length ? <p className="project-chat-draft-origin">Aus der Antwort mit {draftReply.sources.map((source) => `${source.kind}:${source.sourceId}`).join(', ')}</p> : null}
          <label>Titel<input value={draft.title} disabled={busy} maxLength={draft.kind === 'canvas' ? 120 : 160}
            onChange={(event) => { setDraft({ ...draft, title: event.target.value }); setDraftEdited(true); setSaved(false); }} /></label>
          <label>Beschreibung<textarea rows={5} maxLength={8_000} disabled={busy} value={draft.body}
            onChange={(event) => { setDraft({ ...draft, body: event.target.value }); setDraftEdited(true); setSaved(false); }} /></label>
          <label>Schritte<textarea rows={4} disabled={busy} value={draft.steps.join('\n')}
            onChange={(event) => { setDraft({ ...draft, steps: event.target.value.split('\n').slice(0, 8) }); setDraftEdited(true); setSaved(false); }} /></label>
          {draft.kind === 'task' && onSaveTask ? <button type="button" className="secondary-button" disabled={busy || saved || !draft.title.trim() || !draft.body.trim()} onClick={() => void saveTask()}>{saved ? 'Karte erstellt' : 'Karte bewusst erstellen'}</button> : null}
          {draft.kind === 'canvas' && workspaceId && onSharedDraft ? <>
            <p className="project-chat-canvas-note">Prüfe zuerst, was im gemeinsamen Whiteboard sichtbar werden soll.</p>
            {canvasProblem ? <p className="project-chat-canvas-problem" role="status">{canvasProblem}</p> : null}
            <button type="button" className="secondary-button" disabled={busy || saved || Boolean(canvasProblem)}
              onClick={() => setReviewScope(workspaceId)}>{saved ? 'Im Team-Whiteboard geteilt' : 'Fürs Team-Whiteboard prüfen'}</button>
            {active && reviewScope === workspaceId && !canvasProblem && <HostedDraftPreview workspaceId={workspaceId}
              projectId={projectId} title={draft.title} body={[draft.body, ...draft.steps.filter(step => step.trim()).map(step => '- ' + step)].join('\n')}
              onDismiss={() => setReviewScope(null)}
              onShared={id => { setSaved(true); setReviewScope(null); onSharedDraft(id); }} />}
          </> : draft.kind === 'canvas' && onSaveCanvas ? <>
            <p className="project-chat-canvas-note">Eine Box im Whiteboard speichern. Angezeigte Gesprächsbelege und deren Indexzeit werden als Text übernommen; sie bestätigen Änderungen am Entwurf nicht automatisch.</p>
            {canvasProblem ? <p className="project-chat-canvas-problem" role="status">{canvasProblem}</p> : null}
            <button type="button" className="secondary-button" disabled={busy || saved || Boolean(canvasProblem)} onClick={() => void saveCanvas()}>{saved ? 'Im Whiteboard gespeichert' : 'Im Whiteboard speichern'}</button>
          </> : null}
        </div> : null}
        <div className="project-chat-sources">
          <div className="project-chat-evidence-head"><h3>Quellen zur letzten Antwort{reply ? ` · ${reply.sources.length}` : ''}</h3><small>{reply?.index.indexedAt ? `Index vom ${new Date(reply.index.indexedAt).toLocaleString('de-DE')}` : 'Noch kein Indexstand'}</small></div>
          {reply?.index.warning ? <p className="project-chat-warning">{reply.index.warning}</p> : null}
          {reply?.sources.length ? <ol>{reply.sources.map((hit) => <li key={`${hit.kind}:${hit.sourceId}`}><span>{kindName[hit.kind]} · {new Date(hit.updatedAt).toLocaleDateString('de-DE')}{hit.gitRef ? ` · ${hit.gitRef.slice(0, 8)}` : ''}</span><code className="project-chat-source-id">{hit.kind}:{hit.sourceId}</code><strong>{hit.title}</strong><p>{hit.snippet}</p>{(hit.kind === 'task' && onOpenCard || hit.kind === 'conversation' && onOpenSession) ? <button type="button" className="text-button" onClick={() => openSource(hit)}>Quelle öffnen <ArrowUpRight size={14} aria-hidden="true" /></button> : null}</li>)}</ol> : <p className="project-chat-muted">Nach einer Antwort stehen hier die tatsächlich verwendeten lokalen Quellen.</p>}
        </div>
      </aside>
    </div>
  </section>;
}

import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Hash, RefreshCw, Send, Settings2 } from 'lucide-react';
import type { TeamManagerSettings } from '../../main/team-manager-settings';
import { AgentIdentity } from './AgentIdentity';
import { TeamManagerDialog } from './TeamManagerSettingsPanel';
import type { TeamProjectMessage } from '../../shared/team-project-discussion';
import type { TeamManagerReply } from '../../main/team-manager-replies';
import { TEAM_WHITEBOARD_AI_MESSAGE_PREFIX } from '../../shared/team-whiteboard-ai';
import { TeamCardRunUpdates } from './TeamCardRunUpdates';
import { TeamManagerReplyItem } from './TeamManagerReplyItem';
import { TeamChatPlanningDraft, type PlanningSource } from './TeamChatPlanningDraft';
import './team-project-discussion.css';

const MAX_BODY = 2_000;
const errorText = (reason: unknown): string => reason instanceof Error ? reason.message : String(reason);

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return words.length > 1 ? `${words[0]![0]}${words.at(-1)![0]}`.toLocaleUpperCase() : (words[0] ?? '?').slice(0, 2).toLocaleUpperCase();
}

type PendingSend = { mutationId: string; body: string; topicCardId: string | null };

/** A human conversation in one authenticated team project. AI Project Chat is separate. */
export function TeamProjectDiscussion({ workspaceId, projectId, memberId, canPost, canPropose = false, canAskManager = false, localOwner = canAskManager, active, topicCards = [], focusTopic, onDeviceManager }: {
  workspaceId: string; projectId: string; memberId: string; canPost: boolean; canPropose?: boolean; canAskManager?: boolean; localOwner?: boolean; active: boolean;
  topicCards?: Array<{ id: string; title: string }>;
  onDeviceManager?: () => void;
  focusTopic?: { cardId: string | null; token: number; runId?: string | null } | null;
}) {
  const [messages, setMessages] = useState<TeamProjectMessage[]>([]);
  const [managerReplies, setManagerReplies] = useState<TeamManagerReply[]>([]);
  const [planningSource, setPlanningSource] = useState<PlanningSource | null>(null);
  const [managerSelected, setManagerSelected] = useState<TeamProjectMessage | null>(null);
  const [managerQuestion, setManagerQuestion] = useState('Welche nächsten Schritte würdest du vorschlagen?');
  const [managerBusy, setManagerBusy] = useState(false);
  const [managerError, setManagerError] = useState('');
  const [mutedTopics, setMutedTopics] = useState<Array<string | null>>([]);
  const [body, setBody] = useState('');
  const [topicCardId, setTopicCardId] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingSend | null>(null);
  const [discardConfirm, setDiscardConfirm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [muteBusy, setMuteBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [readError, setReadError] = useState('');
  const [manager, setManager] = useState<TeamManagerSettings | null>(null);
  const [managerUnavailable, setManagerUnavailable] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [managerReload, setManagerReload] = useState(0);
  const generation = useRef(0);
  const fetchSequence = useRef(0);
  const pendingRef = useRef<PendingSend | null>(null);
  const managerAttempt = useRef<{ sourceMessageId: string; topicCardId: string | null;
    question: string; mutationId: string; expectedManagerId: string; expectedManagerRevision: number } | null>(null);
  const drafts = useRef(new Map<string, string>());
  const bodyRef = useRef(body);
  bodyRef.current = body;
  const listRef = useRef<HTMLOListElement>(null);
  const nearBottom = useRef(true);
  const polling = useRef(false);

  useEffect(() => {
    if (!focusTopic || focusTopic.cardId === topicCardId || pendingRef.current) return;
    drafts.current.set(topicCardId ?? '', body);
    setBody(drafts.current.get(focusTopic.cardId ?? '') ?? '');
    setManagerSelected(null);
    setPlanningSource(null);
    setTopicCardId(focusTopic.cardId);
  }, [focusTopic?.token, focusTopic?.cardId, pending]);

  useLayoutEffect(() => {
    setManager(null); setManagerUnavailable(false); setSettingsOpen(false);
    if (!active) return;
    let alive = true;
    let sequence = 0;
    const loadManager = async () => {
      const current = ++sequence;
      try {
        const settings = await window.studio.teamManagerSettings(workspaceId);
        if (!alive || current !== sequence) return;
        if (settings.workspaceId !== workspaceId) throw new Error('Unbekanntes Team');
        setManager(settings); setManagerUnavailable(false);
      } catch {
        if (!alive || current !== sequence) return;
        setManager(null); setManagerUnavailable(true);
      }
    };
    void loadManager();
    const timer = setInterval(() => { if (!document.hidden) void loadManager(); }, 10_000);
    const onChanged = (event: Event) => {
      if ((event as CustomEvent<{ workspaceId?: string }>).detail?.workspaceId === workspaceId) {
        setManager(null);
        void loadManager();
      }
    };
    const onVisible = () => { if (!document.hidden) void loadManager(); };
    window.addEventListener('branchloom:team-manager-settings-changed', onChanged);
    document.addEventListener('visibilitychange', onVisible);
    return () => { alive = false; clearInterval(timer);
      window.removeEventListener('branchloom:team-manager-settings-changed', onChanged);
      document.removeEventListener('visibilitychange', onVisible); };
  }, [workspaceId, memberId, active, canAskManager, managerReload]);

  const managerHostDisabled = manager?.repliesSupported === false || (!localOwner && manager?.repliesSupported !== true);
  const canConfigure = canAskManager && localOwner && !managerHostDisabled;
  const managerDisabled = manager?.agentEnabled === false || (manager?.agentKind && manager.agentKind !== 'codex');
  const mayAskManager = Boolean(manager?.agentId && manager.agentName && !managerDisabled && !managerHostDisabled &&
    !readError && (canAskManager || (canPropose && manager.memberQuestionsEnabled)));

  useEffect(() => {
    if (!mayAskManager) setManagerSelected(null);
  }, [mayAskManager]);

  const managerControl = active && !readError && <div className="team-discussion-manager">
    <span>Team-Manager</span>
    {manager?.agentName && manager.agentId && <AgentIdentity name={manager.agentName} kind={manager.agentKind} role="management" />}
    {managerHostDisabled && onDeviceManager ? <button type="button" onClick={onDeviceManager}>Privat auf diesem Gerät fragen</button>
      : managerUnavailable ? <span>Auswahl nicht erreichbar</span> : !manager ? <span>Wird geladen…</span>
      : managerHostDisabled ? <span>Antworten auf diesem Server nicht verfügbar</span>
      : managerDisabled ? <span>Profil nicht verfügbar</span>
      : !manager.agentId && !canConfigure ? <span>Noch nicht eingerichtet</span>
      : manager.agentId && !mayAskManager ? <span>Fragen nicht freigegeben</span> : null}
    {canConfigure && manager && <button className="team-manager-configure" type="button" aria-haspopup="dialog"
      aria-label="Team-Manager festlegen" disabled={managerBusy || busy} onClick={() => setSettingsOpen(true)}>
      <Settings2 size={14} aria-hidden="true" />{manager.agentId ? 'Ändern' : 'Auswählen'}</button>}
    {managerUnavailable && <button type="button" onClick={() => setManagerReload((n) => n + 1)}>Erneut laden</button>}
  </div>;

  const load = useCallback(async () => {
    const scope = generation.current;
    const sequence = ++fetchSequence.current;
    try {
      const [next, mutes, replies] = await Promise.all([
        window.studio.listTeamProjectMessages({ workspaceId, projectId, topicCardId }),
        window.studio.listTeamTopicMutes({ workspaceId, projectId }),
        window.studio.listTeamManagerReplies({ workspaceId, projectId, topicCardId }).catch((reason: unknown) => {
          // A member may update before the coordinator host. Its older route
          // returns 404; keep the existing human conversation usable. All
          // authorization, transport, and malformed-response errors fail closed.
          if (/Coordinator request failed \(HTTP 404\)\.$/.test(errorText(reason))) return [];
          throw reason;
        }),
      ]);
      if (scope !== generation.current || sequence !== fetchSequence.current) return;
      const saved = await window.studio.pendingTeamProjectMessages({ workspaceId, projectId });
      if (scope !== generation.current || sequence !== fetchSequence.current) return;
      const queued = saved[0] ? { ...saved[0], topicCardId: saved[0].topicCardId ?? null } : null;
      if (queued && queued.topicCardId !== topicCardId) {
        drafts.current.set(topicCardId ?? '', bodyRef.current);
        setMessages([]); setLoading(true); setTopicCardId(queued.topicCardId ?? null);
        return;
      }
      const confirmed = queued && next.some((message) => message.mutationId === queued.mutationId &&
        message.authorId === memberId && message.body === queued.body && message.topicCardId === topicCardId);
      let reconciled = false;
      if (confirmed) {
        try {
          await window.studio.discardTeamProjectMessage({ workspaceId, projectId, mutationId: queued.mutationId });
          reconciled = true;
        } catch {
          // An in-flight POST owns this ID. Keep the authorized transcript visible;
          // a later refresh can clear the outbox after that POST settles.
        }
        if (scope !== generation.current || sequence !== fetchSequence.current) return;
      }
      setMessages(next); setManagerReplies(replies); setMutedTopics(mutes); setLoading(false); setReadError('');
      setPlanningSource((current) => current && (current.managerReplyId
        ? replies.some((reply) => reply.id === current.managerReplyId && reply.sourceMessageId === current.messageId)
        : next.some((message) => message.id === current.messageId)) ? current : null);
      setManagerSelected((current) => current && next.some((message) => message.id === current.id) ? current : null);
      if (managerAttempt.current?.topicCardId === topicCardId &&
        replies.some((reply) => reply.mutationId === managerAttempt.current?.mutationId)) {
        managerAttempt.current = null; setManagerSelected(null); setManagerError('');
        setNotice('Manager-Antwort im Teamgespräch gespeichert.');
      }
      window.dispatchEvent(new CustomEvent('branchloom:team-discussion-read', {
        detail: { workspaceId, projectId, memberId, messageIds: next.map((message) => message.id) },
      }));
      if (reconciled) {
        pendingRef.current = null; setPending(null); setBody(''); setDiscardConfirm(false); setError('');
        setNotice('Nachricht auf dem Team-Host bestätigt.');
      } else if (queued) {
        pendingRef.current = queued; setPending(queued); setBody(queued.body);
      } else if (pendingRef.current && next.some((message) => message.mutationId === pendingRef.current!.mutationId &&
        message.authorId === memberId && message.body === pendingRef.current!.body && message.topicCardId === topicCardId)) {
        pendingRef.current = null; setPending(null); setBody(''); setDiscardConfirm(false); setError('');
        setNotice('Nachricht auf dem Team-Host bestätigt.');
      }
    } catch (reason) {
      if (scope !== generation.current || sequence !== fetchSequence.current) return;
      // A revoked project must not keep showing cached conversation text.
      setMessages([]); setManagerReplies([]); setManagerSelected(null); setMutedTopics([]);
      setPlanningSource(null);
      setLoading(false); setReadError(`Teamgespräch nicht erreichbar: ${errorText(reason)}`);
      // Preserve the member's own local draft across a transient outage. The
      // composer cannot send again until an authorized read succeeds.
    }
  }, [workspaceId, projectId, memberId, topicCardId]);

  useLayoutEffect(() => {
    generation.current += 1;
    setManagerBusy(false);
    if (!active) return;
    // Clear a cached transcript before paint when a hidden view is reopened;
    // project access may have been revoked while this tab was inactive.
    setMessages([]); setManagerReplies([]); setManagerSelected(null); setPlanningSource(null); setReadError('');
    setLoading(true);
    void load();
    const timer = setInterval(() => {
      if (document.hidden || polling.current) return;
      polling.current = true;
      void load().finally(() => { polling.current = false; });
    }, 4_000);
    return () => { generation.current += 1; clearInterval(timer); };
  }, [active, load]);

  useEffect(() => {
    if (nearBottom.current && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, managerReplies]);

  async function send(event?: FormEvent, askAfter = false) {
    event?.preventDefault();
    if (!canPost || busy || loading || readError || (askAfter && !mayAskManager)) return;
    const current = pendingRef.current;
    if (current?.body.startsWith(TEAM_WHITEBOARD_AI_MESSAGE_PREFIX)) return;
    const text = current?.body ?? body.trim();
    if (!text || text.length > MAX_BODY || (askAfter && text.length > 600)) return;
    const attempt = current ?? { mutationId: crypto.randomUUID(), body: text, topicCardId };
    if (attempt.topicCardId !== topicCardId) return;
    const scope = generation.current;
    pendingRef.current = attempt; setPending(attempt); setBusy(true); setError(''); setNotice('');
    try {
      const result = await window.studio.postTeamProjectMessage({ workspaceId, projectId,
        mutationId: attempt.mutationId, body: attempt.body, topicCardId: attempt.topicCardId });
      if (scope !== generation.current) return;
      if (result.message.mutationId !== attempt.mutationId || result.message.projectId !== projectId ||
        result.message.authorId !== memberId || result.message.body !== attempt.body ||
        result.message.topicCardId !== attempt.topicCardId)
        throw new Error('Der Host bestätigte eine andere Nachricht.');
      pendingRef.current = null; setPending(null); setBody(''); setDiscardConfirm(false);
      drafts.current.delete(topicCardId ?? '');
      setNotice('Nachricht gesendet.');
      await load();
      if (askAfter && scope === generation.current) {
        setManagerSelected(result.message);
        setManagerQuestion(text);
        await requestManagerFor(result.message, text);
      }
    } catch (reason) {
      if (scope === generation.current) setError(`${errorText(reason)} Die Nachricht bleibt hier. Prüfe den aktuellen Verlauf oder sende sie mit derselben ID erneut.`);
    } finally { if (scope === generation.current) setBusy(false); }
  }

  const trimmed = body.trim();
  const muted = mutedTopics.includes(topicCardId);
  const toggleMute = async () => {
    if (muteBusy || loading || readError) return;
    setMuteBusy(true); setError('');
    try {
      const next = await window.studio.setTeamTopicMute({ workspaceId, projectId,
        topicCardId, muted: !muted });
      if (next.topicCardId !== topicCardId || next.muted !== !muted)
        throw new Error('Der Host bestätigte eine andere Themen-Einstellung.');
      setMutedTopics((current) => next.muted ? [...new Set([...current, topicCardId])]
        : current.filter((value) => value !== topicCardId));
      window.dispatchEvent(new CustomEvent('branchloom:team-topic-mute-changed',
        { detail: { workspaceId, projectId } }));
    } catch (reason) { setError(errorText(reason)); }
    finally { setMuteBusy(false); }
  };
  const requestManagerFor = async (selected: TeamProjectMessage, question: string) => {
    if (!mayAskManager || !manager?.agentId || managerBusy || loading || readError) return;
    if (!question || question.length > 600) return;
    const previous = managerAttempt.current;
    const attempt = previous && previous.sourceMessageId === selected.id && previous.topicCardId === topicCardId &&
      previous.question === question && previous.expectedManagerId === manager.agentId &&
      previous.expectedManagerRevision === manager.revision ? previous : {
        sourceMessageId: selected.id, topicCardId, question, mutationId: crypto.randomUUID(),
        expectedManagerId: manager.agentId, expectedManagerRevision: manager.revision,
      };
    managerAttempt.current = attempt;
    const scope = generation.current;
    setManagerBusy(true); setManagerError(''); setNotice('');
    try {
      const result = await window.studio.requestTeamManagerReply({ workspaceId, projectId,
        expectedManagerId: attempt.expectedManagerId, expectedManagerRevision: attempt.expectedManagerRevision,
        sourceMessageId: attempt.sourceMessageId, question: attempt.question,
        mutationId: attempt.mutationId });
      if (scope !== generation.current) return;
      if (result.reply.projectId !== projectId || result.reply.sourceMessageId !== attempt.sourceMessageId ||
        result.reply.mutationId !== attempt.mutationId || result.reply.topicCardId !== topicCardId)
        throw new Error('Der Host bestätigte eine andere Manager-Antwort.');
      await load();
    } catch (reason) {
      if (scope === generation.current) {
        const detail = errorText(reason);
        if (detail.includes('Manager-Auswahl hat sich geändert')) {
          managerAttempt.current = null;
          setNotice('Die Manager-Auswahl hat sich geändert. Prüfe den neuen Namen, bevor du erneut fragst.');
          setManagerReload((n) => n + 1);
        } else if (detail.includes('member manager request already started')) {
          managerAttempt.current = null;
          setManagerError('Dieser Mitglieder-Versuch wurde bereits gestartet und wird nicht erneut an das Modell gesendet. Prüfe den Verlauf. Mit „Antwort anfordern“ kannst du bewusst einen neuen Versuch starten; er zählt erneut zum 24-Stunden-Limit.');
        } else setManagerError(`${detail} Prüfe den Verlauf. Mit derselben Anfrage kannst du eine gespeicherte Antwort abgleichen; ein gestarteter Mitglieder-Versuch wird nicht erneut ausgeführt.`);
      }
    } finally { if (scope === generation.current) setManagerBusy(false); }
  };
  const askManager = async () => {
    if (!managerSelected) return;
    await requestManagerFor(managerSelected, managerQuestion.trim());
  };
  const topicOptions = topicCardId && !topicCards.some((card) => card.id === topicCardId)
    ? [{ id: topicCardId, title: 'Nicht auf dem aktuellen Board sichtbar' }, ...topicCards] : topicCards;
  const visibleMessageIds = new Set(messages.map((message) => message.id));
  const entries = [
    ...messages.map((message) => ({ kind: 'human' as const, id: message.id, time: message.createdAt, message })),
    ...managerReplies.map((reply) => ({ kind: 'manager' as const, id: reply.id, time: reply.createdAt, reply })),
  ].sort((a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id));
  const dayOf = (value: string) => new Date(value).toLocaleDateString('de-DE',
    { weekday: 'long', day: 'numeric', month: 'long' });
  const switchTopic = (next: string | null) => {
    if (next === topicCardId || pending || busy || managerBusy) return;
    drafts.current.set(topicCardId ?? '', body);
    setManagerSelected(null); setPlanningSource(null);
    setTopicCardId(next); setBody(drafts.current.get(next ?? '') ?? '');
    setNotice(''); setError(''); nearBottom.current = true;
  };
  return <section className="team-project-discussion" aria-label="Teamgespräch">
    <header className="team-discussion-heading"><span className="team-discussion-channel-icon" aria-hidden="true"><Hash size={19} /></span>
      <div><h3>{topicCardId ? topicOptions.find((card) => card.id === topicCardId)?.title ?? 'Kartengespräch' : 'Projektgespräch'}</h3>
      <p>{topicCardId ? 'Gespräch zu dieser Karte' : 'Gemeinsamer Kanal für dieses Projekt'}</p></div>
      <button type="button" className="team-discussion-refresh" onClick={() => void load()} disabled={loading}
        aria-label="Teamgespräch aktualisieren"><RefreshCw size={16} aria-hidden="true" /></button></header>
    <div className="team-discussion-layout">
      <nav className="team-discussion-channels" aria-label="Gesprächsthemen">
        <p>Kanäle</p>
        <button type="button" aria-current={topicCardId === null ? 'page' : undefined}
          disabled={Boolean(pending) || busy || managerBusy} onClick={() => switchTopic(null)}>
          <Hash size={15} aria-hidden="true" /><span>Allgemein</span></button>
        <p>Kartengespräche</p>
        {topicOptions.length ? topicOptions.map((card) => <button key={card.id} type="button"
          aria-current={topicCardId === card.id ? 'page' : undefined}
          disabled={Boolean(pending) || busy || managerBusy} title={card.title}
          onClick={() => switchTopic(card.id)}><Hash size={15} aria-hidden="true" /><span>{card.title}</span></button>)
          : <small>Noch keine Karten</small>}
      </nav>
      <div className="team-discussion-main">
    <div className="team-discussion-topic"><label>Thema<select value={topicCardId ?? ''} disabled={Boolean(pending) || busy || managerBusy}
      onChange={(event) => switchTopic(event.currentTarget.value || null)}>
      <option value="">Allgemeines Projektgespräch</option>{topicOptions.map((card) =>
        <option key={card.id} value={card.id}>Karte · {card.title}</option>)}</select></label>
      <button type="button" className="team-discussion-mute" aria-pressed={muted} disabled={muteBusy || loading || Boolean(readError)}
        onClick={() => void toggleMute()}>{muteBusy ? 'Speichert…' : muted ? 'Hinweise einschalten' : 'Hinweise stummschalten'}</button></div>
    {topicCardId && !readError ? <TeamCardRunUpdates workspaceId={workspaceId} projectId={projectId}
      cardId={topicCardId} active={active}
      focusRun={focusTopic?.cardId === topicCardId && focusTopic.runId
        ? { runId: focusTopic.runId, token: focusTopic.token } : null} /> : null}
    {readError ? <p className="team-discussion-error" role="alert">{readError}</p> : null}
    {loading ? <p className="team-discussion-empty" role="status">Nachrichten werden geladen…</p>
      : !readError && entries.length === 0 ? <p className="team-discussion-empty">Noch kein Gespräch. Beginne mit einer Frage zum gemeinsamen Projekt.</p> : null}
    {!loading && !readError && entries.length ? <ol className="team-discussion-messages" ref={listRef} aria-label="Nachrichten im Teamprojekt"
      onScroll={(event) => { const list = event.currentTarget; nearBottom.current = list.scrollHeight - list.scrollTop - list.clientHeight < 48; }}>
      {entries.map((entry, index) => { const previous = entries[index - 1];
        const day = dayOf(entry.time);
        const newDay = !previous || dayOf(previous.time) !== day;
        const compact = entry.kind === 'human' && previous?.kind === 'human' && !newDay &&
          previous.message.authorId === entry.message.authorId &&
          Date.parse(entry.time) - Date.parse(previous.time) < 5 * 60_000;
        return <Fragment key={`${entry.kind}:${entry.id}`}>
        {newDay ? <li className="team-discussion-day"><span>{day}</span></li> : null}
        {entry.kind === 'manager' ?
        <TeamManagerReplyItem key={`manager:${entry.id}`} reply={entry.reply} visibleMessageIds={visibleMessageIds}
          onOpenSource={(id) => document.getElementById(`team-message-${id}`)?.scrollIntoView?.({ block: 'center' })}
          onLoadSource={(replyId, messageId, sourceTopicCardId) => window.studio.teamManagerReplySource({
            workspaceId, projectId, replyId, messageId, topicCardId: sourceTopicCardId })}
          onPropose={canPropose ? () => setPlanningSource({ messageId: entry.reply.sourceMessageId,
            managerReplyId: entry.reply.id, topicCardId: entry.reply.topicCardId,
            author: entry.reply.agentName, body: entry.reply.body }) : undefined} />
        : <li id={`team-message-${entry.id}`}
          className={`${entry.message.authorId === memberId ? 'is-own' : ''} ${compact ? 'is-compact' : ''}`}>
        <span className="team-discussion-avatar" aria-hidden="true">{initials(entry.message.authorName)}</span>
        <div className="team-discussion-entry"><div className="team-discussion-meta"><strong>{entry.message.authorId === memberId ? 'Du' : entry.message.authorName}</strong>
          <time dateTime={entry.message.createdAt}>{new Date(entry.message.createdAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</time></div>
          <p>{entry.message.body}</p>
          {mayAskManager && !entry.message.body.startsWith(TEAM_WHITEBOARD_AI_MESSAGE_PREFIX) ?
            <button type="button" className="team-manager-ask-link" disabled={managerBusy || Boolean(readError)}
              onClick={() => { const attempt = managerAttempt.current;
                if (!attempt || attempt.sourceMessageId !== entry.message.id || attempt.topicCardId !== topicCardId) {
                  managerAttempt.current = null;
                  setManagerQuestion('Welche nächsten Schritte würdest du vorschlagen?');
                } else setManagerQuestion(attempt.question);
                setManagerSelected(entry.message); setManagerError(''); }}>
              Manager zu dieser Nachricht fragen</button> : null}
          {canPropose && !entry.message.body.startsWith(TEAM_WHITEBOARD_AI_MESSAGE_PREFIX) ?
            <button type="button" className="team-manager-ask-link" onClick={() => setPlanningSource({
              messageId: entry.message.id, managerReplyId: null, topicCardId: entry.message.topicCardId,
              author: entry.message.authorName, body: entry.message.body })}>Planung aus Nachricht vorschlagen</button> : null}
          </div></li>}</Fragment>; })}</ol> : null}
    {planningSource && !readError ? <TeamChatPlanningDraft key={`${planningSource.messageId}:${planningSource.managerReplyId ?? ''}`}
      workspaceId={workspaceId} projectId={projectId} source={planningSource} onClose={() => setPlanningSource(null)} /> : null}
    {mayAskManager && managerSelected && !readError ? <div className="team-manager-ask" aria-label="Manager zu einer Teamnachricht fragen">
      <div><strong>{manager?.agentName} fragen</strong><span>Quelle: {managerSelected.authorName} · {new Date(managerSelected.createdAt).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</span></div>
      <p>{managerSelected.body}</p>
      <label htmlFor="team-manager-question">Deine Frage an den ausgewählten Team-Manager</label>
      <textarea id="team-manager-question" value={managerQuestion} maxLength={600} rows={2}
        disabled={managerBusy || Boolean(readError)} onChange={(event) => { managerAttempt.current = null;
          setManagerQuestion(event.currentTarget.value); setManagerError(''); }} />
      <div className="team-manager-ask-actions"><span>Die ausgewählte und bis zu sieben ältere Nachrichten dieses Themas sowie passende gemeinsame Karten gehen an den Modellanbieter der Codex CLI des Hosts. Bei einer Frage zum Gesamtplan wird die Kartenübersicht verwendet. Deine Frage und die AI-Antwort werden für alle Projektmitglieder sichtbar gespeichert.</span>
        <button type="button" onClick={() => { setManagerSelected(null); setManagerError(''); }} disabled={managerBusy}>Abbrechen</button>
        <button type="button" onClick={() => void askManager()}
          disabled={managerBusy || !managerQuestion.trim() || Boolean(readError)}>
          {managerBusy ? 'Manager antwortet…' : 'Antwort anfordern'}</button></div>
      {managerError ? <p className="team-discussion-error" role="alert">{managerError}</p> : null}
    </div> : null}
    {messages.length >= 100 ? <p className="team-discussion-limit">Die neuesten 100 Nachrichten sind sichtbar.</p> : null}
    {canPost ? <form className="team-discussion-compose" onSubmit={(event) => void send(event)}>
      <div className="team-compose-heading"><label htmlFor="team-discussion-body">Nachricht schreiben</label>{managerControl}</div>
      <textarea id="team-discussion-body" value={body} rows={2} maxLength={MAX_BODY}
        placeholder={mayAskManager ? 'Nachricht oder Frage an den Manager …' : 'Nachricht an das Team …'} disabled={busy || loading || Boolean(readError) || Boolean(pending)}
        onChange={(event) => { setBody(event.currentTarget.value); setError(''); setNotice(''); }}
        onKeyDown={(event) => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); void send(); } }} />
      <div className="team-discussion-compose-actions"><span>{body.length} / {MAX_BODY} · Strg/⌘ + Enter zum Senden
        {mayAskManager && <span className="team-manager-privacy">Manager-Fragen sind im Team sichtbar. Passende Karten gehen an die Codex CLI des Hosts.</span>}</span>
        {mayAskManager ? <button type="button" className="team-discussion-ask-button"
          disabled={busy || managerBusy || loading || Boolean(readError) || Boolean(pending) || !trimmed || trimmed.length > 600}
          onClick={() => void send(undefined, true)}>Manager fragen</button> : null}
        <button type="submit" disabled={busy || loading || Boolean(readError) || Boolean(pending) || !trimmed || trimmed.length > MAX_BODY}>
          <Send size={15} aria-hidden="true" />{busy ? 'Sendet…' : 'Senden'}</button></div>
      {pending ? <div className="team-discussion-pending" role="status"><p>Die Antwort ist noch unklar. Diese Nachricht wurde nicht als gesendet markiert.</p>
        <div><button type="button" disabled={busy} onClick={() => void load()}>Verlauf prüfen</button>
          {!pending.body.startsWith(TEAM_WHITEBOARD_AI_MESSAGE_PREFIX) ?
            <button type="button" disabled={busy || Boolean(readError)} onClick={() => void send()}>Dieselbe Nachricht erneut senden</button> :
            <p>Dieser AI-Entwurf braucht vor einem neuen Versand eine frische Quellenprüfung im Whiteboard. Prüfe zuerst den Host-Verlauf und verwirf den lokalen Versuch bei Bedarf.</p>}
          {discardConfirm ? <><button type="button" disabled={busy} className="team-discussion-discard" onClick={() => {
            setBusy(true);
            void window.studio.discardTeamProjectMessage({ workspaceId, projectId, mutationId: pending.mutationId })
              .then(() => {
                if (pendingRef.current?.mutationId !== pending.mutationId) return;
                pendingRef.current = null; setPending(null); setBody(''); setDiscardConfirm(false); setError('');
                setNotice('Nur der lokale Entwurf wurde verworfen. Eine bereits gesendete Nachricht bleibt auf dem Host.');
              }).catch((reason) => setError(errorText(reason))).finally(() => setBusy(false));
          }}>Lokal endgültig verwerfen</button><button type="button" onClick={() => setDiscardConfirm(false)}>Abbrechen</button></>
            : <button type="button" disabled={busy} onClick={() => setDiscardConfirm(true)}>Lokal verwerfen…</button>}</div></div> : null}
      {error ? <p className="team-discussion-error" role="alert">{error}</p> : null}
      {notice ? <p className="team-discussion-notice" role="status">{notice}</p> : null}
    </form> : <>{managerControl}<p className="team-discussion-readonly">Du kannst dieses Gespräch lesen. Zum Schreiben brauchst du Entwurfsrechte im Projekt.</p></>}
    {settingsOpen && canConfigure && active && !readError && <TeamManagerDialog key={workspaceId} workspaceId={workspaceId}
      onClose={() => setSettingsOpen(false)} />}
      </div>
    </div>
  </section>;
}

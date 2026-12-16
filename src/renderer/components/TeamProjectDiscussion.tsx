import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowDown, Bell, BellOff, Bot, Hash, LockKeyhole, MessageSquare, RefreshCw, Send, Settings2, UsersRound } from 'lucide-react';
import type { TeamManagerSettings } from '../../main/team-manager-settings';
import { Portrait } from './TeamProfile';
import { useChatPortraits } from './use-chat-portraits';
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
const ownerMention = '@Manager ';
const markedForOwner = (text: string) => /^@Manager(?:\s|$)/u.test(text);
const errorText = (reason: unknown): string => reason instanceof Error ? reason.message : String(reason);

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return words.length > 1 ? `${words[0]![0]}${words.at(-1)![0]}`.toLocaleUpperCase() : (words[0] ?? '?').slice(0, 2).toLocaleUpperCase();
}

export type ManagerDraft = { source: TeamProjectMessage; memberId: string; workspaceId: string; answer: string };
type PendingSend = { mutationId: string; body: string; topicCardId: string | null };

/** A human conversation in one authenticated team project. AI Project Chat is separate. */
type DiscussionProps = {
  workspaceId: string; projectId: string; memberId: string; canPost: boolean; canPropose?: boolean; canAskManager?: boolean; localOwner?: boolean; active: boolean;
  topicCards?: Array<{ id: string; title: string }>;
  onDeviceManager?: () => void;
  deviceManagerName?: string;
  onDiscussMessage?: (message: TeamProjectMessage) => void;
  managerDraft?: ManagerDraft | null;
  onDraftHandled?: () => void;
  focusTopic?: { cardId: string | null; token: number; runId?: string | null } | null;
};

export function TeamProjectDiscussion(props: DiscussionProps) {
  return <MemberDiscussion key={JSON.stringify([props.workspaceId, props.projectId, props.memberId])} {...props} />;
}

const accountDenied = (reason: unknown) =>
  /Team access was revoked|Team action is not permitted|Team account changed/.test(errorText(reason));

function MemberDiscussion({ workspaceId, projectId, memberId, canPost, canPropose = false, canAskManager = false, localOwner = canAskManager, active, topicCards = [], focusTopic, onDeviceManager, deviceManagerName,
  onDiscussMessage, managerDraft, onDraftHandled }: DiscussionProps) {
  const [messages, setMessages] = useState<TeamProjectMessage[]>([]);
  const [managerReplies, setManagerReplies] = useState<TeamManagerReply[]>([]);
  const [planningSource, setPlanningSource] = useState<PlanningSource | null>(null);
  const [managerSelected, setManagerSelected] = useState<TeamProjectMessage | null>(null);
  const [managerQuestion, setManagerQuestion] = useState('Welche nächsten Schritte würdest du vorschlagen?');
  const [managerBusy, setManagerBusy] = useState(false);
  const [managerError, setManagerError] = useState('');
  const [mutedTopics, setMutedTopics] = useState<Array<string | null>>([]);
  const [body, setBody] = useState('');
  const [topicCardId, setTopicCardId] = useState<string | null>(focusTopic?.cardId ?? null);
  const [pending, setPending] = useState<PendingSend | null>(null);
  const [discardConfirm, setDiscardConfirm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [muteBusy, setMuteBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [readError, setReadError] = useState('');
  const portraits = useChatPortraits(active && !readError && !loading, workspaceId, projectId, memberId, messages);
  const [manager, setManager] = useState<TeamManagerSettings | null>(null);
  const [managerUnavailable, setManagerUnavailable] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [managerReload, setManagerReload] = useState(0);
  const generation = useRef(0);
  const [lastRead, setLastRead] = useState(-1);
  const fetchSequence = useRef(0);
  const pendingRef = useRef<PendingSend | null>(null);
  const managerAttempt = useRef<{ sourceMessageId: string; topicCardId: string | null;
    question: string; mutationId: string; expectedManagerId: string; expectedManagerRevision: number } | null>(null);
  const drafts = useRef(new Map<string, string>());
  const bodyRef = useRef(body);
  bodyRef.current = body;
  const listRef = useRef<HTMLOListElement>(null);
  const nearBottom = useRef(true);
  const [readingEarlier, setReadingEarlier] = useState(false);
  const appliedFocus = useRef(focusTopic);
  const polling = useRef(false);

  useLayoutEffect(() => {
    if (!focusTopic || (canPost && pendingRef.current) || managerBusy ||
      (appliedFocus.current?.token === focusTopic.token && appliedFocus.current.cardId === focusTopic.cardId)) return;
    appliedFocus.current = focusTopic;
    if (focusTopic.cardId === topicCardId) return;
    setNotice(''); setError(''); nearBottom.current = true;
    drafts.current.set(topicCardId ?? '', body);
    setBody(drafts.current.get(focusTopic.cardId ?? '') ?? '');
    setManagerSelected(null);
    setPlanningSource(null);
    setTopicCardId(focusTopic.cardId);
  }, [focusTopic?.token, focusTopic?.cardId, pending, managerBusy, canPost]);

  useLayoutEffect(() => {
    setManager(null); setManagerUnavailable(false); setSettingsOpen(false);
    if (!active) return;
    let alive = true;
    let sequence = 0;
    const loadManager = async () => {
      const current = ++sequence;
      try {
        const settings = await window.studio.teamManagerSettings(workspaceId, memberId);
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

  // A mention is an ordinary, visible message. Only an owner can take it into a private preview.
  const ownerQuestion = manager?.repliesSupported === false && !canAskManager && canPost;
  const marked = ownerQuestion && markedForOwner(body);
  const incomplete = marked && (body.trim() === ownerMention.trim() || body.trim().length > 600);
  function toggleMention() {
    setBody(value => marked ? value.slice(ownerMention.length) : ownerMention + value);
    setError(''); setNotice('');
    requestAnimationFrame(() => document.getElementById('team-discussion-body')?.focus());
  }

  const managerControl = active && !readError && <div className="team-discussion-manager">
    <span className="team-manager-heading"><Bot size={16} aria-hidden="true" />Team-Manager</span>
    {manager?.agentName && manager.agentId && <AgentIdentity name={manager.agentName} kind={manager.agentKind} role="management" />}
    {managerHostDisabled && onDeviceManager ? <button type="button" onClick={onDeviceManager}>
      <LockKeyhole size={13} aria-hidden="true" />{deviceManagerName ? `${deviceManagerName} privat fragen` : 'Privaten Manager wählen'}</button>
      : managerUnavailable ? <span>Auswahl nicht erreichbar</span> : !manager ? <span>Wird geladen…</span>
      : ownerQuestion ? <button type="button" onClick={toggleMention} aria-pressed={marked}
        disabled={busy || loading || Boolean(pending) || (!marked && body.length + ownerMention.length > 600)}
        title="Öffentliche Frage für den Owner markieren. Er entscheidet, ob er den Manager einbezieht.">
        {marked ? 'Markierung entfernen' : 'Frage für den Owner markieren'}</button>
      : managerHostDisabled && !canAskManager ? <span>Dieses Gespräch ist schreibgeschützt.</span>
      : managerHostDisabled ? <span>Antworten auf diesem Server nicht verfügbar</span>
      : managerDisabled ? <span>Profil nicht verfügbar</span>
      : !manager.agentId && !canConfigure ? <span>Noch nicht eingerichtet</span>
      : manager.agentId && !mayAskManager ? <span>Fragen nicht freigegeben</span> : null}
    {canConfigure && manager && <button className="team-manager-configure" type="button" aria-haspopup="dialog"
      aria-label="Team-Manager festlegen" disabled={managerBusy || busy} onClick={() => setSettingsOpen(true)}>
      <Settings2 size={14} aria-hidden="true" />{manager.agentId ? 'Ändern' : 'Agent wählen'}</button>}
    {managerUnavailable && <button type="button" onClick={() => setManagerReload((n) => n + 1)}>Erneut laden</button>}
  </div>;

  const load = useCallback(async () => {
    const scope = generation.current;
    const sequence = ++fetchSequence.current;
    try {
      const [next, mutes, replies] = await Promise.all([
        window.studio.listTeamProjectMessages({ workspaceId, projectId, expectedMemberId: memberId, topicCardId }),
        window.studio.listTeamTopicMutes({ workspaceId, projectId, expectedMemberId: memberId }),
        window.studio.listTeamManagerReplies({ workspaceId, projectId, expectedMemberId: memberId, topicCardId }).catch((reason: unknown) => {
          // A member may update before the coordinator host. Its older route
          // returns 404; keep the existing human conversation usable. All
          // authorization, transport, and malformed-response errors fail closed.
          if (/Coordinator request failed \(HTTP 404\)\.$/.test(errorText(reason))) return [];
          throw reason;
        }),
      ]);
      if (scope !== generation.current || sequence !== fetchSequence.current) return;
      const saved = await window.studio.pendingTeamProjectMessages({ workspaceId, projectId, expectedMemberId: memberId });
      if (scope !== generation.current || sequence !== fetchSequence.current) return;
      if (saved.some(item => item.workspaceId !== workspaceId || item.projectId !== projectId || item.memberId !== memberId)) {
        throw new Error('Team account changed.');
      }
      const queued = saved[0] ? { ...saved[0], topicCardId: saved[0].topicCardId ?? null } : null;
      if (canPost && queued && queued.topicCardId !== topicCardId) {
        appliedFocus.current = null;
        drafts.current.set(topicCardId ?? '', bodyRef.current);
        setMessages([]); setLoading(true); setTopicCardId(queued.topicCardId ?? null);
        return;
      }
      const confirmed = queued && next.some((message) => message.mutationId === queued.mutationId &&
        message.authorId === memberId && message.body === queued.body && message.topicCardId === topicCardId);
      let reconciled = false;
      if (confirmed) {
        try {
          await window.studio.discardTeamProjectMessage({ workspaceId, projectId, expectedMemberId: memberId, mutationId: queued.mutationId });
          reconciled = true;
        } catch (reason) {
          if (accountDenied(reason)) throw reason;
          // An in-flight POST owns this ID. Keep the authorized transcript visible;
          // a later refresh can clear the outbox after that POST settles.
        }
        if (scope !== generation.current || sequence !== fetchSequence.current) return;
      }
      setLastRead(scope);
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
      return true;
    } catch (reason) {
      if (scope !== generation.current || sequence !== fetchSequence.current) return;
      // A revoked project must not keep showing cached conversation text.
      setMessages([]); setManagerReplies([]); setManagerSelected(null); setMutedTopics([]);
      setPlanningSource(null);
      setLoading(false); setReadError(`Teamgespräch nicht erreichbar: ${errorText(reason)}`);
      // Preserve the member's own local draft across a transient outage. The
      // composer cannot send again until an authorized read succeeds.
    }
  }, [workspaceId, projectId, memberId, topicCardId, canPost]);

  useLayoutEffect(() => {
    generation.current += 1;
    setBusy(false); setManagerBusy(false); setMuteBusy(false);
    // Drop the transcript even while hidden. A member can lose access before returning.
    setMessages([]); setManagerReplies([]); setManagerSelected(null); setPlanningSource(null); setReadError('');
    setLoading(true);
    if (!active) return;
    void load();
    const timer = setInterval(() => {
      if (document.hidden || polling.current) return;
      polling.current = true;
      void load().finally(() => { polling.current = false; });
    }, 4_000);
    return () => { generation.current += 1; clearInterval(timer); };
  }, [active, load]);

  useLayoutEffect(() => {
    nearBottom.current = true;
    setReadingEarlier(false);
  }, [active, topicCardId, loading, readError]);

  useLayoutEffect(() => {
    if (nearBottom.current && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, managerReplies, body, notice]);

  function jumpToLatest() {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = list.scrollHeight;
    nearBottom.current = true;
    setReadingEarlier(false);
    list.focus({ preventScroll: true });
  }

  async function send(event?: FormEvent, askAfter = false) {
    event?.preventDefault();
    if (!canPost || busy || loading || readError || (!pendingRef.current && incomplete) || (askAfter && !mayAskManager)) return;
    const current = pendingRef.current;
    if (current?.body.startsWith(TEAM_WHITEBOARD_AI_MESSAGE_PREFIX)) return;
    const text = current?.body ?? body.trim();
    if (!text || text.length > MAX_BODY || (askAfter && text.length > 600)) return;
    const attempt = current ?? { mutationId: crypto.randomUUID(), body: text, topicCardId };
    if (attempt.topicCardId !== topicCardId) return;
    const scope = generation.current;
    pendingRef.current = attempt; setPending(attempt); setBusy(true); setError(''); setNotice('');
    try {
      const result = await window.studio.postTeamProjectMessage({ workspaceId, projectId, expectedMemberId: memberId,
        mutationId: attempt.mutationId, body: attempt.body, topicCardId: attempt.topicCardId });
      if (scope !== generation.current) return;
      if (result.message.mutationId !== attempt.mutationId || result.message.projectId !== projectId ||
        result.message.authorId !== memberId || result.message.body !== attempt.body ||
        result.message.topicCardId !== attempt.topicCardId)
        throw new Error('Der Host bestätigte eine andere Nachricht.');
      pendingRef.current = null; setPending(null); setBody(''); setDiscardConfirm(false);
      drafts.current.delete(topicCardId ?? '');
      setNotice('Nachricht gesendet.');
      const refreshed = await load();
      if (askAfter && refreshed && scope === generation.current) {
        setManagerSelected(result.message);
        setManagerQuestion(text);
        await requestManagerFor(result.message, text);
      }
    } catch (reason) {
      if (scope === generation.current && accountDenied(reason)) setReadError(errorText(reason));
      else if (scope === generation.current) setError(`${errorText(reason)} Die Nachricht bleibt hier. Prüfe den aktuellen Verlauf oder sende sie mit derselben ID erneut.`);
    } finally { if (scope === generation.current) setBusy(false); }
  }

  useEffect(() => {
    if (!managerDraft || !active || loading) return;
    if (readError) { onDraftHandled?.(); return; }
    if (lastRead !== generation.current) return;
    const { source, answer } = managerDraft;
    const exact = managerDraft.memberId === memberId && managerDraft.workspaceId === workspaceId &&
      source.projectId === projectId && source.topicCardId === topicCardId &&
      messages.some(row => row.id === source.id && row.authorId === source.authorId && row.body === source.body);
    onDraftHandled?.();
    if (!exact || !canAskManager || !canPost || readError || busy || pending || bodyRef.current) {
      setNotice('Der Kanal oder dein Entwurf hat sich geändert. Es wurde nichts eingefügt.');
      return;
    }
    const prepared = 'Vorschlag aus der Rücksprache mit dem Manager\n' + answer;
    if (prepared.length > MAX_BODY) return;
    setBody(prepared);
    setNotice('Antwort als Entwurf eingefügt. Bitte vor dem Senden prüfen.');
    document.getElementById('team-discussion-body')?.focus();
  }, [managerDraft, active, loading, lastRead, readError, workspaceId, memberId, projectId, topicCardId, messages,
    canAskManager, canPost, pending, busy, onDraftHandled]);

  const trimmed = body.trim();
  const muted = mutedTopics.includes(topicCardId);
  const toggleMute = async () => {
    if (muteBusy || loading || readError) return;
    const scope = generation.current;
    setMuteBusy(true); setError('');
    try {
      const next = await window.studio.setTeamTopicMute({ workspaceId, projectId, expectedMemberId: memberId,
        topicCardId, muted: !muted });
      if (scope !== generation.current) return;
      if (next.topicCardId !== topicCardId || next.muted !== !muted)
        throw new Error('Der Host bestätigte eine andere Themen-Einstellung.');
      setMutedTopics((current) => next.muted ? [...new Set([...current, topicCardId])]
        : current.filter((value) => value !== topicCardId));
      window.dispatchEvent(new CustomEvent('branchloom:team-topic-mute-changed',
        { detail: { workspaceId, projectId } }));
    } catch (reason) {
      if (scope === generation.current) {
        if (accountDenied(reason)) setReadError(errorText(reason));
        else setError(errorText(reason));
      }
    } finally { if (scope === generation.current) setMuteBusy(false); }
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
      const result = await window.studio.requestTeamManagerReply({ workspaceId, projectId, expectedMemberId: memberId,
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
        if (accountDenied(reason)) { setReadError(errorText(reason)); return; }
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
    if (next === topicCardId || (canPost && pending) || busy || managerBusy) return;
    drafts.current.set(topicCardId ?? '', body);
    setManagerSelected(null); setPlanningSource(null); setDiscardConfirm(false);
    setTopicCardId(next); setBody(drafts.current.get(next ?? '') ?? '');
    setNotice(''); setError(''); nearBottom.current = true;
  };
  if (!active) return null;
  const title = topicCardId ? topicOptions.find(card => card.id === topicCardId)?.title ?? 'Kartengespräch' : 'Allgemein';
  const muteLabel = muted ? 'Hinweise einschalten' : 'Hinweise stummschalten';
  if (accountDenied(readError)) return <section className="team-project-discussion" aria-label="Teamgespräch">
    <p role="alert">Das Teamkonto oder der Projektzugriff hat sich geändert. Öffne das Gespräch erneut.</p>
    <button className="text-button" type="button" onClick={() => void load()}>Zugriff prüfen</button>
  </section>;
  return <section className="team-project-discussion" aria-label="Teamgespräch">
    <div className="team-discussion-layout">
      <nav className="team-discussion-channels" aria-label="Gesprächsthemen">
        <p>Kanäle</p>
        <button type="button" aria-current={topicCardId === null ? 'page' : undefined}
          disabled={(canPost && Boolean(pending)) || busy || managerBusy} onClick={() => switchTopic(null)}>
          <Hash size={15} aria-hidden="true" /><span>Allgemein</span></button>
        <p>Kartengespräche</p>
        {topicOptions.length ? topicOptions.map((card) => <button key={card.id} type="button"
          aria-current={topicCardId === card.id ? 'page' : undefined}
          disabled={(canPost && Boolean(pending)) || busy || managerBusy} title={card.title}
          onClick={() => switchTopic(card.id)}><Hash size={15} aria-hidden="true" /><span>{card.title}</span></button>)
          : <small>Noch keine Karten</small>}
      </nav>
      <div className="team-discussion-main">
        <header className="team-discussion-heading">
          <div className="team-discussion-topic">
            <Hash size={20} aria-hidden="true" />
            <h3 title={title}>{title}</h3>
            <label>Thema<select value={topicCardId ?? ''} disabled={(canPost && Boolean(pending)) || busy || managerBusy}
              onChange={(event) => switchTopic(event.currentTarget.value || null)}>
              <option value="">Allgemein</option>{topicOptions.map((card) =>
                <option key={card.id} value={card.id}>Karte · {card.title}</option>)}</select></label>
          </div>
          <button type="button" className="team-discussion-mute" aria-pressed={muted} aria-label={muteLabel} title={muteLabel}
            disabled={muteBusy || loading || Boolean(readError)} onClick={() => void toggleMute()}>
            {muted ? <BellOff size={16} aria-hidden="true" /> : <Bell size={16} aria-hidden="true" />}</button>
          <button type="button" className="team-discussion-refresh" onClick={() => void load()} disabled={loading}
            aria-label="Teamgespräch aktualisieren" title="Teamgespräch aktualisieren"><RefreshCw size={16} aria-hidden="true" /></button>
        </header>
        {managerControl}
    {topicCardId && !readError ? <TeamCardRunUpdates expectedMemberId={memberId} workspaceId={workspaceId} projectId={projectId}
      cardId={topicCardId} active={active}
      focusRun={focusTopic?.cardId === topicCardId && focusTopic.runId
        ? { runId: focusTopic.runId, token: focusTopic.token } : null} /> : null}
    {readError ? <p className="team-discussion-error" role="alert">{readError}</p> : null}
    {loading ? <p className="team-discussion-empty" role="status">Nachrichten werden geladen…</p>
      : !readError && entries.length === 0 ? <div className="team-discussion-empty">
        <MessageSquare size={24} aria-hidden="true" />
        <strong>Noch kein Gespräch</strong>
        <span>{topicCardId ? 'Hier besprecht ihr diese Karte.' : 'Gemeinsamer Kanal für dieses Projekt'}</span>
        {canPost && <span>{topicCardId ? 'Was ist der nächste Schritt?' : 'Welche Frage möchtest du dem Team stellen?'}</span>}
      </div> : null}
    {!loading && !readError && entries.length ? <ol className="team-discussion-messages" ref={listRef} tabIndex={0} aria-label="Nachrichten im Teamprojekt"
      title={topicCardId ? 'Gespräch zu dieser Karte' : undefined}
      onScroll={(event) => {
        const list = event.currentTarget;
        const pinned = list.scrollHeight - list.scrollTop - list.clientHeight < 48;
        if (pinned !== nearBottom.current) { nearBottom.current = pinned; setReadingEarlier(!pinned); }
      }}>
      {!topicCardId && <li className="team-discussion-intro">Gemeinsamer Kanal für dieses Projekt</li>}
      {entries.map((entry, index) => { const previous = entries[index - 1];
        const image = entry.kind === 'human' && portraits.get(entry.message.authorId)?.picture;
        const day = dayOf(entry.time);
        const newDay = !previous || dayOf(previous.time) !== day;
        const compact = entry.kind === 'human' && previous?.kind === 'human' && !newDay &&
          previous.message.authorId === entry.message.authorId &&
          Date.parse(entry.time) - Date.parse(previous.time) < 5 * 60_000;
        return <Fragment key={`${entry.kind}:${entry.id}`}>
        {newDay ? <li className="team-discussion-day"><span>{day}</span></li> : null}
        {entry.kind === 'manager' ?
        <TeamManagerReplyItem key={`manager:${entry.id}`} reply={entry.reply} visibleMessageIds={visibleMessageIds}
          onOpenSource={(id) => {
            const source = document.getElementById(`team-message-${id}`);
            source?.scrollIntoView?.({ block: 'center' });
            source?.focus({ preventScroll: true });
          }}
          onLoadSource={(replyId, messageId, sourceTopicCardId) => window.studio.teamManagerReplySource({
            workspaceId, projectId, expectedMemberId: memberId, replyId, messageId, topicCardId: sourceTopicCardId })}
          onPropose={canPropose ? () => setPlanningSource({ messageId: entry.reply.sourceMessageId,
            managerReplyId: entry.reply.id, topicCardId: entry.reply.topicCardId,
            author: entry.reply.agentName, body: entry.reply.body }) : undefined} />
        : <li tabIndex={-1} id={`team-message-${entry.id}`}
          className={`${entry.message.authorId === memberId ? 'is-own' : ''} ${compact ? 'is-compact' : ''} ${manager?.repliesSupported === false && markedForOwner(entry.message.body) ? 'team-owner-question' : ''}`}>
        <span className="team-discussion-avatar" aria-hidden="true">
          {image && !compact ? <Portrait value={image} /> : initials(entry.message.authorName)}
        </span>
        <div className="team-discussion-entry"><div className="team-discussion-meta"><strong>{entry.message.authorId === memberId ? 'Du' : entry.message.authorName}</strong>
          <time dateTime={entry.message.createdAt} title={new Date(entry.time).toLocaleString('de-DE')}>
            {new Date(entry.time).toLocaleTimeString('de-DE', { timeStyle: 'short' })}</time></div>
          <p>{entry.message.body}</p>
          {(mayAskManager || canPropose || onDiscussMessage) && !entry.message.body.startsWith(TEAM_WHITEBOARD_AI_MESSAGE_PREFIX) && <div className="team-message-actions">
          {onDiscussMessage && managerHostDisabled && canAskManager && canPost && entry.message.body.length <= 600 &&
            <button type="button" className="team-manager-ask-link" disabled={busy || Boolean(pending) || Boolean(body)}
              title={body ? 'Schließe deinen Nachrichtenentwurf zuerst ab' : 'Privat prüfen, bevor du etwas im Kanal teilst'}
              onClick={() => onDiscussMessage(entry.message)}>Privat mit Manager besprechen</button>}
          {mayAskManager ?
            <button type="button" className="team-manager-ask-link" disabled={managerBusy || Boolean(readError)}
              onClick={() => { const attempt = managerAttempt.current;
                if (!attempt || attempt.sourceMessageId !== entry.message.id || attempt.topicCardId !== topicCardId) {
                  managerAttempt.current = null;
                  setManagerQuestion('Welche nächsten Schritte würdest du vorschlagen?');
                } else setManagerQuestion(attempt.question);
                setManagerSelected(entry.message); setManagerError(''); }}>
              Manager zu dieser Nachricht fragen</button> : null}
          {canPropose ?
            <button type="button" className="team-manager-ask-link" onClick={() => setPlanningSource({
              messageId: entry.message.id, managerReplyId: null, topicCardId: entry.message.topicCardId,
              author: entry.message.authorName, body: entry.message.body })}>Planung aus Nachricht vorschlagen</button> : null}</div>}
          </div></li>}</Fragment>; })}</ol> : null}
    {readingEarlier && entries.length > 0 && !readError && !loading && <div className="team-chat-jump">
      <button type="button" onClick={jumpToLatest}><ArrowDown size={14} aria-hidden />Zum neuesten Beitrag</button>
    </div>}
    {planningSource && !readError ? <TeamChatPlanningDraft key={`${planningSource.messageId}:${planningSource.managerReplyId ?? ''}`}
      workspaceId={workspaceId} projectId={projectId} expectedMemberId={memberId} source={planningSource} onClose={() => setPlanningSource(null)} /> : null}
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
    <form className="team-discussion-compose" onSubmit={(event) => void send(event)}>
      {canPost ? <>
      <label className="team-compose-label" htmlFor="team-discussion-body">
        <UsersRound size={15} aria-hidden="true" /><span>An alle im Projekt · #{title}</span>
      </label>
      <textarea id="team-discussion-body" value={body} rows={2} maxLength={MAX_BODY}
        placeholder="Nachricht an dein Team …" disabled={busy || loading || Boolean(readError) || Boolean(pending)}
        onChange={(event) => { setBody(event.currentTarget.value); setError(''); setNotice(''); }}
        onKeyDown={(event) => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); } }} />
      <div className="team-discussion-compose-actions">
        <span>{body.length > 500 ? `${body.length} / ${MAX_BODY}` : 'Strg/⌘ + Enter'}</span>
        {mayAskManager ? <button type="button" className="team-discussion-ask-button" aria-describedby="team-manager-disclosure"
          disabled={busy || managerBusy || loading || Boolean(readError) || Boolean(pending) || !trimmed || trimmed.length > 600}
          onClick={() => void send(undefined, true)}><Bot size={16} aria-hidden="true" />Manager fragen</button> : null}
        <button type="submit" disabled={busy || loading || Boolean(readError) || Boolean(pending) || !trimmed || incomplete || trimmed.length > MAX_BODY}>
          <Send size={15} aria-hidden="true" />{busy ? 'Sendet…' : 'Senden'}</button></div>
      {marked && <small className="team-manager-privacy">
        {body.trim().length > 600 ? 'Kürze die markierte Frage auf 600 Zeichen oder entferne die Markierung.'
          : 'Im Team sichtbar. Der Owner entscheidet, ob er den Manager fragt.'}
      </small>}
      {mayAskManager && <small className="team-manager-privacy" id="team-manager-disclosure">
        {trimmed.length > 600 ? 'Manager-Fragen dürfen höchstens 600 Zeichen haben.' :
          <>„Manager fragen“ teilt Frage und Antwort im Team. Codex erhält den Gesprächskontext und passende Projektkarten.</>}
      </small>}
      </> : <p className="team-discussion-readonly">Du kannst dieses Gespräch lesen. Zum Schreiben brauchst du Entwurfsrechte im Projekt.</p>}
      {pending ? <div className="team-discussion-pending" role="status"><p>Die Antwort ist noch unklar. Diese Nachricht wurde nicht als gesendet markiert.</p>
        <div><button type="button" disabled={busy} onClick={() => void load()}>Verlauf prüfen</button>
          {!canPost ? <p>Lokaler Entwurf für {pending.topicCardId
            ? topicCards.find(card => card.id === pending.topicCardId)?.title ?? 'ein Kartengespräch'
            : '#Allgemein'}. Ohne Schreibrecht kannst du ihn nur verwerfen.</p>
            : !pending.body.startsWith(TEAM_WHITEBOARD_AI_MESSAGE_PREFIX) ?
            <button type="button" disabled={busy || Boolean(readError)} onClick={() => void send()}>Dieselbe Nachricht erneut senden</button> :
            <p>Dieser AI-Entwurf braucht vor einem neuen Versand eine frische Quellenprüfung im Whiteboard. Prüfe zuerst den Host-Verlauf und verwirf den lokalen Versuch bei Bedarf.</p>}
          {discardConfirm ? <><button type="button" disabled={busy} className="team-discussion-discard" onClick={() => {
            setBusy(true);
            void window.studio.discardTeamProjectMessage({ workspaceId, projectId, expectedMemberId: memberId, mutationId: pending.mutationId })
              .then(() => {
                if (pendingRef.current?.mutationId !== pending.mutationId) return;
                pendingRef.current = null; setPending(null); setBody(''); setDiscardConfirm(false); setError('');
                setNotice('Nur der lokale Entwurf wurde verworfen. Eine bereits gesendete Nachricht bleibt auf dem Host.');
              }).catch((reason) => {
                if (accountDenied(reason)) setReadError(errorText(reason));
                else setError(errorText(reason));
              }).finally(() => setBusy(false));
          }}>Lokal endgültig verwerfen</button><button type="button" onClick={() => setDiscardConfirm(false)}>Abbrechen</button></>
            : <button type="button" disabled={busy} onClick={() => setDiscardConfirm(true)}>Lokal verwerfen…</button>}</div></div> : null}
      {error ? <p className="team-discussion-error" role="alert">{error}</p> : null}
      {notice ? <p className="team-discussion-notice" role="status">{notice}</p> : null}
    </form>
    {settingsOpen && canConfigure && active && !readError && <TeamManagerDialog key={workspaceId} workspaceId={workspaceId} expectedMemberId={memberId}
      onClose={() => setSettingsOpen(false)} />}
      </div>
    </div>
  </section>;
}

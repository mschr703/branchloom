import { ChatStamp } from './ChatStamp';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, CircleStop, GitBranch, MessageCircleQuestion, Send, Undo2 } from 'lucide-react';
import type { Card, ProjectSnapshot } from '../../shared/types';
import { CARD_MESSAGE_LIMIT, CARD_TALK_LIMIT } from '../../shared/card-conversation';
import type { CardConversation, CardConversationTurn, SendCardMessageInput } from '../../shared/card-conversation';
import type { AgentFeedItem } from '../agent-feed-types';
import { readableCardReply } from '../agent-run-reports';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import { workBlockedText, workCopy } from './work-chat-copy';
import { feedCopy } from './agent-feed-copy';
import { isShortcut, sendsMessage } from '../shortcuts';
import { AgentIdentity, withProgram } from './AgentIdentity';
import { ModelAnswerText } from './ModelAnswerText';
import { CardCaptureCompare } from './ProjectResultCaptures';
import { AgentAvailability, useAgentAvailability } from './AgentAvailability';
import { useCardStartTarget } from './CardStartTarget';
import { startTargetText } from './start-target-language';
import { ownFolderIssue, ownFolderReady, useCardWorkspace } from './CardWorkspace';
import { cardWorkspaceCopy } from './card-workspace-language';

interface Props {
  snapshot: ProjectSnapshot;
  card: Card;
  /** On the card itself, which already shows its title, its folder and its runs. */
  onCardItself?: boolean;
  onData?: (data: CardConversation) => void;
  expectedRun?: string;
  draft: string;
  binding?: string;
  onText: (text: string, binding?: string) => void;
  onSend: (input: SendCardMessageInput) => Promise<CardConversation>;
  submitting: boolean;
  event?: AgentFeedItem;
  evidence?: import('../../shared/session-evidence').SessionRunEvidence;
  onQuestion?: (id: string) => void;
  onOpenAgents?: () => void;
  onSubmitted?: (sessionId: string) => void;
  onBack?: () => void;
  onCard?: () => void;
  onAsk?: (text: string, sessionId?: string | null) => void;
  onProject?: () => void;
  onRun?: (id: string) => void;
  refresh: () => Promise<void>;
}

function entryLabel(turn: CardConversationTurn, t: ReturnType<typeof workCopy>) {
  if (turn.delivery !== 'started') return t(turn.delivery);
  return t(turn.state ?? 'started');
}

/** Only a completed run saving its final Git state may continue without a new draft confirmation. */
const sameTalk = (data: CardConversation | undefined, kind: string | undefined) =>
  kind === 'claude' && !!data?.sessionId && (data.route === 'continue' || data.route === 'wait' || settling(data));
/** The run has just ended. In a moment the next one can begin. */
const settling = (data?: CardConversation) => data?.route === 'blocked' && (data.blockedCode === 'git-recording' || data.blockedCode === 'process-stopping');

/** One mounted transcript. Closed threads own no terminal, model or polling loop. */
export function CardWorkThread({ snapshot, card, onCardItself = false, onData, event, evidence, onQuestion, onOpenAgents, onSubmitted, draft, binding, expectedRun, onText, onSend, submitting, onBack, onCard,
  onAsk, onProject, onRun, refresh }: Props) {
  const language = useUiLanguage();
  const t = workCopy(language), feed = feedCopy(language);
  const targetText = startTargetText.speak(language);
  const { projectId, id: cardId } = card;
  const [agentId, setAgentId] = useState('');
  const [data, setData] = useState<CardConversation>();
  const [stopping, setStopping] = useState(false);
  const stoppingId = useRef<string | null>(null);
  const stopGeneration = useRef(0);
  const [looking, setLooking] = useState(false);
  const busy = submitting || stopping || looking;
  const [error, setError] = useState('');
  const [treeOverride, setUseTree] = useState<boolean>();
  const profileField = useRef<HTMLSelectElement>(null);
  const [ack, setAck] = useState('');
  const [version, setVersion] = useState(0);
  const [acceptedRun, setAcceptedRun] = useState<string>();
  const [acceptedStopId, setAcceptedStopId] = useState<string | null>();
  const [loaded, setLoaded] = useState(false);
  const [observedRun, setObservedRun] = useState<string | null>();
  const field = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const sending = useRef(false);
  const active = useRef(true);
  const current = useRef(0);
  const session = snapshot.sessions.find(row => row.cardId === cardId && row.state === 'running');
  const agents = snapshot.agents.filter(agent => agent.enabled && (agent.kind === 'codex' || agent.kind === 'claude'));
  const agent = agents.find(row => row.id === data?.agentId);
  const kindOf = (id?: string | null) => snapshot.agents.find(row => row.id === id)?.kind ?? 'codex';
  const talk = sameTalk(data, agent?.kind);
  const locked = data?.route === 'blocked' && !(talk && settling(data));
  const reset = () => { setError(''); setAck(''); setVersion(v => v + 1); };
  useLayoutEffect(() => { active.current = true; return () => { active.current = false; current.current++; }; }, []);

  useEffect(() => {
    if (busy) return;
    let valid = true;
    const seq = ++current.current;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const response = await window.studio.cardConversation({ projectId, cardId, agentId });
        if (!valid || seq !== current.current) return;
        if (response.projectId !== projectId || response.cardId !== cardId || (agentId && agentId !== response.agentId)) throw Error();
        setObservedRun(previous => previous === undefined ? response.sessionId : previous);
        setData(response); setLoaded(true); onData?.(response);
        // The terminal can finish while the board is asleep. Only poll the open, active card.
        if (response.route === 'prepare' || response.route === 'interactive' || response.route === 'wait'
          || settling(response))
          timer = setTimeout(() => void read(), settling(response) && kindOf(response.agentId) === 'claude' ? 700 : 2200);
      } catch {
        if (valid && seq === current.current) { setData(undefined); setLoaded(true); setError(t('unavailable')); }
      }
    }
    void read();
    return () => { valid = false; clearTimeout(timer); };
  }, [projectId, cardId, agentId, version, busy, language, card.updatedAt, snapshot.runPause?.state, snapshot.queue.state, session?.id, event?.id]);

  useEffect(() => {
    if (loaded && !locked && !onCardItself) field.current?.focus({ preventScroll: true });
  }, [loaded]);
  const last = data?.turns.at(-1);
  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [last?.id, last?.reply, last?.state, data?.latestReply, data?.waiting?.text]);

  // The card may open on another tab. As long as nothing of it can be seen there is nothing to scroll.
  useEffect(() => {
    const log = box.current;
    if (!log || typeof ResizeObserver === 'undefined') return;
    let seen = log.clientHeight > 0;
    const observer = new ResizeObserver(() => {
      if (!seen && log.clientHeight > 0) log.scrollTop = log.scrollHeight;
      seen = log.clientHeight > 0;
    });
    observer.observe(log);
    return () => observer.disconnect();
  }, []);

  const route = data?.route;
  const preparing = route === 'start' && !onCardItself;
  const launches = preparing || route === 'continue';
  const workspace = useCardWorkspace(card, JSON.stringify([snapshot.cardWorkspaces?.[cardId], version]), preparing);
  const folder = workspace.view;
  const useTree = treeOverride ?? folder?.own ?? data?.checkout === 'worktree';
  const missingFolder = preparing && useTree && folder && !ownFolderReady(folder);
  const checkingFolder = preparing && typeof window.studio?.cardWorkspace === 'function' && !folder;
  const questions = preparing && !!snapshot.cardQuestions?.[cardId];
  const lookup = useAgentAvailability(launches ? agents : [], JSON.stringify(['talk', projectId, cardId]));
  const target = useCardStartTarget({ language, projectId, cardId, agent, active: launches, reads: data?.access === 'read-only',
    disabled: busy, revision: String(version), onAgent: preparing && agents.length > 1 ? () => profileField.current?.focus() : onOpenAgents,
    onChange: reset });
  const running = !!data?.sessionId && (route === 'prepare' || route === 'interactive' || route === 'wait');
  // A read-only message route or a pending send must not hide the emergency control.
  // Never retarget a button from the old thread to a newly started session.
  const stopId = data?.projectId === projectId && data.cardId === cardId && data.sessionId &&
    (session ? session.id === data.sessionId : running) ? data.sessionId : null;
  const needsReview = route === 'wait' && data?.waiting?.matches === false;
  // A poll may turn "prepare" or "interactive" into "continue" without a
  // different session ID. Keep the original action with the unsent text.
  const goal = (now: CardConversation) => JSON.stringify(sameTalk(now, kindOf(now.agentId)) ? [now.agentId, now.checkout, now.access, now.sessionId, now.destinationToken,
      now.blockedCode === 'git-recording' && snapshot.sessions.some(row => row.id === now.sessionId &&
        row.cardId === cardId && row.state === 'exited' && row.exitCode === 0) ? 'continue' : now.route]
    : [now.sessionId, now.agentId, now.route, now.checkout, now.access, running ? null : now.token]);
  const destination = data && !locked ? goal(data) : undefined;
  useLayoutEffect(() => {
    if (draft && !binding && destination) onText(draft, destination);
  }, [draft, binding, destination, onText]);
  const originalRun = expectedRun ?? observedRun;
  // A fresh delivery token invalidates a draft, but not the stop button for the exact same process.
  const seenForStop = acceptedStopId === undefined ? originalRun : acceptedStopId;
  const differentRun = !!data && seenForStop !== undefined && seenForStop !== data.sessionId;
  const changed = !!(data && ((!talk && originalRun !== undefined && originalRun !== data.sessionId && acceptedRun !== data.token)
    || (binding && destination && binding !== destination)));
  const consent = route === 'interactive' ? t('ready') : route === 'prepare' ? t('append')
    : !locked && data?.access === 'full' ? t('confirmFull') : null;
  const pending = !!data?.pendingRevisionId && route === 'continue' && !talk;
  const message = draft.trim() || (pending ? t('pending') : preparing ? targetText('Führe die gespeicherte Aufgabe dieser Karte aus.') : '');
  const invalid = route === 'interactive' && (/[\r\n]/.test(draft) || /^[!/]/.test(message.normalize('NFKC')));
  const canSend = !!data && !needsReview && !busy && !changed && !!agent && !locked && !invalid && !!message && (!consent || ack === data.token)
    && !missingFolder && !checkingFolder && !questions && !target.blocked && !(launches && lookup.blocked(agent));
  async function submit() {
    if (!data || !canSend || sending.current || stoppingId.current) return;
    const generation = stopGeneration.current;
    const cancelled = () => !active.current || generation !== stopGeneration.current;
    current.current++;
    sending.current = true;
    setError(''); setAck('');
    try {
      // The run may have ended since the last look. For the same conversation that only decides whether the message waits.
      let now = data;
      if (talk) {
        const look = () => window.studio.cardConversation({ projectId, cardId, agentId: data.agentId });
        setLooking(true);
        now = await look();
        for (let tries = 0; !cancelled() && settling(now) && tries < 40; tries++) {
          await new Promise(done => setTimeout(done, 500));
          if (cancelled()) return;
          now = await look();
        }
        if (cancelled()) return;
        setData(now);
        if (now.route === 'blocked' || goal(now) !== destination || now.sessionId !== data.sessionId) return;
      }
      const result = await onSend({
        projectId, cardId, agentId: now.agentId, token: now.token, route: now.route,
        ...target.request,
        useWorktree: now.route === 'start' ? useTree : now.checkout === 'worktree', text: message,
      });
      if (!active.current) return;
      setData(result); setObservedRun(result.sessionId); setAcceptedStopId(result.sessionId); onData?.(result);
      if (result.sessionId) onSubmitted?.(result.sessionId);
    } catch (reason) {
      if (active.current) {
        const safe = reason instanceof Error ? reason.message.split('Error: ').at(-1) : '';
        setError(safe && safe.length < 190 && !/[\\\/]/.test(safe) ? safe
          : launches ? targetText('Der Start ist unbestätigt. Prüfe die Sitzung, bevor du erneut startest.') : t('uncertain'));
      }
    } finally { sending.current = false; if (active.current) setLooking(false); }
  }
  async function stop() {
    if (!stopId || differentRun || stoppingId.current) return;
    stopGeneration.current++;
    stoppingId.current = stopId; setStopping(true); setError('');
    try { await window.studio.stopSession(stopId); await refresh(); }
    catch { if (active.current) setError(t('unavailable')); }
    finally { stoppingId.current = null; if (active.current) setStopping(false); }
  }
  async function takeBack() {
    if (!data?.waiting || busy || sending.current) return;
    if ([data.waiting.text, draft.trim()].filter(Boolean).join('\n\n').length > CARD_TALK_LIMIT) {
      setError(t('tooMuchToTakeBack')); return;
    }
    current.current++; sending.current = true; setError('');
    try {
      const { text, conversation } = await window.studio.takeBackCardMessage({ projectId, cardId, agentId: data.agentId,
        expectedText: data.waiting.text, expectedSessionId: data.waiting.sessionId });
      if (!active.current) return;
      setData(conversation); onData?.(conversation);
      if (text) onText([text, draft.trim()].filter(Boolean).join('\n\n'), conversation.route === 'blocked' ? undefined : goal(conversation));
      field.current?.focus({ preventScroll: true });
    } catch { if (active.current) setError(t('unavailable')); }
    finally { sending.current = false; if (active.current) setVersion(v => v + 1); }
  }
  const goesOut = data?.waiting?.matches !== false && (!data?.waiting?.sessionId || data.waiting.sessionId === data.sessionId) &&
    (route === 'wait' || settling(data) && snapshot.sessions.find(row => row.id === data?.sessionId)?.state === 'exited');
  const stopControl = onCardItself && stopId && <button type="button" disabled={stopping || differentRun} onClick={() => void stop()}>
    <CircleStop size={14} aria-hidden />{t('stop')}</button>;
  const opening = readableCardReply(data?.opening?.text ?? null, language);
  const lastReport = readableCardReply(data?.latestReply ?? null, language);
  const hasReport = !!lastReport && data?.turns.some(turn => turn.sessionId === data.sessionId && turn.reply);
  const blockedText = locked ? workBlockedText(language, data.blockedCode) : null;
  const recent = evidence?.sessionId === data?.sessionId ? evidence?.recentEvents?.[0] : undefined;
  const showDescription = card.description && card.description !== card.title && draft !== card.description;
  const matching = event && event.sessionId === data?.sessionId ? event : null;
  return <section className={onCardItself ? 'work-thread on-card' : 'work-thread'} aria-label={t('chat')}>
    {!onCardItself && <header>
      <button type="button" className="icon-button" disabled={busy} aria-label={t('back')} title={t('back')} onClick={onBack}><ArrowLeft size={17} /></button>
      <button type="button" className="work-card-link" onClick={onCard}><small>#{cardId.slice(0, 6)}</small><bdi>{card.title}</bdi><ArrowUpRight size={14} /></button>
      {stopId && <button type="button" className="icon-button" disabled={stopping || differentRun} aria-label={t('stop')} title={t('stop')} onClick={() => void stop()}><CircleStop size={17} /></button>}
    </header>}
    <div className="work-thread-log" role="log" tabIndex={0} ref={box} aria-live="polite">
      {data?.truncated && <small>{t('older')}</small>}
      {data && !data.turns.length && showDescription && !onCardItself && <details>
        <summary>{t('scope')}</summary><p>{card.description}</p></details>}
      {opening && <div className="work-in">
        <ChatStamp role="agent" runEnd at={data!.opening!.replyAt} name={
          <AgentIdentity sessionId={data!.opening!.sessionId} agentId={data!.opening!.agentId} kind={kindOf(data!.opening!.agentId)} />} />
        <p><ModelAnswerText text={opening} /></p></div>}
      {data?.turns.map((turn, index) => {
        const report = readableCardReply(turn.reply, language);
        const previous = data.turns[index - 1];
        return <article key={turn.id}>
          <div className="work-out">
            <ChatStamp role="user" at={turn.createdAt} before={previous?.replyAt ?? previous?.createdAt ?? data.opening?.replyAt} />
            <p>{turn.text}</p>
            {!(report && turn.state === 'exited') && <small>{entryLabel(turn,t)}</small>}</div>
          {report && <div className="work-in">
            <ChatStamp role="agent" runEnd at={turn.replyAt} before={turn.createdAt} name={
              <AgentIdentity agentId={turn.agentId} sessionId={turn.sessionId} kind={kindOf(turn.agentId)} />} />
            <p><ModelAnswerText text={report} /></p></div>}
        </article>;
      })}
      {lastReport && !hasReport && <div className="work-in">
        <ChatStamp role="agent" runEnd at={data?.latestReplyAt} before={data?.turns.at(-1)?.createdAt} name={
          <AgentIdentity sessionId={data?.sessionId} agentId={matching?.agentId} name={matching?.agentName} kind={kindOf(data?.agentId)} />} />
        <p><ModelAnswerText text={lastReport} /></p></div>}
      {data?.waiting && <article><div className="work-out work-waiting"><ChatStamp role="user" pending /><p>{data.waiting.text}</p>
        <small>{t(needsReview ? 'reviewWaiting' : goesOut ? 'waits' : 'unsent')} · <button type="button" disabled={busy} onClick={() => void takeBack()}><Undo2 size={13} aria-hidden />{t('takeBack')}</button></small></div></article>}
      {running && recent && <p className="work-observation" role="status">{feed(recent.kind)}
        {recent.fileCount != null && ' · ' + recent.fileCount} · <time dateTime={recent.at}>{new Date(recent.at).toLocaleTimeString(language)}</time></p>}
      {matching?.questionId && onQuestion && <div className="work-links">
        <p>{matching.detail}</p><button type="button" onClick={() => onQuestion(matching.questionId!)}>{feed('openQuestion')}</button>
      </div>}
      {matching?.checks && <p>{matching.checks}</p>}
      {data?.sessionId && !onCardItself && <div className="work-links">
        <button type="button" onClick={() => onRun?.(data.sessionId!)}>{feed('run')}</button>
        <button type="button" onClick={onProject}>{feed('project')}</button>
        <button type="button" onClick={() => onAsk?.(t('why'), data.sessionId)}><MessageCircleQuestion size={14} />{feed('why')}</button>
      </div>}
      {!snapshot.team && !onCardItself && <CardCaptureCompare projectId={snapshot.project.id} card={card} language={language} />}
    </div>
    <div className="work-write">
      {error && <div role="alert">{shownFailure(language, error)} <button type="button" onClick={reset}>{t('retry')}</button></div>}
      {data && !(onCardItself && talk) && <div className="work-agent">
        {!data.sessionId && (agents.length > 1 || (!agent && agents.length > 0)) ?
          <select aria-label={t('agent')} ref={profileField} value={agent?.id ?? ''} disabled={busy} onChange={e => {
            setAgentId(e.target.value); setData(undefined); reset();
          }}>{!agent && <option value="">{t('agent')}</option>}{agents.map(a => <option key={a.id} value={a.id}>{lookup.label(a, withProgram(a.name, a.kind, language))}</option>)}</select>
          : <strong>{agent ? <AgentIdentity agent={agent} /> : t('agent')}</strong>}
        {route === 'start' ? <label><input type="checkbox" checked={useTree} disabled={busy || checkingFolder || (folder?.repository === false && !useTree)}
          onChange={e => { setUseTree(e.target.checked); setAck(''); }} />{t('worktree')}</label> :
          <small><GitBranch size={13} /> {t(data.checkout)}</small>}
        {!agent && onOpenAgents && <button type="button" onClick={onOpenAgents}>{t('chooseAgent')}</button>}
      </div>}
      {launches && lookup.blocked(agent) && <AgentAvailability agent={agent} lookup={lookup} disabled={busy} />}
      {preparing && workspace.failed && <div role="alert">{cardWorkspaceCopy(language)('unread')} <button type="button" onClick={workspace.reload}>{t('retry')}</button></div>}
      {missingFolder && folder && <div role="status">{ownFolderIssue(folder, language)}{' '}
        <button type="button" disabled={busy} onClick={() => { setUseTree(false); setAck(''); }}>{targetText('Direkt im Projektordner arbeiten')}</button>{' '}
        <button type="button" disabled={busy} onClick={workspace.reload}>{targetText('Erneut prüfen')}</button></div>}
      {preparing && !useTree && folder?.repository === false && <small>{targetText('Ohne Git ist nur der Projektordner verfügbar.')}</small>}
      {questions && <div role="status">{targetText('Prüfe zuerst die offenen Fragen auf der Karte.')} <button type="button" onClick={onCard}>{targetText('Karte öffnen')}</button></div>}
      {launches && !checkingFolder && target.target(t(preparing ? useTree ? 'worktree' : 'project' : data!.checkout))}
      {blockedText && <div role="status">{blockedText}{' '}
        {data?.blockedCode === 'unsupported-profile' && onOpenAgents ? <button type="button" onClick={onOpenAgents}>{t('chooseAgent')}</button>
          : data?.blockedCode === 'runner-unavailable' || data?.blockedCode === 'run-unverified' ? <button type="button" onClick={reset}>{t('retry')}</button>
          : data?.blockedCode !== 'agent-unavailable' && !settling(data) && onCard && <button type="button" onClick={onCard}>{targetText('Karte öffnen')}</button>}
      </div>}
      {talk && data!.interrupted && <div role="status">{t('cutOff')}</div>}
      {talk && route === 'continue' && !data!.remembers && <div role="status">{t('anew')}</div>}
      {invalid && <div role="status">{t('invalid')}</div>}
      {(changed || differentRun) && <div role="status">{t('stale')} <button type="button" disabled={busy || locked && !differentRun} onClick={() => {
        setAcceptedRun(data?.token);
        setAcceptedStopId(data?.sessionId);
        if (draft) onText(draft, destination);
      }}>{t('next')}</button></div>}
      {locked && stopControl}
      {!locked && data && <>
        {consent && <label className="work-consent"><input type="checkbox" disabled={busy} checked={ack === data.token}
          onChange={e => setAck(e.target.checked ? data.token : '')} />{consent}</label>}
        <div className="work-field">
          <textarea id={onCardItself ? 'card-message' : 'work-message'} rows={2} maxLength={talk ? CARD_TALK_LIMIT : CARD_MESSAGE_LIMIT} value={draft} ref={field} disabled={busy}
            aria-label={t('chat')} placeholder={preparing ? targetText('Zusatz zur Karte (optional)') : t(talk ? 'write' : pending ? 'pending' : 'change')}
            onChange={e => { onText(e.target.value, binding ?? destination); if (consent) setAck(''); }}
            onKeyDown={e => { if (talk ? sendsMessage(e) : isShortcut('send', e)) { e.preventDefault(); if (!e.repeat && (!preparing || draft.trim())) void submit(); } }} />
          <div className="work-toolbar">
            {stopControl}
            {onAsk && <button type="button" disabled={busy} onClick={() => onAsk(draft.trim() || t('why'), data.sessionId)}>{t('question')}</button>}
            <button type="button" className="primary-button work-send" disabled={!canSend} onClick={() => void submit()}>
              <Send size={14} aria-hidden />{preparing && target.start || t(talk ? route === 'wait' ? 'sendLater' : 'send' : data.route === 'blocked' || data.route === 'wait' ? 'start' : data.route)}</button>
          </div>
        </div>
      </>}
    </div>
  </section>;
}

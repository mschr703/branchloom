import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, CircleStop, GitBranch, MessageCircleQuestion, Send } from 'lucide-react';
import type { Card, ProjectSnapshot } from '../../shared/types';
import type { CardConversation, CardConversationTurn, SendCardMessageInput } from '../../shared/card-conversation';
import type { AgentFeedItem } from '../agent-feed-types';
import { readableCardReply } from '../agent-run-reports';
import { shownFailure } from '../phrase-book';
import { useUiLanguage } from '../ui-language';
import { workBlockedText, workCopy } from './work-chat-copy';
import { feedCopy } from './agent-feed-copy';
import { isShortcut } from '../shortcuts';
import { AgentIdentity } from './AgentIdentity';
import { ModelAnswerText } from './ModelAnswerText';
import { CardCaptureCompare } from './ProjectResultCaptures';

interface Props {
  snapshot: ProjectSnapshot;
  card: Card;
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
  onBack: () => void;
  onCard: () => void;
  onAsk: (text: string, sessionId?: string | null) => void;
  onProject: () => void;
  onRun: (id: string) => void;
  refresh: () => Promise<void>;
}

function entryLabel(turn: CardConversationTurn, t: ReturnType<typeof workCopy>) {
  if (turn.delivery !== 'started') return t(turn.delivery);
  return t(turn.state ?? 'started');
}

/** One mounted transcript. Closed threads own no terminal, model or polling loop. */
export function CardWorkThread({ snapshot, card, event, evidence, onQuestion, onOpenAgents, onSubmitted, draft, binding, expectedRun, onText, onSend, submitting, onBack, onCard,
  onAsk, onProject, onRun, refresh }: Props) {
  const language = useUiLanguage();
  const t = workCopy(language), feed = feedCopy(language);
  const { projectId, id: cardId } = card;
  const [agentId, setAgentId] = useState('');
  const [data, setData] = useState<CardConversation>();
  const [stopping, setStopping] = useState(false);
  const busy = submitting || stopping;
  const [error, setError] = useState('');
  const [useTree, setUseTree] = useState(snapshot.cardWorkspaces?.[cardId]?.folder !== 'project');
  const [ack, setAck] = useState('');
  const [version, setVersion] = useState(0);
  const [acceptedRun, setAcceptedRun] = useState<string>();
  const [loaded, setLoaded] = useState(false);
  const [observedRun, setObservedRun] = useState<string | null>();
  const field = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const sending = useRef(false);
  const active = useRef(true);
  const current = useRef(0);
  const session = snapshot.sessions.find(row => row.cardId === cardId && row.state === 'running');
  const agents = snapshot.agents.filter(agent => agent.enabled && agent.kind === 'codex');
  const agent = agents.find(row => row.id === data?.agentId);
  const locked = data?.route === 'blocked';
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
        setData(response); setLoaded(true);
        // The terminal can finish while the board is asleep. Only poll the open, active card.
        if (response.route === 'prepare' || response.route === 'interactive'
          || (response.route === 'blocked' && (response.blockedCode === 'git-recording' || response.blockedCode === 'process-stopping')))
          timer = setTimeout(() => void read(), 2200);
      } catch {
        if (valid && seq === current.current) { setData(undefined); setLoaded(true); setError(t('unavailable')); }
      }
    }
    void read();
    return () => { valid = false; clearTimeout(timer); };
  }, [projectId, cardId, agentId, version, busy, language, card.updatedAt, snapshot.runPause.state, snapshot.queue.state, session?.id, event?.id]);

  useEffect(() => {
    if (loaded && !locked) field.current?.focus({ preventScroll: true });
  }, [loaded]);
  const last = data?.turns.at(-1);
  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [last?.id, last?.reply, data?.latestReply]);

  const route = data?.route;
  const running = !!data?.sessionId && (route === 'prepare' || route === 'interactive');
  // A poll may turn "prepare" or "interactive" into "continue" without a
  // different session ID. Keep the original action with the unsent text.
  const destination = data && !locked ? JSON.stringify([data.sessionId, data.agentId, data.route, data.checkout, data.access,
    running ? null : data.token]) : undefined;
  useLayoutEffect(() => {
    if (draft && !binding && destination) onText(draft, destination);
  }, [draft, binding, destination, onText]);
  const originalRun = expectedRun ?? observedRun;
  const changed = !!(data && ((originalRun !== undefined && originalRun !== data.sessionId && acceptedRun !== data.token)
    || (binding && destination && binding !== destination)));
  const consent = route === 'interactive' ? t('ready') : route === 'prepare' ? t('append')
    : !locked && data?.access === 'full' ? t('confirmFull') : null;
  const pending = !!data?.pendingRevisionId && route === 'continue';
  const message = draft.trim() || (pending ? t('pending') : '');
  const invalid = route === 'interactive' && (/[\r\n]/.test(draft) || /^[!/]/.test(message.normalize('NFKC')));
  const canSend = !!data && !busy && !changed && !!agent && !locked && !invalid && !!message && (!consent || ack === data.token);
  async function submit() {
    if (!data || !canSend || sending.current) return;
    current.current++;
    sending.current = true;
    setError(''); setAck('');
    try {
      const result = await onSend({
        projectId, cardId, agentId: data.agentId, token: data.token, route: data.route,
        useWorktree: data.route === 'start' ? useTree : data.checkout === 'worktree', text: message,
      });
      if (!active.current) return;
      setData(result); setObservedRun(result.sessionId);
      if (result.sessionId) onSubmitted?.(result.sessionId);
    } catch (reason) {
      if (active.current) {
        const safe = reason instanceof Error ? reason.message.split('Error: ').at(-1) : '';
        setError(safe && safe.length < 190 && !/[\\\/]/.test(safe) ? safe : t('uncertain'));
      }
    } finally { sending.current = false; }
  }
  async function stop() {
    if (!data?.sessionId || !running || changed || busy || sending.current) return;
    sending.current = true; setStopping(true); setError('');
    try { await window.studio.stopSession(data.sessionId); await refresh(); }
    catch { if (active.current) setError(t('unavailable')); }
    finally { sending.current = false; if (active.current) setStopping(false); }
  }
  const lastReport = readableCardReply(data?.latestReply ?? null, language);
  const hasReport = !!lastReport && data?.turns.some(turn => turn.sessionId === data.sessionId && turn.reply);
  const blockedText = locked ? workBlockedText(language, data.blockedCode) : null;
  const recent = evidence?.sessionId === data?.sessionId ? evidence?.recentEvents?.[0] : undefined;
  const showDescription = card.description && card.description !== card.title && draft !== card.description;
  const matching = event && event.sessionId === data?.sessionId ? event : null;
  return <section className="work-thread" aria-label={t('chat')}>
    <header>
      <button type="button" className="icon-button" disabled={busy} aria-label={t('back')} title={t('back')} onClick={onBack}><ArrowLeft size={17} /></button>
      <button type="button" className="work-card-link" onClick={onCard}><small>#{cardId.slice(0, 6)}</small><bdi>{card.title}</bdi><ArrowUpRight size={14} /></button>
      {running && <button type="button" className="icon-button" disabled={busy || changed} aria-label={t('stop')} title={t('stop')} onClick={() => void stop()}><CircleStop size={17} /></button>}
    </header>
    <div className="work-thread-log" role="log" tabIndex={0} ref={box} aria-live="polite">
      {data?.truncated && <small>{t('older')}</small>}
      {data && !data.turns.length && showDescription && <details>
        <summary>{t('scope')}</summary><p>{card.description}</p></details>}
      {data?.turns.map(turn => {
        const report = readableCardReply(turn.reply, language);
        return <article key={turn.id}>
          <div className="work-out"><p>{turn.text}</p>
            <small>{entryLabel(turn,t)} · <time dateTime={turn.createdAt}>{new Date(turn.createdAt).toLocaleString(language,
              { dateStyle: 'short', timeStyle: 'short' })}</time></small></div>
          {report && <div className="work-in"><strong>
            <AgentIdentity agentId={turn.agentId} sessionId={turn.sessionId} kind="codex" />
          </strong><p><ModelAnswerText text={report} /></p></div>}
        </article>;
      })}
      {lastReport && !hasReport && <div className="work-in"><strong>
        <AgentIdentity sessionId={data?.sessionId} agentId={matching?.agentId} name={matching?.agentName} kind="codex" />
      </strong><p><ModelAnswerText text={lastReport} /></p></div>}
      {running && recent && <p className="work-observation" role="status">{feed(recent.kind)}
        {recent.fileCount != null && ' · ' + recent.fileCount} · <time dateTime={recent.at}>{new Date(recent.at).toLocaleTimeString(language)}</time></p>}
      {matching?.questionId && onQuestion && <div className="work-links">
        <p>{matching.detail}</p><button type="button" onClick={() => onQuestion(matching.questionId!)}>{feed('openQuestion')}</button>
      </div>}
      {matching?.checks && <p>{matching.checks}</p>}
      {data?.sessionId && <div className="work-links">
        <button type="button" onClick={() => onRun(data.sessionId!)}>{feed('run')}</button>
        <button type="button" onClick={onProject}>{feed('project')}</button>
        <button type="button" onClick={() => onAsk(t('why'), data.sessionId)}><MessageCircleQuestion size={14} />{feed('why')}</button>
      </div>}
      {!snapshot.team && <CardCaptureCompare projectId={snapshot.project.id} card={card} language={language} />}
    </div>
    <div className="work-write">
      {error && <div role="alert">{shownFailure(language, error)} <button type="button" onClick={reset}>{t('retry')}</button></div>}
      {data && <div className="work-agent">
        {!data.sessionId && (agents.length > 1 || (!agent && agents.length > 0)) ?
          <select aria-label={t('agent')} value={agent?.id ?? ''} disabled={busy} onChange={e => {
            setAgentId(e.target.value); setData(undefined); reset();
          }}>{!agent && <option value="">{t('agent')}</option>}{agents.map(a => <option key={a.id} value={a.id}>{a.name}{!/codex/i.test(a.name) && ' · Codex'}</option>)}</select>
          : <strong>{agent ? <AgentIdentity agent={agent} /> : t('agent')}</strong>}
        {route === 'start' ? <label><input type="checkbox" checked={useTree} disabled={busy}
          onChange={e => { setUseTree(e.target.checked); setAck(''); }} />{t('worktree')}</label> :
          <small><GitBranch size={13} /> {t(data.checkout)}</small>}
        {route === 'start' && !useTree && data.access === 'workspace' && <small>{t('workspace')}</small>}
        {!agent && onOpenAgents && <button type="button" onClick={onOpenAgents}>{t('chooseAgent')}</button>}
      </div>}
      {blockedText && <div role="status">{blockedText} {data?.blockedCode !== 'git-recording' && <button type="button" onClick={reset}>{t('retry')}</button>}</div>}
      {invalid && <div role="status">{t('invalid')}</div>}
      {changed && <div role="status">{t('stale')} <button type="button" disabled={busy || locked} onClick={() => {
        setAcceptedRun(data?.token);
        if (draft) onText(draft, destination);
      }}>{t('next')}</button></div>}
      {!locked && data && <>
        {consent && <label className="work-consent"><input type="checkbox" disabled={busy} checked={ack === data.token}
          onChange={e => setAck(e.target.checked ? data.token : '')} />{consent}</label>}
        <div className="work-field">
          <textarea id="work-message" rows={2} maxLength={1000} value={draft} ref={field} disabled={busy}
            aria-label={t('chat')} placeholder={t(route === 'start' ? 'prompt' : pending ? 'pending' : 'change')}
            onChange={e => { onText(e.target.value, binding ?? destination); if (consent) setAck(''); }}
            onKeyDown={e => { if (isShortcut('send', e)) { e.preventDefault(); if (!e.repeat) void submit(); } }} />
          <div className="work-toolbar">
            <button type="button" disabled={busy} onClick={() => onAsk(draft.trim() || t('why'), data.sessionId)}>{t('question')}</button>
            <button type="button" className="primary-button work-send" disabled={!canSend} onClick={() => void submit()}>
              <Send size={14} aria-hidden />{t(data.route === 'blocked' ? 'start' : data.route)}</button>
          </div>
        </div>
      </>}
    </div>
  </section>;
}

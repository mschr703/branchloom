import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { ArrowUp, ChevronDown, Hash, Pause, Plus, Search, X } from 'lucide-react';
import type { ProjectSnapshot } from '../../shared/types';
import type { SendCardMessageInput } from '../../shared/card-conversation';
import { isQueueTimeCommand } from '../../shared/queue-deadline';
import type { AgentFeedItem } from '../agent-feed-types';
import { useUiLanguage } from '../ui-language';
import { briefRequest, suggestedCards, searchWorkCards, type BriefRequest, type WorkCard } from '../work-target';
import { CardWorkThread } from './CardWorkThread';
import { feedCopy } from './agent-feed-copy';
import { workCopy } from './work-chat-copy';
import './work-chat.css';

export type WorkTarget = { cardId: string; sessionId?: string; text?: string };
type CardDraft = { text: string; binding?: string };
type Team = { workspaceId: string; projectId: string; expectedMemberId: string };
type Props = {
  snapshot: ProjectSnapshot | null;
  team?: Team;
  active: boolean;
  items: AgentFeedItem[];
  evidence?: import('../../shared/session-evidence').SessionRunEvidence[];
  onQuestion?: (id: string) => void;
  onOpenAgents?: () => void;
  target?: WorkTarget;
  onTarget: (target?: WorkTarget) => void;
  onDraftChange?: (dirty: boolean) => void;
  draftConflict?: Ref<(cardId: string, text: string) => boolean>;
  onTeam: (cardId: string | null, message?: string, runId?: string) => boolean;
  onPrivate?: (question: string) => boolean;
  onAsk: (message: string, run?: import('../../shared/project-chat').ProjectChatRun) => boolean;
  onTime: (message: string) => boolean;
  onCard: (id: string) => void;
  onProject: () => void;
  onRun: (id: string) => void;
  refresh: () => Promise<void>;
  children: ReactNode | ((request?: BriefRequest) => ReactNode);
};

/** The hub is keyed by workspace, project and member. Its unsent drafts never enter history or another scope. */
export function WorkHub({ snapshot, team, active, target, items, evidence, onQuestion, onOpenAgents, onTarget, onDraftChange, draftConflict, onTeam, onPrivate, onAsk, onTime,
  onCard, onProject, onRun, refresh, children }: Props) {
  const language = useUiLanguage(), t = workCopy(language);
  const local = snapshot && !snapshot.team ? snapshot : null;
  const [drafts, setDrafts] = useState<Map<string, CardDraft>>(() => new Map());
  const [sending, setSending] = useState<Set<string>>(() => new Set());
  const [message, setMessage] = useState('');
  const [brief, setBrief] = useState<BriefRequest>();
  // A new visit can be triggered by an update that no longer matches an old
  // status question, e.g. a finished card after “What's running?”.
  useLayoutEffect(() => { if (!active) setBrief(undefined); }, [active]);
  const [picker, setPicker] = useState<'search' | 'new' | 'route'>();
  const [term, setTerm] = useState('');
  const [limit, setLimit] = useState(12);
  const [column, setColumn] = useState('');
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');
  const [remoteCards, setRemote] = useState<WorkCard[]>();
  const [loading, setLoading] = useState(false);
  const creating = useRef(false);
  const request = useRef<{ id: string; text: string; columnId: string } | undefined>(undefined);
  const valid = useRef(true);
  const epoch = useRef(0);
  useLayoutEffect(() => { epoch.current++; }, [active, target, local?.project.id]);
  const input = useRef<HTMLTextAreaElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { valid.current = true; return () => { valid.current = false; }; }, []);
  const [received, setReceived] = useState<WorkTarget>();
  const dirty = !!message || drafts.size > 0 || waiting || sending.size > 0;
  // The prompt picker can check its destination without reading other drafts.
  const conflicts = (id: string, text: string) => drafts.has(id) && drafts.get(id)?.text !== text;
  useImperativeHandle(draftConflict, () => conflicts, [drafts]);
  useLayoutEffect(() => { onDraftChange?.(dirty); }, [dirty, onDraftChange]);
  useLayoutEffect(() => () => onDraftChange?.(false), [onDraftChange]);
  useLayoutEffect(() => {
    if (target === received) return;
    setReceived(target); setPicker(undefined); setError('');
    if (target?.text && !drafts.has(target.cardId)) remember(target.cardId, target.text);
  }, [target]);

  function remember(id: string, text: string, binding?: string) {
    setDrafts(current => {
      const updated = new Map(current);
      if (text) updated.set(id, { text, binding });
      else updated.delete(id);
      return updated;
    });
  }

  // The thread unmounts when the dock closes. Keep the receipt and the exact
  // submitted draft here so a late reply cannot erase a newer edit or switch cards.
  async function send(input: SendCardMessageInput) {
    const { cardId, projectId, agentId } = input;
    const submitted = drafts.get(cardId);
    setSending(current => new Set(current).add(cardId));
    try {
      const result = await window.studio.sendCardMessage(input);
      if (result.cardId !== cardId || result.projectId !== projectId || result.agentId !== agentId) throw Error();
      if (valid.current) {
        if (submitted) setDrafts(current => {
          if (current.get(cardId) !== submitted) return current;
          const updated = new Map(current);
          updated.delete(cardId);
          return updated;
        });
        void refresh().catch(() => undefined);
      }
      return result;
    } finally {
      if (valid.current) setSending(current => {
        const updated = new Set(current);
        updated.delete(cardId);
        return updated;
      });
    }
  }
  useEffect(() => {
    if (!active || target || local || !team || !picker) return;
    let live = true;
    setRemote(undefined); setLoading(true);
    window.studio.teamBoard(team).then(board => {
      if (!live) return;
      setRemote(board.cards.map(({ id, title }) => ({ id, title })));
    }).catch(() => { if (live) setError(t('unavailable')); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [active, !!target, !!local, team?.workspaceId, team?.projectId, team?.expectedMemberId, picker]);

  useEffect(() => {
    if (!active || target) return;
    (picker === 'search' ? search : input).current?.focus({ preventScroll: true });
  }, [active, target, picker]);
  if (!active) return null;
  if (target && local) {
    const card = local.cards.find(row => row.projectId === local.project.id && row.id === target.cardId);
    if (!card || card.archivedAt) return <div className="work-write"><p role="status">{t('unavailable')}</p>
      <button type="button" onClick={() => onTarget()}>{t('back')}</button></div>;
    const event = items.find(row => row.projectId === card.projectId && row.cardId === card.id && row.source === 'local' && !row.superseded);
    const draft = drafts.get(card.id);
    return <CardWorkThread key={card.id} snapshot={local} card={card} event={event}
      evidence={evidence?.find(e => e.sessionId === event?.sessionId && e.cardId === card.id && e.projectId === local.project.id)}
      onSubmitted={sessionId => onTarget({ cardId: card.id, sessionId })}
      onQuestion={onQuestion} onOpenAgents={onOpenAgents} expectedRun={target.sessionId} draft={draft?.text ?? ''}
      binding={draft?.binding} onText={(text, binding) => remember(card.id, text, binding)} onSend={send} submitting={sending.has(card.id)}
      onCard={() => onCard(card.id)} onRun={onRun} onBack={() => onTarget()}
      onProject={onProject} refresh={refresh} onAsk={(text,sessionId) => {
        if (sessionId) onAsk(text, { cardId: card.id, sessionId });
        else onAsk(text + '\n#' + card.id.slice(0, 6) + ' · ' + card.title);
      }} />;
  }

  const cards: WorkCard[] = local ? local.cards.filter(c => !c.archivedAt && c.projectId === local.project.id) : remoteCards ?? [];
  const matches = suggestedCards(cards, message);
  const rows = picker === 'route' ? matches : searchWorkCards(cards, term);
  const columns = local?.columns.filter(c => !c.autoStart) ?? [];
  const destination = columns.find(c => c.id === column) ?? columns.find(c => c.name.trim().toLowerCase() === 'to do') ?? columns[0];
  const canCreate = local && destination && local.queue.state !== 'running';
  const showPause = local && (local.runPause.state !== 'active' || local.sessions.some(s => s.state === 'running') ||
    local.queue.state === 'running' || local.workflows.some(w => w.state === 'running'));
  function choose(id: string) {
    if (waiting) return;
    const draft = message.trim();
    if (local) {
      if (draft && conflicts(id, draft)) { setError(t('occupied')); return; }
      onTarget({ cardId: id, text: draft });
    } else if (!onTeam(id, draft, items.find(i => i.projectId === team?.projectId && i.cardId === id && i.source === 'team' && !!i.runId && !i.superseded)?.runId)) return;
    setMessage(''); setPicker(undefined); setError('');
  }
  async function create() {
    const text = message.trim();
    if (!local || !canCreate || !text || creating.current) return;
    creating.current = true;
    setWaiting(true); setError('');
    const columnId = destination.id;
    const issued = epoch.current;
    if (!request.current || request.current.text !== text || request.current.columnId !== columnId)
      request.current = { id: crypto.randomUUID(), text, columnId };
    try {
      const created = await window.studio.createConversationCard({ projectId: local.project.id, columnId, requestId: request.current.id, text });
      if (!valid.current || issued !== epoch.current || created.projectId !== local.project.id) return;
      await refresh();
      if (!valid.current || issued !== epoch.current) return;
      request.current = undefined;
      onTarget({ cardId: created.id, text });
      setPicker(undefined); setMessage('');
    } catch { if (valid.current && issued === epoch.current) setError(t('unavailable')); }
    finally { creating.current = false; if (valid.current) setWaiting(false); }
  }
  function route() {
    const text = message.trim();
    if (waiting || !text) return;
    setError('');
    const request = picker !== 'new' && typeof children === 'function' && briefRequest(text);
    if (request) {
      setBrief(request); setMessage(''); setPicker(undefined); return;
    }
    if (local && isQueueTimeCommand(text)) { if (onTime(text)) { setMessage(''); setPicker(undefined); } return; }
    if (picker === 'new') { void create(); return; }
    if (local && matches.length === 1 && !/[?？]$/.test(text)) { choose(matches[0]!.id); return; }
    setPicker('route'); setLimit(12);
  }
  function question() {
    if ((local ? onAsk(message.trim()) : onTeam(null, message.trim()))) {
      setMessage(''); setPicker(undefined);
    }
  }
  return <div className="work-hub">
    {typeof children === 'function' ? children(brief) : children}
    {(local || team) && <div className="work-write">
      {picker && <section className="work-picker" role="group" aria-label={t('target')}
        onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setPicker(undefined); } }}>
        <div className="work-toolbar">
          <strong>{t(picker === 'new' ? 'create' : picker === 'search' ? 'choose' : 'target')}</strong>
          <button type="button" aria-label={t('back')} disabled={waiting} onClick={() => setPicker(undefined)}><X size={15} /></button>
        </div>
        {picker === 'new' ? canCreate ? <>
          <label>{t('column')} <select value={destination.id} disabled={waiting} onChange={e => setColumn(e.target.value)}>
            {columns.map(col => <option key={col.id} value={col.id}>{col.name}</option>)}</select></label>
          <small>{t('review')}</small>
        </> : <p>{t('noColumn')}</p> : <>
          {picker === 'search' && <label className="work-search"><Search size={14} />
            <input ref={search} value={term} onChange={e => { setTerm(e.target.value); setLimit(12); }}
              aria-label={t('find')} placeholder={t('find')} /></label>}
          <div className="work-results" aria-busy={loading}>
            {!loading && !rows.length && term && picker === 'search' && <small>{t('empty')}</small>}
            {rows.slice(0,limit).map(row => <button type="button" key={row.id} onClick={() => choose(row.id)}>
              <small>#{row.id.slice(0,6)}</small><bdi>{row.title}</bdi></button>)}
            {rows.length > limit && <button type="button" onClick={() => setLimit(n => n + 20)}>
              <ChevronDown size={14} />{feedCopy(language)('more')}</button>}
          </div>
          <div className="work-choices">
            {local && <button type="button" onClick={() => setPicker('new')}><Plus size={14} />{t('create')}</button>}
            {!local && team && onPrivate && <button type="button" onClick={() => {
              if (onPrivate(message.trim())) { setMessage(''); setPicker(undefined); }
            }}>{t('question')}</button>}
            <button type="button" onClick={question}>{t(local ? 'question' : 'general')}</button>
          </div>
        </>}
      </section>}
      {error && <div role="alert">{error}</div>}
      <div className="work-field">
        <textarea id="work-message" rows={2} maxLength={local ? 1000 : 600}
          ref={input} value={message} disabled={waiting} placeholder={t(local ? 'message' : 'team')} aria-label={t(local ? 'message' : 'team')}
          onChange={e => { setMessage(e.target.value); setError(''); }}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && picker !== 'new') {
              e.preventDefault(); route();
            }
          }} />
        <div className="work-toolbar">
          <button type="button" disabled={waiting} onClick={() => { setPicker(picker === 'search' ? undefined : 'search'); setTerm(''); setLimit(12); }}>
            <Hash size={14} />{t('choose')}</button>
          {showPause && local && <button type="button" disabled={local.runPause.state !== 'active'} title={t('pause')} aria-label={t('pause')}
            onClick={() => void window.studio.setProjectRunPause({ projectId: local.project.id, paused: true }).then(refresh)
              .catch(() => setError(t('unavailable')))}><Pause size={15} /></button>}
          <button type="button" className="primary-button work-send" disabled={!message.trim() || waiting || (picker === 'new' && !canCreate)}
            onClick={route} aria-label={t(picker === 'new' ? 'open' : 'next')}>
            {picker === 'new' && t('open')}<ArrowUp size={16} aria-hidden /></button>
        </div>
      </div>
      {local && local.runPause.state !== 'active' && <small role="status">{t('paused')}</small>}
    </div>}
  </div>;
}

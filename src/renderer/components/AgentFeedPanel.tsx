import { useState } from 'react';
import { ArrowRight, ArrowUpRight, Check, ChevronDown, CircleAlert, GitCommitHorizontal, MessageSquareReply, PanelsTopLeft, Play, Square, UsersRound } from 'lucide-react';
import type { LanguagePreference } from '../language';
import type { AgentFeed } from '../use-agent-feed';
import type { AgentFeedItem } from '../agent-feed-types';
import type { TeamReadScope } from './useTeamProjectRead';
import { feedCopy } from './agent-feed-copy';
import { AgentIdentity } from './AgentIdentity';
import { BranchloomMark } from './BranchloomMark';
import { ModelAnswerText } from './ModelAnswerText';
import { FeedManagerBrief } from './FeedManagerBrief';

type Props = {
  language: LanguagePreference;
  feed: AgentFeed;
  target: TeamReadScope | null;
  local: boolean;
  onProject: () => void;
  onBoard: () => void;
  onCard: (id: string) => void;
  onDiscuss: (items: AgentFeedItem[], overview: boolean) => void;
  onRun: (id: string) => void;
  onQuestion: (id: string) => void;
  onCheck: (id: string, report: string) => void;
};

const needsAttention = (item: AgentFeedItem) => !item.superseded && (item.questionId || item.checkFailed || item.state === 'attention');
const completed = (item: AgentFeedItem) => item.state === 'finished' || item.state === 'integrated';

function stamp(at: string, language: LanguagePreference, full = false) {
  const d = new Date(at);
  if (!Number.isFinite(d.getTime())) return '';
  const day = full || d.toDateString() !== new Date().toDateString();
  return d.toLocaleString(language, { ...(day && { day: 'numeric', month: 'short' }), hour: '2-digit', minute: '2-digit' });
}

function FeedEntry({ item, props }: { item: AgentFeedItem; props: Props }) {
  const { feed, language, onCard, onDiscuss, onRun, onQuestion, onCheck } = props;
  const t = feedCopy(language);
  const [unfold, setUnfold] = useState(false);
  const text = item.report;
  const long = text && (text.length > 420 || text.split('\n').length > 6);
  const short = long && !unfold ? text.split('\n').slice(0, 6).join('\n').slice(0, 420).trimEnd() + '…' : text;
  const Mark = needsAttention(item) ? CircleAlert : item.state === 'running' ? Play : completed(item) ? Check : Square;
  const receipt = item.sessionId ? feed.evidence.find(row => row.projectId === item.projectId &&
    row.sessionId === item.sessionId && row.cardId === item.cardId) : undefined;
  const events = receipt?.recentEvents;
  const shared = item.source === 'team';
  return <article className="agent-entry" data-state={item.state} data-fresh={feed.fresh.has(item.id)} data-source={item.source}>
    <span className="agent-entry-symbol"><Mark size={15} aria-hidden /></span>
    <div className="agent-entry-body">
      <div className="agent-entry-who">
        {shared ? <strong><UsersRound size={14} aria-hidden />{item.agentName}</strong> :
          <AgentIdentity agentId={item.agentId} name={item.agentName} />}
        <span className="agent-entry-state">{text ? t('report') : item.label}</span>
        <time dateTime={item.at} title={stamp(item.at, language, true)}>{stamp(item.at, language)}</time>
      </div>
      <button className="agent-entry-card" type="button" disabled={item.canOpenCard === false} onClick={() => onCard(item.cardId)}>
        <span>#{item.cardId.slice(0, 6)}</span>{item.cardTitle}{item.canOpenCard !== false && <ArrowUpRight size={14} aria-hidden />}
      </button>
      {item.superseded && <small>{t('earlier')}</small>}
      {short && <p className="agent-entry-answer" aria-label={t('report')}><ModelAnswerText text={short} /></p>}
      {long && <button className="agent-feed-action" type="button" aria-expanded={unfold} onClick={() => setUnfold(!unfold)}>
        {t(unfold ? 'less' : 'more')}</button>}
      {item.detail && (shared || item.questionId) && <p>{item.detail}</p>}
      {item.state === 'running' && !!events?.length && <p role="status" className="agent-run-update">
        {t(events[0]!.kind)} · {stamp(events[0]!.at, language)}</p>}
      {item.checks && <p className="agent-entry-checks">{item.checks}</p>}
      <div className="agent-entry-actions">
        {item.questionId && <button type="button" className="agent-feed-action" onClick={() => onQuestion(item.questionId!)}>{t('openQuestion')} <ArrowRight size={13} /></button>}
        {item.canOpenCard !== false && <button type="button" className="agent-feed-action" onClick={() => onDiscuss([item], false)}>
          <MessageSquareReply size={14} aria-hidden />{t(shared ? 'teamReply' : 'reply')}</button>}
        {item.sessionId && <button className="agent-feed-action" type="button" onClick={() => onRun(item.sessionId!)}>{t('run')}</button>}
        {item.qaReportId && <button className="agent-feed-action" type="button" onClick={() => onCheck(item.cardId, item.qaReportId!)}>{t('checks')}</button>}
      </div>
      {!shared && (item.detail || item.commit || events?.length) ? <details className="agent-entry-details">
        <summary>{t('evidence')}{item.commit && <code><GitCommitHorizontal size={13} />{item.commit.slice(0, 8)}</code>}<ChevronDown size={14} /></summary>
        {item.detail && !item.questionId && <p>{text ? item.label + ' · ' : ''}{item.detail}</p>}
        {item.commit && <p>{t('status')} <code>{item.commit}</code></p>}
        {item.commit && receipt?.gitResult?.git.head === item.commit && receipt.gitResult.files.length > 0 &&
          <ul>{receipt.gitResult.files.slice(0, 8).map(path => <li key={path}><code>{path}</code></li>)}</ul>}
        {events && events.map((e, i) => <div key={i}><time dateTime={e.at}>{stamp(e.at, language)}</time> {t(e.kind)}
          {e.result === 'failed' && ' · ' + t('error')}</div>)}
      </details> : null}
    </div>
  </article>;
}

export function AgentFeedPanel(props: Props) {
  const { language, feed, onProject, onDiscuss, target } = props;
  const t = feedCopy(language);
  const [filter, setFilter] = useState<'all' | 'attention' | 'active' | 'ready'>('all');
  const [count, setCount] = useState(24);
  const open = feed.items.filter(needsAttention);
  const running = feed.items.filter(row => row.state === 'running' && !row.questionId);
  const done = feed.items.filter(row => !row.superseded && !row.checkFailed && completed(row) && feed.fresh.has(row.id));
  const categories = { all: feed.items, attention: open, active: running, ready: done };
  const readyLabel = done.every(row => row.report)
    ? t(done.length === 1 ? 'single' : 'ready') : t(done.length === 1 ? 'endedOne' : 'endedMany');
  const selected = categories[filter].length ? filter : 'all';
  const visible = categories[selected];
  const highlights = [...open, ...done, ...running];
  const context = [...new Set([...highlights, ...visible])].filter(item => item.source === 'local' && !item.superseded).slice(0, 6);
  const planned = feed.items.find(item => item.nextStep && item.canOpenCard && !item.superseded);
  return <section className="agent-feed" aria-label={t('agents')}>
    <header className="agent-feed-header">
      <div><h2>{t('brief')}</h2>{feed.since && <small>{t('since')} · {stamp(feed.since, language, true)}</small>}</div>
      <button className="agent-open-project" type="button" onClick={onProject}><PanelsTopLeft size={15} aria-hidden />{t('project')}</button>
    </header>
    <div className="agent-feed-scroll" tabIndex={0}>
      {feed.unavailable && <p className="agent-feed-note" role="status">{t('unavailable')}</p>}
      {feed.partial && <p className="agent-feed-note" role="status">{t('partial')}</p>}
      {!feed.items.length ? <div className="agent-feed-empty">
        <BranchloomMark /><h3>{feed.loading ? t('waiting') : t('empty')}</h3>
        {!feed.loading && <><p>{t('first')}</p><button className="secondary-button" type="button" onClick={props.onBoard}>{t('board')}</button></>}
      </div> : <>
        <section className="agent-summary">
          <div className="agent-summary-title"><BranchloomMark /><strong>Branchloom Manager</strong><small>{t('source')}</small></div>
          {highlights.length === 0 && !feed.fresh.size && !feed.unavailable && <p>{t('caught')}</p>}
          <div className="agent-summary-lines">
            {(['attention', 'ready', 'active'] as const).map(key => {
              const rows = categories[key];
              if (!rows.length) return null;
              return <button type="button" key={key} aria-pressed={selected === key} data-kind={key}
                onClick={() => { setFilter(selected === key ? 'all' : key); setCount(24); }}>
                <strong>{rows.length} · {key === 'ready' ? readyLabel : t(key)}</strong>
                <span>{[...new Set(rows.map(r => r.cardTitle))].slice(0, 3).join(' · ')}</span>
                <ArrowRight size={14} aria-hidden />
              </button>;
            })}
          </div>
          {planned && <button className="agent-next-step" type="button" onClick={() => props.onCard(planned.cardId)}>
            <strong>{t('next')}</strong> #{planned.cardId.slice(0, 6)} · {planned.nextStep}</button>}
          <div className="agent-summary-actions">
            {props.local && context.length > 0 && <button className="agent-feed-action" type="button" onClick={() => onDiscuss(context, true)}>
              <MessageSquareReply size={14} aria-hidden />{t('ask')}</button>}
            {target && !feed.unavailable && feed.items.some(r => r.source === 'team') &&
              <FeedManagerBrief target={target} items={feed.items.filter(r => r.source === 'team')} language={language} onCard={props.onCard} />}
          </div>
        </section>
        <div className="agent-feed-index" aria-live="polite"><h3>{selected === 'ready' ? readyLabel : t(selected)} · {visible.length}</h3>
          {selected === 'all' ? <span>{t('recent')}</span> : <button className="agent-feed-action" type="button" onClick={() => setFilter('all')}>{t('all')}</button>}
        </div>
        {visible.slice(0, count).map(item => <FeedEntry key={item.id} item={item} props={props} />)}
        {visible.length > count && <button className="agent-feed-action agent-feed-more" type="button" onClick={() => { feed.loadMore?.(); setCount(count + 24); }}>{t('more')}</button>}
      </>}
    </div>
  </section>;
}

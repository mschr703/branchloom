import { useLayoutEffect, useRef, useState } from 'react';
import type { BriefRequest } from '../work-target';
import { ArrowRight, ArrowUpRight, Check, ChevronDown, CircleAlert, GitCommitHorizontal, MessageSquareReply, PanelsTopLeft, Play, Square, UsersRound } from 'lucide-react';
import type { LanguagePreference } from '../language';
import type { AgentFeed } from '../use-agent-feed';
import type { AgentFeedItem } from '../agent-feed-types';
import { canReact, completed, groupUpdates, needsAttention } from '../manager-pulse';
import { ManagerPulseLevel } from './ManagerPulse';
import type { TeamReadScope } from './useTeamProjectRead';
import { feedCopy, managerStatus, reportTeaser } from './agent-feed-copy';
import { AgentIdentity } from './AgentIdentity';
import { BranchloomMark } from './BranchloomMark';
import { ModelAnswerText } from './ModelAnswerText';
import { FeedManagerBrief } from './FeedManagerBrief';

type Props = {
  request?: BriefRequest;
  language: LanguagePreference;
  feed: AgentFeed;
  target: TeamReadScope | null;
  local: boolean;
  onProject: () => void;
  onBoard: () => void;
  onCard: (id: string) => void;
  onDiscuss: (items: AgentFeedItem[], overview: boolean) => void;
  onWork?: (item: AgentFeedItem, intent: 'revise' | 'why') => void;
  onRun: (id: string) => void;
  onQuestion: (id: string) => void;
  onCheck: (id: string, report: string) => void;
};

function stamp(at: string, language: LanguagePreference, full = false) {
  const d = new Date(at);
  if (!Number.isFinite(d.getTime())) return '';
  const day = full || d.toDateString() !== new Date().toDateString();
  return d.toLocaleString(language, { ...(day && { day: 'numeric', month: 'short' }), hour: '2-digit', minute: '2-digit' });
}

function FeedEntry({ item, props, recap = false, grouped = false, excerpt }: {
  item: AgentFeedItem; props: Props; recap?: boolean; grouped?: boolean; excerpt?: string;
}) {
  const { feed, language, onCard, onDiscuss, onRun, onQuestion, onCheck } = props;
  const t = feedCopy(language);
  const [unfold, setUnfold] = useState(false);
  const text = item.source === 'local' ? item.report : undefined;
  const teaser = text && recap ? reportTeaser(text) : excerpt;
  const plain = text?.replace(/\*\*|`/gu, '').replace(/\s+/gu, ' ').trim();
  const long = text && (teaser ? teaser !== plain : text.length > 420 || text.split('\n').length > 6);
  const short = long && !unfold ? teaser || text.split('\n').slice(0, 6).join('\n').slice(0, 420).trimEnd() + '…' : text;
  const Mark = needsAttention(item) ? CircleAlert : item.state === 'running' ? Play : completed(item) ? Check : Square;
  const receipt = item.sessionId ? feed.evidence.find(row => row.projectId === item.projectId &&
    row.sessionId === item.sessionId && row.cardId === item.cardId) : undefined;
  const events = receipt?.recentEvents;
  const shared = item.source === 'team';
  const canWork = props.onWork && canReact(item, props.local, feed.unavailable);
  const discuss = item.canOpenCard !== false && <button type="button" className="agent-feed-action" onClick={() => onDiscuss([item], false)}>
    <MessageSquareReply size={14} aria-hidden />{t(shared ? 'teamReply' : 'reply')}</button>;
  return <article className="agent-entry" data-state={item.state} data-fresh={feed.fresh.has(item.id)} data-source={item.source}>
    <span className="agent-entry-symbol"><Mark size={15} aria-hidden /></span>
    <div className="agent-entry-body">
      <div className="agent-entry-who">
        {recap ? <strong>{shared && <UsersRound size={14} aria-hidden />}<bdi>{managerStatus(item, language)}</bdi></strong> : <>
          {shared ? <strong><UsersRound size={14} aria-hidden />{item.agentName}</strong> :
            <AgentIdentity agentId={item.agentId} name={item.agentName} />}
          <span className="agent-entry-state">{text ? t('report') : item.label}</span>
        </>}
        <time dateTime={item.at} title={stamp(item.at, language, true)}>{stamp(item.at, language)}</time>
      </div>
      {!grouped && <button className="agent-entry-card" type="button" disabled={item.canOpenCard === false} onClick={() => onCard(item.cardId)}>
        <span>#{item.cardId.slice(0, 6)}</span>{item.cardTitle}{item.canOpenCard !== false && <ArrowUpRight size={14} aria-hidden />}
      </button>}
      {item.superseded && <small>{t('earlier')}</small>}
      {short && (!excerpt || unfold) && <p className="agent-entry-answer" aria-label={t('report')}><ModelAnswerText text={short} /></p>}
      {long && <button className="agent-feed-action" type="button" aria-expanded={unfold} onClick={() => setUnfold(!unfold)}>
        {t(unfold ? 'less' : 'more')}</button>}
      {(item.limit ?? item.stuck?.text) && <p>{item.limit ?? item.stuck?.text}</p>}
      {item.detail && (shared || item.questionId || recap && !text) && <p>{item.detail}</p>}
      {item.state === 'running' && !!events?.length && <p role="status" className="agent-run-update">
        {t(events[0]!.kind)} · {stamp(events[0]!.at, language)}</p>}
      {item.checks && <p className="agent-entry-checks">{item.checks}</p>}
      <div className="agent-entry-actions">
        {canWork && <>
          <button type="button" className="agent-feed-action agent-entry-revise" aria-description={item.cardTitle}
            onClick={() => props.onWork?.(item, 'revise')}>{t('revise')}</button>
          <button type="button" className="agent-feed-action" aria-description={item.cardTitle}
            onClick={() => props.onWork?.(item, 'why')}>{t('why')}</button>
        </>}
        {item.questionId && <button type="button" className="agent-feed-action" onClick={() => onQuestion(item.questionId!)}>{t('openQuestion')} <ArrowRight size={13} /></button>}
        {(shared || !canWork) && discuss}
        {!shared && (item.sessionId || item.qaReportId || item.detail || item.commit || events?.length) ? <details className="agent-entry-details">
          <summary>{t('evidence')}<ChevronDown size={14} /></summary>
          <div className="agent-entry-actions">
            {item.sessionId && <button className="agent-feed-action" type="button" onClick={() => onRun(item.sessionId!)}>{t('run')}</button>}
            {item.qaReportId && <button className="agent-feed-action" type="button" onClick={() => onCheck(item.cardId, item.qaReportId!)}>{t('checks')}</button>}
            {canWork && discuss}
          </div>
          {item.detail && !item.questionId && (!recap || text) && <p>{item.detail}</p>}
          {item.commit && <p>{t('status')} <GitCommitHorizontal size={13} /> <code>{item.commit}</code></p>}
          {item.commit && receipt?.gitResult?.git.head === item.commit && receipt.gitResult.files.length > 0 &&
            <ul>{receipt.gitResult.files.slice(0, 8).map(path => <li key={path}><code>{path}</code></li>)}</ul>}
          {events && events.map((e, i) => <div key={i}><time dateTime={e.at}>{stamp(e.at, language)}</time> {t(e.kind)}
            {e.result === 'failed' && ' · ' + t('error')}</div>)}
        </details> : null}
      </div>
    </div>
  </article>;
}

export function AgentFeedPanel(props: Props) {
  const { language, feed, onProject, onDiscuss, target } = props;
  const t = feedCopy(language);
  const [appliedRequest, setAppliedRequest] = useState(props.request);
  const [filter, setFilter] = useState<'all' | 'attention' | 'active' | 'ready' | 'missed'>(props.request?.kind ?? 'all');
  const [count, setCount] = useState(24);
  const scroll = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    setAppliedRequest(props.request);
    if (!props.request) return;
    setFilter(props.request.kind); setCount(24);
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [props.request]);
  const open = feed.items.filter(needsAttention);
  const running = feed.items.filter(row => !row.superseded && row.state === 'running' && !needsAttention(row));
  const done = feed.items.filter(row => !row.superseded && !row.checkFailed && completed(row) && feed.fresh.has(row.id));
  const updates = groupUpdates(feed.items.filter(item => feed.fresh.has(item.id)));
  const missed = updates.flat();
  const categories = { all: feed.items, attention: open, active: running, ready: done, missed };
  const readyLabel = done.every(row => row.report)
    ? t(done.length === 1 ? 'single' : 'ready') : t(done.length === 1 ? 'endedOne' : 'endedMany');
  const requested = filter === props.request?.kind ? props.request : undefined;
  const selected = requested || categories[filter].length ? filter : 'all';
  const lead = props.local && selected === 'all' && done.length === 1 && done[0]?.source === 'local' ? done[0] : undefined;
  const excerpt = lead?.report ? reportTeaser(lead.report) : undefined;
  const visible = categories[selected];
  const page = visible.slice(0, count);
  useLayoutEffect(() => {
    // A changed question must take effect before we acknowledge its results.
    if (appliedRequest === props.request) feed.markRead?.(page);
  });
  const briefCards = requested ? groupUpdates(visible).length : 0;
  const briefText = requested?.kind === 'active' ? t(briefCards === 1 ? 'progressOne' : 'progressMany')
    : requested?.kind === 'attention' ? t(briefCards === 1 ? 'actionOne' : 'actionMany')
    : t(briefCards === 1 ? 'newsOne' : 'newsMany');
  const highlights = [...open, ...done, ...running];
  const context = [...new Set(selected === 'all' ? [...highlights, ...visible] : visible)]
    .filter(item => item.source === 'local' && !item.superseded).slice(0, 6);
  const planned = visible.find(item => item.nextStep && item.canOpenCard && !item.superseded);
  return <section className="agent-feed" aria-label={t('agents')}>
    <header className="agent-feed-header">
      <div><h2>{t('brief')}</h2>{feed.since && <small>{t('since')} · {stamp(feed.since, language, true)}</small>}</div>
      {feed.pulse && <ManagerPulseLevel pulse={feed.pulse} language={language} />}
      <button className="agent-open-project" type="button" onClick={onProject}><PanelsTopLeft size={15} aria-hidden />{t('project')}</button>
    </header>
    <div className="agent-feed-scroll" ref={scroll} tabIndex={0}>
      {requested && <div className="manager-brief-question"><div className="work-out"><p>{requested.question}</p></div></div>}
      {feed.pulse?.temporary && <p className="agent-feed-note" role="status">{t('temporary')}</p>}
      {feed.unavailable && <p className="agent-feed-note" role="status">{t('unavailable')}</p>}
      {feed.partial && <p className="agent-feed-note" role="status">{t('partial')}</p>}
      {!feed.items.length ? <div className="agent-feed-empty">
        <BranchloomMark /><h3>{feed.loading ? t('waiting') : t('empty')}</h3>
        {!feed.loading && <><p>{t(props.onWork ? 'compose' : 'first')}</p><button className="secondary-button" type="button" onClick={props.onBoard}>{t('board')}</button></>}
      </div> : <>
        <section className="agent-summary">
          <div className="agent-summary-title"><BranchloomMark /><strong>Branchloom Manager</strong><small>{t('source')}</small></div>
          {briefCards > 0 && <p role="status">{briefText.replace('{count}', String(briefCards))}</p>}
          {(!requested ? !missed.length : !visible.length) && !feed.loading && !feed.unavailable && !feed.partial &&
            <p role="status">{t(requested?.kind === 'active' ? 'inactive' : requested?.kind === 'attention' ? 'noActions' : 'caught')}</p>}
          {!requested && selected !== 'missed' && <div className="agent-summary-lines">
            {(['attention', 'ready', 'active'] as const).map(key => {
              const rows = categories[key];
              if (!rows.length) return null;
              return <button type="button" key={key} aria-pressed={selected === key} data-kind={key}
                onClick={() => { setFilter(selected === key ? 'all' : key); setCount(24); }}>
                <strong>{rows.length} · {key === 'ready' ? readyLabel : t(key)}</strong>
                {key === 'ready' && lead && excerpt ? <span className="manager-quote">
                  <bdi>{lead.agentName}</bdi>{language !== 'zh-CN' && ' '}{t('says').replace('{excerpt}', () => excerpt)}
                </span> : <span>{rows.length === 1 ? managerStatus(rows[0]!, language) :
                  [...new Set(rows.map(r => r.cardTitle))].slice(0, 3).join(' · ')}</span>}
                <ArrowRight size={14} aria-hidden />
              </button>;
            })}
          </div>}
          {planned && <button className="agent-next-step" type="button" onClick={() => props.onCard(planned.cardId)}>
            <strong>{t('next')}</strong> #{planned.cardId.slice(0, 6)} · {planned.nextStep}</button>}
          <div className="agent-summary-actions">
            {!requested && missed.length > 0 && selected !== 'missed' && <button className="agent-feed-action manager-recap" type="button"
              onClick={() => { setFilter('missed'); setCount(24); }}>
              {t('missed')} · {missed.length} <ArrowRight size={14} aria-hidden /></button>}
            {props.local && context.length > 0 && <button className="agent-feed-action" type="button" onClick={() => onDiscuss(context, true)}>
              <MessageSquareReply size={14} aria-hidden />{t('ask')}</button>}
            {target && !feed.unavailable && feed.items.some(r => r.source === 'team') &&
              <FeedManagerBrief target={target} items={feed.items.filter(r => r.source === 'team')} language={language} onCard={props.onCard} />}
          </div>
        </section>
        <div className="agent-feed-index" aria-live="polite"><h3>{selected === 'ready' ? readyLabel : t(selected === 'missed' ? 'news' : selected)} · {visible.length}</h3>
          {selected === 'all' ? <span>{t('recent')}</span> : <button className="agent-feed-action" type="button" onClick={() => setFilter('all')}>{t('all')}</button>}
        </div>
        {selected === 'missed' ? <div className="manager-recap-lines">
          {groupUpdates(page).map(group => <section key={group[0]!.id} aria-label={group[0]!.cardTitle}>
            {group.map((item, index) => <FeedEntry key={item.id} item={item} props={props} recap grouped={index > 0} />)}
          </section>)}
        </div> : page.map(item =>
          <FeedEntry key={item.id} item={item} props={props} excerpt={item === lead ? excerpt : undefined} />)}
        {visible.length > count && <button className="agent-feed-action agent-feed-more" type="button" onClick={() => { feed.loadMore?.(); setCount(count + 24); }}>{t('more')}</button>}
      </>}
    </div>
  </section>;
}

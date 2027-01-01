import { useId, useState } from 'react';
import { ChevronRight, CircleAlert, CircleCheck, CircleHelp, CircleStop, FileText, MessageCircle, MessagesSquare, Table2 } from 'lucide-react';
import type { AgentFeedItem, ResultIntent } from '../agent-feed-types';
import { languageLocale, type LanguagePreference } from '../language';
import { canReact, needsAttention } from '../manager-pulse';
import { projectActivityText } from '../team-project-language';
import { feedCopy } from './agent-feed-copy';
import { agentLabels } from './agent-language';
import { ModelAnswerText } from './ModelAnswerText';
import { activityCopy, activitySummary, resultActivity, type ActivityRow, type ActivitySource } from './result-activity';
import './result-activity.css';

interface Props extends ActivitySource {
  onOpenCard: (id: string, requestId?: string) => void;
  onQuestion?: (id: string) => void;
  onWork?: (item: AgentFeedItem, intent: ResultIntent) => void;
  onCheck?: (cardId: string, reportId: string) => void;
}

export function Stamp({ at, language }: { at: string; language: LanguagePreference }) {
  const date = new Date(at);
  const today = date.toDateString() === new Date().toDateString();
  const locale = languageLocale(language);
  return <time dateTime={at} title={date.toLocaleString(locale)}>
    {!today && <span>{date.toLocaleDateString(locale, { day: 'numeric', month: 'short' })} </span>}
    {date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
  </time>;
}

function Face({ row }: { row: ActivityRow }) {
  return <span className="result-agent-face" data-kind={row.kind} aria-hidden="true">
    {Array.from(row.item.agentName.trim())[0]?.toUpperCase()}
  </span>;
}

function Signal({ row }: { row: ActivityRow }) {
  if (row.live) return <span className="result-agent-working" role="img" aria-label={row.item.label} title={row.item.label} />;
  const Icon = row.question ? CircleHelp : needsAttention(row.item) ? CircleAlert :
    row.item.state === 'stopped' ? CircleStop : row.ended ? CircleCheck : null;
  return Icon && <Icon aria-hidden="true" size={16} />;
}

function ActivityTable({ rows, props, finished = false }: { rows: ActivityRow[]; props: Props; finished?: boolean }) {
  const { language, onOpenCard } = props;
  const t = activityCopy(language);
  const text = projectActivityText[language];
  return <table className="result-agent-table" aria-label={finished ? t('finished') : feedCopy(language)('agents')}>
    <thead><tr>
      <th scope="col">{agentLabels(language)('agent')}</th>
      <th scope="col">{t('card')}</th>
      <th scope="col">{t(finished ? 'result' : 'latest')}</th>
      <th scope="col">{text.asOf}</th>
      <th scope="col" aria-label={text.openCard} />
    </tr></thead>
    <tbody>{rows.map(row => {
      const { item } = row;
      const link = item.canOpenCard !== false;
      const short = activitySummary(row);
      const label = [item.agentName, row.provider, text.openCard, row.number, item.cardTitle].join(' · ');
      const identity = <><Face row={row} /><span><bdi>{item.agentName}</bdi><small>{row.provider}</small></span></>;
      return <tr key={item.id}>
        <td>{link ? <button className="result-agent-name" type="button" aria-label={label} title={label + ' · ' + short}
          onClick={() => onOpenCard(item.cardId)}>{identity}</button> : <span className="result-agent-name">{identity}</span>}</td>
        <td><span className="result-agent-task"><span>{row.number}</span><bdi>{item.cardTitle}</bdi></span></td>
        <td><span className="result-agent-message" data-attention={needsAttention(item)} title={short}>
          <Signal row={row} /><bdi>{short}</bdi>
        </span></td>
        <td><Stamp at={row.at} language={language} /></td>
        <td>{link && <ChevronRight size={15} aria-hidden="true" />}</td>
      </tr>;
    })}</tbody>
  </table>;
}

function Update({ row, props }: { row: ActivityRow; props: Props }) {
  const { item, report, question } = row;
  const { language, onWork, onQuestion, onCheck, onOpenCard } = props;
  const [expanded, setExpanded] = useState(false);
  const f = feedCopy(language);
  const t = activityCopy(language);
  const long = report && (report.length > 420 || report.split('\n').length > 6);
  const body = long && !expanded ? report.split('\n').slice(0, 6).join('\n').slice(0, 420).trimEnd() + '…' : report;
  const open = item.canOpenCard !== false;
  const ask = onWork && canReact(item, !props.snapshot?.team, !!props.feed?.unavailable);
  return <article className="result-agent-entry">
    <Face row={row} />
    <div>
      <div className="result-agent-byline">
        <strong><bdi>{item.agentName}</bdi></strong>
        {(question || row.live) && <Signal row={row} />}
        <span>{row.provider}</span>
        {open ? <button type="button" onClick={() => onOpenCard(item.cardId)} title={item.cardTitle}
          aria-label={[projectActivityText[language].openCard, row.number, item.cardTitle].join(' · ')}>{row.number}</button>
          : <span>{row.number}</span>}
        {item.superseded && <span>{f('earlier')}</span>}
        <Stamp at={row.at} language={language} />
      </div>
      {body ? <p aria-label={f('report')}><ModelAnswerText text={body} /></p> :
        <p><bdi>{question && item.detail || row.status}</bdi></p>}
      {item.source === 'local' && item.checks && <small data-attention={item.checkFailed}>{item.checks}</small>}
      <div className="result-agent-actions">
        {long && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {f(expanded ? 'less' : 'more')}</button>}
        {question && open && onQuestion && <button type="button" onClick={() => onQuestion(item.questionId!)}>
          <MessageCircle size={14} aria-hidden />{f('openQuestion')}</button>}
        {ask && <button type="button" aria-description={item.cardTitle} onClick={() => onWork(item, 'why')}>
          <MessageCircle size={14} aria-hidden />{t('ask')}</button>}
        {open && <button type="button" className="result-agent-details" aria-description={item.cardTitle}
          onClick={() => onOpenCard(item.cardId)}><FileText size={14} aria-hidden />{t('details')}</button>}
        {open && item.source === 'local' && onCheck && item.qaReportId &&
          <button type="button" onClick={() => onCheck(item.cardId, item.qaReportId!)}>{f('checks')}</button>}
      </div>
    </div>
  </article>;
}

export function ResultActivity(props: Props) {
  const { language, feed } = props;
  const [log, setLog] = useState(false);
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(24);
  const title = useId();
  const t = activityCopy(language);
  const f = feedCopy(language);
  const { active, finished, history } = resultActivity(props);
  const latest = finished[0];
  const more = <button className="result-agent-more" type="button" onClick={() => {
    setCount(n => n + 24);
    feed?.loadMore?.();
  }}>{f('more')}</button>;
  const notice = feed?.unavailable ? f('unavailable') : feed?.loading ? f('waiting') : feed?.partial && !props.remote ? f('partial') : null;
  return <section className="result-activity" aria-labelledby={title}>
    <div className="result-activity-top">
      <h3 id={title}>{log ? t('timeline') : f('agents')}</h3>
      <div role="group" aria-label={f('agents')}>
        <button type="button" aria-pressed={!log} onClick={() => setLog(false)}><Table2 size={14} aria-hidden />{t('table')}</button>
        <button type="button" aria-pressed={log} onClick={() => setLog(true)}><MessagesSquare size={14} aria-hidden />{t('history')}</button>
      </div>
    </div>
    {notice && <p role="status">{notice}</p>}
    {!history.length ? !notice && <p>{f('empty')}</p> : log ?
      <div className="result-agent-log" role="region" aria-label={t('timeline') + ' · ' + f('recent')} tabIndex={0}>
        {history.slice(0, count).map(row => <Update key={row.item.id} row={row} props={props} />)}
        {history.length > count && more}
      </div> : <>
        {active.length > 0 && <ActivityTable rows={active} props={props} />}
        {latest && <>
          <button type="button" className="result-agent-finished" aria-expanded={open} onClick={() => setOpen(!open)}>
            <ChevronRight size={16} aria-hidden />{t('finished')} <span>{finished.length}</span>
            <small>{t('last')} <Stamp at={latest.at} language={language} /></small>
          </button>
          {open && <ActivityTable rows={finished.slice(0, count)} props={props} finished />}
          {open && finished.length > count && more}
        </>}
      </>}
  </section>;
}

import { useState } from 'react';
import { ArrowUpRight, FileText } from 'lucide-react';
import type { TeamHistory } from '../team-changelog';
import { canReact } from '../manager-pulse';
import type { ResultActivity } from './ResultActivity';
import { resultActivity, type ActivityRow } from './result-activity';
import { resultPreviewCopy } from './result-preview-copy';
import { projectResultCopy } from './project-result-copy';
import { feedCopy, reportTeaser } from './agent-feed-copy';

type Props = React.ComponentProps<typeof ResultActivity> & { teamHistory?: TeamHistory };

export function ResultFiles({ files, label, total, limit = 4 }: {
  files?: string[]; label: string; total?: number; limit?: number;
}) {
  if (!files?.length) return null;
  const more = (total ?? files.length) - Math.min(limit, files.length);
  return <div className="result-files">
    <span>{label}</span>
    {files.slice(0, limit).map((file, i) => <code key={i}><bdi>{file}</bdi></code>)}
    {more > 0 && <span>+{more}</span>}
  </div>;
}

function ResultRecord({ row, latest, props }: { row: ActivityRow; latest?: ActivityRow; props: Props }) {
  const { language, teamHistory, onCheck } = props;
  const { item, report, files, draft, status, base } = row;
  const local = item.source === 'local';
  const matches = local ? [] : teamHistory?.entries.filter(entry => entry.links.some(link =>
    link.cardId === item.cardId && link.runId === item.runId)) ?? [];
  const adopted = matches.find(entry => entry.revision);
  const check = matches.find(entry => !entry.revision);
  const t = resultPreviewCopy(language);
  const f = feedCopy(language);
  const copy = projectResultCopy(language);
  const teaser = report && reportTeaser(report);
  const next = latest?.base;
  const compare = base && next && base.head === next.head && base.checkout === next.checkout;
  const before = compare ? base.files.filter(path => !next.files.includes(path)) : [];
  const after = compare ? next.files.filter(path => !base.files.includes(path)) : [];
  return <>
    <span>{latest && <><bdi>{item.agentName}</bdi> · </>}{draft && t('draft') + ' · '}{status}</span>
    {teaser && <p><span>{f('report')} · </span><bdi>{teaser}</bdi></p>}
    {local && item.commit && <div className="project-result-source">{copy.afterRun}
      <code>{item.commit.slice(0, 12)}</code><bdi>{item.detail}</bdi>
    </div>}
    {compare ? <>
      <div className="project-result-source">{t('differencesFrom')}<code>{base.head.slice(0, 12)}</code></div>
      <ResultFiles files={after} label={t('onlyLatest')} limit={8} />
      <ResultFiles files={before} label={t('onlyEarlier')} limit={8} />
      {!before.length && !after.length && <div className="project-result-source">{t('sameList')}</div>}
    </> : <ResultFiles files={files} total={row.fileCount} label={t('filesAtExit')} />}
    {adopted && <div className="project-result-source">{copy.adopted}<code>{adopted.commit.slice(0, 12)}</code></div>}
    <div className="project-result-source" data-failed={local ? item.checkFailed : check?.tone === 'failed'}>
      {local && item.qaReportId && item.checks ? item.checks : check ?
        <>{check.title}<code>{check.commit.slice(0, 12)}</code></> : t('unchecked')}
      {latest && local && item.qaReportId && onCheck && <button className="text-button" type="button"
        onClick={() => onCheck(item.cardId, item.qaReportId!)} aria-description={item.cardTitle}>
        <FileText size={14} aria-hidden />{t('earlierCheck')}</button>}
    </div>
  </>;
}

/** Reuse the feed's checked session and member projections. A run, a linked QA
 * report and a Git adoption each need their own evidence. */
export function ResultOverview(props: Props) {
  const { language, snapshot, teamHistory, onWork, onCheck, onOpenCard } = props;
  const t = resultPreviewCopy(language);
  const f = feedCopy(language);
  const copy = projectResultCopy(language);
  const [count, setCount] = useState(4);
  if (props.remote && (!teamHistory || teamHistory.scope.projectId !== props.projectId ||
    teamHistory.scope.workspaceId !== props.remote.workspaceId ||
    teamHistory.scope.expectedMemberId !== props.remote.expectedMemberId)) return null;
  const visible = new Set(teamHistory?.resultCards.map(card => card.id));
  const seen = new Set<string>();
  const { history } = resultActivity(props);
  const rows = history.filter(({ item }) => {
    if (item.superseded || item.canOpenCard === false || item.state === 'running' ||
      (props.remote && !visible.has(item.cardId)) || seen.has(item.cardId)) return false;
    seen.add(item.cardId);
    return true;
  });
  if (!rows.length) return null;
  return <section className="result-overview" aria-label={t('recent')}>
    <h3>{t('recent')}</h3>
    <ul>{rows.slice(0, count).map(row => {
      const { item } = row;
      const local = item.source === 'local';
      const ask = onWork && canReact(item, !snapshot?.team, !!props.feed?.unavailable);
      const earlier = item.state !== 'update' && history.find(({ item: prior }) =>
        prior.superseded && prior.canOpenCard !== false && prior.source === item.source && prior.cardId === item.cardId &&
        prior.state !== 'running' && prior.state !== 'update' && Date.parse(prior.at) < Date.parse(item.at) &&
        (local ? prior.sessionId !== item.sessionId : prior.runId !== item.runId));
      return <li key={item.id}>
        <div>
          <button type="button" className="project-result-link" onClick={() => onOpenCard(item.cardId)}>
            <bdi>{item.cardTitle}</bdi><ArrowUpRight size={14} aria-hidden />
          </button>
          <div className="project-result-source"><bdi>{item.agentName}</bdi>
            <time dateTime={item.at}>{copy.longDate.format(Date.parse(item.at))}</time>
          </div>
        </div>
        <div>
          <ResultRecord row={row} props={props} />
          {earlier && <details className="result-run-comparison" key={earlier.item.id}>
            <summary aria-description={item.cardTitle}>{t('compareRun')} · <time dateTime={earlier.at}>
              {copy.longDate.format(Date.parse(earlier.at))}</time></summary>
            <ResultRecord row={earlier} latest={row} props={props} />
          </details>}
        </div>
        <div className="result-overview-actions">
          {local && item.qaReportId && onCheck && <button className="text-button" type="button"
            onClick={() => onCheck(item.cardId, item.qaReportId!)} aria-description={item.cardTitle}>
            <FileText size={14} aria-hidden />{f('checks')}</button>}
          {ask && <button type="button" className="text-button" aria-description={item.cardTitle}
            onClick={() => onWork(item, 'revise')}>{f('revise')}</button>}
        </div>
      </li>;
    })}</ul>
    {rows.length > count && <button type="button" className="text-button" onClick={() => {
      setCount(previous => previous + 8);
      props.feed?.loadMore?.();
    }}>{copy.more}</button>}
  </section>;
}

import { useState } from 'react';
import { ArrowUpRight, FileText } from 'lucide-react';
import type { TeamHistory } from '../team-changelog';
import { canReact } from '../manager-pulse';
import type { ResultActivity } from './ResultActivity';
import { resultActivity } from './result-activity';
import { resultPreviewCopy } from './result-preview-copy';
import { projectResultCopy } from './project-result-copy';
import { feedCopy, reportTeaser } from './agent-feed-copy';

type Props = React.ComponentProps<typeof ResultActivity> & { teamHistory?: TeamHistory };

export function ResultFiles({ files, label }: { files?: string[]; label: string }) {
  if (!files?.length) return null;
  return <div className="result-files">
    <span>{label}</span>
    {files.slice(0, 4).map((file, i) => <code key={i}><bdi>{file}</bdi></code>)}
    {files.length > 4 && <span>+{files.length - 4}</span>}
  </div>;
}

/** Reuse the feed's checked session and member projections. A run, a linked QA
 * report and a Git adoption each need their own evidence. */
export function ResultOverview(props: Props) {
  const { language, snapshot, teamHistory, onWork, onCheck, onOpenCard } = props;
  const t = resultPreviewCopy(language);
  const f = feedCopy(language);
  const copy = projectResultCopy(language);
  const [count, setCount] = useState(4);
  const visible = new Set(teamHistory?.resultCards.map(card => card.id));
  const seen = new Set<string>();
  const rows = resultActivity(props).history.filter(({ item }) => {
    if (item.superseded || item.canOpenCard === false || item.state === 'running' ||
      (props.remote && !visible.has(item.cardId)) || seen.has(item.cardId)) return false;
    seen.add(item.cardId);
    return true;
  });
  if (!rows.length) return null;
  return <section className="result-overview" aria-label={t('recent')}>
    <h3>{t('recent')}</h3>
    <ul>{rows.slice(0, count).map(({ item, report, files, draft, status }) => {
      const local = item.source === 'local';
      const matches = local ? [] : teamHistory?.entries.filter(entry => entry.links.some(link =>
        link.cardId === item.cardId && link.runId === item.runId)) ?? [];
      const adopted = matches.find(entry => entry.revision);
      const check = matches.find(entry => !entry.revision);
      const ask = onWork && canReact(item, !snapshot?.team, !!props.feed?.unavailable);
      const teaser = report && reportTeaser(report);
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
          <span>{draft && t('draft') + ' · '}{status}</span>
          {teaser && <p><span>{f('report')} · </span><bdi>{teaser}</bdi></p>}
          {local && item.commit && <div className="project-result-source">{copy.afterRun}
            <code>{item.commit.slice(0, 12)}</code><bdi>{item.detail}</bdi>
          </div>}
          <ResultFiles files={files} label={t('filesAtExit')} />
          {adopted && <div className="project-result-source">{copy.adopted}<code>{adopted.commit.slice(0, 12)}</code></div>}
          <div className="project-result-source" data-failed={local ? item.checkFailed : check?.tone === 'failed'}>
            {local && item.qaReportId && item.checks ? item.checks : check ?
              <>{check.title}<code>{check.commit.slice(0, 12)}</code></> : t('unchecked')}
          </div>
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

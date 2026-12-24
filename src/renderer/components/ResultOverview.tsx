import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { FileText } from 'lucide-react';
import type { IntegrationItem } from '../../shared/integration-queue';
import type { TeamHistory } from '../team-changelog';
import { canReact } from '../manager-pulse';
import { groupOf, resultGroups, resultStage, type ResultFacts, type ResultGroup, type ResultStage } from '../result-review';
import { useRunResults } from '../use-run-results';
import { Stamp, type ResultActivity } from './ResultActivity';
import { resultActivity, type ActivityRow } from './result-activity';
import { resultPreviewCopy } from './result-preview-copy';
import { projectResultCopy } from './project-result-copy';
import { feedCopy, reportTeaser } from './agent-feed-copy';
import { LineCounts, ResultDetail } from './ResultDetail';
import { groupText, resultReviewText, stageText } from './result-review-language';
import { TeamRunReport } from './TeamRunReport';
import { ResultStageIcon } from './ResultStageIcon';
import './result-overview.css';

export interface ResultReviewProps {
  /** Changes with every refresh of the page. */
  version?: number;
  queue?: IntegrationItem[] | null;
  /** Cards with a running local preview. */
  previews?: ReadonlySet<string>;
  onPreview?: (cardId: string) => void;
  onWorktree?: (cardId: string, draft?: string) => void;
  onAdopted?: () => void;
}
type Props = React.ComponentProps<typeof ResultActivity> & ResultReviewProps & { teamHistory?: TeamHistory };
type Shown = { row: ActivityRow; facts: ResultFacts; stage: ResultStage };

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

/** The check and the adoption that belong to exactly this run. */
function ResultCheck({ row: { item }, props: { language, teamHistory, onCheck }, earlier }: { row: ActivityRow; props: Props; earlier?: boolean }) {
  const local = item.source === 'local';
  const matches = local ? [] : teamHistory?.entries.filter(entry => entry.links.some(link =>
    link.cardId === item.cardId && link.runId === item.runId)) ?? [];
  const adopted = matches.find(entry => entry.revision);
  const check = matches.find(entry => !entry.revision);
  const t = resultPreviewCopy(language);
  return <>
    {adopted && <div className="project-result-source">{projectResultCopy(language).adopted}<code>{adopted.commit.slice(0, 12)}</code></div>}
    <div className="project-result-source" data-failed={local ? item.checkFailed : check?.tone === 'failed'}>
      {local && item.qaReportId && item.checks ? item.checks : check ?
        <>{check.title}<code>{check.commit.slice(0, 12)}</code></> : t('unchecked')}
      {earlier && local && item.qaReportId && onCheck && <button className="text-button" type="button"
        onClick={() => onCheck(item.cardId, item.qaReportId!)} aria-description={item.cardTitle}>
        <FileText size={14} aria-hidden />{t('earlierCheck')}</button>}
    </div>
  </>;
}

function EarlierRun({ row, latest, props }: { row: ActivityRow; latest: ActivityRow; props: Props }) {
  const { language } = props;
  const { item, report, files, draft, status, base } = row;
  const t = resultPreviewCopy(language), copy = projectResultCopy(language);
  const teaser = report && reportTeaser(report);
  const next = latest.base;
  const compare = base && next && base.head === next.head && base.checkout === next.checkout;
  const before = compare ? base.files.filter(path => !next.files.includes(path)) : [];
  const after = compare ? next.files.filter(path => !base.files.includes(path)) : [];
  return <>
    <span><bdi>{item.agentName}</bdi> · {draft && t('draft') + ' · '}{status}</span>
    {teaser && <p><span>{feedCopy(language)('report')} · </span><bdi>{teaser}</bdi></p>}
    {item.source === 'local' && item.commit && <div className="project-result-source">{copy.afterRun}
      <code>{item.commit.slice(0, 12)}</code><bdi>{item.detail}</bdi>
    </div>}
    {compare ? <>
      <div className="project-result-source">{t('differencesFrom')}<code>{base.head.slice(0, 12)}</code></div>
      <ResultFiles files={after} label={t('onlyLatest')} limit={8} />
      <ResultFiles files={before} label={t('onlyEarlier')} limit={8} />
      {!before.length && !after.length && <div className="project-result-source">{t('sameList')}</div>}
    </> : <ResultFiles files={files} total={row.fileCount} label={t('filesAtExit')} />}
    <ResultCheck row={row} props={props} earlier />
  </>;
}
/** Reuse the feed's checked session and member projections. A run, a linked QA
 * report and a Git adoption each need their own evidence. */
export function ResultOverview(props: Props) {
  const { language, snapshot, remote, projectId, teamHistory, queue, previews, onWork, onCheck, onOpenCard } = props;
  const t = resultPreviewCopy(language), copy = projectResultCopy(language), r = resultReviewText(language);
  const [count, setCount] = useState(12);
  const [group, setGroup] = useState<ResultGroup | 'all'>('all');
  const [picked, setPicked] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);
  const [adoptions, setAdoptions] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const move = useRef<'detail' | 'list' | null>(null);
  const foreign = !!remote && (!teamHistory || teamHistory.scope.projectId !== projectId ||
    teamHistory.scope.workspaceId !== remote.workspaceId || teamHistory.scope.expectedMemberId !== remote.expectedMemberId);
  const visible = new Set(teamHistory?.resultCards.map(card => card.id));
  const seen = new Set<string>();
  const { history } = resultActivity(props);
  const rows = foreign ? [] : history.filter(({ item }) => {
    if (item.superseded || item.canOpenCard === false || item.state === 'running' ||
      (remote && !visible.has(item.cardId)) || seen.has(item.cardId)) return false;
    seen.add(item.cardId);
    return true;
  });
  const results = useRunResults(projectId, rows.flatMap(({ item }) => item.source === 'local' && item.sessionId ? [item.sessionId] : []),
    (props.version ?? 0) + adoptions);
  const sessions = new Map(snapshot?.sessions?.map(session => [session.id, session]));
  const cards = new Map(snapshot?.cards.map(card => [card.id, card]));
  const all = rows.map((row): Shown => {
    const { item } = row;
    const shared = item.source === 'team' ? teamHistory?.entries.filter(entry => entry.links.some(link =>
      link.cardId === item.cardId && link.runId === item.runId)) : undefined;
    const facts: ResultFacts = { row, session: item.sessionId ? sessions.get(item.sessionId) : undefined, card: cards.get(item.cardId),
      result: item.sessionId ? results.get(item.sessionId) : undefined,
      integration: item.source === 'local' ? queue?.find(entry => entry.cardId === item.cardId) : undefined,
      teamAdopted: shared?.some(entry => entry.revision), teamCheckFailed: shared?.find(entry => !entry.revision)?.tone === 'failed' };
    return { row, facts, stage: resultStage(facts) };
  });
  const amounts = new Map(resultGroups.map(name => [name, all.filter(({ stage }) => groupOf(stage) === name).length]));
  const filters = resultGroups.filter(name => amounts.get(name));
  // A filter that no longer has any result would leave an empty page behind.
  const active = group !== 'all' && amounts.get(group) ? group : 'all';
  const shown = all.filter(({ stage }) => active === 'all' || groupOf(stage) === active);
  // A picked result stays on screen when it was just adopted and leaves the filter.
  const current = all.find(({ row }) => row.item.cardId === picked) ?? shown[0];

  // Only a narrow page replaces the list. The keyboard then follows to the part that is visible.
  useLayoutEffect(() => {
    const target = move.current;
    move.current = null;
    if (target === 'detail' && list.current && getComputedStyle(list.current.parentElement!).display === 'none') heading.current?.focus();
    if (target === 'list') list.current?.querySelector<HTMLElement>('[aria-current=true]')?.focus();
  });
  useEffect(() => { setPicked(null); setOpened(false); setGroup('all'); setCount(12); }, [projectId, remote?.workspaceId]);

  if (foreign) return null;
  if (!current) return <p className="result-overview result-quiet">{r('nothing')}</p>;
  const { row, facts, stage } = current;
  const { item } = row;
  const local = item.source === 'local';
  const teamCard = teamHistory?.resultCards.find(card => card.id === item.cardId);
  const ask = onWork && canReact(item, !snapshot?.team, !!props.feed?.unavailable);
  const earlier = item.state !== 'update' && history.find(({ item: prior }) =>
    prior.superseded && prior.canOpenCard !== false && prior.source === item.source && prior.cardId === item.cardId &&
    prior.state !== 'running' && prior.state !== 'update' && Date.parse(prior.at) < Date.parse(item.at) &&
    (local ? prior.sessionId !== item.sessionId : prior.runId !== item.runId));

  function step(event: KeyboardEvent) {
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    const buttons = [...list.current!.querySelectorAll('button')];
    const next = by && buttons[buttons.indexOf(event.target as HTMLButtonElement) + by];
    if (next) { event.preventDefault(); next.focus(); }
  }

  return <section className="result-overview" data-opened={opened || undefined} aria-label={r('list')}>
    <div className="result-list">
      {filters.length > 0 && (filters.length > 1 || amounts.get(filters[0]!) !== all.length) && <div className="result-filters" role="group" aria-label={r('list')}>
        {(['all', ...filters] as const).map(name => <button key={name} type="button" aria-pressed={active === name} onClick={() => { setGroup(name); setPicked(null); }}>
          {groupText(name, language)}<span>{name === 'all' ? all.length : amounts.get(name)}</span></button>)}
      </div>}
      <ul ref={list} onKeyDown={step}>{shown.slice(0, count).map(({ row: { item }, facts: { result }, stage }) => {
        const lines = result?.run.changes;
        return <li key={item.cardId}><button type="button" className="result-item" aria-current={item.cardId === current.row.item.cardId}
          onClick={() => { move.current = 'detail'; setPicked(item.cardId); setOpened(true); }}>
          <ResultStageIcon stage={stage} />
          <span className="result-item-title"><bdi>{item.cardTitle}</bdi></span>
          {lines && lines.added !== null && lines.removed !== null && lines.files > 0 && <LineCounts added={lines.added} removed={lines.removed} language={language} />}
          <span className="result-item-meta"><span>{stageText(stage, language)}</span><bdi>{item.agentName}</bdi>
            <Stamp at={item.at} language={language} /></span>
        </button></li>;
      })}</ul>
      {shown.length > count && <button type="button" className="text-button result-more" onClick={() => {
        setCount(previous => previous + 24);
        props.feed?.loadMore?.();
      }}>{copy.more}</button>}
    </div>
    <ResultDetail key={[item.cardId, item.sessionId, item.runId].join()} facts={facts} stage={stage} projectId={projectId} language={language} headingRef={heading}
      teamReport={remote && item.source === 'team' && item.runId && teamCard ? <TeamRunReport scope={teamHistory!.scope} cardId={item.cardId} cardRevision={teamCard.revision}
        runId={item.runId} language={language} /> : undefined} actions={{
      onBack: () => { move.current = 'list'; setPicked(item.cardId); setOpened(false); },
      onOpenCard: () => onOpenCard(item.cardId),
      onCheck: local && item.qaReportId && onCheck ? () => onCheck(item.cardId, item.qaReportId!) : undefined,
      onRevise: ask ? () => onWork(item, 'revise') : undefined,
      onPreview: props.onPreview && previews?.has(item.cardId) ? () => props.onPreview!(item.cardId) : undefined,
      onWorktree: props.onWorktree ? draft => props.onWorktree!(item.cardId, draft) : undefined,
      onAdopted: () => { setPicked(item.cardId); setAdoptions(value => value + 1); props.onAdopted?.(); },
      canAdopt: local && !remote && typeof window.studio.approveIntegration === 'function',
    }}>
      <section>
        <h4>{t('checks')}</h4>
        <ResultCheck row={row} props={props} />
        {earlier && <details className="result-run-comparison" key={earlier.item.id}>
          <summary aria-description={item.cardTitle}>{t('compareRun')} · <time dateTime={earlier.at}>
            {copy.longDate.format(Date.parse(earlier.at))}</time></summary>
          <EarlierRun row={earlier} latest={row} props={props} />
        </details>}
      </section>
    </ResultDetail>
  </section>;
}

import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowLeft, FileText } from 'lucide-react';
import { canReact } from '../manager-pulse';
import { canAdopt, groupOf, resultGroups, type ResultGroup } from '../result-review';
import { presentationText } from './presentation-text';
import { useResultCards, type ResultCardSource } from '../use-result-cards';
import { Stamp, type ResultActivity } from './ResultActivity';
import type { ActivityRow } from './result-activity';
import { resultPreviewCopy } from './result-preview-copy';
import { projectResultCopy } from './project-result-copy';
import { NextPlannedCard } from './NextPlannedCard';
import { feedCopy, reportTeaser } from './agent-feed-copy';
import { cardTestText } from './card-test-language';
import { ResultDay, testDescription } from './ResultDay';
import { LineCounts, ResultDetail } from './ResultDetail';
import { resultDayText } from './result-day-language';
import { groupText, resultReviewText, stageText } from './result-review-language';
import { ResultStageIcon } from './ResultStageIcon';
import type { CardTestResult } from './use-card-test';
import './result-overview.css';

export interface ResultReviewProps extends Pick<ResultCardSource, 'version' | 'queue'> {
  /** Cards with a running local preview. */
  previews?: ReadonlySet<string>;
  projectName?: string;
  onPreview?: (cardId: string) => void;
  onWorktree?: (cardId: string, draft?: string) => void;
  onAdopted?: () => void;
  start?: ResultStart;
}
/** Where the page opens when the report about a pause leads here. */
/** An adopted workflow opens its project. A notification opens the recorded day or card. */
export type ResultStart = { since: number; cardId?: string; tab?: never }
  | { tab: 'project'; since?: never; cardId?: never };
type Props = React.ComponentProps<typeof ResultActivity> & ResultReviewProps & Pick<ResultCardSource, 'teamHistory'> & {
  onBatch?: () => void;
};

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

/** The checks and adoption shown alongside this run. `test` is null when none was found, and undefined
 * when nobody looked, as for an earlier run, or while the answer is missing. Then nothing is said about it. */
function ResultCheck({ row: { item }, props: { language, teamHistory, onCheck }, test, earlier }: { row: ActivityRow; props: Props; test?: CardTestResult | null; earlier?: boolean }) {
  const local = item.source === 'local';
  const matches = local ? [] : teamHistory?.entries.filter(entry => entry.links.some(link =>
    link.cardId === item.cardId && link.runId === item.runId)) ?? [];
  const adopted = matches.find(entry => entry.revision);
  const check = matches.find(entry => !entry.revision);
  const t = resultPreviewCopy(language), report = local && item.qaReportId;
  return <>
    {adopted && <div className="project-result-source">{projectResultCopy(language).adopted}<code>{adopted.commit.slice(0, 12)}</code></div>}
    {test && <div className="project-result-source" data-failed={test.state === 'failed' && !test.historical}>{testDescription(test, language)}
      {!test.historical && test.current === null && <span>{resultDayText(language)('uncertainTest')}</span>}
      {!test.historical && test.current === false && <span>{cardTestText.text(language, 'Seit diesem Test hat sich die Karte geändert.')}</span>}</div>}
    {(report || !local || test === null) && <div className="project-result-source" data-failed={local ? item.checkFailed : check?.tone === 'failed'}>
      {report && item.checks ? item.checks : check ?
        <>{check.title}<code>{check.commit.slice(0, 12)}</code></> : t('unchecked')}
      {earlier && report && onCheck && <button className="text-button" type="button"
        onClick={() => onCheck(item.cardId, report)} aria-description={item.cardTitle}>
        <FileText size={14} aria-hidden />{t('earlierCheck')}</button>}
    </div>}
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
 * report and a Git adoption each need their own evidence. The page begins with
 * the day in plain words. One card in full and the list of all come after a click. */
export function ResultOverview(props: Props) {
  const { language, snapshot, remote, projectId, teamHistory, previews, start, onWork, onCheck, onOpenCard, feed } = props;
  const t = resultPreviewCopy(language), copy = projectResultCopy(language), r = resultReviewText(language), d = resultDayText(language);
  const [count, setCount] = useState(12);
  const [group, setGroup] = useState<ResultGroup | 'all'>('all');
  const [picked, setPicked] = useState<string | null>(start?.cardId ?? null);
  const [opened, setOpened] = useState(!!start?.cardId);
  const [place, setPlace] = useState<'day' | 'card' | 'list'>(start?.cardId ? 'card' : 'day');
  const resultKey = (entry: ActivityRow['item']) => JSON.stringify([projectId, entry.source, entry.cardId, entry.sessionId, entry.runId]);
  const [adopting, setAdopting] = useState<string>();
  /** The run whose card was opened with this question. A later run of the card never asks by itself. */
  const [explaining, setExplaining] = useState<string>();
  const page = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const move = useRef<'detail' | 'adopt' | 'list' | 'day' | null>(null);
  const read = useRef(0);
  const source = useResultCards(props, place === 'day' ? null : picked);
  const { foreign, history, all } = source;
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
    // Only the detail opened by this click may start. A later mount needs a new click.
    if (adopting) setAdopting(undefined);
    if (!target) return;
    const frame = page.current?.closest('.project-result-content');
    if (target === 'day') {
      // Back to where the person was reading.
      if (frame) frame.scrollTop = read.current;
      const card = [...page.current?.querySelectorAll<HTMLElement>('[data-card]') ?? []].find(entry => entry.dataset.card === picked);
      (card?.querySelector('button') ?? page.current?.querySelector<HTMLElement>('.result-day-list'))?.focus({ preventScroll: true });
      return;
    }
    if (frame) frame.scrollTop = 0;
    if (target === 'detail' && (!list.current || getComputedStyle(list.current.parentElement!).display === 'none')) heading.current?.focus();
    if (target === 'list') list.current?.querySelector<HTMLElement>('[aria-current=true]')?.focus();
  });

  if (foreign) return null;
  const mayAsk = (entry: ActivityRow['item']) => !!onWork && canReact(entry, !snapshot?.team, !!feed?.unavailable);
  const go = (next: typeof place, cardId: string | null, adopt = false, explain?: string) => {
    if (place === 'day') read.current = page.current?.closest('.project-result-content')?.scrollTop ?? 0;
    // The adoption takes the keyboard itself, once its question can be read.
    move.current = next !== 'card' ? next : adopt ? 'adopt' : 'detail';
    const requested = adopt && all.find(({ row }) => row.item.cardId === cardId);
    setAdopting(requested ? resultKey(requested.row.item) : undefined);
    setPicked(cardId); setExplaining(explain); setOpened(next === 'card'); setPlace(next);
  };
  const notice = feed?.unavailable ? feedCopy(language)('unavailable') : feed?.loading ? feedCopy(language)('waiting') : null;
  // Use visible run evidence for the shortcut. The chooser checks the actual worktrees on demand.
  const batch = props.onBatch && all.filter(({ facts, stage }) => canAdopt(facts, stage)).length >= 2
    ? <button type="button" className="text-button result-batch-link" onClick={props.onBatch}>{presentationText(language)('selectBatch')}</button>
    : null;
  const day = <div hidden={place !== 'day'}><ResultDay source={source} projectId={projectId} language={language} since={start?.since} team={!!remote || !!snapshot?.team}
    me={remote?.expectedMemberId ?? feed?.pulse?.team?.expectedMemberId} waitingFor={notice && <p className="result-quiet" role="status">{notice}</p>}
    onMore={feed?.loadMore} onList={() => go('list', null)} actions={{
      batch: place === 'day' && batch,
      onOpen: (id, adopt) => go('card', id, adopt), onExplain: id => go('card', id, false, all.find(({ row }) => row.item.cardId === id)?.explains?.runId), onOpenCard, onQuestion: props.onQuestion, mayRevise: mayAsk,
      onRevise: onWork && (entry => onWork(entry, 'revise')), mayAdopt: !remote && typeof window.studio.approveIntegration === 'function',
    }} /></div>;
  if (place === 'day') return <div className="result-pages" ref={page}>{day}</div>;
  if (!current) return <p className="result-overview result-quiet">{r('nothing')}</p>;
  const { row } = current;
  const { item } = row;
  const key = resultKey(item);
  const local = item.source === 'local';
  const ask = onWork && mayAsk(item);
  const related = snapshot && local && !remote && !item.checkFailed && !item.superseded &&
    (item.state === 'finished' || item.state === 'integrated')
    ? snapshot.goals?.filter(goal => !goal.reachedAt && goal.cards.some(link => link.cardId === item.cardId)) : undefined;
  const following = related?.length === 1 ? related[0]!.cards.map(link => link.cardId) : [];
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

  const received = current.facts.handedOver?.mine ? current.facts.handedOver : undefined;
  const single = place === 'card', team = remote?.expectedMemberId ? { workspaceId: remote.workspaceId, expectedMemberId: remote.expectedMemberId } : undefined;
  const block = remote && !team ? undefined : { place: { projectId, ...(team && { team }) }, project: props.projectName };
  return <div className="result-pages" data-panes ref={page}>{day}<section className="result-overview" data-opened={opened || undefined} data-single={single || undefined} aria-label={r('list')}>
    {!single && <div className="result-list">
      <button type="button" className="text-button result-to-day" onClick={() => go('day', null)}><ArrowLeft size={16} aria-hidden />{d('back')}</button>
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
    </div>}
    <ResultDetail key={key} card={current} remote={remote} adopting={adopting === key} explaining={!!explaining && explaining === current.explains?.runId} projectId={projectId} language={language} headingRef={heading} block={block} actions={{
      onBack: () => { if (single) { go('day', item.cardId); return; } move.current = 'list'; setPicked(item.cardId); setOpened(false); },
      onOpenCard: () => onOpenCard(item.cardId),
      batch,
      next: following.length && snapshot ? <NextPlannedCard snapshot={snapshot}
        ids={following.slice(following.indexOf(item.cardId) + 1)} onOpenCard={onOpenCard} /> : null,
      onCheck: local && item.qaReportId && onCheck ? () => onCheck(item.cardId, item.qaReportId!) : undefined,
      onRevise: ask ? () => onWork(item, 'revise') : undefined,
      onTryDraft: ask && local && !remote ? () => onWork(item, 'try') : undefined,
      onPreview: props.onPreview && previews?.has(item.cardId) ? () => props.onPreview!(item.cardId) : undefined,
      onWorktree: props.onWorktree ? draft => props.onWorktree!(item.cardId, draft) : undefined,
      onAdopted: () => { setPicked(item.cardId); source.adopted(); props.onAdopted?.(); },
      canAdopt: local && !remote && typeof window.studio.approveIntegration === 'function',
      onReceive: received?.decision === null ? () => onOpenCard(item.cardId, received.transferId) : undefined,
      onTakeBack: received?.decision === 'adopted' ? () => onOpenCard(item.cardId, received.transferId) : undefined,
      onOther: id => onOpenCard(id),
    }}>{test => (!local || item.qaReportId || earlier || test !== undefined) && <section>
        <h4>{t('checks')}</h4>
        <ResultCheck row={row} props={props} test={test} />
        {earlier && <details className="result-run-comparison" key={earlier.item.id}>
          <summary aria-description={item.cardTitle}>{t('compareRun')} · <time dateTime={earlier.at}>
            {copy.longDate.format(Date.parse(earlier.at))}</time></summary>
          <EarlierRun row={earlier} latest={row} props={props} />
        </details>}
      </section>}
    </ResultDetail>
  </section></div>;
}

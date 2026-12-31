import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowUpRight, Check, ChevronDown, Circle, CircleAlert, Clock3, GitCommitHorizontal, RefreshCw, Search, SquareCheck, X } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { TeamManagerCoordinationOverview } from '../../shared/team-manager-coordination';
import { historyAccessDenied } from '../team-changelog';
import { codeLimitText, type CodeLimit } from '../team-code-limit';
import { MEMBER_RUN_STALE_AFTER_MS } from '../../shared/member-run-freshness';
import { managerReportKey } from '../team-manager-attention';
import { projectActivityText } from '../team-project-language';
import { useUiLanguage } from '../ui-language';
import { teamCardNumbers } from '../team-card-numbers';
import { activityLanes, activityWindow, activityStatuses, adoptedBases, codexReceipts,
  combinedTests, currentRead, filterActivity, projectHistory, reportTargets, type ActivityStatus,
  sharedGitReport, visibleCoordination, type ProjectEvent, type ProjectHistory } from '../team-project-activity';
import { mergeRunEvents, runWorkers, teamRuns, withWorker } from '../team-run-usage';
import { TeamRunInspection } from './TeamChangelogRuns';
import { ReportedChecks } from './JointCheckSummaryView';
import { LocalTeamUsage } from './LocalTeamUsage';
import { TeamRunPeople } from './TeamRunPeople';
import { AgentProviderMark, AGENT_KIND_NAMES } from './AgentIdentity';
import './team-project-activity.css';

type Props = {
  workspaceId: string;
  projectId: string;
  memberId: string;
  board: CollaborativeTeamBoard | null;
  boardReadAt?: number;
  offline?: boolean;
  canStartAgent?: boolean;
  members?: ReadonlyArray<{ id: string; displayName: string }> | null;
  /** Set while the coordinator keeps code evidence from this person. Nothing protected is asked for then. */
  codeLimit?: CodeLimit;
  results?: ReactNode;
  attention?: (overview: TeamManagerCoordinationOverview | null) => ReactNode;
  onOpenCard: (cardId: string) => void;
  onReload: () => void;
};
type Current = Props & { board: CollaborativeTeamBoard; onDenied: () => void };
type Text = typeof projectActivityText.de;
const stamp = (at: number, t: Text) => <time dateTime={new Date(at).toISOString()} title={t.longDate.format(at)}>{t.time.format(at)}</time>;
const denied = (reason: unknown) => historyAccessDenied(reason) ||
  /Zugriff auf lokale Teamläufe nicht bestätigt/i.test(String(reason));
const icons = { start: Clock3, report: Circle, success: Check, attention: CircleAlert, failed: X,
  review: SquareCheck, git: GitCommitHorizontal, base: GitCommitHorizontal };
const reportLimit = 4;
const projectScope = ({ workspaceId, projectId }: Props) => ({ workspaceId, projectId });

type Read<T> = { key: string; startedAt: number; value: T | null };
type Guard = <V>(value: Promise<V>) => Promise<V>;
/** A matching key is required at render time, before stale effects get a chance to clean up. */
function useProjectRead<T>(key: string, interval: number, read: (guard: Guard) => Promise<T>, onDenied: () => void) {
  const [page, setPage] = useState<Read<T>>();
  useEffect(() => {
    setPage(undefined);
    if (!key) return;
    let active = true, pending = false;
    let timeout: number;
    // A transport failure from one endpoint must not mask a revocation on a second, slower request.
    const guard: Guard = promise => promise.catch(reason => {
      if (active && denied(reason)) onDenied();
      throw reason;
    });
    async function refresh() {
      if (!active || pending || document.hidden) return;
      pending = true;
      const startedAt = Date.now();
      timeout = window.setTimeout(() => {
        if (active) setPage(previous => previous?.key === key ? previous : { key, startedAt, value: null });
      }, MEMBER_RUN_STALE_AFTER_MS);
      try {
        const value = await read(guard);
        if (active && !document.hidden) setPage({ key, startedAt, value });
      } catch (reason) {
        if (active && denied(reason)) onDenied();
        else if (active) setPage({ key, startedAt, value: null });
      } finally { pending = false; clearTimeout(timeout); }
    }
    void refresh();
    const timer = window.setInterval(refresh, interval);
    return () => { active = false; window.clearInterval(timer); clearTimeout(timeout); };
  }, [key, interval, onDenied]);
  return page?.key === key ? page : undefined;
}

type OlderEvents = Pick<ProjectHistory, 'events' | 'hasMore'>;
/** Older reports only arrive on request. They stay loaded while the latest page moves on. */
function useOlderEvents(props: Current, latest: ProjectHistory | null) {
  const { onDenied } = props;
  const [kept, setKept] = useState<OlderEvents | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'failed'>('idle');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (latest) setKept(previous => previous && mergeRunEvents(previous, latest));
  }, [latest]);
  const history = latest && mergeRunEvents(kept, latest);
  const load = async () => {
    const first = history?.events[0];
    if (!first || state === 'loading') return;
    setState('loading');
    try {
      const page = await window.studio.teamMemberRunEvents({ ...projectScope(props), expectedMemberId: props.memberId,
        beforeSequence: first.sequence });
      if (!alive.current) return;
      if (page.events.some(event => event.projectId !== props.projectId)) throw Error();
      setKept({ events: [...page.events, ...history!.events], hasMore: page.hasMore });
      setState('idle');
    } catch (reason) {
      if (!alive.current) return;
      if (denied(reason)) onDenied();
      else setState('failed');
    }
  };
  return { history, state, load, loaded: kept !== null };
}

function useActivitySources(props: Current, t: Text) {
  const { board, memberId, codeLimit, onDenied } = props;
  const now = Date.now();
  const scope = { ...projectScope(props), expectedMemberId: memberId };
  const recent = useProjectRead<ProjectHistory>('latest', 5_000, async guard => {
    const [page, active] = await Promise.all([
      guard(window.studio.teamMemberRunEvents(scope)), guard(window.studio.teamActiveMemberRuns(scope)),
    ]);
    if (!Number.isFinite(Date.parse(active.observedAt)) ||
      [...page.events, ...(active.checkpoints ?? [])].some(event => event.projectId !== scope.projectId)) throw Error();
    return { ...page, active };
  }, onDenied);
  const older = useOlderEvents(props, recent?.value && currentRead(recent.startedAt, now) ? recent.value : null);
  const { history } = older;
  // Confirmed base changes outlive the file shares. Never reconstruct them from a current commit or a test.
  const canReadBases = typeof window.studio.reviewBaseHistory === 'function';
  const baseKey = history && canReadBases && !codeLimit && board.cards.length > 1 ? JSON.stringify([t.locale, board.cards.map(card => card.id).sort()]) : '';
  const baseRead = useProjectRead(baseKey, 20_000, async () => {
    const data = await window.studio.reviewBaseHistory(scope);
    return { entries: adoptedBases(data, scope.projectId, board, t), truncated: data.truncated };
  }, onDenied);
  const bases = baseRead?.value && currentRead(baseRead.startedAt, now) ? baseRead.value : null;
  // Keep the 4s board refresh independent of manager reads. Invalidate immediately on changed links or permissions.
  const key = history && board.cards.length > 1 ? managerReportKey(board) : '';
  const manager = useProjectRead(key, 20_000, async () => {
    const value = await window.studio.teamManagerCoordination(scope);
    if (value.projectId !== scope.projectId || value.workspaceId !== scope.workspaceId) throw Error();
    return visibleCoordination(value, board);
  }, onDenied);
  const overview = manager?.value && currentRead(manager.startedAt, now) ? manager.value : null;
  const groups = overview && !codeLimit ? reportTargets(overview, board) : [];
  const targets = groups.slice(0, reportLimit);
  const gitKey = targets.length ? t.locale + JSON.stringify(targets.map(({ group, sharedAt }) =>
    [group.groupId, group.revision, sharedAt, group.sharedChecks?.status.revision,
      group.runs.map(run => [run.cardId, run.runId])])) : '';
  const reports = useProjectRead(gitKey, 30_000, () => Promise.all(targets.map(async target => {
    try {
      const result = await window.studio.teamJointOverview({ ...projectScope(props), memberId,
        groupId: target.group.groupId, revision: target.group.revision });
      return sharedGitReport(result, overview!, memberId, target, t);
    } catch (reason) {
      if (denied(reason)) throw reason;
      return null;
    }
  })), onDenied);
  const receipts = reports?.value && currentRead(reports.startedAt, now)
    ? reports.value.filter(row => row !== null) : [];
  const entries = history ? [
    ...projectHistory(history, board, memberId, Math.max(0, now - recent!.startedAt), t),
    ...(overview ? combinedTests(overview, t) : []), ...receipts, ...(bases?.entries ?? []),
  ] : [];
  return { entries, history, older, overview, recent, basesMissing: !canReadBases || Boolean(baseRead && !bases),
    incomplete: Boolean(manager && !overview || overview?.truncated || bases?.truncated ||
      groups.length > reportLimit || reports && receipts.length !== targets.length) };
}

function Marker({ event }: { event: ProjectEvent }) {
  const Icon = icons[event.tone];
  return <span className="tpa-mark" data-tone={event.tone} aria-hidden="true"><Icon size={15} strokeWidth={2} /></span>;
}

function clusterTitle(actor: string, items: ProjectEvent[], t: Text) {
  const first = items[0]!, last = items.at(-1)!;
  return actor + ' · ' + (items.length === 1 ? first.title + ' · ' + t.longDate.format(first.at)
    : t.events + ' · ' + items.length + ' · ' + t.longDate.format(first.at) + ' – ' + t.longDate.format(last.at));
}

function moveBetweenPoints(event: KeyboardEvent<HTMLButtonElement>) {
  const row = event.currentTarget.parentElement;
  const markers = row?.querySelectorAll('button');
  if (!markers?.length) return;
  const index = Array.from(markers).indexOf(event.currentTarget);
  const positions: Record<string, number> = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: markers.length - 1 };
  const next = positions[event.key];
  if (next === undefined) return;
  event.preventDefault();
  markers[next]?.focus();
}

function TimePlot({ period, selection, select }: {
  period: ReturnType<typeof activityWindow>; selection: Set<string>; select: (items: ProjectEvent[]) => void;
}) {
  const t = projectActivityText[useUiLanguage()];
  const { shortDate, time } = t;
  const axis = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(500);
  useLayoutEffect(() => {
    const el = axis.current;
    if (!el) return;
    const measure = () => { if (el.clientWidth > 0) setWidth(el.clientWidth); };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const lanes = activityLanes(period, width, t);
  const { from, to } = period;
  const count = width < 360 ? 2 : width < 650 ? 3 : 5;
  const sameDate = new Date(from).toDateString() === new Date(to).toDateString();
  const ticks = Array.from({ length: count }, (_, i) => from + i * (to - from) / (count - 1));
  return <div className="tpa-plot" role="group" aria-label={t.timeline}
    onKeyDown={event => { if (event.key === 'Escape') select([]); }}>
    <div className="tpa-scale">
      <span>{sameDate ? shortDate.format(from) : t.date}</span>
      <div className="tpa-track" ref={axis}>{ticks.map((tick, i) =>
        <time key={i} style={{ left: 100 * i / (count - 1) + '%' }} dateTime={new Date(tick).toISOString()}>
          {!sameDate && <span>{shortDate.format(tick)}</span>}{time.format(tick)}
        </time>)}</div>
    </div>
    <div className="tpa-lanes">{lanes.map(lane =>
      <div className="tpa-lane" key={lane.id}>
        <span className="tpa-person" title={lane.title}>{lane.title}</span>
        <div className="tpa-track">
          {ticks.map((_, i) => <i className="tpa-guide" key={i} style={{ left: 100 * i / (count - 1) + '%' }} />)}
          {lane.points.map((x, i) => <i className="tpa-tick" key={i} style={{ left: x * 100 + '%' }} />)}
          {lane.clusters.map(cluster => {
            const { items, x } = cluster;
            const label = clusterTitle(lane.title, items, t);
            const pressed = items.some(item => selection.has(item.id));
            return <button type="button" className="tpa-point" key={items[0]!.id} style={{ left: x * 100 + '%' }}
              aria-pressed={pressed} aria-label={label} title={label} onKeyDown={moveBetweenPoints}
              onClick={() => select(pressed ? [] : items)}>
              {items.length > 1 ? <span className="tpa-count">{items.length}</span> : <Marker event={items[0]!} />}
            </button>;
          })}
        </div>
      </div>)}</div>
  </div>;
}

function EventRow({ entry, props, numbers, expanded, toggle, confirmedCodex }: {
  confirmedCodex: boolean;
  entry: ProjectEvent; props: Current; numbers: ReadonlyMap<string, string>; expanded: boolean; toggle: () => void;
}) {
  const t = projectActivityText[useUiLanguage()];
  const panel = useId();
  const [codexRun, setCodexRun] = useState<string | null>(null);
  const { memberId, onOpenCard, board, canStartAgent } = props;
  const cards = entry.cardIds.map(id => board.cards.find(card => card.id === id)).filter(item => item !== undefined);
  if (!cards.length) return null;
  const own = canStartAgent === true && entry.ownRun && entry.ownRun === entry.runId &&
    entry.actor?.id === memberId && cards.length === 1 && entry.cardIds.length === 1;
  const inspect = own && entry.inspectable && typeof window.studio.previewTeamMemberResult === 'function' &&
    typeof window.studio.teamWorkspace === 'function';
  return <li className="tpa-event" data-current={entry.current}>
    <button className="tpa-event-summary" type="button" aria-expanded={expanded} aria-controls={expanded ? panel : undefined}
      onClick={toggle}>
      <span className="tpa-date">{t.shortDate.format(entry.at)} {stamp(entry.at, t)}</span>
      <Marker event={entry} />
      <span className="tpa-event-text"><strong>{entry.title}</strong>
        <span>{entry.actor?.name || (entry.commit ? entry.source : t.coordinator)}
          {entry.commit && <> · <code title={entry.commit}>{entry.commit.slice(0, 10)}</code></>}
          {own && (expanded ? codexRun === entry.ownRun : confirmedCodex) && <> · <span className="tpa-provider"
            title={t.localProof}><AgentProviderMark kind="codex" />{AGENT_KIND_NAMES.codex}</span></>}
          {own && <span className="tpa-own"> · {t.worker}</span>}</span>
      </span>
      <ChevronDown className="tpa-disclosure" size={16} aria-hidden="true" />
    </button>
    <div className="tpa-cards">{cards.map(card => {
      const number = numbers.get(card.id);
      return <button key={card.id} type="button" aria-label={t.openCard + ' · ' + card.title + ' · ' + number}
        onClick={() => onOpenCard(card.id)}>
        <bdi className="tpa-card-number">{number}</bdi><bdi>{card.title}</bdi><ArrowUpRight size={15} aria-hidden="true" />
      </button>;
    })}
      {inspect && <TeamRunInspection key={cards[0]!.revision} scope={{ ...projectScope(props), expectedMemberId: memberId }}
        onOpenCard={onOpenCard} onDenied={props.onDenied} compact run={{ title: cards[0]!.title, label: numbers.get(cards[0]!.id)!,
          runId: entry.ownRun!, cardId: cards[0]!.id, at: new Date(entry.at).toISOString() }} />}
    </div>
    {expanded && <div className="tpa-details" id={panel}>
      <span>{entry.source} · {t.longDate.format(entry.at)}{entry.runId && <> · {t.run} <code>{entry.runId}</code></>}</span>
      {entry.commit && <p>{t.git} <code>{entry.commit}</code> · {entry.tone === 'base'
        ? t.adopted : t.notAdopted}</p>}
      {entry.commit && entry.checks && <ReportedChecks commit={entry.commit} status={entry.checks} />}
      {own && <LocalTeamUsage {...projectScope(props)} expectedMemberId={memberId} cardId={cards[0]!.id}
        runId={entry.ownRun} onCodexReceipt={setCodexRun} />}
    </div>}
  </li>;
}

const ranges = [['entire', 0], ['hour', 1], ['day', 24], ['week', 168]] as const;

/** The app accepts this many runs in one request. Loaded older reports can contain more. */
const localUsageRuns = 250;

/** Only an explicit provider search may request an index of this member's visible local runs.
 * Never send the search term, fetch a remote profile, or infer a provider from a card assignment. */
function useProviderSearch(props: Current, entries: ProjectEvent[], query: string) {
  const wantsProvider = props.canStartAgent === true &&
    query.toLowerCase().split(/\s+/).includes('codex');
  const visibleRuns = wantsProvider ? [...new Set(entries.filter(item => item.ownRun &&
    item.actor?.id === props.memberId && item.runId === item.ownRun).map(item => item.ownRun!))].sort() : [];
  const key = visibleRuns.length ? JSON.stringify(visibleRuns) : '';
  const page = useProjectRead(key, 30_000, async () => {
    const parts = Array.from({ length: Math.ceil(visibleRuns.length / localUsageRuns) }, (_, i) =>
      visibleRuns.slice(i * localUsageRuns, (i + 1) * localUsageRuns));
    const receipts = await Promise.all(parts.map(async part => codexReceipts(await window.studio.localTeamUsage({
      ...projectScope(props), expectedMemberId: props.memberId, visibleRuns: part }), entries)));
    return new Map(receipts.flatMap(part => [...part]));
  }, props.onDenied);
  const receipts = page?.value && currentRead(page.startedAt, Date.now()) ? page.value : undefined;
  return { receipts, loading: Boolean(key && !page), missing: Boolean(key && page && !receipts), wantsProvider };
}

function ActivityBody(props: Current) {
  const language = useUiLanguage();
  const t = projectActivityText[language];
  const { board, attention } = props;
  const { history, older, entries, recent, overview, incomplete, basesMissing } = useActivitySources(props, t);
  const [hours, setHours] = useState(0);
  const [gitOnly, setGitOnly] = useState(false);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<ActivityStatus>('all');
  const [workerId, setWorkerId] = useState('');
  const [ids, setIds] = useState<string[]>([]);
  const [expanded, setExpanded] = useState('');
  const [limit, setLimit] = useState(16);
  const search = useRef<HTMLInputElement>(null);
  const placeholder = props.canStartAgent ? t.placeholder : t.shared;
  const provider = useProviderSearch(props, entries, query);
  const select = (items: ProjectEvent[]) => {
    setIds(items.map(item => item.id));
    setExpanded(items.length === 1 ? items[0]!.id : '');
    setLimit(16);
  };
  const chooseWorker = (id: string) => { setWorkerId(id); select([]); };
  const reset = () => {
    setHours(0); setGitOnly(false); setStatus('all'); setWorkerId(''); setQuery(''); select([]);
    search.current?.focus();
  };
  const log = useRef<HTMLHeadingElement>(null);
  const loadedFrom = useRef<HTMLDivElement>(null);
  const olderLoaded = useRef(false);
  const hasOlder = Boolean(history?.hasMore);
  // The button disappears with the last older page. Do not drop the keyboard focus with it.
  useEffect(() => {
    if (olderLoaded.current && !hasOlder && document.activeElement === document.body) loadedFrom.current?.focus();
    olderLoaded.current = false;
  }, [hasOlder]);
  if (!recent) return <p className="tpa-state" role="status">{t.reading}</p>;
  if (!history) return <p className="tpa-state" role="status">{recent.value ? t.outdated : t.unavailable}</p>;
  const observed = Math.max(Date.parse(board.observedAt), Date.parse(history.active.observedAt));
  const available = entries.filter(entry => entry.at <= observed);
  const workers = runWorkers(history);
  const people = [...new Map(available.flatMap(entry => {
    const person = entry.runId ? workers.get(entry.runId) : undefined;
    return person ? [[person.id, person] as const] : [];
  })).values()].sort((a, b) => a.name.localeCompare(b.name, t.locale) || a.id.localeCompare(b.id));
  const worker = people.find(person => person.id === workerId);
  const narrowed = Boolean(query.trim() || status !== 'all' || gitOnly);
  const filtered = Boolean(narrowed || hours || worker);
  const matches = filterActivity(withWorker(available, workers, worker?.id ?? ''), board, query, status, gitOnly, provider.receipts);
  const period = activityWindow(matches, observed, hours);
  const selected = new Set(period.points.filter(item => ids.includes(item.id)).map(item => item.id));
  const rows = selected.size ? period.points.filter(item => selected.has(item.id)) : period.points;
  const first = rows[0];
  const selection = selected.size && first ? clusterTitle(first.actor?.name ??
    (first.tone === 'base' ? t.base : first.commit ? t.checks : t.coordinator), [...rows].reverse(), t) : '';
  const showReports = (runId: string) => {
    select(period.points.filter(entry => entry.runId === runId));
    log.current?.focus();
  };
  const numbers = teamCardNumbers(board.cards);
  const current = period.points.filter(entry => entry.current);
  const stopping = current.filter(entry => entry.current === 'stopping').length;
  const uncertain = current.filter(entry => entry.current === 'uncertain').length;
  const counted = teamRuns(history, board);
  const inPeriod = (run: { at: number; person: { id: string } }) => (!worker || run.person.id === worker.id) &&
    (!hours || run.at >= observed - hours * 3_600_000);
  const truncated = board.truncated || history.active.checkpointsTruncated || history.active.truncated || history.hasMore;
  return <>
    <div className="tpa-context">
      <div>
        <span>{t.asOf} {t.shortDate.format(observed)} {stamp(observed, t)}</span>
        {current.length > 0 && <span>{t.open} · {current.length}</span>}
        {stopping > 0 && <span className="tpa-warn">{t.stop} · {stopping}</span>}
        {uncertain > 0 && <span className="tpa-warn">{t.uncertain} · {uncertain}</span>}
      </div>
      {(available.length > 0 || filtered || query) && <div className="tpa-filters" role="search" aria-label={t.search}>
        <label className="tpa-search">
          <Search size={16} aria-hidden="true" />
          <input ref={search} type="search" aria-label={t.search} placeholder={placeholder} value={query} maxLength={256}
            title={props.canStartAgent ? placeholder + ' · ' + t.agentScope : placeholder} autoComplete="off" spellCheck={false}
            onChange={event => { setQuery(event.target.value); select([]); }} />
        </label>
        <label>{t.period}
          <select className="tpa-period" value={hours} onChange={event => { setHours(Number(event.target.value)); select([]); }}>
            {ranges.map(([key, value]) => <option key={value} value={value}>{t[key]}</option>)}
          </select>
        </label>
        <label>{t.status}
          <select className="tpa-status" value={status} onChange={event => { setStatus(event.target.value as ActivityStatus); select([]); }}>
            {activityStatuses.map(value => <option key={value} value={value}>{t[value]}</option>)}
          </select>
        </label>
        {(people.length > 1 || worker) && <label>{t.runBy}
          <select className="tpa-worker" value={worker?.id ?? ''} onChange={event => chooseWorker(event.target.value)}>
            <option value="">{t.all}</option>
            {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
          </select>
        </label>}
        {(available.some(item => item.commit) || gitOnly) && <button type="button" className="tpa-git-filter" aria-pressed={gitOnly}
          onClick={() => { setGitOnly(value => !value); select([]); }}>
          {gitOnly ? <Check size={16} aria-hidden="true" /> : <GitCommitHorizontal size={16} aria-hidden="true" />}{t.gitOnly}
        </button>}
      </div>}
      {(filtered || provider.wantsProvider) && <div className="tpa-results">
        <span role="status">{provider.loading ? t.agentLoading : t.events + ' · ' + period.points.length + ' / ' + available.length}</span>
        {provider.wantsProvider && <span>{provider.missing ? t.agentMissing : t.agentScope}</span>}
        {(period.points.length > 0 || provider.loading) && <button type="button" className="tpa-reset" onClick={reset}>
          <X size={15} aria-hidden="true" />{t.reset}</button>}
      </div>}
    </div>
    {period.points.length > 0 ? <>
      <TimePlot period={period} selection={selected} select={select} />
      <p className="tpa-hint">{t.hint}</p>
    </> : !provider.loading && <div className="tpa-empty" role="status">
      <h3>{query.trim() || status !== 'all' || worker ? t.noResults : gitOnly ? t.noGit : hours ? t.noPeriod : t.empty}</h3>
      {filtered ? <button type="button" onClick={reset}>{t.showAll}</button> : <p>{t.auto}</p>}
    </div>}
    {(history.hasMore || older.loaded) && history.events[0] && <div className="tpa-since" ref={loadedFrom} tabIndex={-1}>
      <span>{t.since} {t.shortDate.format(Date.parse(history.events[0].occurredAt))} {stamp(Date.parse(history.events[0].occurredAt), t)}</span>
      {history.hasMore ? <button type="button" className="tpa-older" aria-disabled={older.state === 'loading'}
        onClick={() => { olderLoaded.current = true; void older.load(); }}>{older.state === 'loading' ? t.olderLoading : t.older}</button>
        : <span>{t.oldest}</span>}
      {older.state === 'failed' && <p role="alert">{t.olderFailed}</p>}
    </div>}
    {attention?.(overview)}
    {!narrowed && <TeamRunPeople runs={counted.runs.filter(inPeriod)} unstarted={counted.unstarted.filter(inPeriod).length}
      person={worker} choose={chooseWorker} cards={board.cards} numbers={numbers} onOpenCard={props.onOpenCard} members={props.members}
      reported={new Set(period.points.flatMap(entry => entry.runId ?? []))} onShowReports={showReports} />}
    {period.points.length > 0 && <section className="tpa-log" aria-label={t.events}>
      <div className="tpa-log-heading">
        <h3 aria-live="polite" ref={log} tabIndex={-1}>{selection ? t.selection : t.events} <span>{rows.length}</span></h3>
        {selection && <>
          <span className="tpa-selection">{selection}</span>
          <button type="button" className="tpa-reset" onClick={() => select([])}>
            <X size={15} aria-hidden="true" />{t.clear}</button>
        </>}
      </div>
      <ol>{rows.slice(0, limit).map(entry => <EventRow key={entry.id} props={props} entry={entry} numbers={numbers}
        confirmedCodex={Boolean(entry.ownRun && provider.receipts?.get(entry.ownRun) === entry.cardIds[0])}
        expanded={expanded === entry.id} toggle={() => setExpanded(current => current === entry.id ? '' : entry.id)} />)}</ol>
      {rows.length > limit && <button type="button" className="tpa-more" onClick={() => setLimit(limit + 32)}>
        {t.more} ({rows.length - limit})</button>}
    </section>}
    <details className="tpa-sources">
      <summary>{t.sources}{truncated || incomplete ? ' · ' + t.limited : ''}</summary>
      <p>{t.coverage}</p>
      <p>{t.freshness}</p>
      <p>{t.runScope}</p>
      {board.truncated && <p>{t.partialBoard}</p>}
      {incomplete && <p>{t.partialGroups}</p>}
      {props.codeLimit ? <p>{codeLimitText(language, props.codeLimit)}</p> : <>
        <p>{t.proofs}</p>
        <p>{basesMissing ? t.noBases : t.bases}</p>
      </>}
      {props.canStartAgent && <p>{t.usage} {t.agentScope}</p>}
    </details>
  </>;
}

function ActivitySession(props: Props) {
  const t = projectActivityText[useUiLanguage()];
  const { board, offline, boardReadAt } = props;
  const [blocked, setBlocked] = useState(false);
  const [revision, setRevision] = useState(0);
  const [hidden, setHidden] = useState(() => typeof document === 'undefined' || document.hidden);
  const [, tick] = useState(0);
  const onDenied = useCallback(() => setBlocked(true), []);
  useEffect(() => {
    const changed = () => { setHidden(document.hidden); setRevision(value => value + 1); };
    const timer = window.setInterval(() => { if (!document.hidden) tick(n => n + 1); }, 5_000);
    document.addEventListener('visibilitychange', changed);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', changed); };
  }, []);
  const reload = () => {
    setBlocked(false); setRevision(value => value + 1);
    props.onReload();
  };
  const problem = blocked || !props.workspaceId || !props.projectId || !props.memberId
    ? t.denied
    : offline ? t.offline
    : !board || hidden ? t.loading
    : !Number.isFinite(Date.parse(board.observedAt)) || boardReadAt !== undefined && !currentRead(boardReadAt, Date.now())
      ? t.stale : null;
  return <section className="standard-page team-project-activity" aria-label={t.heading}>
    <header className="tpa-header">
      <h2>{t.heading}</h2>
      {/* An open result window checks its own access. Only a refusal here takes it away, not a silent server or a minimized window. */}
      {!blocked && <div className="tpa-open-results" hidden={!!problem}>{props.results}</div>}
      <button className="tpa-refresh" type="button" onClick={reload} aria-label={t.reload} title={t.reload}>
        <RefreshCw size={16} aria-hidden="true" /><span>{t.refresh}</span>
      </button>
    </header>
    {problem || !board ? <p className="tpa-state" role="status">{problem}</p>
      : <ActivityBody key={revision} {...props} board={board} onDenied={onDenied} />}
  </section>;
}

/** A different project, authenticated member or set of code rights starts with a completely empty view. */
export function TeamProjectActivity(props: Props) {
  return <ActivitySession key={JSON.stringify([props.workspaceId, props.projectId, props.memberId, props.canStartAgent, props.codeLimit])} {...props} />;
}

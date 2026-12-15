import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ArrowUpRight, Check, ChevronDown, Circle, CircleAlert, Clock3, GitCommitHorizontal, RefreshCw, SquareCheck, X } from 'lucide-react';
import type { CollaborativeTeamBoard } from '../../main/team-remote-client';
import type { TeamManagerCoordinationOverview } from '../../shared/team-manager-coordination';
import { activityAccessDenied } from '../team-activity-timeline';
import { MEMBER_RUN_STALE_AFTER_MS } from '../../shared/member-run-freshness';
import { reviewBaseMessages } from '../../shared/team-review-base';
import { managerReportKey } from '../team-manager-attention';
import { activityCardNumbers, activityLanes, activityWindow, adoptedBases, combinedTests, currentRead, projectHistory, reportTargets,
  sharedGitReport, visibleCoordination, type ProjectEvent, type ProjectHistory, type TimeCluster } from '../team-project-activity';
import { LocalTeamUsage } from './LocalTeamUsage';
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
  results?: ReactNode;
  attention?: (overview: TeamManagerCoordinationOverview | null) => ReactNode;
  onOpenCard: (cardId: string) => void;
  onReload: () => void;
};
type Current = Props & { board: CollaborativeTeamBoard; onDenied: () => void };
const time = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const shortDate = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit' });
const longDate = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'medium' });
const stamp = (at: number) => <time dateTime={new Date(at).toISOString()} title={longDate.format(at)}>{time.format(at)}</time>;
const denied = (reason: unknown) => activityAccessDenied(reason) ||
  /HTTP 40[13]|access denied|access revoked|Teamkonto hat sich geändert/i.test(String(reason)) ||
  String(reason).includes(reviewBaseMessages.denied);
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

function useActivitySources(props: Current) {
  const { board, memberId, onDenied } = props;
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
  const history = recent?.value && currentRead(recent.startedAt, now) ? recent.value : null;
  // Confirmed base changes outlive the file shares. Never reconstruct them from a current commit or a test.
  const canReadBases = typeof window.studio.reviewBaseHistory === 'function';
  const baseKey = history && canReadBases && board.cards.length > 1 ? JSON.stringify(board.cards.map(card => card.id).sort()) : '';
  const baseRead = useProjectRead(baseKey, 20_000, async () => {
    const data = await window.studio.reviewBaseHistory(scope);
    return { entries: adoptedBases(data, scope.projectId, board), truncated: data.truncated };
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
  const groups = overview ? reportTargets(overview, board) : [];
  const targets = groups.slice(0, reportLimit);
  const gitKey = targets.length ? JSON.stringify(targets.map(({ group, sharedAt }) =>
    [group.groupId, group.revision, sharedAt, group.runs.map(run => [run.cardId, run.runId])])) : '';
  const reports = useProjectRead(gitKey, 30_000, () => Promise.all(targets.map(async target => {
    try {
      const result = await window.studio.teamJointOverview({ ...projectScope(props), memberId,
        groupId: target.group.groupId, revision: target.group.revision });
      return sharedGitReport(result, overview!, memberId, target);
    } catch (reason) {
      if (denied(reason)) throw reason;
      return null;
    }
  })), onDenied);
  const receipts = reports?.value && currentRead(reports.startedAt, now)
    ? reports.value.filter((row): row is ProjectEvent => !!row) : [];
  const entries = history ? [
    ...projectHistory(history, board, memberId, Math.max(0, now - recent!.startedAt)),
    ...(overview ? combinedTests(overview) : []), ...receipts, ...(bases?.entries ?? []),
  ] : [];
  return { entries, history, overview, recent, basesMissing: !canReadBases || Boolean(baseRead && !bases),
    incomplete: Boolean(manager && !overview || overview?.truncated || bases?.truncated ||
      groups.length > reportLimit || reports && receipts.length !== targets.length) };
}

function Marker({ event }: { event: ProjectEvent }) {
  const Icon = icons[event.tone];
  return <span className="tpa-mark" data-tone={event.tone} aria-hidden="true"><Icon size={15} strokeWidth={2} /></span>;
}

function clusterTitle(actor: string, { items }: TimeCluster) {
  const first = items[0]!, last = items.at(-1)!;
  return actor + ' · ' + (items.length === 1 ? first.title + ' · ' + longDate.format(first.at)
    : items.length + ' Meldungen · ' + longDate.format(first.at) + ' bis ' + longDate.format(last.at));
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
  const lanes = activityLanes(period, width);
  const { from, to } = period;
  const count = width < 360 ? 2 : width < 650 ? 3 : 5;
  const sameDate = new Date(from).toDateString() === new Date(to).toDateString();
  const ticks = Array.from({ length: count }, (_, i) => from + i * (to - from) / (count - 1));
  return <div className="tpa-plot" role="group" aria-label="Meldungen nach Person und Uhrzeit"
    onKeyDown={event => { if (event.key === 'Escape') select([]); }}>
    <div className="tpa-scale">
      <span>{sameDate ? shortDate.format(from) : 'Datum'}</span>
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
            const label = clusterTitle(lane.title, cluster);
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

function EventRow({ entry, props, numbers, expanded, toggle }: {
  entry: ProjectEvent; props: Current; numbers: ReadonlyMap<string, string>; expanded: boolean; toggle: () => void;
}) {
  const panel = useId();
  const [codexRun, setCodexRun] = useState<string | null>(null);
  const { memberId, onOpenCard, board, canStartAgent } = props;
  const cards = entry.cardIds.map(id => board.cards.find(card => card.id === id)).filter(item => item !== undefined);
  if (!cards.length) return null;
  const own = canStartAgent && entry.ownRun && entry.actor?.id === memberId && cards.length === 1;
  return <li className="tpa-event" data-current={entry.current}>
    <button className="tpa-event-summary" type="button" aria-expanded={expanded} aria-controls={expanded ? panel : undefined}
      onClick={toggle}>
      <span className="tpa-date">{shortDate.format(entry.at)} {stamp(entry.at)}</span>
      <Marker event={entry} />
      <span className="tpa-event-text"><strong>{entry.title}</strong>
        <span>{entry.actor?.name || (entry.commit ? entry.source : 'Koordinator')}
          {entry.commit && <> · <code title={entry.commit}>{entry.commit.slice(0, 10)}</code></>}
          {own && expanded && codexRun === entry.ownRun && <> · <span className="tpa-provider"
            title="Durch lokalen Verbrauchsbeleg bestätigt"><AgentProviderMark kind="codex" />{AGENT_KIND_NAMES.codex}</span></>}
          {own && <span className="tpa-own"> · Eigener Lauf</span>}</span>
      </span>
      <ChevronDown className="tpa-disclosure" size={16} aria-hidden="true" />
    </button>
    <div className="tpa-cards">{cards.map(card => {
      const number = numbers.get(card.id);
      return <button key={card.id} type="button" aria-label={'Karte öffnen · ' + card.title + ' · ' + number}
        onClick={() => onOpenCard(card.id)}>
        <bdi className="tpa-card-number">{number}</bdi><bdi>{card.title}</bdi><ArrowUpRight size={15} aria-hidden="true" />
      </button>;
    })}</div>
    {expanded && <div className="tpa-details" id={panel}>
      <span>{entry.source} · {longDate.format(entry.at)}{entry.runId && <> · Lauf <code>{entry.runId.slice(0, 8)}</code></>}</span>
      {entry.commit && <p>Git-Stand <code>{entry.commit}</code> · {entry.tone === 'base'
        ? 'Der Koordinator hat diesen Stand als Basis für neue Teamläufe bestätigt.'
        : 'Diese Meldung allein belegt keine Übernahme als Projektbasis.'}</p>}
      {own && <LocalTeamUsage {...projectScope(props)} expectedMemberId={memberId} cardId={cards[0]!.id}
        runId={entry.ownRun} onCodexReceipt={setCodexRun} />}
    </div>}
  </li>;
}

const ranges = [['Ganzer Ausschnitt', 0], ['Letzte Stunde', 1], ['Letzte 24 Stunden', 24], ['Letzte 7 Tage', 168]] as const;
function ActivityBody(props: Current) {
  const { board, attention } = props;
  const { history, entries, recent, overview, incomplete, basesMissing } = useActivitySources(props);
  const [hours, setHours] = useState(0);
  const [gitOnly, setGitOnly] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const [expanded, setExpanded] = useState('');
  const [limit, setLimit] = useState(16);
  const select = (items: ProjectEvent[]) => {
    setIds(items.map(item => item.id));
    setExpanded(items.length === 1 ? items[0]!.id : '');
    setLimit(16);
  };
  if (!recent) return <p className="tpa-state" role="status">Meldungen werden geladen …</p>;
  if (!history) return <p className="tpa-state" role="status">{recent.value
    ? 'Die letzte Abfrage ist veraltet. Lade die Meldungen erneut.'
    : 'Der Verlauf ist gerade nicht erreichbar. Prüfe die Verbindung und lade erneut.'}</p>;
  const observed = Math.max(Date.parse(board.observedAt), Date.parse(history.active.observedAt));
  const gitEntries = entries.filter(entry => entry.commit && entry.at <= observed);
  const period = activityWindow(gitOnly ? gitEntries : entries, observed, hours);
  const selected = new Set(period.points.filter(item => ids.includes(item.id)).map(item => item.id));
  const rows = selected.size ? period.points.filter(item => selected.has(item.id)) : period.points;
  const numbers = activityCardNumbers(board.cards);
  const current = entries.filter(entry => entry.current);
  const open = current.filter(entry => entry.current === 'fresh').length;
  const stopping = current.filter(entry => entry.current === 'stopping').length;
  const uncertain = current.length - open - stopping;
  const truncated = board.truncated || history.active.checkpointsTruncated || history.active.truncated || history.hasMore;
  return <>
    <div className="tpa-context">
      <div>
        <span>Stand {shortDate.format(observed)} {stamp(observed)}</span>
        {open > 0 && <span className="tpa-fresh">{open === 1 ? '1 offener Lauf' : open + ' offene Läufe'}</span>}
        {stopping > 0 && <span className="tpa-warn">{stopping} mit Stoppanforderung</span>}
        {uncertain > 0 && <span className="tpa-warn">{uncertain} mit ungewissem Zustand</span>}
      </div>
      {(entries.length > 0 || hours !== 0 || gitOnly) && <div className="tpa-filters">
        {(gitEntries.length > 0 || gitOnly) && <button type="button" className="tpa-git-filter" aria-pressed={gitOnly}
          onClick={() => { setGitOnly(value => !value); select([]); }}>
          {gitOnly ? <Check size={16} aria-hidden="true" /> : <GitCommitHorizontal size={16} aria-hidden="true" />}Nur Git
        </button>}
        <label>Zeitraum
          <select value={hours} onChange={event => { setHours(Number(event.target.value)); select([]); }}>
            {ranges.map(([name, value]) => <option key={value} value={value}>{name}</option>)}
          </select>
        </label>
      </div>}
    </div>
    {period.points.length > 0 ? <>
      <TimePlot period={period} selection={selected} select={select} />
      <p className="tpa-hint">Wähle einen Punkt für die Details. Zahlen stehen für mehrere Meldungen in kurzem Abstand.</p>
    </> : <div className="tpa-empty" role="status">
      <h3>{gitOnly ? 'Keine Git-Meldung in diesem Ausschnitt' : hours ? 'Keine Meldung in diesem Zeitraum'
        : 'Noch keine Meldungen zu sichtbaren Karten'}</h3>
      {hours || gitOnly ? <button type="button" onClick={() => { setHours(0); setGitOnly(false); select([]); }}>Ganzen Ausschnitt zeigen</button>
        : <p>Hier erscheinen gemeldete Agentenläufe und gemeinsame Prüfstände. Der Verlauf aktualisiert sich automatisch.</p>}
    </div>}
    {attention?.(overview)}
    {period.points.length > 0 && <section className="tpa-log" aria-label="Gemeldete Ereignisse">
      <div className="tpa-log-heading">
        <h3 aria-live="polite">{selected.size ? 'Auswahl' : 'Meldungen'} <span>{rows.length}</span></h3>
        {selected.size > 0 && <button type="button" className="tpa-reset" onClick={() => select([])}>
          <X size={15} aria-hidden="true" />Auswahl aufheben</button>}
      </div>
      <ol>{rows.slice(0, limit).map(entry => <EventRow key={entry.id} props={props} entry={entry} numbers={numbers}
        expanded={expanded === entry.id} toggle={() => setExpanded(current => current === entry.id ? '' : entry.id)} />)}</ol>
      {rows.length > limit && <button type="button" className="tpa-more" onClick={() => setLimit(limit + 32)}>
        Weitere Meldungen anzeigen ({rows.length - limit})</button>}
    </section>}
    <details className="tpa-sources">
      <summary>Quellen und Umfang{truncated || incomplete ? ' · Ausschnitt begrenzt' : ''}</summary>
      <p>Der Koordinator liefert die letzten 100 Statuswechsel und bis zu 50 offene Läufe.
        Gerätemeldungen umfassen höchstens 100 Zeitpunkte aus den letzten 24 Stunden.
        Meldungen bestätigen weder den laufenden Prozess noch die Qualität des Ergebnisses.</p>
      <p>Der Verlauf berücksichtigt nur aktuell sichtbare Karten. Nach 45 Sekunden ohne aktuelle Meldung bleibt der
        Laufzustand ungewiss. Die Zeitachse zeigt einzelne Zeitpunkte. Lücken sagen nichts über die Arbeitsdauer aus.</p>
      {board.truncated && <p>Das Board enthält nur einen Teil der Projektkarten.</p>}
      {incomplete && <p>Ein Teil der Absprachen oder Prüfstände ist nicht verfügbar.</p>}
      <p>Prüfberichte teilt der Owner gesondert. Angezeigt werden höchstens vier aktuelle Berichte.
        Für einen gemeinsamen npm-Test zählt der Beleg zum jeweiligen Git-Stand.</p>
      <p>{basesMissing ? 'Bestätigte Übernahmen stehen für diese Verbindung gerade nicht zur Verfügung.'
        : 'Die Spur „Projektbasis“ zeigt bis zu 20 bestätigte Übernahmen gemeinsamer Prüfstände, auch nach Ablauf der Dateifreigabe.'}</p>
      {props.canStartAgent && <p>Öffne eine eigene Laufmeldung für den lokalen Tokenverbrauch. Es zählen nur
        Belege deines Profils auf diesem Gerät. Die Eingabe enthält bereits die Token aus dem Cache.</p>}
    </details>
  </>;
}

function ActivitySession(props: Props) {
  const { board, offline, boardReadAt } = props;
  const [blocked, setBlocked] = useState(false);
  const [revision, setRevision] = useState(0);
  const [hidden, setHidden] = useState(() => document.hidden);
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
    ? 'Projektzugriff nicht bestätigt. Prüfe deine Berechtigung und lade erneut.'
    : offline ? 'Verbindung unterbrochen. Der Projektverlauf ist vorübergehend ausgeblendet.'
    : !board || hidden ? 'Projekt wird geladen …'
    : !Number.isFinite(Date.parse(board.observedAt)) || boardReadAt !== undefined && !currentRead(boardReadAt, Date.now())
      ? 'Der Projektstand ist veraltet. Lade das Projekt erneut, um die Meldungen zu prüfen.' : null;
  return <section className="standard-page team-project-activity" aria-label="Projektverlauf">
    <header className="tpa-header">
      <h2>Projektverlauf</h2>
      {!problem && props.results}
      <button className="tpa-refresh" type="button" onClick={reload} aria-label="Verlauf neu laden" title="Verlauf neu laden">
        <RefreshCw size={16} aria-hidden="true" /><span>Neu laden</span>
      </button>
    </header>
    {problem || !board ? <p className="tpa-state" role="status">{problem}</p>
      : <ActivityBody key={revision} {...props} board={board} onDenied={onDenied} />}
  </section>;
}

/** A different project or authenticated member starts with a completely empty view. */
export function TeamProjectActivity(props: Props) {
  return <ActivitySession key={JSON.stringify([props.workspaceId, props.projectId, props.memberId, props.canStartAgent])} {...props} />;
}

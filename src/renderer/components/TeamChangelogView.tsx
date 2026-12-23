import { useWorkspaceText } from '../workspace-language';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import type { TeamAgentScope } from '../../shared/team-agent-setup';
import { MEMBER_RUN_STALE_AFTER_MS } from '../../shared/member-run-freshness';
import { fullTime } from '../changelog-layout';
import { historyAccess, readTeamHistory, type TeamHistory, type TeamHistoryEntry, type TeamHistoryView } from '../team-changelog';
import { ChangelogDrawer, ChangelogRevision } from './ChangelogInspector';
import { ChangelogList, type ChangelogRow } from './ChangelogList';
import { TeamChangelogRuns } from './TeamChangelogRuns';
import { projectActivityText } from '../team-project-language';
import { useUiLanguage } from '../ui-language';
import { viewName } from '../project-views';
import { codeLimitText } from '../team-code-limit';
import { ReportedChecks } from './JointCheckSummaryView';
import './changelog.css';
import './team-changelog.css';

export interface TeamHistoryProps extends TeamAgentScope {
  onOpenCard: (cardId: string) => void;
  cardId?: string;
}

function Receipt({ entry, onOpenCard, close }: {
  entry: TeamHistoryEntry; onOpenCard: TeamHistoryProps['onOpenCard']; close: () => void;
}) {
  const action = entry.revision ? 'Übernommen' : entry.reportBase ? 'Geteilt' : 'Geprüft';
  return <ChangelogDrawer title="Teamverlauf" onClose={close}>
    <h3 tabIndex={-1}>{entry.title}</h3>
    <dl>
      <dt>Quelle</dt><dd>{entry.source}</dd>
      <dt>{action}</dt><dd>{fullTime(entry.at)}</dd>
      {entry.reportBase && <><dt>Ausgangsstand</dt><dd><ChangelogRevision hash={entry.reportBase} /></dd></>}
      <dt>Commit</dt><dd><ChangelogRevision hash={entry.commit} /></dd>
    </dl>
    {entry.checks && <ReportedChecks commit={entry.commit} status={entry.checks} />}
    <h4>Beteiligte Karten</h4>
    {entry.links.map(link => <button key={link.cardId} type="button" className="cl-link cl-push-change"
      onClick={() => { close(); onOpenCard(link.cardId); }}>
      <span><bdi>{link.label}</bdi> · <bdi>{link.title}</bdi>
        <small title={link.runId}>Lauf {link.runId.slice(0, 8)}{link.actor && <> von <bdi>{link.actor}</bdi></>}</small>
      </span><ArrowUpRight size={14} aria-hidden="true" />
    </button>)}
    <p>{entry.revision
      ? 'Diese Revision wurde als Ausgangsstand für neue Teamläufe übernommen. Der aktuelle Stand kann inzwischen abweichen.'
      : 'Dieser Beleg bestätigt keine Übernahme als Projektbasis.'} Ein Git-Push ist damit nicht belegt.</p>
  </ChangelogDrawer>;
}

function SharedHistory({ history, hours, onOpenCard, cardId }: {
  history: TeamHistory; hours: number; onOpenCard: TeamHistoryProps['onOpenCard']; cardId?: string;
}) {
  const [selected, setSelected] = useState('');
  const language = useUiLanguage();
  const copy = projectActivityText[language];
  const milestones = history.view === 'milestones';
  const since = startTime(history.observedAt, hours);
  const entries = history.entries.filter(entry => entry.at >= since && (!cardId || entry.links.some(link => link.cardId === cardId)));
  const detail = entries.find(entry => entry.id === selected);
  useEffect(() => { if (selected && !detail) setSelected(''); }, [selected, detail]);
  const rows = entries.map((entry): ChangelogRow => ({
    id: entry.id, hash: entry.commit, at: new Date(entry.at).toISOString(), title: milestones ? entry.source : entry.title,
    terms: [entry.title, entry.source, entry.reportBase, ...entry.links.flatMap(link => [link.cardId, link.label, link.title, link.actor, link.runId])],
    summary: <>{!milestones && <span>{entry.source}</span>}<span className="team-history-cards">
      {entry.links.map(link => link.title).join(' · ')}</span></>,
    open: () => setSelected(entry.id),
  }));
  return <>
    <ChangelogList items={rows} title={milestones ? 'Übernommene Stände' : 'Git-Stände'}
      singular={milestones ? 'übernommener Stand' : 'Git-Stand'} filter={String(hours)} checkedAt={history.observedAt}
      searchable={history.entries.length > 0}
      searchLabel={milestones ? 'Stände suchen' : undefined}
      searchHint="Nach Hash, Karte, Prüfung, Lauf oder Teammitglied suchen"
      empty={searching => history.codeLimit ? codeLimitText(language, history.codeLimit) : searching ? 'Keine passenden Git-Stände in den geladenen Daten.' :
        cardId ? copy.noResults :
        hours ? 'Keine Git-Stände im gewählten Zeitraum.' :
        milestones ? 'Hier erscheint der erste Prüfstand, den das Team als Projektbasis übernimmt.' :
        'Hier erscheinen geteilte Prüfberichte, gemeinsame Tests und übernommene Projektstände.'}>
      {history.basesMissing && <p role="status">Die bisherigen Übernahmen konnten nicht geladen werden.</p>}
      {history.reportsMissing && <p role="status">Die gemeinsamen Prüfungen konnten nicht geladen werden.</p>}
      {history.partial && <p>Der Ausschnitt ist begrenzt. {milestones
        ? 'Bis zu 20 Übernahmen zu sichtbaren Karten werden angezeigt.'
        : 'Es werden nur Nachweise zu sichtbaren Karten und bis zu vier aktuelle Prüfberichte geladen.'}</p>}
      {!milestones && rows.length > 0 && <p>Die Uhrzeit bezieht sich auf den jeweiligen Nachweis. Git-Pushes werden hier nicht erfasst.</p>}
    </ChangelogList>
    {detail && <Receipt entry={detail} onOpenCard={onOpenCard} close={() => setSelected('')} />}
  </>;
}

function startTime(observedAt: string, hours: number) {
  return hours ? Date.parse(observedAt) - hours * 3_600_000 : -Infinity;
}

export function TeamChangelogView(props: TeamHistoryProps) {
  return <TeamHistoryPage {...props} view="changelog" />;
}

type PageProps = TeamHistoryProps & {
  view: TeamHistoryView;
  children?: (history: TeamHistory) => ReactNode;
};

export function TeamHistoryPage(props: PageProps) {
  return <History key={JSON.stringify([props.workspaceId, props.projectId, props.expectedMemberId, props.view])} {...props} />;
}

function History({ workspaceId, projectId, expectedMemberId, onOpenCard, cardId, view, children }: PageProps) {
  const tx = useWorkspaceText();
  const language = useUiLanguage();
  const t = projectActivityText[language];
  const milestones = view === 'milestones';
  const account = useRef(expectedMemberId);
  const validUntil = useRef<number | undefined>(undefined);
  const [history, setHistory] = useState<TeamHistory | null>();
  const [busy, setBusy] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [hours, setHours] = useState(0);
  const reload = () => setRefresh(value => value + 1);
  const runs = history?.runs.filter(run => (!cardId || run.cardId === cardId) && Date.parse(run.at) >= startTime(history.observedAt, hours)) ?? [];

  useEffect(() => {
    let generation = 0;
    let pending = false;
    let deadline: number | undefined;
    // A stalled poll must not leave a withdrawn summary or a previous reader's detail visible indefinitely.
    const expire = () => {
      generation++;
      pending = false;
      window.clearTimeout(deadline);
      deadline = undefined;
      validUntil.current = undefined;
      setHistory(null);
      setBusy(false);
    };
    async function read() {
      if (pending || document.hidden) return;
      pending = true;
      const request = ++generation;
      const started = Date.now();
      if (!milestones && deadline === undefined) {
        // A manual refresh cannot extend the previous snapshot's lifetime.
        const remaining = validUntil.current === undefined ? MEMBER_RUN_STALE_AFTER_MS : validUntil.current - started;
        if (remaining <= 0) setHistory(undefined);
        deadline = window.setTimeout(expire, remaining <= 0 ? MEMBER_RUN_STALE_AFTER_MS : remaining);
      }
      setBusy(true);
      try {
        const access = await historyAccess({ workspaceId, projectId, expectedMemberId: account.current });
        if (request !== generation) return;
        account.current = access.scope.expectedMemberId;
        // Remove a private preview or confirmation before awaiting potentially slow board reads.
        if (!access.canStartAgent) setHistory(current => current?.canStartAgent ? undefined : current);
        const page = await readTeamHistory(access, view, t);
        if (request !== generation) return;
        if (!milestones) {
          const age = Date.now() - started;
          if (age < 0 || age >= MEMBER_RUN_STALE_AFTER_MS || document.hidden) return expire();
          window.clearTimeout(deadline);
          validUntil.current = started + MEMBER_RUN_STALE_AFTER_MS;
          deadline = window.setTimeout(expire, MEMBER_RUN_STALE_AFTER_MS - age);
        }
        setHistory(page);
      } catch {
        if (request === generation) expire();
      } finally {
        if (request === generation) { pending = false; setBusy(false); }
      }
    }
    const visibility = () => { if (document.hidden && !milestones) expire(); else void read(); };
    void read();
    const timer = window.setInterval(read, 30_000);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('branchloom:team-base-changed', reload);
    return () => {
      generation++;
      window.clearTimeout(deadline);
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('branchloom:team-base-changed', reload);
    };
  }, [workspaceId, projectId, view, refresh, t, milestones]);

  return <section className="standard-page changelog-page team-history" data-view={view} aria-label={viewName(view, language)}>
    <div className="cl-heading">
      <div className="cl-title"><h2>{viewName(view, language)}</h2></div>
      <div className="changelog-controls"><div className="changelog-controls-primary">
        {!milestones && <label><select aria-label={tx('Zeitraum')} value={hours} onChange={event => setHours(Number(event.target.value))}>
          <option value="0">{tx('Alle Nachweise')}</option>
          <option value="24">{tx('Letzte 24 Stunden')}</option>
          <option value="168">{tx('Letzte 7 Tage')}</option>
        </select></label>}
        <button type="button" title={tx('Aktualisieren')} aria-label={tx('Aktualisieren')} className="secondary-button"
          disabled={busy} onClick={reload}><RefreshCw size={15} aria-hidden="true" /></button>
      </div></div>
    </div>
    {history ? <>
      <div className="changelog-source">
        {history.current && <div className="team-history-current">
          Aktuelle Teambasis · Revision {history.current.revision}
          <ChangelogRevision key={history.current.commit} hash={history.current.commit} />
        </div>}
        <span>Teamprojekt · Stand {fullTime(history.observedAt)}</span>
      </div>
      {children?.(history)}
      <div className={runs.length ? 'cl-columns' : 'team-history-only'}>
        <SharedHistory history={history} hours={hours} onOpenCard={onOpenCard} cardId={cardId} />
        {runs.length > 0 && <TeamChangelogRuns runs={runs} scope={history.scope} onOpenCard={onOpenCard}
          onDenied={() => { setHistory(null); reload(); }} />}
      </div>
    </> : busy ? <p role="status">{tx('Projektverlauf wird gelesen…')}</p>
      : <p className="changelog-error" role="alert">{tx('Projektzugriff nicht bestätigt. Prüfe die Teamverbindung und aktualisiere die Ansicht.')}</p>}
  </section>;
}

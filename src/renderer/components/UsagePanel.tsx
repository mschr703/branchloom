import { useEffect, useMemo, useState } from 'react';
import { useUiLanguage } from '../ui-language';
import type { ProjectSnapshot } from '../../shared/types';
import type { UsageSessionPage } from '../../shared/usage';
import { previousUsageStart, usageStart, type UsageMeasure, type UsagePage, type UsagePeriod } from '../usage-data';
import { usageFilterKeys, type UsageFilterKey } from '../usage-filter';
import { useTeamRuns } from '../use-team-runs';
import { useTeamUsage } from '../use-team-usage';
import { activityText } from './activity-language';
import { everyone, UsageRunnerSelect } from './UsageRuns';
import { UsageView, type UsageGroupKey } from './UsageView';
import { usageText } from './usage-language';

interface Props { snapshot: ProjectSnapshot; now: number; initialPeriod?: UsagePeriod; onShowAgent: (id: string, period: UsagePeriod) => void; onOpenWorkflow: (id: string) => void; onOpenCard: (id: string) => void; onOpenSession: (id: string, opener: HTMLElement) => void;
  /** Set for a project that is shared with a team. */
  workspaceId?: string;
  onOpenTeamRun?: OpenTeamRun }
/** Shows the reports of one run of a member. The viewer is named, so that another account never answers for them. */
export type OpenTeamRun = (run: { cardId: string; runId: string; memberId: string }) => void;

const ownMeasures: readonly UsageMeasure[] = ['tokens', 'cost', 'rate', 'runs', 'duration'];
const ownGroups: readonly UsageGroupKey[] = ['model', 'agent', 'card', 'effort', 'workflow'];
const allGroups: readonly UsageGroupKey[] = ['project', ...ownGroups];
const ownFilters = usageFilterKeys.filter(key => key !== 'project');
/** What the team can know about a run of someone else. */
export const teamMeasures: readonly UsageMeasure[] = ['runs', 'duration'];
export const teamGroups = (person: string): readonly UsageGroupKey[] => person === everyone ? ['agent', 'card'] : ['card'];
export const teamFilters: readonly UsageFilterKey[] = ['card', 'outcome'];

type LoadedPage = UsageSessionPage & { sessions: UsagePage['sessions']; projects: ReadonlyMap<string, string> };
/** Each project answers for itself. Without one answer there is no sum of all of them. */
async function loadPage(projectId: string, all: boolean, since: string): Promise<LoadedPage> {
  if (!all) return { ...await window.studio.usageSessions({ projectId, since }), projects: new Map() };
  const projects = await window.studio.projects();
  const pages = await Promise.all(projects.map(async project => ({ project, page: await window.studio.usageSessions({ projectId: project.id, since }) })));
  return { projects: new Map(projects.map(project => [project.id, project.name])), truncated: pages.some(({ page }) => page.truncated),
    sessions: pages.flatMap(({ project, page }) => page.sessions.map(session => ({ ...session, projectId: project.id }))),
    calls: pages.flatMap(({ page, project }) => (page.calls ?? []).map(call => ({ ...call, projectId: project.id }))) };
}

export function UsagePanel({ snapshot, now, initialPeriod = 7, onShowAgent, onOpenWorkflow, onOpenCard, onOpenSession, workspaceId, onOpenTeamRun }: Props) {
  const language = useUiLanguage();
  const t = activityText[language];
  const [period, setPeriod] = useState<UsagePeriod>(initialPeriod);
  const [all, setAll] = useState(false);
  /** Empty for the own device, one member, or everyone. */
  const [runner, setRunner] = useState('');
  const [loaded, setLoaded] = useState<{ scope: string; page: LoadedPage } | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const currentDay = new Date(now).toDateString();
  const scope = JSON.stringify([snapshot.project.id, all, period, currentDay]);
  const page = loaded?.scope === scope ? loaded.page : null;
  const sessionRevision = snapshot.sessions.map((item) => `${item.id}:${item.state}:${item.endedAt ?? ''}`).join('|');
  useEffect(() => {
    let active = true;
    setError(false);
    void loadPage(snapshot.project.id, all, previousUsageStart(Date.now(), period).toISOString())
      .then((result) => { if (active) setLoaded({ scope, page: result }); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [snapshot.project.id, all, period, scope, sessionRevision, retry]);
  const { team, missing, retry: retryTeam, loadOlder } = useTeamUsage(workspaceId, snapshot.project.id, runner !== '', usageStart(now, period).getTime());
  // The own device is the default and stays the fallback. It never waits for the team.
  const person = team && !missing ? runner : '';
  const teamRuns = useTeamRuns({ team, own: page, cards: snapshot.cards, now, period, person });
  const { people } = teamRuns;
  const source = person ? teamRuns.shown : page;
  const ownRuns = useMemo(() => new Set(page?.sessions.map(session => session.id)), [page]);
  const cardIds = useMemo(() => new Set(snapshot.cards.map(card => card.id)), [snapshot.cards]);
  const workflowIds = useMemo(() => new Set(snapshot.workflows.map(workflow => workflow.id)), [snapshot.workflows]);
  const chooseRunner = (next: string) => {
    if (missing) retryTeam();
    setRunner(next);
    if (next) setAll(false);
  };
  // Other people have no provider, model or tokens here. Each kind of view starts with its own figures and filters.
  return <UsageView key={person ? 'team' : 'own'} page={source} error={error} onRetry={() => setRetry(value => value + 1)}
    now={now} period={period} onPeriod={setPeriod} runners={person ? people : snapshot.agents} agents={snapshot.agents} projectId={snapshot.project.id}
    measures={person ? teamMeasures : ownMeasures} groupKeys={person ? teamGroups(person) : all ? allGroups : ownGroups} filterKeys={person ? teamFilters : all ? usageFilterKeys : ownFilters}
    scope={<>
      {!person && <div className="usage-switch" role="group" aria-label={usageText(language, 'scope')}>
        <button type="button" aria-pressed={!all} onClick={() => setAll(false)}>{usageText(language, 'thisProject')}</button>
        <button type="button" aria-pressed={all} onClick={() => setAll(true)}>{usageText(language, 'allProjects')}</button>
      </div>}
      {!all && team && people.length > 1 && <UsageRunnerSelect value={person} people={people} me={team.me} onChange={chooseRunner} own
        counts={teamRuns.counts} />}
    </>}
    notice={missing && <p className="usage-team-missing" role="status">{usageText(language, 'teamMissing')} <button type="button" className="secondary-button small" onClick={retryTeam}>{t.retry}</button></p>}
    team={person && team ? { me: team.me, person, onPerson: chooseRunner, members: team.members, local: ownRuns, loading: team.loading, onOlder: loadOlder,
      onOpenReports: run => onOpenTeamRun ? onOpenTeamRun({ cardId: run.cardId, runId: run.id, memberId: team.me }) : onOpenCard(run.cardId) } : undefined}
    methodNotes={[usageText(language, 'teamNote'), ...(person === everyone || person === team?.me ? [usageText(language, 'ownIncluded')] : [])]}
    compare={!person} calls={person ? undefined : page?.calls} projects={all ? page?.projects : undefined}
    cardIds={cardIds} workflowIds={workflowIds} onOpenCard={onOpenCard} onOpenWorkflow={onOpenWorkflow}
    onShowAgent={all ? undefined : id => onShowAgent(id, period)} onOpenSession={onOpenSession} />;
}

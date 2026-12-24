import { useEffect, useMemo, useState } from 'react';
import type { LocalTeamUsagePage } from '../../shared/usage';
import { useUiLanguage } from '../ui-language';
import { usageStart, type UsageMeasure, type UsagePage, type UsagePeriod } from '../usage-data';
import type { UsageFilterKey } from '../usage-filter';
import { useTeamRuns } from '../use-team-runs';
import { useTeamUsage } from '../use-team-usage';
import type { OpenTeamRun } from './UsagePanel';
import { teamFilters, teamGroups, teamMeasures } from './UsagePanel';
import { everyone, UsageRunnerSelect } from './UsageRuns';
import { UsageView, type UsageGroupKey } from './UsageView';
import { usageText } from './usage-language';

/** Nothing of this project lies on the own device. */
const noRuns: UsagePage = { sessions: [], truncated: false };
const measuredMeasures: readonly UsageMeasure[] = ['tokens', 'cost', 'rate', 'runs', 'duration'];
const measuredGroups: readonly UsageGroupKey[] = ['model', 'card', 'effort'];
const measuredFilters: readonly UsageFilterKey[] = ['provider', 'model', 'effort', 'card', 'outcome'];
const none = new Set<string>();

/** Usage of a shared project. Everybody sees who ran what and for how long, and only the own tokens and prices. */
export function SharedUsagePanel({ workspaceId, projectId, memberId, cards, canStartAgent, onOpenCard, onOpenTeamRun }: {
  workspaceId: string; projectId: string; memberId: string; cards: ReadonlyArray<{ id: string; title: string }>; canStartAgent: boolean;
  onOpenCard: (id: string) => void; onOpenTeamRun?: OpenTeamRun;
}) {
  const language = useUiLanguage();
  const [now, setNow] = useState(() => Date.now());
  const [period, setPeriod] = useState<UsagePeriod>(7);
  const [person, setPerson] = useState<string>(everyone);
  const [receipts, setReceipts] = useState<LocalTeamUsagePage | null>(null);
  const { team, missing, retry, loadOlder } = useTeamUsage(workspaceId, projectId, true, usageStart(now, period).getTime());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(timer); }, []);
  const latest = team?.history?.events.at(-1)?.sequence;
  useEffect(() => {
    if (!canStartAgent) return;
    let active = true;
    // The figures of the team do not depend on it. Without an answer the own runs stay unmeasured.
    void window.studio.localTeamUsage({ workspaceId, projectId, expectedMemberId: memberId })
      .then(page => { if (active) setReceipts(page); }).catch(() => undefined);
    return () => { active = false; };
  }, [workspaceId, projectId, memberId, canStartAgent, latest]);
  const { shown, people, counts } = useTeamRuns({ team, own: noRuns, receipts, cards, now, period, person });
  const cardIds = useMemo(() => new Set(cards.map(card => card.id)), [cards]);
  const measured = person === memberId;
  return <div className="standard-page"><UsageView page={shown} error={missing && !shown} onRetry={retry} now={now} period={period} onPeriod={setPeriod}
    runners={people} agents={[]} projectId={projectId} cardIds={cardIds} onOpenCard={onOpenCard} onOpenSession={() => undefined}
    measures={measured ? measuredMeasures : teamMeasures} groupKeys={measured ? measuredGroups : teamGroups(person)} filterKeys={measured ? measuredFilters : teamFilters}
    scope={team && people.length > 1 && <UsageRunnerSelect value={person} people={people} me={memberId} counts={counts} onChange={setPerson} />}
    team={{ me: memberId, person, onPerson: setPerson, members: team?.members ?? [], local: none, loading: team?.loading ?? false, onOlder: loadOlder, measured,
      onOpenReports: run => onOpenTeamRun ? onOpenTeamRun({ cardId: run.cardId, runId: run.id, memberId }) : onOpenCard(run.cardId) }}
    methodNotes={[usageText(language, 'teamNote')]} /></div>;
}

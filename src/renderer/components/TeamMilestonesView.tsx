import { useHistoryText } from './history-phrases-language';
import { TeamAgentSetupPanel } from './TeamAgentSetupPanel';
import { TeamHistoryPage, type TeamHistoryProps } from './TeamChangelogView';

/** Historical receipts never act as checkout targets. The setup panel independently
 * verifies the current project base and requires explicit confirmation on this device. */
export function TeamMilestonesView(props: TeamHistoryProps) {
  const t = useHistoryText();
  return <TeamHistoryPage {...props} view="milestones">{({ scope, canStartAgent, entries }) =>
    <div className="team-history-bases">
      {canStartAgent && <TeamAgentSetupPanel workspaceId={scope.workspaceId} projectId={scope.projectId}
        memberId={scope.expectedMemberId} />}
      {entries.length > 0 && <p>{t('Öffne einen Stand, um die zugehörigen Karten und Läufe zu sehen.')}
        {canStartAgent && <> {t('Auf diesem Gerät kannst du nur die aktuelle Teambasis übernehmen.')}</>}</p>}
    </div>}
  </TeamHistoryPage>;
}

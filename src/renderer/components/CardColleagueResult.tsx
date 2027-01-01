import { useMemo } from 'react';
import type { Card, ProjectSnapshot } from '../../shared/types';
import { useTeamResultText } from './team-result-language';
import { TeamResultAdoption, TeamResultNotice } from './TeamResultAdoption';

export type ColleagueResult = NonNullable<ProjectSnapshot['teamResults']>[string];

/** What a colleague handed over for a card of a project on this device. What waits for a decision comes first, otherwise the latest work. */
export function colleagueResult({ team, teamResults, sessions }: ProjectSnapshot, cardId: string): ColleagueResult | undefined {
  const result = team && teamResults?.[cardId];
  return result && (result.decision === null || !sessions.some(session => session.cardId === cardId && Date.parse(session.startedAt) > Date.parse(result.receivedAt))) ? result : undefined;
}

/** The strip on top of the card, as in a cloud project. An agent that works on the card right now has more to say. */
export function ColleagueResultNotice({ card, result, working, open, onOpen }: {
  card: Card; result: ColleagueResult | undefined; working: boolean; open: boolean; onOpen: () => void;
}) {
  const t = useTeamResultText();
  if (!result || working || (card.completedAt && result.decision !== null)) return null;
  return <TeamResultNotice key={result.transferId} name={result.memberName || t('Ein Mitglied')} decision={result.decision} open={open} onOpen={onOpen} />;
}

/** The same look, test and adoption as in a cloud project. The line of cards on this device keeps the records. */
export function CardColleagueResult({ snapshot, card, result, ownerMemberId, active, onChanged, onOpenCard }: {
  snapshot: ProjectSnapshot; card: Card; result: ColleagueResult; ownerMemberId?: string | null; active: boolean; onChanged: () => void; onOpenCard: (cardId: string) => void;
}) {
  const t = useTeamResultText(), workspaceId = snapshot.team!.workspaceId;
  const target = useMemo(() => ({ workspaceId, projectId: card.projectId, cardId: card.id, ...(ownerMemberId && { expectedMemberId: ownerMemberId }), transferId: result.transferId }),
    [workspaceId, card.projectId, card.id, ownerMemberId, result.transferId]);
  return <TeamResultAdoption localProject key={result.transferId} target={target} name={result.memberName || t('Ein Mitglied')} declined={result.decision === 'declined'} active={active} offline={false}
    onDecided={onChanged} onTakenBack={onChanged} onOpenCard={onOpenCard} />;
}

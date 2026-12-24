import { useEffect, useState } from 'react';
import type { TeamAgentScope } from '../../shared/team-agent-setup';
import type { TeamEarlierRun } from '../../shared/team-earlier-run';
import type { LanguagePreference } from '../language';
import { historyAccessDenied } from '../team-changelog';
import { HandoffFacts } from './RunHandoffPanel';
import { resultReviewText, type ResultTextKey } from './result-review-language';
import './run-handoff.css';

/** The report that a run of a member left on the team server, the same one that its card shows. */
export function TeamRunReport({ scope, cardId, cardRevision, runId, language }: {
  scope: Required<TeamAgentScope>; cardId: string; cardRevision: number; runId: string; language: LanguagePreference;
}) {
  const { workspaceId, projectId, expectedMemberId } = scope;
  const [found, setFound] = useState<TeamEarlierRun | ResultTextKey>();
  useEffect(() => {
    let current = true;
    void (async () => {
      const run = await window.studio.teamRunHandoff?.({ workspaceId, projectId, expectedMemberId, cardId, expectedRevision: cardRevision });
      // The server only hands out the last run. An earlier one must never get its words.
      return run?.runId === runId ? run : 'noTeamReport';
    })().catch((reason: unknown) => historyAccessDenied(reason) ? 'reportRights' : 'noTeamReport').then(result => { if (current) setFound(result); });
    return () => { current = false; };
  }, [workspaceId, projectId, expectedMemberId, cardId, cardRevision, runId]);

  if (!found) return null;
  if (typeof found === 'string') return <p className="result-quiet">{resultReviewText(language)(found)}</p>;
  return <>
    {!found.notes && <p className="result-quiet">{resultReviewText(language)('noReport')}</p>}
    <HandoffFacts notes={found.notes} git={found.git} />
  </>;
}

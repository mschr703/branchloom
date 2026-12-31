import { useEffect, useMemo, useRef, useState } from 'react';
import type { IntegrationItem } from '../shared/integration-queue';
import type { ProofCount } from '../shared/run-proof';
import type { TeamAgentScope } from '../shared/team-agent-setup';
import type { TeamEarlierRun } from '../shared/team-earlier-run';
import type { ActivityRow, ActivitySource } from './components/result-activity';
import { resultActivity } from './components/result-activity';
import { resultStage, type ResultFacts, type ResultStage } from './result-review';
import { historyAccessDenied, type TeamHistory } from './team-changelog';
import { useDeviceRuns } from './useDeviceRuns';
import { useResultPictures, type RunPictures } from './use-result-pictures';
import { unreadResults, useRunResults } from './use-run-results';
import type { ExplanationTarget } from './use-run-explanation';

export interface ResultCardSource extends ActivitySource {
  /** Changes with every refresh of the page. */
  version?: number;
  queue?: IntegrationItem[] | null;
  teamHistory?: TeamHistory;
}
/** What the team server has about a run, or why there is nothing to read. */
export type TeamRunRecord = TeamEarlierRun | 'noTeamReport' | 'reportRights';
export interface ResultCard {
  row: ActivityRow; facts: ResultFacts; stage: ResultStage;
  /** When a person marked the card as done, whatever its runs did. */
  completedAt?: string | null;
  /** Only for a run of a member, once the server has answered. */
  teamRecord?: TeamRunRecord;
  /** Only on the computer where the run worked, and only what was really photographed. */
  pictures?: RunPictures;
  /** How many of its points the run could show. */
  proof?: ProofCount;
  /** What an agent can put into plain words. Missing where this person may not read the report of a member. */
  explains?: ExplanationTarget;
}

/** A card that a person marked as done without any run. */
export interface CompletedCard { id: string; title: string; completedAt: string }

/** The server answers for one card at a time, so only the newest ones are asked for. */
const TEAM_RECORDS = 12;
type TeamRecordTarget = { scope: Required<TeamAgentScope>; cardId: string; revision: number; runId: string };

/** The reports that runs of members left on the team server. A report belongs to its run and is read once. */
function useTeamRecords(targets: TeamRecordTarget[]): ReadonlyMap<string, TeamRunRecord> {
  const [found, setFound] = useState<ReadonlyMap<string, TeamRunRecord>>(new Map());
  const answered = useRef(new Set<string>());
  const latest = useRef(targets);
  latest.current = targets;
  const key = targets.map(({ runId, revision }) => `${runId} ${revision}`).join('\n');
  useEffect(() => {
    let current = true;
    const keep = (runId: string, record: TeamRunRecord) => setFound(before => new Map(before).set(runId, record));
    void (async () => {
      for (const { scope: { workspaceId, projectId, expectedMemberId }, cardId, revision, runId } of latest.current) {
        if (!current || typeof window.studio.teamRunHandoff !== 'function') return;
        if (answered.current.has(runId)) continue;
        try {
          const run = await window.studio.teamRunHandoff({ workspaceId, projectId, expectedMemberId, cardId, expectedRevision: revision });
          answered.current.add(runId);
          // The server only hands out the last run. An earlier one must never get its words.
          keep(runId, run?.runId === runId ? run : 'noTeamReport');
        } catch (reason) {
          // A card that has just changed is read again with its new state. Whoever may not read reports is not asked again.
          if (!historyAccessDenied(reason)) { keep(runId, 'noTeamReport'); continue; }
          for (const target of latest.current) if (!answered.current.has(target.runId)) { answered.current.add(target.runId); keep(target.runId, 'reportRights'); }
        }
      }
    })();
    return () => { current = false; };
  }, [key]);
  return found;
}

/** Changes when a test of a card starts or ends, which no event tells. The first answer is only where it begins. */
function useTestNews(every?: number): number {
  const { overview } = useDeviceRuns(every);
  const first = useRef<string | null>(undefined);
  if (overview && first.current === undefined) first.current = overview.testedAt;
  return overview?.testedAt && overview.testedAt !== first.current ? Date.parse(overview.testedAt) : 0;
}

/** The latest run of every card with what the records say about it. `live` are the runs that have not ended. `brief` leaves out pictures and does not look for new tests. */
export function useResultCards(props: ResultCardSource, picked: string | null, brief = false) {
  const { projectId, snapshot, remote, teamHistory, queue } = props;
  const [adoptions, setAdoptions] = useState(0);
  const foreign = !!remote && (!teamHistory || teamHistory.scope.projectId !== projectId ||
    teamHistory.scope.workspaceId !== remote.workspaceId || teamHistory.scope.expectedMemberId !== remote.expectedMemberId);
  const visible = new Map(teamHistory?.resultCards.map(card => [card.id, card]));
  const { history } = resultActivity(props);
  const sessions = useMemo(() => new Map(snapshot?.sessions?.map(session => [session.id, session])), [snapshot?.sessions]);
  const seen = new Set<string>(), reviews = new Map<string, ActivityRow>();
  const newest = foreign ? [] : history.filter(row => {
    const { item } = row;
    if (item.canOpenCard === false || (remote && !visible.has(item.cardId)) || seen.has(item.cardId)) return false;
    // Whoever only read the work of the run before does not take its place.
    if (item.source === 'local' && item.state !== 'running' && item.sessionId && sessions.get(item.sessionId)?.review) {
      if (!item.superseded) reviews.set(item.cardId, row);
      return false;
    }
    if (item.superseded && !reviews.has(item.cardId)) return false;
    seen.add(item.cardId);
    return true;
  });
  const latest = [...newest, ...[...reviews.values()].filter(({ item }) => !seen.has(item.cardId))];
  for (const { item } of latest) seen.add(item.cardId);
  const live = latest.filter(({ item }) => item.state === 'running' || item.starting);
  const rows = latest.filter(({ item }) => item.state !== 'running');
  const version = (props.version ?? 0) + adoptions + useTestNews(remote || brief ? undefined : 5_000);
  const recorded = rows.flatMap(({ item }) => item.source === 'local' && item.sessionId ? [item.sessionId] : []);
  const results = useRunResults(projectId, recorded, version);
  const pictures = useResultPictures({ projectId, ...(remote?.expectedMemberId && { team: { workspaceId: remote.workspaceId, memberId: remote.expectedMemberId } }) },
    brief ? [] : rows.flatMap(({ item: { cardId, sessionId, runId } }) => { const id = remote ? runId : sessionId; return id ? [{ cardId, runId: id }] : []; }), version);
  // A team on this device keeps the reports of its members as well.
  const shared = props.feed?.pulse?.team, own = !remote && shared?.projectId === projectId && shared.workspaceId === snapshot?.team?.workspaceId ? shared : undefined;
  const reader = remote ? teamHistory?.scope : own, revisionOf = (cardId: string) => remote ? visible.get(cardId)?.revision : snapshot?.team?.revisions[cardId];
  const readable = ({ item }: ActivityRow) => !!reader && item.source === 'team' && item.state !== 'update' && !!item.runId && revisionOf(item.cardId) !== undefined && typeof window.studio.teamRunHandoff === 'function';
  const ended = rows.filter(readable);
  const targets = [...ended.filter(({ item }) => item.cardId === picked), ...ended.filter(({ item }) => item.cardId !== picked).slice(0, TEAM_RECORDS)]
    .map(({ item }) => ({ scope: reader!, cardId: item.cardId, revision: revisionOf(item.cardId)!, runId: item.runId! }));
  const records = useTeamRecords(targets);
  /** Every record that decides about a stage has been read, or cannot be. */
  const ready = (!recorded.length || typeof window.studio.runResults !== 'function' || results !== unreadResults) &&
    (typeof window.studio.teamRunHandoff !== 'function' || targets.every(({ runId }) => records.has(runId)));
  const cards = useMemo(() => new Map(snapshot?.cards.map(card => [card.id, card])), [snapshot?.cards]);
  const reviewOf = ({ cardId, sessionId }: ActivityRow['item']): ResultFacts['review'] => {
    const row = reviews.get(cardId), review = row?.item.sessionId && row.item.sessionId !== sessionId ? sessions.get(row.item.sessionId)?.review : undefined;
    return row && review && { verdict: review.verdict, agentName: row.item.agentName, at: row.item.at, report: row.report };
  };
  const all = rows.map((row): ResultCard => {
    const { item } = row;
    const shared = item.source === 'team' ? teamHistory?.entries.filter(entry => entry.links.some(link =>
      link.cardId === item.cardId && link.runId === item.runId)) : undefined;
    const result = item.sessionId ? results.get(item.sessionId) : undefined;
    const teamRecord = item.source !== 'team' ? undefined : readable(row) ? records.get(item.runId!) : 'noTeamReport';
    // On the device of the team everything that was handed over waits for the person at it.
    const last = item.source !== 'team' ? undefined : remote ? visible.get(item.cardId)?.lastResult : snapshot?.teamResults?.[item.cardId], received = last?.runId === item.runId ? last : undefined;
    const adopted = shared?.find(entry => entry.revision);
    const entered = received && !remote ? queue?.find(entry => entry.transferId === received.transferId && entry.state === 'integrated') : undefined;
    const facts: ResultFacts = { row, session: item.sessionId ? sessions.get(item.sessionId) : undefined, card: cards.get(item.cardId), result,
      notes: typeof teamRecord === 'object' ? teamRecord.notes ? { notes: teamRecord.notes } : undefined : result?.handoff,
      integration: item.source === 'local' ? queue?.find(entry => entry.cardId === item.cardId) : undefined,
      review: reviewOf(item),
      teamAdopted: shared && !!adopted, teamAdoptedAt: adopted?.at ?? (received && (entered ? Date.parse(entered.updatedAt) : teamHistory?.adoptedAt.get(received.transferId))), teamCheckFailed: shared?.find(entry => !entry.revision)?.tone === 'failed',
      ...(received && { handedOver: { ...received, mine: !remote || !!teamHistory?.decidesResults } }) };
    const inTeam = !!remote || item.source === 'team', asking = remote ?? own, runId = inTeam ? item.runId : item.sessionId ?? item.runId;
    const team = inTeam && asking?.expectedMemberId ? { workspaceId: asking.workspaceId, memberId: asking.expectedMemberId } : undefined;
    const explains = !runId || item.state === 'update' || teamRecord === 'reportRights' || inTeam !== !!team || typeof window.studio.runExplanation !== 'function' ? undefined
      : { projectId, cardId: item.cardId, runId, ...(team && { team, revision: revisionOf(item.cardId) }) };
    const proof = item.source === 'local' && item.sessionId ? snapshot?.proofCounts?.[item.cardId] : undefined;
    return { row, facts, stage: resultStage(facts), teamRecord, explains, pictures: pictures.get(item.cardId), proof: proof?.sessionId === item.sessionId ? proof : undefined, completedAt: (remote ? visible : cards).get(item.cardId)?.completedAt };
  });
  const onBoard = remote ? [...visible.values()] : [...cards.values()].filter(card => card.projectId === projectId && !card.archivedAt);
  const byHand = foreign ? [] : onBoard.flatMap(({ id, title, completedAt }): CompletedCard[] => completedAt && !seen.has(id) ? [{ id, title, completedAt }] : []);
  return { foreign, ready, history, all, live, byHand, cards, adopted: () => setAdoptions(value => value + 1) };
}

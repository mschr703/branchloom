import { useState } from 'react';
import type { SessionRunEvidence } from '../shared/session-evidence';
import type { AgentFeedItem } from './agent-feed-types';
import { readConfirmedProject, type TeamReadScope } from './components/useTeamProjectRead';

export const pulseLevels = ['quiet', 'balanced', 'live'] as const;
export type PulseLevel = typeof pulseLevels[number];
const preferenceKey = 'branchloom:manager-notices:v1';

export function useManagerPulseLevel() {
  const [level, setLevel] = useState<PulseLevel>(() => {
    try {
      const value = localStorage.getItem(preferenceKey);
      if (value === 'quiet' || value === 'live') return value;
    } catch { /* Use the default until this session ends. */ }
    return 'balanced';
  });
  const [temporary, setTemporary] = useState(false);
  function choose(next: PulseLevel) {
    setLevel(next);
    try { localStorage.setItem(preferenceKey, next); setTemporary(false); }
    catch { setTemporary(true); }
  }
  return { level, choose, temporary };
}

export const needsAttention = (item: AgentFeedItem) =>
  !item.superseded && !!(item.questionId || item.stuck || item.checkFailed || item.state === 'attention');
export const completed = (item: AgentFeedItem) => item.state === 'finished' || item.state === 'integrated';

export function canReact(item: AgentFeedItem, local: boolean, teamUnavailable: boolean) {
  return item.canOpenCard !== false && !item.superseded && !item.questionId && !item.limit && !item.stuck &&
    (item.source === 'team' ? !!item.runId && !teamUnavailable : !!item.sessionId && local) &&
    (completed(item) || needsAttention(item) || item.state === 'stopped' || item.state === 'running');
}

// Neither command activity nor a device heartbeat establishes progress. Use only a
// recent, completed event from this very run. No report, path or log is projected.
export function liveProgress(item: AgentFeedItem, evidence: SessionRunEvidence[], now: number) {
  if (item.source !== 'local' || !item.sessionId || item.state !== 'running' || needsAttention(item) || item.superseded) return;
  const receipt = evidence.find(row => row.projectId === item.projectId && row.cardId === item.cardId &&
    row.sessionId === item.sessionId && (!row.launch || row.launch.sessionId === item.sessionId));
  for (const event of receipt?.recentEvents ?? []) {
    const time = Date.parse(event.at);
    if (!(time >= Date.parse(item.at) && time <= now && now - time <= 45_000)) continue;
    if (event.kind === 'file-change' && event.result === 'completed' && event.fileCount && event.fileCount > 0)
      return { time, kind: 'changesReported' as const };
    if (event.kind === 'turn-completed' && (event.result === null || event.result === 'completed'))
      return { time, kind: 'responseReceived' as const };
  }
}

function priority(item: AgentFeedItem) {
  return needsAttention(item) ? 0 : completed(item) || item.state === 'stopped' ? 1 : 2;
}

export function acceptsNotice(item: AgentFeedItem, level: PulseLevel) {
  return !item.superseded && priority(item) <= pulseLevels.indexOf(level);
}

/** Keep the old single-check key. Only the complete ID set or a confirmed review
 * transition can change the evidence key, never free text, URLs or heartbeats. */
export function eventEvidence(item: AgentFeedItem) {
  if (item.source === 'team') return item.reviewMovedAt;
  return item.qaReportIds && item.qaReportIds.length > 1 ? item.qaReportIds : item.qaReportId;
}

export function noticeKey(item: AgentFeedItem) {
  return JSON.stringify([item.source, item.projectId, item.id, item.state, item.questionId, eventEvidence(item), item.stuck?.since]);
}

/** Show a card once in the compact notice. Keep every distinct source for follow-ups. */
export function groupUpdates(items: AgentFeedItem[]) {
  const groups = new Map<string, AgentFeedItem[]>();
  const seen = new Set<string>();
  const ranked = items.filter(item => !item.superseded)
    .sort((a, b) => priority(a) - priority(b) || Date.parse(b.at) - Date.parse(a.at));
  for (const item of ranked) {
    const event = noticeKey(item);
    if (seen.has(event)) continue;
    seen.add(event);
    const key = JSON.stringify([item.projectId, item.cardId]);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.values()];
}

/** Check topic mutes and the team's initiative only for a new batch, never on every board poll. */
export async function allowedTeamNotices(target: Required<TeamReadScope>, items: AgentFeedItem[]) {
  const { data } = await readConfirmedProject(target, async (scope, { project }) => {
    if (project.archived) return [];
    const [muted, manager] = await Promise.all([
      window.studio.listTeamTopicMutes(scope),
      window.studio.teamManagerSettings(scope.workspaceId, scope.expectedMemberId),
    ]);
    if (manager.workspaceId !== scope.workspaceId) return [];
    const level = manager.initiative === 'attentive' ? 'live' : manager.initiative;
    return items.filter(item => item.source === 'team' && item.projectId === scope.projectId &&
      !muted.includes(item.cardId) && acceptsNotice(item, level)).map(noticeKey);
  });
  return data;
}

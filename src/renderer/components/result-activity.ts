import type { ProjectSnapshot } from '../../shared/types';
import type { TeamAgentScope } from '../../shared/team-agent-setup';
import type { AgentFeedItem } from '../agent-feed-types';
import type { AgentFeed } from '../use-agent-feed';
import type { LanguagePreference } from '../language';
import { completed, liveProgress, needsAttention } from '../manager-pulse';
import { teamCardNumbers } from '../team-card-numbers';
import { agentKindName } from './AgentIdentity';
import { feedCopy, reportTeaser } from './agent-feed-copy';

export interface ActivitySource {
  projectId: string;
  language: LanguagePreference;
  snapshot: ProjectSnapshot | null;
  remote?: TeamAgentScope;
  items: AgentFeedItem[];
  feed?: AgentFeed;
}

const labels = {
  table: ['Tabelle', 'Table', 'Tableau', '表格', 'Таблица'],
  history: ['Verlauf', 'History', 'Historique', '历史记录', 'История'],
  timeline: ['Agentenverlauf', 'Agent history', 'Historique des agents', '智能体历史记录', 'История агентов'],
  card: ['Karte', 'Card', 'Carte', '卡片', 'Карточка'],
  latest: ['Letzte Meldung', 'Latest update', 'Dernière activité', '最新消息', 'Последнее событие'],
  result: ['Ergebnis', 'Result', 'Résultat', '结果', 'Результат'],
  finished: ['Abgeschlossen', 'Completed', 'Terminés', '已结束', 'Завершено'],
  last: ['Zuletzt', 'Latest', 'Dernier', '最近', 'Последнее'],
  ask: ['Nachfragen', 'Ask a follow-up', 'Poser une question', '追问', 'Уточнить'],
  details: ['Details', 'Details', 'Détails', '详情', 'Подробности'],
} satisfies Record<string, [string, string, string, string, string]>;

const index = { de: 0, en: 1, fr: 2, 'zh-CN': 3, ru: 4 } as const;

export const activityCopy = (language: LanguagePreference) => (key: keyof typeof labels) => labels[key][index[language]];

/** Use the same scoped, projected events as the agent feed. Never read a terminal transcript
 * or substitute a local report for a shared status, even on a linked host. */
export function resultActivity({ projectId, language, snapshot, remote, items, feed }: ActivitySource) {
  const local = !remote && snapshot?.project.id === projectId ? snapshot : null;
  const team = feed?.pulse?.team;
  const workspace = remote?.workspaceId ?? local?.team?.workspaceId;
  const shared = team && !feed?.unavailable && !feed?.loading && team.projectId === projectId &&
    workspace === team.workspaceId && (!remote || remote.projectId === projectId &&
      (!remote.expectedMemberId || remote.expectedMemberId === team.expectedMemberId));
  const cards = new Set(local?.cards.filter(card => card.projectId === projectId && !card.archivedAt).map(card => card.id));
  const sessions = new Map(local?.sessions?.filter(session => session.projectId === projectId).map(session => [session.id, session]));
  const providers = new Map(local?.agents?.map(agent => [agent.id, agent.kind]));
  const evidence = new Map(feed?.evidence.filter(row => row.projectId === projectId &&
    (!row.launch || row.launch.sessionId === row.sessionId)).map(row => [row.sessionId, row]));
  const t = feedCopy(language);
  const now = Date.now();
  const events = items.flatMap(item => {
    if (item.projectId !== projectId || !Number.isFinite(Date.parse(item.at))) return [];
    const session = item.source === 'local' && item.sessionId ? sessions.get(item.sessionId) : undefined;
    if (item.source === 'team') {
      if (!shared || !item.runId) return [];
    } else if (!session || session.cardId !== item.cardId || !cards.has(item.cardId) ||
      (item.state === 'running') !== (session.state === 'running') ||
      (item.state === 'running' && session.endedAt)) return [];

    const receipt = session && evidence.get(session.id);
    const proof = receipt?.cardId === item.cardId ? receipt : undefined;
    const kind = proof?.launch?.agentKind ?? (session && providers.get(session.agentId));
    const provider = kind ? agentKindName(kind, language) : t(item.source === 'team' ? 'team' : 'local');
    const question = !!session && !!item.questionId && !item.superseded && item.state === 'running';
    const live = !item.superseded && item.state === 'running' && !needsAttention(item);
    const progress = live && proof ? liveProgress(item, [proof], now) : undefined;
    const at = progress ? new Date(progress.time).toISOString() : item.at;
    const report = session && completed(item) ? item.report?.trim() : undefined;
    const status = question ? item.label : item.checkFailed ? t('checkFailed') : progress
      ? t(progress.kind === 'changesReported' ? 'file-change' : 'turn-completed')
      : item.source === 'team' && item.detail ? item.detail : item.limit ?? item.stuck ? item.label + ' · ' + (item.limit ?? item.stuck!.text) : item.label;
    const ended = !needsAttention(item) && (completed(item) || item.state === 'stopped');
    const result = item.commit && proof?.gitResult?.git.head === item.commit ? proof.gitResult : undefined;
    const start = proof?.launch?.git;
    // The full set of differences is comparable only against the same starting
    // commit in the same checkout. A truncated receipt can still list examples.
    const base = result && start?.head && start.scope === result.git.scope &&
      start.scope === (session?.worktreePath ? 'card-worktree' : 'project') &&
      result.truncated === false && result.fileCount === result.files.length
      ? { head: start.head, checkout: session?.worktreePath ?? null, files: result.files } : undefined;
    return [{ item, kind, provider, at, report, status, question, live, ended, files: result?.files,
      fileCount: result?.fileCount, base, draft: !!session?.worktreePath }];
  }).sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const numbers = teamCardNumbers([...new Set(events.map(row => row.item.cardId))].map(id => ({ id })));
  const history = events.map(row => ({ ...row, number: numbers.get(row.item.cardId)! }));
  const current = history.filter(row => !row.item.superseded);
  const priority = (row: typeof current[number]) => row.question ? 0 : needsAttention(row.item) ? 1 : 2;
  return {
    history,
    active: current.filter(row => !row.ended).sort((a, b) => priority(a) - priority(b)),
    finished: current.filter(row => row.ended),
  };
}

export type ActivityRow = ReturnType<typeof resultActivity>['history'][number];

export function activitySummary({ item, report, status }: ActivityRow) {
  return report && !item.checkFailed ? reportTeaser(report) || status : status;
}

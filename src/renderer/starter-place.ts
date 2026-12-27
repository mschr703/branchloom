import type { ColumnPlanEntry, ColumnPlanReceipt } from '../shared/column-plan';
import type { RoleScope } from '../shared/custom-roles';
import type { DesignCheckSettingsView } from '../shared/design-check';
import type { GitDefaultsView } from '../shared/git-defaults';
import { queueTakesFrom } from '../shared/queue-route';
import type { StarterCards } from '../shared/starter-pack';
import { AGENT_RULES } from '../shared/team-agent-context';

/** What a project already has, and how to add to it. `null`: this person may not change that part here. */
export interface StarterPlace {
  /** Only columns where a new card starts nobody. */ columns: { id: string; name: string }[];
  cards: { titles: string[]; /** Somebody has to be allowed to plan the order. */ order: boolean } | null;
  work: StarterCards;
  canChooseStudio: boolean;
  rules: { bodies: string[]; add: (rules: string[]) => Promise<unknown> } | null;
  /** Why the rules of the team could not be read. */ rulesProblem?: unknown;
  purposes: { columns: ColumnPlanEntry[]; save: (columns: ColumnPlanEntry[]) => Promise<ColumnPlanReceipt> } | null;
  git: GitDefaultsView | null;
  check: DesignCheckSettingsView | null;
}

const entry = ({ id, name, purpose, symbol, tint }: { id: string; name: string } & Partial<ColumnPlanEntry>): ColumnPlanEntry =>
  ({ id, name, purpose: purpose ?? '', symbol: symbol ?? 'default', tint: tint ?? 'default' });

async function ownPlace(projectId: string): Promise<StarterPlace> {
  const { studio } = window;
  const [snapshot, rules, git, check, work] = await Promise.all([studio.snapshot(projectId), studio.reviewRules(projectId),
    // A folder without Git or without a package has nothing to set there.
    studio.gitDefaults(projectId).catch(() => null), studio.designCheck({ action: 'settings', projectId }).catch(() => null), studio.starterCards({ projectId, action: 'read' })]);
  const columns = [...snapshot.columns].sort((a, b) => a.position - b.position), { columnOrderRevision: expectedOrder } = snapshot;
  return { work, canChooseStudio: true, git, check, columns: columns.filter(column => !column.autoStart && !queueTakesFrom(snapshot.queue.state, column)).map(({ id, name }) => ({ id, name })),
    cards: { titles: snapshot.cards.filter(card => !card.archivedAt).map(({ title }) => title), order: true },
    rules: { bodies: rules.map(({ body }) => body), add: rules => studio.addStarterRules({ projectId, rules }) },
    purposes: expectedOrder ? { columns: columns.map(entry), save: columns => studio.applyColumnPlan({ projectId, workspaceId: snapshot.team?.workspaceId ?? null, expectedOrder, columns }) } : null };
}

async function cloudPlace({ projectId, team }: RoleScope & { team: NonNullable<RoleScope['team']> }): Promise<StarterPlace> {
  const { studio } = window, scope = { projectId, workspaceId: team.workspaceId, expectedMemberId: team.expectedMemberId };
  let rulesProblem: unknown;
  const [board, { member, projects }, work, rules] = await Promise.all([studio.teamBoard(scope), studio.teamWorkspace(team.workspaceId), studio.starterCards({ projectId, team, action: 'read' }),
    // Only somebody who may start agents reads them.
    studio.teamAgentRules(scope).catch((reason: unknown) => { rulesProblem = reason; return null; })]);
  const found = projects.find(({ id }) => id === projectId), rights = found?.archived ? undefined : found, leads = ['owner', 'admin'].includes(member.role) && !!rights?.canAcceptPlan;
  const { columnOrderRevision: expectedOrder } = board;
  return { work, canChooseStudio: !!rights?.canStartAgent, git: null, check: null, columns: board.columns.filter(column => !column.startsAgent && !queueTakesFrom(board.queueState, column)).map(({ id, name }) => ({ id, name })),
    cards: leads && rights?.canStartAgent ? { titles: board.cards.map(({ title }) => title), order: rights.canManageTask } : null,
    rules: rules && rights && member.role === 'owner' ? { bodies: rules.rules.map(({ body }) => body), add: async added => {
      if (rules.rules.length + added.length > AGENT_RULES) throw new Error('Mehr als 30 Regeln gehen nicht in ein Projekt. Entferne zuerst eine.');
      return studio.setTeamAgentRules({ ...scope, expectedRevision: rules.revision, rules: [...added.map(body => ({ body, enabled: true })), ...rules.rules] });
    } } : null,
    ...(member.role === 'owner' && { rulesProblem }),
    purposes: board.supportsColumnPlan && expectedOrder && leads && rights?.canManageTask
      ? { columns: board.columns.map(entry), save: columns => studio.applyTeamColumnPlan({ ...scope, expectedOrder, columns }) } : null };
}

export const readStarterPlace = ({ projectId, team }: RoleScope): Promise<StarterPlace> => team ? cloudPlace({ projectId, team }) : ownPlace(projectId);

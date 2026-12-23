import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import type { AgentKind, TeamAgentSetting } from '../shared/team-card-agent';
import { sameTeamAgent } from '../shared/team-card-agent';
import type { AgentPreset, ColumnEffort } from '../shared/types';
import { agentKindName } from './components/AgentIdentity';
import { levelName } from './components/AgentSetup';
import type { LanguagePreference } from './language';

export interface TeamAgentView {
  source: 'card' | 'column';
  setting: TeamAgentSetting;
  /** The agent of the column whose place a fixed one takes. */
  replaces: TeamAgentSetting | null;
  columnName: string;
}

/** What the team set for this card in its own or another column. Null leaves the choice to the person who starts. */
export function teamAgentOf(board: { columns: Pick<CollaborativeTeamBoard['columns'][number], 'id' | 'name' | 'agent'>[] }, card: Pick<CollaborativeTeamBoard['cards'][number], 'agent' | 'columnId'>,
  columnId = card.columnId): TeamAgentView | null {
  const column = board.columns.find(item => item.id === columnId);
  const own = column?.agent ?? null, setting = card.agent ?? own;
  return setting && { source: card.agent ? 'card' : 'column', setting, columnName: column?.name ?? '',
    replaces: card.agent && own && !sameTeamAgent(card.agent, own) ? own : null };
}

export const teamAgentName = (language: LanguagePreference, { kind, model, effort }: TeamAgentSetting): string =>
  [agentKindName(kind, language), model, effort && levelName(effort, language)].filter(Boolean).join(' · ');

export interface MemberStart {
  profile: AgentPreset | undefined;
  /** The program that the card wants and this device has no profile for. */
  missing: AgentKind | null;
  /** The program that the card wants and this device has more than one profile for. The person picks one. */
  several: AgentKind | null;
  /** The person deliberately starts another program than the fixed one. */
  differs: boolean;
  model: string;
  effort: ColumnEffort | '';
}

/**
 * The own profile for a start on this device. `chosen` is a deliberate choice for this card only.
 * A fixed agent never gives way to another program by itself. A column only recommends, so the saved habit stays.
 */
export function memberStart(agents: readonly AgentPreset[], preferred: string | null, chosen: string | null, shared: TeamAgentView | null): MemberStart {
  const fitting = shared ? agents.filter(item => item.kind === shared.setting.kind) : [];
  const habit = agents.find(item => item.id === preferred);
  const only = fitting.length === 1 ? fitting[0] : undefined;
  const fixed = shared?.source === 'card';
  const profile = agents.find(item => item.id === chosen)
    ?? (fixed ? fitting.find(item => item.id === preferred) ?? only : preferred ? habit : only);
  const same = Boolean(profile && shared && profile.kind === shared.setting.kind);
  return { profile, missing: fixed && !fitting.length ? shared!.setting.kind : null, several: fixed && !profile && fitting.length > 1 ? shared!.setting.kind : null, differs: Boolean(fixed && profile && !same),
    model: same ? shared!.setting.model ?? '' : '', effort: same ? shared!.setting.effort ?? '' : '' };
}

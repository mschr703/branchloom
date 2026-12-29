import { randomUUID } from 'node:crypto';
import { specialistRoles } from '../shared/card-specialists';
import type { ProjectRole, RoleDraft, RoleLibrary } from '../shared/custom-roles';
import type { AgentPreset } from '../shared/types';
import type { ReviewerLevel } from '../shared/design-review';
import { assertSafeModelContext } from './sensitive-content';
import type { StudioStore } from './store';
import { isVisualReviewer } from './visual-review-cli';
import { advisorLevels } from './text-advisor';

export { isVisualReviewer };

/** The board asks for a short isolated Codex opinion. Recheck a saved choice against the current profile and catalog at dispatch. */
export function checkedRoleLevel(agent: AgentPreset, level: ReviewerLevel): ReviewerLevel {
  if (!level || !isVisualReviewer(agent) ||
    (level.model !== null && (typeof level.model !== 'string' || !isVisualReviewer({ ...agent, model: level.model }))) ||
    (level.effort !== null && !advisorLevels()({ kind: agent.kind, model: level.model ?? agent.model })?.includes(level.effort)))
    throw Error('Check role settings');
  return { model: level.model, effort: level.effort };
}
export function checkedRole(store: StudioStore, input: RoleDraft, library: RoleLibrary, shared: boolean, owner: boolean): ProjectRole {
  if (typeof input?.name !== 'string' || !input.name.trim() || input.name.length > 64 ||
    typeof input.mission !== 'string' || !input.mission.trim() || input.mission.length > 1400 ||
    /[\0\r\n]/.test(input.name) || input.mission.includes('\0') ||
    !library.agents.some(agent => agent.id === input.agentId && (input.level === undefined || !shared && agent.canConsult)) ||
    !['manual','context','required'].includes(input.mode) || (shared && input.mode === 'required') ||
    ![null,'design','disclosure'].includes(input.advisor) ||
    (input.advisor && (!shared || !owner || input.mode !== 'context')) ||
    !Array.isArray(input.skills) || input.skills.length > specialistRoles.length ||
    input.skills.some(role => !library.available.includes(role)) ||
    !Array.isArray(input.tools) || input.tools.length > 2 || (shared && input.tools.length > 0) ||
    input.tools.some(tool => tool !== 'proof' && tool !== 'replay') ||
    (input.id !== undefined && !library.roles.some(role => role.id === input.id))) throw Error('Check role settings');
  if (library.roles.some(role => role.id !== input.id && (role.agentId === input.agentId ||
    role.name.toLowerCase() === input.name.trim().toLowerCase() || (input.advisor && role.advisor === input.advisor))))
    throw Error('Duplicate role assignment');
  assertSafeModelContext([{ field: 'Role', text: input.name + '\n' + input.mission }]);
  const level = input.level === undefined ? undefined : checkedRoleLevel(store.agent(input.agentId), input.level);
  return { id: input.id ?? randomUUID(), name: input.name.trim(), mission: input.mission.trim(),
    ...(level && (level.model || level.effort) && { level }),
    mode: input.mode, advisor: input.advisor, agentId: input.agentId,
    tools: [...new Set(input.tools)], skills: [...new Set(input.skills)] };
}

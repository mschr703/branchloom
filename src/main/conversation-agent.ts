import type { ConversationProfile, ConversationScope } from '../shared/conversation-agent';
import type { StudioStore } from './store';
import type { TeamRemoteClient } from './team-remote-client';
import { resolveAgentLauncher } from './agent-launcher';
import { canAdvise } from './advice-call';
import { claudeEnvironment } from './claude-call';
import { reviewSkills } from './review-skills';
import { isTextAdvisor } from './text-advisor';
import { isolatedReviewerLauncher } from './visual-review-cli';

export const ONLY_CODEX = 'Bilder malt nur Codex. Wähle zuerst einen Agenten mit Codex.';
const invalid = 'Dieses Gespräch gehört zu einem anderen Projekt oder Teamkonto.';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function status(lookup: () => unknown): ConversationProfile['codexStatus'] {
  try { return lookup() ? 'found' : 'missing'; }
  catch { return undefined; }
}
const claudeLauncher = () => resolveAgentLauncher('claude', claudeEnvironment());

/** Check only the first-run commands. Never spawn a CLI or inspect profile-specific paths here. */
export const standardPrograms = (): Pick<ConversationProfile, 'codexStatus' | 'claudeStatus'> =>
  ({ codexStatus: status(() => resolveAgentLauncher('codex')), claudeStatus: status(claudeLauncher) });

function key(scope: ConversationScope) {
  const { projectId, role, team } = scope;
  if (!uuid.test(projectId) || !['design', 'ideas', 'create', 'picture'].includes(role) ||
    team !== undefined && (!team || !uuid.test(team.workspaceId) || !uuid.test(team.expectedMemberId)))
    throw new Error(invalid);
  return 'conversation-agent/' + JSON.stringify([projectId, role, team?.workspaceId, team?.expectedMemberId]);
}

/** Caller must already have checked access to this project and member. Never replace a disabled override silently. */
export function conversationProfile(store: StudioStore, scope: ConversationScope): ConversationProfile {
  const record = store.db.prepare('SELECT value_json FROM settings WHERE key = ?').get(key(scope)) as { value_json: string } | undefined;
  const general = store.workflowAgentSettings();
  // Whoever answers questions may be a program that cannot make pictures.
  const workflow = scope.role !== 'picture' || general.agentId && store.agent(general.agentId).kind === 'codex' ? general : { agentId: null, model: null, effort: null };
  const overrideId = record ? JSON.parse(record.value_json) as string : null;
  const settings = overrideId ? { agentId: overrideId, model: null, effort: null } : workflow;
  return { settings, overrideId, workflowId: workflow.agentId };
}

/** The coordinator only rechecks project access. The choice lives on this device. */
export async function conversationAgent(store: StudioStore, remote: TeamRemoteClient, scope: ConversationScope,
  choice?: string | null): Promise<ConversationProfile> {
  const id = key(scope);
  const { projectId, role, team } = scope;
  if (!team) store.project(projectId);
  else {
    const session = await remote.checkoutSession(team.workspaceId);
    if (session.memberId !== team.expectedMemberId) throw new Error(invalid);
    if (role === 'design') {
      const current = await remote.teamDesign({ projectId, ...team }, undefined, session);
      if (!current.ownerGuide || current.memberId !== team.expectedMemberId) throw new Error(invalid);
    } else {
      const workspace = await remote.workspace(team.workspaceId);
      if (workspace.member.id !== team.expectedMemberId || !workspace.projects.some(project => project.id === projectId)) throw new Error(invalid);
    }
    await remote.checkoutSession(team.workspaceId, session);
  }
  let designSkill: ConversationProfile['designSkill'];
  if (role === 'design' && reviewSkills(store, { projectId, team }).active.some(item => item.role === 'design')) {
    const agents = store.agents();
    const workflow = store.workflowAgentSettings();
    const fallback = agents.find(agent => agent.id === workflow.agentId);
    const eligible = agents.filter(isTextAdvisor).map(agent => agent.id);
    const inherited = fallback && isTextAdvisor({ ...fallback, model: workflow.model ?? fallback.model }) ? fallback.id : null;
    const missing = ([['codex', isolatedReviewerLauncher], ['claude', claudeLauncher]] as const)
      .flatMap(([kind, lookup]) => status(() => lookup()) === 'found' ? [] : [kind]);
    designSkill = { eligible, inherited, missing };
    const chosen = choice === null ? inherited : eligible.find(id => id === choice);
    const kind = agents.find(agent => agent.id === chosen)?.kind;
    if (choice !== undefined && (!chosen || missing.some(item => item === kind)))
      throw new Error('Für den Design-Skill ist ein verfügbares Standardprofil mit Codex oder Claude Code erforderlich.');
  }
  if (choice === null) store.db.prepare('DELETE FROM settings WHERE key = ?').run(id);
  else if (choice !== undefined) {
    const agent = typeof choice === 'string' && store.agent(choice);
    if (!agent || !canAdvise(agent)) throw new Error('Wähle ein aktives Profil mit Codex oder Claude Code.');
    if (role === 'picture' && agent.kind !== 'codex') throw new Error(ONLY_CODEX);
    store.db.prepare('INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json')
      .run(id, JSON.stringify(agent.id));
  }
  return { ...conversationProfile(store, scope), ...standardPrograms(), ...(designSkill && { designSkill }) };
}

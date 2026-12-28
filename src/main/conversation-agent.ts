import { tunedRoles, type ConversationChoice, type ConversationProfile, type ConversationScope } from '../shared/conversation-agent';
import { deviceManagerEfforts } from '../shared/device-manager';
import type { AgentPreset, WorkflowAgentSettings } from '../shared/types';
import type { StudioStore } from './store';
import type { TeamRemoteClient } from './team-remote-client';
import { resolveAgentLauncher } from './agent-launcher';
import { canAdvise } from './advice-call';
import { claudeEnvironment } from './claude-call';
import { reviewSkills } from './review-skills';
import { advisorLevels, isTextAdvisor } from './text-advisor';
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
  if (!uuid.test(projectId) || !['design', 'ideas', 'create', 'picture', 'build'].includes(role) ||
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
  const saved = record ? JSON.parse(record.value_json) as string | WorkflowAgentSettings : null;
  const settings = typeof saved === 'string' ? { agentId: saved, model: null, effort: null } : saved ?? workflow;
  return { settings, overrideId: saved && settings.agentId, workflowId: workflow.agentId };
}

/** The model and the level the person chose with the agent. Nothing means that its own profile decides. */
function tuning(role: ConversationScope['role'], { model, effort }: Pick<ConversationChoice, 'model' | 'effort'>): Pick<ConversationChoice, 'model' | 'effort'> | null {
  const own = typeof model === 'string' ? model.trim() : '', level = effort ?? null;
  if (!own && !level) return null;
  if (!tunedRoles.includes(role) || own.length > 200 || level && !(deviceManagerEfforts as readonly unknown[]).includes(level)) throw new Error('Dieses Modell oder diese Stufe geht hier nicht.');
  return { model: own || null, effort: level };
}

/** Check the effective model on save and again before dispatch. Old device defaults
 * still belong to the workflow and are validated by their own selection path. */
export function requireDesignLevel(agent: AgentPreset, settings: Pick<ConversationChoice, 'model' | 'effort'>) {
  const effort = settings.effort;
  if (effort && !advisorLevels()({ kind: agent.kind, model: settings.model ?? agent.model })?.some(level => level === effort))
    throw new Error('Diese Denkstufe ist für das Modell nicht mehr bestätigt. Prüfe Modell und Stufe.');
}

/** The coordinator only rechecks project access. The choice lives on this device. */
export async function conversationAgent(store: StudioStore, remote: TeamRemoteClient, scope: ConversationScope,
  choice?: string | null, how: Pick<ConversationChoice, 'model' | 'effort'> = {}): Promise<ConversationProfile> {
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
    const own = tuning(role, how);
    // Skill conversations always use the restricted launcher. Validate the final
    // model as well as the profile before replacing a working selection.
    if (designSkill && !isTextAdvisor({ ...agent, model: own?.model ?? agent.model }))
      throw new Error('Das Modell ist für den Design-Skill nicht verfügbar.');
    if (role === 'design' && own) requireDesignLevel(agent, own);
    if (own?.model && /^[\s-]|[\x00-\x1f\x7f]/.test(own.model))
      throw new Error('Dieses Modell oder diese Stufe geht hier nicht.');
    store.db.prepare('INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json')
      .run(id, JSON.stringify(own ? { agentId: agent.id, ...own } : agent.id));
  }
  return { ...conversationProfile(store, scope), ...standardPrograms(), ...(designSkill && { designSkill }) };
}

import type { ConversationProfile, ConversationScope } from '../shared/conversation-agent';
import type { StudioStore } from './store';
import type { TeamRemoteClient } from './team-remote-client';
import { resolveAgentLauncher } from './agent-launcher';

const invalid = 'Dieses Gespräch gehört zu einem anderen Projekt oder Teamkonto.';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function key(scope: ConversationScope) {
  const { projectId, role, team } = scope;
  if (!uuid.test(projectId) || role !== 'design' && role !== 'ideas' ||
    team !== undefined && (!team || !uuid.test(team.workspaceId) || !uuid.test(team.expectedMemberId)))
    throw new Error(invalid);
  return 'conversation-agent/' + JSON.stringify([projectId, role, team?.workspaceId, team?.expectedMemberId]);
}

/** Caller must already have checked access to this project and member. Never replace a disabled override silently. */
export function conversationProfile(store: StudioStore, scope: ConversationScope): ConversationProfile {
  const record = store.db.prepare('SELECT value_json FROM settings WHERE key = ?').get(key(scope)) as { value_json: string } | undefined;
  const workflow = store.workflowAgentSettings();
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
  if (choice === null) store.db.prepare('DELETE FROM settings WHERE key = ?').run(id);
  else if (choice !== undefined) {
    const agent = typeof choice === 'string' && store.agent(choice);
    if (!agent || agent.kind !== 'codex' || !agent.enabled) throw new Error('Wähle ein aktives Codex-CLI-Profil.');
    store.db.prepare('INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json')
      .run(id, JSON.stringify(agent.id));
  }
  const profile = conversationProfile(store, scope);
  // The first-run preset is enabled before Codex is installed. Check only the standard
  // launcher, without spawning programs or inspecting user-specified paths on navigation.
  try { profile.codexStatus = resolveAgentLauncher('codex') ? 'found' : 'missing'; }
  catch { /* An inconclusive lookup must not block a working profile. */ }
  return profile;
}

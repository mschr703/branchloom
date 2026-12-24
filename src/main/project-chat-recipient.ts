import { createHash } from 'node:crypto';
import { recipientChanged } from '../shared/project-chat';
import { canAdvise } from './advice-call';
import type { StudioStore } from './store';

function selectedProfile(store: StudioStore) {
  const settings = store.workflowAgentSettings();
  const missing = { settings, agent: null, recipient: null };
  if (!settings.agentId) return missing;
  let agent;
  try { agent = store.agent(settings.agentId); }
  catch { return missing; }
  if (!canAdvise(agent)) return missing;
  const model = settings.model ?? agent.model;
  // Keep the CLI path and profile arguments out of the conversation history.
  const key = createHash('sha256').update(JSON.stringify([
    agent.id, agent.name, agent.command, agent.args, model, settings.effort, ...(agent.kind === 'claude' ? [agent.kind] : []),
  ])).digest('hex');
  return { settings, agent, recipient: { key, name: agent.name, kind: agent.kind, model, effort: settings.effort,
    ...(model && !settings.model && { modelFrom: 'profile' as const }) } };
}

export function projectChatSettings(store: StudioStore) {
  const { settings, recipient } = selectedProfile(store);
  return { ...settings, recipient };
}

export function requireProjectRecipient(store: StudioStore, key: unknown) {
  const { settings, agent, recipient } = selectedProfile(store);
  if (!agent || !recipient || recipient.key !== key) throw new Error(recipientChanged);
  // Use this exact snapshot for execution, without looking up the default again.
  return { settings, agent };
}

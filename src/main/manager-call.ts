import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adviceCall, adviceLauncher, canAdvise } from './advice-call';
import { requireProjectRecipient } from './project-chat-recipient';
import { removeFolder } from './remove-folder';
import type { StudioStore } from './store';
import { executePlanner, type PlannerExecutor } from './workflow-planner';

/** One read-only call with the profile that the person sees right now. */
export async function askManager(store: StudioStore, recipientKey: string | undefined, schema: object, prompt: string, execute: PlannerExecutor = executePlanner): Promise<string> {
  const verified = recipientKey === undefined ? null : requireProjectRecipient(store, recipientKey);
  const settings = verified?.settings ?? store.workflowAgentSettings();
  if (!settings.agentId) throw new Error('Choose a workflow agent in Settings before starting a project conversation.');
  const agent = verified?.agent ?? store.agent(settings.agentId);
  if (!canAdvise(agent)) throw new Error('Project conversation requires an enabled Codex CLI or Claude Code agent.');
  const launcher = adviceLauncher(agent, 'The selected Codex CLI is unavailable.');
  const directory = mkdtempSync(join(tmpdir(), 'branchloom-project-chat-'));
  try {
    const call = adviceCall(agent, launcher, directory, schema, settings);
    await execute({ ...call, stdin: prompt });
    const raw = readFileSync(call.outputPath, 'utf8');
    if (!raw || raw.length > 24_000) throw new Error('The project agent returned no bounded answer');
    return raw;
  } finally {
    removeFolder(directory);
  }
}

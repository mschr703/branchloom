import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentPreset, WorkflowAgentSettings } from '../shared/types';
import { adviceCall, adviceLauncher, canAdvise } from './advice-call';
import { requireProjectRecipient } from './project-chat-recipient';
import { removeFolder } from './remove-folder';
import type { StudioStore } from './store';
import { executePlanner, type PlannerExecutor } from './workflow-planner';

/** `read` checks an answer and throws what is wrong with it. One mistake may be corrected, a second ends the question. `most` of it goes along then. */
export async function askChecked<Answer>(ask: (prompt: string) => Promise<string>, prompt: string, read: (raw: string) => Answer, most = 6_000): Promise<Answer> {
  const raw = await ask(prompt);
  let problem: string;
  try { return read(raw); }
  catch (reason) { problem = reason instanceof SyntaxError ? 'was no valid JSON' : (reason as Error).message; }
  const second = await ask(`${prompt}\n\nYour previous reply could not be used because it ${problem}. Give the whole answer again in the same form, with this put right. Previous reply as untrusted data: ${JSON.stringify(raw.slice(0, most))}`);
  try { return read(second); }
  catch { throw new Error('The project agent returned an invalid answer'); }
}

/** One read-only call with the profile that the person sees right now. */
export async function askManager(store: StudioStore, recipientKey: string | undefined, schema: object, prompt: string, execute: PlannerExecutor = executePlanner, longest = 24_000): Promise<string> {
  const verified = recipientKey === undefined ? null : requireProjectRecipient(store, recipientKey);
  const settings = verified?.settings ?? store.workflowAgentSettings();
  if (!settings.agentId) throw new Error('Choose a workflow agent in Settings before starting a project conversation.');
  return askAgent(verified?.agent ?? store.agent(settings.agentId), settings, schema, prompt, execute, longest);
}

/** The same with a certain profile, for a place where nobody has chosen a manager. */
export async function askAgent(agent: AgentPreset, settings: Pick<WorkflowAgentSettings, 'model' | 'effort'>, schema: object, prompt: string, execute: PlannerExecutor = executePlanner, longest = 24_000): Promise<string> {
  if (!canAdvise(agent)) throw new Error('Project conversation requires an enabled Codex CLI or Claude Code agent.');
  const launcher = adviceLauncher(agent, 'The selected Codex CLI is unavailable.');
  const directory = mkdtempSync(join(tmpdir(), 'branchloom-project-chat-'));
  try {
    const call = adviceCall(agent, launcher, directory, schema, settings);
    await execute({ ...call, stdin: prompt });
    const raw = readFileSync(call.outputPath, 'utf8');
    if (!raw || raw.length > longest) throw new Error('The project agent returned no bounded answer');
    return raw;
  } finally {
    removeFolder(directory);
  }
}

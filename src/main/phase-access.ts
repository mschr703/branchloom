import { canOnlyRead } from '../shared/phase-rules';
import type { AgentPreset } from '../shared/types';
import { readOnlyRefusal } from './phase-rules';

export const readOnlyNote = 'This column only allows reading. Investigate and answer with your plan or findings. Do not try to change files. Name what would have to change instead.';

/** Codex stops with an error when a switch appears twice, so those of the profile have to go first. */
export const codexReadOnlyArgs = ['--sandbox', 'read-only', '--ask-for-approval', 'never'];
const codexSwitches = new Set(['--approve-for-me', '--full-auto', '--yolo', '--dangerously-bypass-approvals-and-sandbox']);
const codexRights = /^\s*(?:sandbox|approval|permissions|default_permissions)/;

function codexProfile(args: readonly string[]): string[] {
  const kept: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (codexSwitches.has(arg) || /^(?:--sandbox=|--ask-for-approval=|--add-dir=|-[sa].)/.test(arg)) continue;
    if (['--sandbox', '-s', '--ask-for-approval', '-a', '--add-dir'].includes(arg)) { index += 1; continue; }
    if (arg === '-c' || arg === '--config') {
      const value = args[++index];
      if (value !== undefined && !codexRights.test(value)) kept.push(arg, value);
      continue;
    }
    const joined = /^(?:--config=|-c=?)(.*)$/.exec(arg);
    if (!joined || !codexRights.test(joined[1]!)) kept.push(arg);
  }
  return kept;
}

/** Plan mode still allows shell commands that write. Without these tools Claude has nothing to write with. */
const claudeTools = ['Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'AskUserQuestion'];

function claudeProfile(args: readonly string[]): string[] {
  const kept: string[] = [];
  let chosen: string[] | null = null;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (['--dangerously-skip-permissions', '--allow-dangerously-skip-permissions'].includes(arg) || arg.startsWith('--permission-mode=')) continue;
    if (arg === '--permission-mode') { index += 1; continue; }
    if (arg !== '--tools' && !arg.startsWith('--tools=')) { kept.push(arg); continue; }
    chosen ??= [];
    if (arg !== '--tools') { chosen.push(arg.slice(8)); continue; }
    while (index + 1 < args.length && !args[index + 1]!.startsWith('-')) chosen.push(args[++index]!);
  }
  const names = chosen?.flatMap(value => value.split(/[\s,]+/)).filter(Boolean);
  const tools = !names || names.includes('default') ? claudeTools : claudeTools.filter(name => names.includes(name));
  // The form with "=" takes one value, so a prompt behind it is never read as another tool.
  return [...kept, `--tools=${tools.join(',')}`, '--disallowedTools=mcp__*', '--permission-mode', 'default'];
}

/** The same agent without the means to change files. */
export function readOnlyAgent(agent: AgentPreset): AgentPreset {
  if (!canOnlyRead(agent.kind)) throw new Error(readOnlyRefusal(agent.name));
  return { ...agent, args: agent.kind === 'codex' ? [...codexProfile(agent.args), ...codexReadOnlyArgs] : claudeProfile(agent.args) };
}

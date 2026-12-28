import { execFileSync } from 'node:child_process';
import { canOnlyRead } from '../shared/phase-rules';
import type { AgentPreset } from '../shared/types';
import type { AgentLauncher } from './agent-launcher';
import { agentProbeEnvironment } from './agent-run-environment';
import { readOnlyRefusal } from './phase-rules';

export const readOnlyNote = 'This column only allows reading. Investigate and answer with your plan or findings. Do not try to change files. Name what would have to change instead.';

/** Codex stops with an error when a switch appears twice, so those of the profile have to go first. */
export const codexReadOnlyArgs = ['--sandbox', 'read-only', '--ask-for-approval', 'never'];
const codexSwitches = new Set(['--approve-for-me', '--full-auto', '--yolo', '--dangerously-bypass-approvals-and-sandbox']);
const codexRights = /^\s*(?:sandbox|approval|permissions|default_permissions|features\.(?:apps|plugins)\b)/;

function codexProfile(args: readonly string[]): string[] {
  const kept: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (codexSwitches.has(arg) || /^(?:--sandbox=|--ask-for-approval=|--add-dir=|-[sa].)/.test(arg)) continue;
    if (['--sandbox', '-s', '--ask-for-approval', '-a', '--add-dir'].includes(arg)) { index += 1; continue; }
    if (arg === '--enable' && ['apps', 'plugins'].includes(args[index + 1]!)) { index += 1; continue; }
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

/** The profile's own switches for configuration decide which servers Codex would load. */
function codexConfiguration(args: readonly string[]): string[] {
  return args.flatMap((arg, index) => ['-c', '--config', '-p', '--profile'].includes(arg) ? args.slice(index, index + 2) : /^(?:--config=|--profile=|-[cp].)/.test(arg) ? [arg] : []);
}

/**
 * MCP servers and connectors run outside the sandbox and could write. Codex merges `mcp_servers={}` into the personal
 * configuration, so every server is named. This only concerns the one run, the configuration stays as it is.
 * These switches have to stand before others for `mcp_servers`. Without `profile` the run ignores the configuration anyway.
 */
export function codexWithoutHelpers(launcher: AgentLauncher, profile: readonly string[] | null, cwd: string): string[] {
  let names: string[] = [];
  if (profile) try {
    const listed: unknown = JSON.parse(execFileSync(launcher.executable, [...launcher.prefixArgs, ...codexConfiguration(profile), 'mcp', 'list', '--json'],
      { cwd, env: agentProbeEnvironment('codex'), encoding: 'utf8', timeout: 15_000, maxBuffer: 4_000_000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }));
    names = (listed as Array<{ name: string }>).map(({ name }) => { if (typeof name !== 'string') throw new Error(); return name; });
  } catch {
    throw new Error('Diese Spalte erlaubt nur Lesen. Codex konnte seine MCP-Server nicht nennen, deshalb lassen sie sich nicht abschalten. Aktualisiere Codex oder ändere die Rechte der Spalte.');
  }
  const servers = names.map(name => `${/^[\w-]+$/.test(name) ? name : JSON.stringify(name)}={enabled=false}`);
  return [...(servers.length ? ['-c', `mcp_servers={${servers.join(',')}}`] : []), '--disable', 'apps', '--disable', 'plugins'];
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

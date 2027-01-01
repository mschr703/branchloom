import { execFileSync } from 'node:child_process';
import { canOnlyRead } from '../shared/phase-rules';
import type { AgentPreset } from '../shared/types';
import { codexPackagedArgs, type AgentLauncher } from './agent-launcher';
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

type ConfiguredServer = { name: string; transport?: { command?: string; args?: string[] } };

function codexServers(launcher: AgentLauncher, profile: readonly string[], cwd: string, timeout: number): ConfiguredServer[] {
  const args = [...launcher.prefixArgs, ...codexPackagedArgs(launcher, { kind: 'codex' }), ...codexConfiguration(profile), 'mcp', 'list', '--json'];
  const listed: unknown = JSON.parse(execFileSync(launcher.executable, args,
    { cwd, env: agentProbeEnvironment('codex'), encoding: 'utf8', timeout, maxBuffer: 4_000_000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }));
  if (!Array.isArray(listed) || listed.some(entry => typeof entry?.name !== 'string')) throw new Error();
  return listed;
}

function personalStudio({ name, transport }: ConfiguredServer): boolean {
  if (/^roblox[-_ ]?studio$/i.test(name)) return true;
  // The documented Studio server can be renamed. Match its executable or the Roblox launcher, not other MCP batch files.
  return [transport?.command, ...(transport?.args ?? [])].some(value =>
    typeof value === 'string' && /(?:^|[\\/])(?:StudioMCP(?:\.exe)?|Roblox[\\/]mcp\.bat)"?$/i.test(value));
}

/** Disable personal Studio connections for this process only. An override for a missing server breaks Codex startup. */
export function codexWithoutPersonalStudio(launcher: AgentLauncher, profile: readonly string[], cwd: string): string[] {
  // Probe the Codex CLI and its npm shim only. A generic interpreter would treat "mcp" as a script in the checkout.
  const [script] = launcher.prefixArgs;
  const codex = script ? /(?:^|[\\/])codex\.[cm]?js$/i.test(script)
    : /(?:^|[\\/])codex(?:-(?:x86_64|aarch64)-[\w-]+)?(?:\.exe)?$/i.test(launcher.executable);
  if (!codex) return [];
  try {
    // A configured HTTP service can take just over two seconds to list even when offline.
    return codexServers(launcher, profile, cwd, 3_500).filter(personalStudio).flatMap(({ name }) => {
      if (!/^[\w-]+$/.test(name)) throw new Error();
      return ['-c', `mcp_servers.${name}.enabled=false`];
    });
  } catch {
    throw new Error('Codex konnte die persönliche Verbindung zu Roblox Studio nicht ausschließen. Prüfe die MCP-Server in Codex und versuche es erneut.');
  }
}

/**
 * MCP servers and connectors run outside the sandbox and could write. Codex merges `mcp_servers={}` into the personal
 * configuration, so every server is named. This only concerns the one run, the configuration stays as it is.
 * These switches have to stand before others for `mcp_servers`. Without `profile` the run ignores the configuration anyway.
 */
export function codexWithoutHelpers(launcher: AgentLauncher, profile: readonly string[] | null, cwd: string): string[] {
  let names: string[] = [];
  if (profile) try {
    names = codexServers(launcher, profile, cwd, 15_000).map(({ name }) => name);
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

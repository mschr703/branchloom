import { delimiter, isAbsolute } from 'node:path';
import { agentPrograms, type AgentProgram, type AgentLookupRequest } from '../shared/agent-program';
import type { AgentDetection, AgentPreset } from '../shared/types';
import { resolveAgentLauncher, resolveExecutable } from './agent-launcher';
import { signInCommand } from './sign-in-command';

/** The renderer can only select existing device profiles, never supply a path to inspect. */
export function localPrograms(profiles: AgentPreset[], input: AgentLookupRequest = {}) {
  const { profileIds, refresh } = input;
  if ((refresh !== undefined && typeof refresh !== 'boolean') ||
    (profileIds !== undefined && (!Array.isArray(profileIds) || profileIds.some(id => typeof id !== 'string'))))
    throw new Error('Invalid agent selection.');
  const ids = profileIds && new Set(profileIds);
  const items: Pick<AgentDetection, 'kind' | 'command' | 'profileId'>[] = [];
  if (!ids) for (const kind of Object.keys(agentPrograms) as AgentProgram[]) {
    items.push({ kind, command: agentPrograms[kind].command });
  }
  for (const { id, enabled, kind, command } of profiles) {
    if (enabled && (!ids || ids.has(id))) items.push({ profileId: id, kind, command });
  }
  return items;
}

/** File resolution only. Never invoke a program, use a project path, or inspect a member's remote device. */
export function passiveAgentLookup(profiles: () => AgentPreset[], env = process.env, now = Date.now,
  resolve = resolveAgentLauncher) {
  type Result = Pick<AgentDetection, 'login'> & { status: 'found' | 'missing' | 'error' };
  const standard = new Set<string>(Object.values(agentPrograms).map(item => item.command));
  const cache = new Map<string, Result & { until: number }>();
  const local = (path: string) => isAbsolute(path) && !/^[\\/]{2}/.test(path);
  const inspect = (kind: AgentPreset['kind'], command: string): Result => {
    try {
      if (isAbsolute(command) && !local(command)) return { status: 'error' };
      const options = { ...env, PATH: (env.PATH ?? env.Path ?? '').split(delimiter).filter(local).join(delimiter),
        LOCALAPPDATA: env.LOCALAPPDATA && local(env.LOCALAPPDATA) ? env.LOCALAPPDATA : undefined };
      if (resolve(command, options)) return { status: 'found', login: signInCommand(kind, command, options) };
      return { status: resolveExecutable(command, options) ? 'error' : 'missing' };
    } catch { return { status: 'error' }; }
  };
  const lookup = (input: AgentLookupRequest = {}): AgentDetection[] => {
    const checked = new Map<string, Result>();
    return localPrograms(profiles(), input).map(item => {
      const { kind, command } = item, key = JSON.stringify([kind, command]);
      let result = checked.get(key);
      if (!result) {
        const cached = cache.get(key);
        if (!input.refresh && cached && cached.until > now()) result = cached;
        else {
          result = inspect(kind, command);
          // Share only the results of the standard names, never a choice or a profile.
          if (standard.has(command)) cache.set(key, { ...result, until: now() + 15_000 });
        }
        checked.set(key, result);
      }
      const { status, login } = result;
      return { ...item, available: status === 'found', version: null, status, login };
    });
  };
  return Object.assign(lookup, { clear: () => cache.clear() });
}

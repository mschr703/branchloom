import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { agentPrograms } from '../shared/agent-program';
import type { AgentPreset } from '../shared/types';
import { resolveExecutable } from './agent-launcher';

/** A program and its words, written for a person to paste into a terminal: PowerShell on Windows, a shell elsewhere. */
export function shellCall(file: string, words: string[], platform: NodeJS.Platform = process.platform): string {
  const windows = platform === 'win32';
  // Without quotes the command also works in the old command prompt.
  const plain = windows ? /^[\p{L}\p{N}:\\._-]+$/u : /^[\p{L}\p{N}/._+-]+$/u;
  // PowerShell reads typographic quotes like straight ones. Doubled, each stands for itself.
  const start = plain.test(file) ? file
    : windows ? `& '${file.replace(/['\u2018-\u201b]/g, '$&$&')}'` : `'${file.replaceAll("'", "'\\''")}'`;
  return [start, ...words].join(' ');
}

/** The short name only works in a terminal that finds it. Installers often leave the search path as it was. */
function knownToTerminal(command: string, env: NodeJS.ProcessEnv): boolean {
  if (isAbsolute(command)) return false;
  const file = resolveExecutable(command, { PATH: env.PATH ?? env.Path });
  // PowerShell takes the script that npm puts beside a program first, and Windows forbids scripts by default.
  return !!file && !(process.platform === 'win32' && existsSync(join(dirname(file), command + '.ps1')));
}

/** What the person runs to sign in with the provider. The path stays on this device. */
export function signInCommand(kind: AgentPreset['kind'], command: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const file = kind === 'custom' ? null : resolveExecutable(command, env);
  if (kind === 'custom' || !file) return undefined;
  const words = agentPrograms[kind].login.split(' ').slice(1);
  return knownToTerminal(command, env) ? [command, ...words].join(' ') : shellCall(file, words);
}

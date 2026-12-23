import type { MessageBoxOptions } from 'electron';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import {
  agentPrograms, confirmationLabels, type AgentProgramRequest, type ProgramOutcome,
} from '../shared/agent-program';
import type { AgentPreset } from '../shared/types';
import { resolveAgentLauncher, type AgentLauncher } from './agent-launcher';

type RunResult = number | 'timeout' | 'failed';
type ProgramRunner = (launcher: AgentLauncher, args: string[], timeout: number) => Promise<RunResult>;

// Login output can contain private account information. Keep both streams disconnected.
// Never use a project folder, profile flags, command interpreter or renderer-supplied args.
export const runProgramCheck: ProgramRunner = (launcher, args, timeout) => new Promise(resolve => {
  const cwd = mkdtempSync(join(tmpdir(), 'branchloom-program-'));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settled = false;
  function finish(result: RunResult) {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    try { rmdirSync(cwd); } catch { /* Leave any provider-created files alone. */ }
    resolve(result);
  }
  try {
    const child = spawn(launcher.executable, [...launcher.prefixArgs, ...args], {
      shell: false, windowsHide: true, cwd, stdio: 'ignore',
    });
    timer = setTimeout(() => {
      try { child.kill(); } catch { /* The process may already be gone. */ }
      finish('timeout');
    }, timeout);
    child.once('error', () => finish('failed'));
    child.once('close', code => finish(code ?? 'failed'));
  } catch { finish('failed'); }
});

type ProgramServices = {
  confirm(options: MessageBoxOptions): Promise<boolean>;
  guide(url: string): Promise<void>;
  profile(id: string): AgentPreset;
  // Dependencies for isolated tests. Never exposed over IPC.
  run?: ProgramRunner;
  resolve?: typeof resolveAgentLauncher;
  winget?: () => string | null;
};

function windowsPackageManager(): string | null {
  const folder = process.env.LOCALAPPDATA;
  if (process.platform !== 'win32' || !folder || !/^[a-z]:[\\/]/i.test(folder)) return null;
  const file = join(folder, 'Microsoft', 'WindowsApps', 'winget.exe');
  return existsSync(file) ? file : null;
}

export function checkedProgramPath(path: string) {
  if (!isAbsolute(path) || /[\r\n\0]/.test(path) || path.length > 1000 ||
      (process.platform === 'win32' && (!/^[a-z]:[\\/]/i.test(path) || !/\.(exe|cmd)$/i.test(path))) ||
      !resolveAgentLauncher(path)) throw new Error('Unsupported CLI executable.');
  return path;
}

export function agentProgramActions(services: ProgramServices) {
  let installing = false;
  const run = services.run ?? runProgramCheck;
  const find = services.resolve ?? resolveAgentLauncher;
  return async (input: AgentProgramRequest): Promise<ProgramOutcome> => {
    if (!input || typeof input.kind !== 'string' || !Object.hasOwn(agentPrograms, input.kind)) return 'failed';
    const { kind } = input;
    const program = agentPrograms[kind];
    try {
      if (input.action === 'guide') {
        await services.guide(program.guide);
        return 'guideOpened';
      }
      if (input.action === 'loginStatus') {
        if (kind !== 'codex' && kind !== 'claude') return 'notChecked';
        let command: string = program.command;
        if (input.profileId !== undefined) {
          if (typeof input.profileId !== 'string' || !input.profileId) return 'failed';
          const profile = services.profile(input.profileId);
          if (!profile.enabled || profile.kind !== kind || profile.id !== input.profileId) return 'notChecked';
          command = profile.command;
        }
        // Only standard names and absolute paths to those programs support auth checks.
        if (command !== program.command && (!isAbsolute(command) ||
          ![kind, kind + '.exe', kind + '.cmd'].includes(basename(command).toLowerCase()))) return 'notChecked';
        const launcher = find(command);
        if (!launcher || !isAbsolute(launcher.executable)) return 'notChecked';
        const code = await run(launcher, kind === 'codex' ? ['login', 'status'] : ['auth', 'status'], 12_000);
        if (code === 'timeout') return 'timeout';
        return code === 0 ? 'signedIn' : code === 1 ? 'unconfirmed' : 'failed';
      }
      if (input.action !== 'install' || typeof input.language !== 'string' ||
          !Object.hasOwn(confirmationLabels, input.language)) return 'failed';
      if (installing) return 'busy';
      if (!program.winget) return 'manual';
      if (find(program.command)) return 'alreadyInstalled';
      const executable = (services.winget ?? windowsPackageManager)();
      if (!executable) return 'manual';
      const args = ['install', '--id', program.winget, '--exact', '--source', 'winget',
        '--dependency-source', 'winget', '--scope', 'user', '--no-upgrade', '--disable-interactivity'];
      const [install, cancel, note] = confirmationLabels[input.language];
      installing = true;
      try {
        const accepted = await services.confirm({
          type: 'question', title: 'Branchloom', message: install + ' · ' + program.name + ' (' + program.provider + ')',
          detail: [note, program.guide, 'Microsoft WinGet · ' + program.winget, 'winget ' + args.join(' ')].join('\n\n'),
          buttons: [cancel, install], cancelId: 0, defaultId: 0, noLink: true,
        });
        if (!accepted) return 'cancelled';
        if (find(program.command)) return 'alreadyInstalled';
        // Some of these programs are larger than 300 MB. Slow connections need several minutes for them.
        const code = await run({ executable, prefixArgs: [] }, args, 600_000);
        if (code === 'timeout') return 'timeout';
        return code === 0 ? 'installed' : 'installFailed';
      } finally { installing = false; }
    } catch { return 'failed'; }
  };
}

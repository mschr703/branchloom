import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, delimiter, dirname, extname, isAbsolute, join, relative as relativePath, resolve } from 'node:path';
import type { AgentPreset } from '../shared/types';

/** Search PATH, never the untrusted project working directory. */
export function resolveExecutable(command: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (isAbsolute(command)) return existsSync(command) && statSync(command).isFile() ? command : null;
  if (/[\\/]/.test(command) || !/^[\w.-]+$/.test(command)) return null;
  const suffixes = process.platform === 'win32' && !extname(command) ? ['.exe', '.com', '.cmd', '.bat', ''] : [''];
  for (const directory of (env.PATH ?? env.Path ?? '').split(delimiter).filter(isAbsolute)) {
    for (const suffix of suffixes) {
      const candidate = join(directory, `${command}${suffix}`);
      if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    }
  }
  // The running Electron process retains its launch-time PATH after WinGet
  // adds a per-user portable CLI link. Respect any existing PATH match first.
  if (process.platform === 'win32' && env.LOCALAPPDATA && isAbsolute(env.LOCALAPPDATA)
      && /^(codex|claude)(?:\.exe)?$/i.test(command)) {
    const binary = command.replace(/\.exe$/i, '') + '.exe';
    const winget = join(env.LOCALAPPDATA, 'Microsoft', 'WinGet');
    const places = [join(winget, 'Links', binary)];
    // Windows lets many accounts create no links. WinGet then adds the package folder to PATH instead.
    if (/^claude\.exe$/i.test(binary)) places.push(join(winget, 'Packages', 'Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe', binary));
    const installed = places.find(file => existsSync(file) && statSync(file).isFile());
    if (installed) return installed;
    if (/^codex$/i.test(command)) {
      // Some WinGet packages install only this shim. Never return the wrapper
      // itself as a fallback executable, even when the current PATH is stale.
      const wrapper = join(env.LOCALAPPDATA, 'CodexCLI', 'bin', 'codex.cmd');
      if (existsSync(wrapper)) return codexWinGetTarget(wrapper, env.LOCALAPPDATA);
    }
  }
  // The official Windows installer puts agy here. Electron may retain an old PATH.
  if (process.platform === 'win32' && /^agy(?:\.exe)?$/i.test(command) && env.LOCALAPPDATA) {
    const installed = join(env.LOCALAPPDATA, 'agy', 'bin', 'agy.exe');
    if (existsSync(installed) && statSync(installed).isFile()) return installed;
  }
  if (process.platform !== 'win32' && command === 'agy' && env.HOME) {
    const installed = join(env.HOME, '.local', 'bin', 'agy');
    if (existsSync(installed) && statSync(installed).isFile()) return installed;
  }
  // The same goes for the installer of Claude Code, on every system.
  const home = process.platform === 'win32' ? env.USERPROFILE : env.HOME;
  if (/^claude(?:\.exe)?$/i.test(command) && home && isAbsolute(home)) {
    const installed = join(home, '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
    if (existsSync(installed) && statSync(installed).isFile()) return installed;
  }
  return null;
}

export interface AgentLauncher { executable: string; prefixArgs: string[] }

function readShim(path: string) {
  try {
    const stat = statSync(path);
    if (!stat.isFile() || stat.size > 32_000) return null;
    const source = readFileSync(path, 'utf8');
    return source.length > 32_000 || /\0/.test(source) ? null : source;
  } catch { return null; }
}

function codexWinGetTarget(executable: string, local: string) {
  const wrapper = readShim(executable)?.replace(/^\uFEFF/, '').trimEnd().match(/^@echo off\r?\n"([^"\r\n]+)" %\*$/i);
  if (!wrapper || !isAbsolute(wrapper[1]!)) return null;
  const target = resolve(wrapper[1]!);
  const packageRoot = resolve(local, 'Microsoft', 'WinGet', 'Packages');
  const packagePath = relativePath(packageRoot, target);
  return /^OpenAI\.Codex_Microsoft\.WinGet\.Source_[^\\/]+[\\/]codex-[a-z0-9_-]+\.exe$/i.test(packagePath)
    && existsSync(target) && statSync(target).isFile() ? target : null;
}

export function codexPackagedArgs(launcher: AgentLauncher, agent: Pick<AgentPreset, 'kind'>, platform: NodeJS.Platform = process.platform): string[] {
  // The Windows app-bundled Codex binary needs its standalone transport when
  // launched without the desktop app server. Other CLI installations keep
  // their existing launch arguments for compatibility with older versions.
  return agent.kind === 'codex' && platform === 'win32'
    && /[\\/]WindowsApps[\\/]OpenAI\.Codex_[^\\/]+[\\/]app[\\/]resources[\\/]codex\.exe$/i.test(launcher.executable)
    ? ['--no-daemon'] : [];
}

/**
 * Narrowly recognized CMD shims are read as data, never executed.
 * Only their verified native or Node/JS target is used.
 */
export function resolveAgentLauncher(command: string, env: NodeJS.ProcessEnv = process.env): AgentLauncher | null {
  const executable = resolveExecutable(command, env);
  if (!executable) return null;
  if (/\.bat$/i.test(executable)) return null;
  if (!/\.cmd$/i.test(executable)) return { executable, prefixArgs: [] };
  // The official Codex WinGet installation adds a two-line codex.cmd pointing
  // at its native binary. Accept only that exact wrapper and package layout.
  if (process.platform === 'win32' && env.LOCALAPPDATA && basename(executable).toLowerCase() === 'codex.cmd'
    && resolve(dirname(executable)).toLowerCase() === resolve(env.LOCALAPPDATA, 'CodexCLI', 'bin').toLowerCase()) {
    const target = codexWinGetTarget(executable, env.LOCALAPPDATA);
    return target ? { executable: target, prefixArgs: [] } : null;
  }
  const source = readShim(executable);
  if (!source) return null;
  const last = source.trimEnd().split(/\r?\n/).at(-1) ?? '';
  // Claude Code from npm is a native program, so its wrapper names no script. Accept only the place inside its own package.
  if (/^"(?:%dp0%|%~dp0)[\\/]node_modules[\\/]@anthropic-ai[\\/]claude-code[\\/]bin[\\/]claude\.exe"\s+%\*$/i.test(last)) {
    const target = join(dirname(executable), 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
    return existsSync(target) && statSync(target).isFile() ? { executable: target, prefixArgs: [] } : null;
  }
  // Both npm's %~dp0 and pnpm/Yarn's %dp0% forms are common. The prefix of
  // the last line may contain cmd's endLocal boilerplate; it is never run.
  const match = last.match(/"(?:%_prog%|%NODE_EXE%|%~dp0[\\/]node\.exe)"\s+"((?:%dp0%|%~dp0)[\\/][^"%]+\.(?:js|cjs|mjs))"\s+%\*\s*$/i);
  if (!match) return null;
  const relative = match[1]!.replace(/^%(?:dp0%|~dp0)[\\/]/i, '');
  const script = resolve(dirname(executable), relative);
  if (!existsSync(script) || !statSync(script).isFile()) return null;
  const localNode = join(dirname(executable), 'node.exe');
  const node = existsSync(localNode) ? localNode : resolveExecutable('node', env);
  return node && /\.exe$/i.test(node) ? { executable: node, prefixArgs: [script] } : null;
}

/** Nothing of the person's environment reaches an isolated reviewer unless it is named here or by its program. */
export function reviewerEnvironment(own: readonly string[]): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const key of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'APPDATA',
    'LOCALAPPDATA', ...own]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  env.PATH = (process.env.PATH ?? '').split(delimiter)
    .filter((entry) => isAbsolute(entry) && !/[\\/]node_modules[\\/]\.bin[\\/]?$/i.test(entry)).join(delimiter);
  return env;
}

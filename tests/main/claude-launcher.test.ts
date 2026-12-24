import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { resolveAgentLauncher } from '../../src/main/agent-launcher';
import { removeFolder } from '../../src/main/remove-folder';

function folder() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-claude-launcher-'));
  onTestFinished(() => removeFolder(root));
  return root;
}
/** What npm writes for a package that brings a native program, copied from its own cmd-shim. */
const shim = (target: string) => ['@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', `"%dp0%\\${target}"   %*`, ''].join('\r\n');
const own = ['node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'];

afterEach(() => { vi.restoreAllMocks(); });

describe('Claude Code from npm on Windows', () => {
  function installed(target: string, file: string[] | null) {
    const root = folder(), command = join(root, 'claude.cmd');
    writeFileSync(command, shim(target));
    if (file) { mkdirSync(join(root, ...file.slice(0, -1)), { recursive: true }); writeFileSync(join(root, ...file), 'Synthetic'); }
    return { command, root };
  }

  it('starts the program itself instead of the batch file', () => {
    const { command, root } = installed(own.join('\\'), own);
    expect(resolveAgentLauncher(command)).toEqual({ executable: join(root, ...own), prefixArgs: [] });
  });

  it.each<[string, string, string[] | null]>([
    ['the program is gone', own.join('\\'), null],
    ['another package stands behind it', 'node_modules\\other\\bin\\claude.exe', ['node_modules', 'other', 'bin', 'claude.exe']],
    ['it leaves its folder', '..\\' + own.join('\\'), own],
  ])('is not started when %s', (_name, target, file) => {
    expect(resolveAgentLauncher(installed(target, file).command)).toBeNull();
  });
});

describe.each([['win32', 'USERPROFILE', 'claude.exe'], ['linux', 'HOME', 'claude']] as const)('Claude Code from its own installer on %s', (platform, home, file) => {
  it('is found although this app still has the search path from before', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue(platform);
    const root = folder(), installed = join(root, '.local', 'bin', file);
    expect(resolveAgentLauncher('claude', { PATH: '', [home]: root })).toBeNull();
    mkdirSync(join(root, '.local', 'bin'), { recursive: true });
    writeFileSync(installed, 'Synthetic');
    expect(existsSync(installed)).toBe(true);
    expect(resolveAgentLauncher('claude', { PATH: '', [home]: root })).toEqual({ executable: installed, prefixArgs: [] });
    expect(resolveAgentLauncher('codex', { PATH: '', [home]: root })).toBeNull();
  });
});

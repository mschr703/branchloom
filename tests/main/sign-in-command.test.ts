import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { passiveAgentLookup } from '../../src/main/agent-availability';
import { detectAgents } from '../../src/main/cli';
import { removeFolder } from '../../src/main/remove-folder';
import { shellCall, signInCommand } from '../../src/main/sign-in-command';
import type { AgentPreset } from '../../src/shared/types';

afterEach(() => { vi.restoreAllMocks(); });

const on = (platform: NodeJS.Platform) => vi.spyOn(process, 'platform', 'get').mockReturnValue(platform);
function folder(name = 'branchloom-sign-in-') {
  const root = mkdtempSync(join(tmpdir(), name));
  onTestFinished(() => removeFolder(root));
  return root;
}
function program(...path: string[]) {
  const file = join(...path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, 'Synthetic');
  return file;
}
const profile = (kind: AgentPreset['kind'], command: string): AgentPreset =>
  ({ id: 'own', name: 'Own', kind, command, args: [], model: null, enabled: true });

it.each([
  ['D:\\Profile\\Mila\\.local\\bin\\claude.exe', 'D:\\Profile\\Mila\\.local\\bin\\claude.exe auth login'],
  ['D:\\Profile\\Jörg\\.local\\bin\\claude.exe', 'D:\\Profile\\Jörg\\.local\\bin\\claude.exe auth login'],
  ['D:\\Profile\\Mila Berg\\.local\\bin\\claude.exe', "& 'D:\\Profile\\Mila Berg\\.local\\bin\\claude.exe' auth login"],
  ["D:\\Profile\\O'Neil\\claude.exe", "& 'D:\\Profile\\O''Neil\\claude.exe' auth login"],
  // PowerShell ends the text at a typographic quote as well.
  ['D:\\Profile\\O’Neil\\claude.exe', "& 'D:\\Profile\\O’’Neil\\claude.exe' auth login"],
  ['D:\\Profile\\$home`;(x)\\claude.exe', "& 'D:\\Profile\\$home`;(x)\\claude.exe' auth login"],
])('writes %s so that PowerShell starts it', (file, command) => {
  expect(shellCall(file, ['auth', 'login'], 'win32')).toBe(command);
});

it.each([
  ['/opt/mila/.local/bin/claude', '/opt/mila/.local/bin/claude auth login'],
  ['/Volumes/Mila Berg/bin/claude', "'/Volumes/Mila Berg/bin/claude' auth login"],
  ["/Volumes/o'neil/$x/claude", "'/Volumes/o'\\''neil/$x/claude' auth login"],
])('writes %s so that a shell on Linux and macOS starts it', (file, command) => {
  expect(shellCall(file, ['auth', 'login'], 'linux')).toBe(command);
});

it('keeps the short command while the search path knows the program', () => {
  on('win32');
  const root = folder();
  program(root, 'claude.exe'); program(root, 'codex.exe'); program(root, 'gemini.exe'); program(root, 'agy.exe');
  const env = { PATH: root };
  expect(signInCommand('claude', 'claude', env)).toBe('claude auth login');
  expect(signInCommand('codex', 'codex', env)).toBe('codex login');
  expect(signInCommand('gemini', 'gemini', env)).toBe('gemini');
  expect(signInCommand('antigravity', 'agy', env)).toBe('agy');
});

it('names the whole path of a program that only Branchloom finds on Windows', () => {
  on('win32');
  const root = folder();
  const env = { PATH: join(root, 'Other'), USERPROFILE: join(root, 'Home'), LOCALAPPDATA: join(root, 'Local') };
  for (const [kind, command] of [['claude', 'claude'], ['codex', 'codex'], ['gemini', 'gemini'], ['antigravity', 'agy']] as const)
    expect(signInCommand(kind, command, env)).toBeUndefined();
  const claude = program(root, 'Home', '.local', 'bin', 'claude.exe');
  const codex = program(root, 'Local', 'Microsoft', 'WinGet', 'Links', 'codex.exe');
  const agy = program(root, 'Local', 'agy', 'bin', 'agy.exe');
  expect(signInCommand('claude', 'claude', env)).toBe(shellCall(claude, ['auth', 'login'], 'win32'));
  expect(signInCommand('codex', 'codex', env)).toBe(shellCall(codex, ['login'], 'win32'));
  expect(signInCommand('antigravity', 'agy', env)).toBe(shellCall(agy, [], 'win32'));
});

it('goes around the script that PowerShell would take first and may not run', () => {
  on('win32');
  const root = folder(), batch = program(root, 'claude.cmd');
  expect(signInCommand('claude', 'claude', { PATH: root })).toBe('claude auth login');
  program(root, 'claude.ps1');
  expect(signInCommand('claude', 'claude', { PATH: root })).toBe(shellCall(batch, ['auth', 'login'], 'win32'));
});

it('names the program of the profile and never one for an own program', () => {
  const file = program(folder('branchloom sign in '), 'codex-beta');
  expect(signInCommand('codex', file, { PATH: '' })).toBe(shellCall(file, ['login'], process.platform));
  expect(signInCommand('codex', 'codex-beta', { PATH: dirname(file) })).toBe('codex-beta login');
  expect(signInCommand('custom', file, { PATH: '' })).toBeUndefined();
});

it('hands the command to both looks at the programs, without one for a missing program', async () => {
  const home = folder(), file = program(home, 'tools', process.platform === 'win32' ? 'renamed.exe' : 'renamed');
  const env = { PATH: ['relative', join(home, 'none')].join(delimiter), HOME: home, USERPROFILE: home, LOCALAPPDATA: join(home, 'none') };
  const profiles = [profile('claude', file)], login = shellCall(file, ['auth', 'login'], process.platform);
  const passive = passiveAgentLookup(() => profiles, env);
  for (const rows of [passive(), passive(), await detectAgents(profiles, env)]) {
    expect(rows.map(row => row.login)).toEqual([undefined, undefined, undefined, undefined, login]);
    expect(rows[4]).toMatchObject({ status: 'found', profileId: 'own' });
  }
});

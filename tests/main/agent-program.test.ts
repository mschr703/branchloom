import { describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { MessageBoxOptions } from 'electron';
import { agentProgramActions, checkedProgramPath, runProgramCheck } from '../../src/main/agent-program';
import { resolveAgentLauncher } from '../../src/main/agent-launcher';
import { agentPrograms, type AgentProgramRequest } from '../../src/shared/agent-program';
import type { AgentPreset } from '../../src/shared/types';

const install = { action: 'install', kind: 'codex', language: 'de' } as const;
const cli = { executable: resolve('fixture', 'codex.exe'), prefixArgs: [] };
const winget = resolve('fixture', 'WindowsApps', 'winget.exe');

function fixture() {
  const confirm = vi.fn(async (_options: MessageBoxOptions) => false);
  const guide = vi.fn(async (_url: string) => undefined);
  const profile = vi.fn((id: string): AgentPreset => ({
    command: 'codex', enabled: true, id, kind: 'codex', name: 'Example', model: 'example-model', args: ['--config', 'ignored'],
  }));
  const run = vi.fn<typeof runProgramCheck>().mockResolvedValue(0);
  const find = vi.fn<typeof resolveAgentLauncher>().mockReturnValue(null);
  const packageManager = vi.fn<() => string | null>().mockReturnValue(winget);
  const act = agentProgramActions({ run, profile, confirm, guide, resolve: find, winget: packageManager });
  return { act, confirm, guide, profile, run, find, packageManager };
}

describe('local program setup', () => {
  it.each(['codex', 'claude'] as const)('shows a native cancel-first confirmation before the %s user install', async kind => {
    const { act, confirm, run } = fixture();
    const program = agentPrograms[kind];
    const request = { ...install, kind };
    expect(await act(request)).toBe('cancelled');
    expect(run).not.toHaveBeenCalled();
    const options = confirm.mock.calls[0]![0];
    expect(options).toMatchObject({ cancelId: 0, defaultId: 0, buttons: ['Abbrechen', 'Installieren'] });
    expect(options.message).toContain(program.provider);
    expect(options.detail).toContain(program.guide);
    expect(options.detail).toContain(program.winget);
    confirm.mockResolvedValue(true);
    expect(await act({ ...request, command: 'custom', args: ['--override', 'untrusted'] } as AgentProgramRequest)).toBe('installed');
    expect(run).toHaveBeenCalledExactlyOnceWith({ executable: winget, prefixArgs: [] },
      ['install', '--id', program.winget, '--exact', '--source', 'winget', '--dependency-source', 'winget',
        '--scope', 'user', '--no-upgrade', '--disable-interactivity'], 180_000);
    expect(options.detail).toContain('winget ' + run.mock.calls[0]![1].join(' '));
  });

  it('prevents a second install, an upgrade, and a race with a manual installation', async () => {
    const { act, confirm, run, find } = fixture();
    let approve!: (ok: boolean) => void;
    confirm.mockReturnValueOnce(new Promise(resolve => { approve = resolve; }));
    const first = act(install);
    expect(await act({ ...install, kind: 'claude' })).toBe('busy');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
    find.mockReturnValue(cli);
    approve(true);
    expect(await first).toBe('alreadyInstalled');
    expect(await act(install)).toBe('alreadyInstalled');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(run).not.toHaveBeenCalled();
  });

  it('rejects unknown actions, inherited keys and arbitrary destinations', async () => {
    const { act, run, confirm, guide, packageManager } = fixture();
    for (const input of [
      null, { action: 'shell', kind: 'codex' }, { ...install, language: 'constructor' },
      { ...install, kind: 'custom' }, { ...install, kind: ['codex'] }, { action: 'guide', kind: '__proto__' },
    ]) expect(await act(input as AgentProgramRequest)).toBe('failed');
    packageManager.mockReturnValue(null);
    expect(await act(install)).toBe('manual');
    for (const kind of ['gemini', 'antigravity'] as const) {
      expect(await act({ ...install, kind })).toBe('manual');
      expect(await act({ action: 'loginStatus', kind })).toBe('notChecked');
    }
    expect(run).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    expect(guide).not.toHaveBeenCalled();
    expect(await act({ action: 'guide', kind: 'gemini', url: 'https://example.invalid' } as AgentProgramRequest)).toBe('guideOpened');
    expect(guide).toHaveBeenCalledExactlyOnceWith('https://geminicli.com/docs/get-started/');
  });

  it('reports failed or timed out installs without trusting raw diagnostics or locking future choices', async () => {
    const { act, run, confirm } = fixture();
    confirm.mockResolvedValue(true);
    run.mockResolvedValueOnce('timeout').mockResolvedValueOnce(1).mockRejectedValueOnce(new Error('private data'));
    expect(await act(install)).toBe('timeout');
    expect(await act(install)).toBe('installFailed');
    expect(await act(install)).toBe('failed');
    expect(await act(install)).toBe('installed');
  });

  it('checks status via fixed commands, ignoring profile flags, and never starts custom or disabled profiles', async () => {
    const { act, profile, run, find } = fixture();
    find.mockReturnValue(cli);
    const input = { action: 'loginStatus', kind: 'codex', profileId: 'one' } as const;
    const valid = profile('one');
    for (const overrides of [{ enabled: false }, { kind: 'custom' as const }, { id: 'two' }, { command: 'alt-codex' },
      { command: resolve('fixture', 'other.exe') }, { command: '../codex' }]) {
      profile.mockReturnValueOnce({ ...valid, ...overrides });
      expect(await act(input)).toBe('notChecked');
    }
    expect(run).not.toHaveBeenCalled();
    expect(await act(input)).toBe('signedIn');
    expect(run).toHaveBeenCalledExactlyOnceWith(cli, ['login', 'status'], 12_000);
    run.mockResolvedValueOnce(1).mockResolvedValueOnce(2).mockResolvedValueOnce('timeout');
    expect(await act({ action: 'loginStatus', kind: 'claude' })).toBe('unconfirmed');
    expect(run).toHaveBeenLastCalledWith(cli, ['auth', 'status'], 12_000);
    expect(await act(input)).toBe('failed');
    expect(await act(input)).toBe('timeout');
    profile.mockReturnValue({ ...valid, command: cli.executable });
    expect(await act(input)).toBe('signedIn');
    expect(find).toHaveBeenLastCalledWith(cli.executable);
  });

  it('uses a synthetic process with no stdin, output, or project directory', async () => {
    const launcher = { executable: process.execPath, prefixArgs: ['-e'] };
    const script = [
      "if (!require('node:path').basename(process.cwd()).startsWith('branchloom-program-')) process.exit(2)",
      "console.log('private test output')",
      "console.error('private test error')",
      "process.stdin.resume().on('end', () => process.exit(7))",
    ].join(';');
    expect(await runProgramCheck(launcher, [script], 10_000)).toBe(7);
    expect(await runProgramCheck(launcher, ['setTimeout(() => {}, 4000)'], 100)).toBe('timeout');
  });

  it('only accepts local file selections, never relative commands, folders, or arbitrary scripts', () => {
    expect(checkedProgramPath(process.execPath)).toBe(process.execPath);
    expect(() => checkedProgramPath('codex')).toThrow();
    expect(() => checkedProgramPath(dirname(process.execPath))).toThrow();
    expect(() => checkedProgramPath(process.execPath + '\n')).toThrow();
    expect(() => checkedProgramPath(resolve('fixture', 'missing.exe'))).toThrow();
  });

  it.skipIf(process.platform !== 'win32')('discovers the per-user WinGet links when the running app still has an old PATH', () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-link-'));
    try {
      const links = join(root, 'Microsoft', 'WinGet', 'Links');
      mkdirSync(links, { recursive: true });
      const env = { LOCALAPPDATA: root, PATH: '', Path: '' };
      for (const kind of ['codex', 'claude', 'other']) {
        const file = join(links, kind + '.exe');
        writeFileSync(file, 'synthetic placeholder');
        expect(resolveAgentLauncher(kind, env)).toEqual(kind === 'other' ? null : { executable: file, prefixArgs: [] });
      }
    } finally { rmSync(root, { force: true, recursive: true }); }
  });

  it.skipIf(process.platform !== 'win32')('discovers Claude Code in its WinGet package when Windows allowed no link', () => {
    const root = mkdtempSync(join(tmpdir(), 'branchloom-package-'));
    try {
      const env = { LOCALAPPDATA: root, PATH: '', Path: '' };
      const place = (folder: string) => {
        const file = join(root, 'Microsoft', 'WinGet', folder, 'claude.exe');
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, 'synthetic placeholder');
        return file;
      };
      place(join('Packages', 'Other.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe'));
      expect(resolveAgentLauncher('claude', env)).toBeNull();
      const packaged = place(join('Packages', 'Anthropic.ClaudeCode_Microsoft.Winget.Source_8wekyb3d8bbwe'));
      expect(resolveAgentLauncher('claude', env)).toEqual({ executable: packaged, prefixArgs: [] });
      expect(resolveAgentLauncher('codex', env)).toBeNull();
      const linked = place('Links');
      expect(resolveAgentLauncher('claude', env)).toEqual({ executable: linked, prefixArgs: [] });
    } finally { rmSync(root, { force: true, recursive: true }); }
  });
});

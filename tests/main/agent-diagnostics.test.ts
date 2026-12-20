import { describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { detectAgents, readVersion, resolveAgentLauncher, resolveExecutable } from '../../src/main/cli';
import { passiveAgentLookup } from '../../src/main/agent-availability';
import type { AgentPreset } from '../../src/shared/types';

describe('local agent diagnostics', () => {
  it('resolves only active saved IDs, caches standard lookups briefly and keeps custom paths out of that cache', () => {
    const profile: AgentPreset = { id: 'one', name: 'Test', kind: 'codex', command: 'codex', args: [], enabled: true, model: null };
    const profiles = [profile, { ...profile, id: 'two' }, { ...profile, id: 'disabled', enabled: false },
      { ...profile, id: 'custom', kind: 'custom' as const, command: process.execPath }];
    const resolve = vi.fn(() => ({ executable: process.execPath, prefixArgs: [] }));
    let time = 0;
    const lookup = passiveAgentLookup(() => profiles, { PATH: '', LOCALAPPDATA: '' }, () => time, resolve);
    const selected = { profileIds: ['one', 'disabled', 'two', 'unknown'] };
    expect(lookup(selected).map(row => row.profileId)).toEqual(['one', 'two']);
    expect(resolve).toHaveBeenCalledOnce();
    expect(lookup(selected)[0]).toMatchObject({ status: 'found', version: null });
    expect(resolve).toHaveBeenCalledOnce();
    expect(lookup({ profileIds: ['disabled', 'stale'] })).toEqual([]);
    expect(() => lookup({ profileIds: [null as never] })).toThrow();
    lookup({ ...selected, refresh: true });
    time += 20_000;
    lookup(selected);
    expect(resolve).toHaveBeenCalledTimes(3);
    lookup({ profileIds: ['custom'] });
    lookup({ profileIds: ['custom'] });
    expect(resolve).toHaveBeenCalledTimes(5);
    profile.enabled = false;
    expect(lookup(selected).map(row => row.profileId)).toEqual(['two']);
  });

  it('reads a real local version without a shell', async () => {
    const result = await readVersion({ executable: process.execPath, prefixArgs: [] }, 10_000, process.env);
    expect(result).toMatchObject({ status: 'ready' });
    expect(result.version).toMatch(/^v\d/);
  });

  it('reports a hung and a failing process distinctly', async () => {
    const hung = await readVersion({ executable: process.execPath, prefixArgs: [] }, 150, process.env, ['-e', 'setTimeout(() => {}, 10000)']);
    const failed = await readVersion({ executable: process.execPath, prefixArgs: [] }, 10_000, process.env, ['-e', 'process.exit(2)']);
    expect(hung).toEqual({ status: 'timeout', version: null });
    expect(failed).toEqual({ status: 'error', version: null });
  });

  it('checks saved custom commands by path without running them', async () => {
    const profile: AgentPreset = { id: 'custom-id', name: 'Fixture', kind: 'custom', command: process.execPath, args: ['-e', 'process.exit(42)'], model: null, enabled: true };
    const env = { ...process.env, PATH: '', Path: '', LOCALAPPDATA: '', HOME: '' };
    const results = await detectAgents([profile], env);
    expect(results).toHaveLength(5);
    expect(results.slice(0, 4).map((item) => item.status)).toEqual(['missing', 'missing', 'missing', 'missing']);
    expect(results[4]).toMatchObject({ profileId: 'custom-id', status: 'found', available: true, version: null });
    const renamed = await detectAgents([{ ...profile, id: 'renamed', kind: 'codex' }], env);
    expect(renamed[4]).toMatchObject({ profileId: 'renamed', status: 'found', available: true, version: null });
  });

  it.skipIf(process.platform !== 'win32')('detects an agy-shaped Node shim and probes its version without a model call', async () => {
    const root = mkdtempSync(join(tmpdir(), 'jarvis-agy-fixture-'));
    try {
      const log = join(root, 'calls');
      writeFileSync(join(root, 'agy.cjs'), `require('node:fs').appendFileSync(${JSON.stringify(log)}, 'probe'); if (process.argv[2] === "--version") console.log("agy-fixture 1.0.0"); else process.exit(7);`);
      writeFileSync(join(root, 'agy.cmd'), '@echo off\r\n"%~dp0\\node.exe" "%~dp0\\agy.cjs" %*\r\n');
      const env = { ...process.env, PATH: `${root}${delimiter}${dirname(process.execPath)}`, Path: '', LOCALAPPDATA: '' };
      const profile: AgentPreset = { id: 'one', name: 'AGY', kind: 'antigravity', command: 'agy', enabled: true, args: [], model: null };
      const profiles = [profile, { ...profile, id: 'two' }, { ...profile, id: 'disabled', enabled: false }];
      const passive = passiveAgentLookup(() => profiles, env);
      expect(passive().map(row => row.status)).toEqual(['missing', 'missing', 'missing', 'found', 'found', 'found']);
      const results = await detectAgents(profiles, env);
      expect(results[3]).toMatchObject({ kind: 'antigravity', command: 'agy', status: 'ready', available: true, version: 'agy-fixture 1.0.0' });
      expect(results.slice(4).map(row => row.profileId)).toEqual(['one', 'two']);
      expect(await detectAgents(profiles, env, { profileIds: ['disabled', 'other'] })).toEqual([]);
      await expect(detectAgents(profiles, env, {} as never)).rejects.toThrow();
      expect(readFileSync(log, 'utf8')).toBe('probe');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform !== 'win32')('finds the official Windows install path when PATH has not refreshed', () => {
    const root = mkdtempSync(join(tmpdir(), 'jarvis-agy-install-'));
    try {
      const binary = join(root, 'agy', 'bin', 'agy.exe');
      mkdirSync(join(root, 'agy', 'bin'), { recursive: true });
      writeFileSync(binary, 'synthetic binary placeholder');
      expect(resolveExecutable('agy', { PATH: '', Path: '', LOCALAPPDATA: root })).toBe(binary);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform !== 'win32')('unwraps only the official Codex WinGet shim into its native executable', () => {
    const localAppData = mkdtempSync(join(tmpdir(), 'branchloom-codex-shim-'));
    try {
      const shimDirectory = join(localAppData, 'CodexCLI', 'bin');
      const packageDirectory = join(localAppData, 'Microsoft', 'WinGet', 'Packages', 'OpenAI.Codex_Microsoft.Winget.Source_fixture');
      const target = join(packageDirectory, 'codex-x86_64-pc-windows-msvc.exe');
      mkdirSync(shimDirectory, { recursive: true });
      mkdirSync(packageDirectory, { recursive: true });
      writeFileSync(target, 'synthetic executable placeholder');
      const shim = join(shimDirectory, 'codex.cmd');
      const env = { ...process.env, PATH: '', Path: '', LOCALAPPDATA: localAppData };
      const officialWrapper = `@echo off\r\n"${target}" %*\r\n`;
      writeFileSync(shim, officialWrapper);
      expect(resolveAgentLauncher(shim, env)).toEqual({ executable: target, prefixArgs: [] });
      expect(resolveAgentLauncher('codex', env)).toEqual({ executable: target, prefixArgs: [] });

      writeFileSync(shim, `${officialWrapper}echo SHOULD_NOT_RUN\r\n`);
      expect(resolveAgentLauncher(shim, env)).toBeNull();
      expect(resolveAgentLauncher('codex', env)).toBeNull();
      writeFileSync(join(shimDirectory, 'unexpected.cjs'), 'throw Error()');
      writeFileSync(shim, '@echo off\r\n"%~dp0\\node.exe" "%~dp0\\unexpected.cjs" %*\r\n');
      expect(resolveAgentLauncher('codex', { ...env, PATH: dirname(process.execPath) })).toBeNull();
      writeFileSync(shim, `@echo off\r\n"${process.execPath}" %*\r\n`);
      expect(resolveAgentLauncher(shim, env)).toBeNull();
      writeFileSync(shim, officialWrapper);
      rmSync(target);
      expect(resolveAgentLauncher(shim, env)).toBeNull();
    } finally {
      rmSync(localAppData, { recursive: true, force: true });
    }
  });
});

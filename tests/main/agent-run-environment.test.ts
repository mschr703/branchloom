import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { agentProbeEnvironment, cardAgentEnvironment } from '../../src/main/agent-run-environment';
import { readVersion } from '../../src/main/cli';
import { runLocalMemberProcess } from '../../src/main/team-member-worker';

afterEach(() => vi.unstubAllEnvs());

it('selects only the requested CLI login and a clean absolute search path without carrying over process flags', () => {
  const root = tmpdir();
  const env = {
    HOME: root, Path: ['.', '', 'tools', join(root, 'node_modules', '.bin'), root].join(delimiter),
    NODE_OPTIONS: 'never', GIT_CONFIG_COUNT: '2', GIT_CONFIG_VALUE_0: 'never', GIT_SSH_COMMAND: 'never',
    BRANCHLOOM_RUN: 'never', BRANCHLOOM_TEAM_TOKEN: 'never', BRANCHLOOM_STUDIO_TOKEN: 'never',
    BRANCHLOOM_AGENT_BROWSER_TOKEN: 'never', UNRELATED_CREDENTIAL: 'never', SERVICE_CONFIG: 'never',
    CODEX_HOME: root, OPENAI_API_KEY: 'synthetic-A', CLAUDE_CONFIG_DIR: root, ANTHROPIC_API_KEY: 'synthetic-B',
    GEMINI_API_KEY: 'synthetic-C',
  };
  const probe = { HOME: root, PATH: root };
  const base = process.platform === 'win32' ? { ...probe, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.longpaths',
    GIT_CONFIG_VALUE_0: 'true' } : probe;
  expect(cardAgentEnvironment('custom', env)).toEqual(base);
  expect(cardAgentEnvironment('antigravity', env)).toEqual(base);
  expect(cardAgentEnvironment('codex', env)).toEqual({ ...base, CODEX_HOME: root, OPENAI_API_KEY: 'synthetic-A' });
  expect(cardAgentEnvironment('claude', env)).toEqual({ ...base, CLAUDE_CONFIG_DIR: root, ANTHROPIC_API_KEY: 'synthetic-B' });
  expect(cardAgentEnvironment('gemini', env)).toEqual({ ...base, GEMINI_API_KEY: 'synthetic-C' });
  expect(agentProbeEnvironment('codex', env)).toEqual({ ...probe, CODEX_HOME: root });
  expect(env.NODE_OPTIONS).toBe('never');
});

it('does not pass any login or parent bridge to a real version probe', async () => {
  const env = { ...process.env, OPENAI_API_KEY: 'synthetic', BRANCHLOOM_TEAM_TOKEN: 'stale', UNRELATED_CREDENTIAL: 'private' };
  const result = await readVersion({ executable: process.execPath, prefixArgs: [] }, 10_000, env,
    ['-e', "const e=process.env; console.log(e.OPENAI_API_KEY || e.BRANCHLOOM_TEAM_TOKEN || e.UNRELATED_CREDENTIAL ? 'leaked' : 'safe')"]);
  expect(result).toEqual({ status: 'ready', version: 'safe' });
});

it('runs five real team child processes with distinct grants and no inherited secrets', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'branchloom-process-'));
  vi.stubEnv('UNRELATED_CREDENTIAL', 'private');
  vi.stubEnv('BRANCHLOOM_TEAM_TOKEN', 'old');
  vi.stubEnv('BRANCHLOOM_STUDIO_TOKEN', 'old');
  vi.stubEnv('GIT_CONFIG_COUNT', '91');
  vi.stubEnv('GIT_CONFIG_VALUE_0', 'old');
  vi.stubEnv('OPENAI_API_KEY', 'other');
  vi.stubEnv('ANTHROPIC_API_KEY', 'synthetic');
  const program = [
    "const e = process.env;",
    "if (e.UNRELATED_CREDENTIAL || e.OPENAI_API_KEY || e.BRANCHLOOM_STUDIO_TOKEN) process.exit(10);",
    "if (e.BRANCHLOOM_TEAM_TOKEN !== process.argv[1]) process.exit(11);",
    "if (e.GIT_CONFIG_VALUE_0==='old' || e.GIT_CONFIG_COUNT==='91' || !e.GIT_CONFIG_KEY_0) process.exit(12);",
    "if (process.platform === 'win32' && (e.GIT_CONFIG_KEY_0 !== 'core.longpaths' || e.GIT_CONFIG_VALUE_0 !== 'true' || !e.GIT_CONFIG_KEY_1?.includes('pushInsteadOf'))) process.exit(14);",
    "if (e.ANTHROPIC_API_KEY !== 'synthetic' || e.GIT_TERMINAL_PROMPT !== '0') process.exit(13);",
  ].join('\n');
  try {
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) =>
      runLocalMemberProcess({ executable: process.execPath, agentKind: 'claude', commands: true, cwd,
        args: ['-e', program, 'test-' + i], teamEnvironment: { BRANCHLOOM_TEAM_URL: 'http://localhost', BRANCHLOOM_TEAM_TOKEN: 'test-' + i } })));
    expect(results).toEqual([0, 0, 0, 0, 0]);
  } finally { rmSync(cwd, { force: true, recursive: true, maxRetries: 3 }); }
}, 30_000);

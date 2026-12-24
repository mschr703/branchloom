import { describe, expect, it } from 'vitest';
import { buildAgentArgs } from '../../src/main/cli';
import { readOnlyAgent } from '../../src/main/phase-access';
import { memberLaunchArgs } from '../../src/main/team-member-agent';
import type { AgentPreset } from '../../src/shared/types';

const claude = (...args: string[]): AgentPreset => ({ id: 'claude', name: 'Claude Code', kind: 'claude', command: 'claude', args, model: null, enabled: true });
const launch = (agent: AgentPreset) => buildAgentArgs(agent, 'Synthetic task', 'one-shot');

describe('the rights of Claude Code in a run nobody watches', () => {
  it('may change files in the project folder, because nobody is there to allow it', () => {
    expect(launch(claude())).toEqual(['--permission-mode', 'acceptEdits', '-p', 'Synthetic task']);
    expect(launch(claude('--verbose'))).toEqual(['--verbose', '--permission-mode', 'acceptEdits', '-p', 'Synthetic task']);
  });

  it('gets the same rights for a team card and none in a column that only allows reading', () => {
    const launcher = { executable: '/bin/claude', prefixArgs: [] };
    expect(memberLaunchArgs(claude(), launcher, 'Synthetic task', null, false, '/tmp')).toEqual(['--permission-mode', 'acceptEdits', '-p', 'Synthetic task']);
    const reading = memberLaunchArgs(claude('--add-dir', '/data'), launcher, 'Synthetic task', null, true, '/tmp');
    expect(reading).not.toContain('acceptEdits');
    expect(reading.slice(-4)).toEqual(['--permission-mode', 'default', '-p', 'Synthetic task']);
    expect(launch(readOnlyAgent(claude('--dangerously-skip-permissions')))).not.toContain('acceptEdits');
  });

  it('leaves a conversation somebody watches as it is', () => {
    expect(buildAgentArgs(claude('--dangerously-skip-permissions', '--add-dir', '/data'), 'Synthetic task', 'interactive')).toEqual(['--dangerously-skip-permissions', '--add-dir', '/data']);
  });

  it('keeps the mode that stands in the profile', () => {
    for (const own of [['--permission-mode', 'plan'], ['--permission-mode=auto'], ['--permission-mode', 'acceptEdits']])
      expect(launch(claude(...own))).toEqual([...own, '-p', 'Synthetic task']);
  });

  it.each([
    ['--dangerously-skip-permissions'], ['--allow-dangerously-skip-permissions'], ['--permission-mode', 'bypassPermissions'], ['--permission-mode=bypassPermissions'],
    ['--permission-mode', 'bypassPermissions', '--permission-mode', 'plan'], ['--add-dir', '/data'], ['--add-dir=/data'], ['--add-dir', '/data', '--permission-mode', 'auto'],
  ])('does not start with %s %s, which reaches further than the project folder', (...args) => {
    expect(() => launch(claude(...args))).toThrow(/^Automatische Läufe mit Claude Code starten nicht mit dem Profilargument --/);
  });

  it('allows another folder where the profile changes nothing', () => {
    expect(launch(claude('--add-dir', '/data', '--permission-mode', 'plan'))).toEqual(['--add-dir', '/data', '--permission-mode', 'plan', '-p', 'Synthetic task']);
  });
});

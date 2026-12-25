import { describe, expect, it } from 'vitest';
import { buildAgentArgs } from '../../src/main/cli';
import { readOnlyAgent } from '../../src/main/phase-access';
import { memberLaunchArgs } from '../../src/main/team-member-agent';
import { worksAlone } from '../../src/shared/agent-run-rights';
import type { AgentPreset } from '../../src/shared/types';

const claude = (...args: string[]): AgentPreset => ({ id: 'claude', name: 'Claude Code', kind: 'claude', command: 'claude', args, model: null, enabled: true });
/** Tokens, tools and cost come only with the event stream. */
const stream = ['--output-format', 'stream-json', '--verbose'];
const launch = (agent: AgentPreset) => buildAgentArgs(agent, 'Synthetic task', 'one-shot');

describe('the rights of Claude Code in a run nobody watches', () => {
  it('may change files in the project folder, because nobody is there to allow it', () => {
    expect(launch(claude())).toEqual(['--permission-mode', 'acceptEdits', ...stream, '-p', 'Synthetic task']);
    expect(launch(claude('--verbose'))).toEqual(['--verbose', '--permission-mode', 'acceptEdits', '--output-format', 'stream-json', '-p', 'Synthetic task']);
  });

  it('gets the same rights for a team card and none in a column that only allows reading', () => {
    const launcher = { executable: '/bin/claude', prefixArgs: [] };
    expect(memberLaunchArgs(claude(), launcher, 'Synthetic task', null, false, '/tmp')).toEqual(['--permission-mode', 'acceptEdits', ...stream, '-p', 'Synthetic task']);
    const reading = memberLaunchArgs(claude('--add-dir', '/data'), launcher, 'Synthetic task', null, true, '/tmp');
    expect(reading).not.toContain('acceptEdits');
    expect(reading.slice(-7)).toEqual(['--permission-mode', 'default', ...stream, '-p', 'Synthetic task']);
    expect(launch(readOnlyAgent(claude('--dangerously-skip-permissions')))).not.toContain('acceptEdits');
  });

  it('leaves the rights of a conversation somebody watches as they are and hands the task over with the start', () => {
    const own = ['--dangerously-skip-permissions', '--add-dir', '/data'];
    // Behind the two dashes a task may begin with one, and no option in front of them takes it for its own value.
    expect(buildAgentArgs(claude(...own), '- Synthetic task\nsecond line', 'interactive')).toEqual([...own, '--', '- Synthetic task\nsecond line']);
    expect(buildAgentArgs(claude(...own), '', 'interactive')).toEqual(own);
    expect(buildAgentArgs(claude(), 'Synthetic task', 'interactive', undefined, { model: 'synthetic-model', effort: 'high' }))
      .toEqual(['--model', 'synthetic-model', '--effort', 'high', '--', 'Synthetic task']);
  });

  it('works on a card by itself unless the profile reaches further or only plans', () => {
    expect([claude(), claude('--permission-mode', 'acceptEdits'), claude('--dangerously-skip-permissions'), claude('--add-dir', '/data'), claude('--permission-mode', 'plan'),
      { ...claude(), kind: 'codex' as const }].map(worksAlone)).toEqual([true, true, false, false, false, false]);
  });

  it('keeps the mode that stands in the profile', () => {
    for (const own of [['--permission-mode', 'plan'], ['--permission-mode=auto'], ['--permission-mode', 'acceptEdits']])
      expect(launch(claude(...own))).toEqual([...own, ...stream, '-p', 'Synthetic task']);
  });

  it.each([
    ['--dangerously-skip-permissions'], ['--allow-dangerously-skip-permissions'], ['--permission-mode', 'bypassPermissions'], ['--permission-mode=bypassPermissions'],
    ['--permission-mode', 'bypassPermissions', '--permission-mode', 'plan'], ['--add-dir', '/data'], ['--add-dir=/data'], ['--add-dir', '/data', '--permission-mode', 'auto'],
  ])('does not start with %s %s, which reaches further than the project folder', (...args) => {
    expect(() => launch(claude(...args))).toThrow(/^Automatische Läufe mit Claude Code starten nicht mit dem Profilargument --/);
  });

  it('allows another folder where the profile changes nothing', () => {
    expect(launch(claude('--add-dir', '/data', '--permission-mode', 'plan'))).toEqual(['--add-dir', '/data', '--permission-mode', 'plan', ...stream, '-p', 'Synthetic task']);
  });

  it('keeps an output form that stands in the profile', () => {
    for (const own of [['--output-format', 'text'], ['--output-format=json']])
      expect(launch(claude(...own))).toEqual([...own, '--permission-mode', 'acceptEdits', '-p', 'Synthetic task']);
  });
});

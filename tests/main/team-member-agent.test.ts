import { expect, it } from 'vitest';
import { memberLaunchArgs, memberRunAgent } from '../../src/main/team-member-agent';
import type { AgentPreset } from '../../src/shared/types';

const profile = (kind: AgentPreset['kind'], more: Partial<AgentPreset> = {}): AgentPreset =>
  ({ id: 'p', name: 'Profil', kind, command: kind, args: [], model: 'profil-modell', enabled: true, ...more });

it('uses the model and level of the card and keeps the profile without them', () => {
  expect(memberRunAgent(profile('claude'), { model: 'opus[1m]', effort: 'high' })).toEqual({ agent: profile('claude', { model: 'opus[1m]' }), effort: 'high' });
  expect(memberRunAgent(profile('codex'), {})).toEqual({ agent: profile('codex'), effort: null });
  expect(memberRunAgent(null, {})).toEqual({ agent: null, effort: null });
});

it('starts nothing with a model or level that the program cannot take', () => {
  for (const model of ['--yolo', 'a b', '', 5]) expect(() => memberRunAgent(profile('codex'), { model: model as string })).toThrow('Modell');
  expect(() => memberRunAgent(profile('custom'), { model: 'opus' })).toThrow('Modell');
  expect(() => memberRunAgent(profile('claude'), { effort: 'ultra' })).toThrow('Denkstufe');
  expect(() => memberRunAgent(profile('gemini'), { effort: 'low' })).toThrow('Denkstufe');
  expect(() => memberRunAgent(profile('codex', { enabled: false }), {})).toThrow('disabled');
});

it('takes the means to write away from a run that only reads, whatever the profile says', () => {
  const launcher = { executable: '/bin/agent', prefixArgs: ['wrapper.js'] };
  const args = (kind: AgentPreset['kind'], own: string[], readOnly: boolean) => memberLaunchArgs(profile(kind, { args: own }), launcher, 'Aufgabe', 'high', readOnly, '/work');
  const codex = args('codex', ['--approve-for-me', '--sandbox', 'workspace-write'], true);
  expect(codex[0]).toBe('wrapper.js');
  expect(codex[codex.indexOf('--sandbox') + 1]).toBe('read-only');
  expect(codex).toEqual(expect.arrayContaining(['exec', '--ignore-user-config', '-m', 'profil-modell']));
  expect(codex.join(' ')).toContain('--disable apps --disable plugins');
  expect(codex.join(' ')).not.toMatch(/workspace-write|approve-for-me/);
  expect(codex.at(-1)).toBe('Aufgabe');
  expect(args('codex', [], false)).toContain('--approve-for-me');
  expect(args('claude', ['--permission-mode', 'acceptEdits'], true)).toEqual(expect.arrayContaining(['--disallowedTools=mcp__*', '--permission-mode', 'default']));
  expect(args('claude', ['--permission-mode', 'acceptEdits'], false)).toContain('acceptEdits');
  expect(() => args('gemini', [], true)).toThrow('nur Lesen');
});

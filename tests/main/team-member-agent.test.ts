import { expect, it } from 'vitest';
import { memberRunAgent } from '../../src/main/team-member-agent';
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

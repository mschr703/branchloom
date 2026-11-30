import { expect, it, vi } from 'vitest';
import { memberAgentPreferenceKey, readMemberAgentPreference, saveMemberAgentPreference } from '../../src/renderer/member-agent-preference';

it('scopes a local agent choice to a workspace, project, and member', () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); } };
  saveMemberAgentPreference(storage, 'team', 'project-a', 'member-a', 'local-agent');
  expect(readMemberAgentPreference(storage, 'team', 'project-a', 'member-a')).toBe('local-agent');
  expect(readMemberAgentPreference(storage, 'team', 'project-b', 'member-a')).toBeNull();
  expect(readMemberAgentPreference(storage, 'team', 'project-a', 'member-b')).toBeNull();
  expect(readMemberAgentPreference(storage, 'other-team', 'project-a', 'member-a')).toBeNull();
  expect(memberAgentPreferenceKey('team:a', 'project', 'member')).not.toBe(
    memberAgentPreferenceKey('team', 'a:project', 'member'));
});

it('keeps agent selection usable when browser storage is blocked', () => {
  const storage = { getItem: vi.fn(() => { throw new Error('blocked'); }),
    setItem: vi.fn(() => { throw new Error('blocked'); }) };
  expect(readMemberAgentPreference(storage, 'team', 'project', 'member')).toBeNull();
  expect(() => saveMemberAgentPreference(storage, 'team', 'project', 'member', 'agent')).not.toThrow();
});

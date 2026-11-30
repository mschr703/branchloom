import { describe, expect, it } from 'vitest';
import { TeamMemberActivityBuffer } from '../../src/main/team-member-activity-buffer';

describe('device-local member activity', () => {
  it('keeps a bounded recent transcript for its exact member and run', () => {
    const buffer = new TeamMemberActivityBuffer();
    const base = { workspaceId: 'workspace-a', projectId: 'project-a', cardId: 'card-a',
      actorId: 'member-a', runId: 'run-a' };
    buffer.append({ ...base, type: 'output', data: 'x'.repeat(13_000) });
    buffer.append({ ...base, type: 'raw', data: 'r'.repeat(13_000) });
    buffer.append({ ...base, type: 'state', data: 'working' });
    const activity = buffer.forMember({ workspaceId: 'workspace-a', projectId: 'project-a', actorId: 'member-a' });
    expect(activity['card-a']).toMatchObject({ actorId: 'member-a', runId: 'run-a', state: 'working' });
    expect(activity['card-a'].output).toHaveLength(12_000);
    expect(activity['card-a'].raw).toHaveLength(12_000);
    expect(buffer.forMember({ workspaceId: 'workspace-a', projectId: 'project-a', actorId: 'member-b' })).toEqual({});
    expect(buffer.forMember({ workspaceId: 'workspace-a', projectId: 'project-b', actorId: 'member-a' })).toEqual({});
    buffer.append({ ...base, runId: 'run-b', type: 'output', data: 'new run' });
    expect(buffer.forMember({ workspaceId: 'workspace-a', projectId: 'project-a', actorId: 'member-a' })['card-a'])
      .toEqual({ actorId: 'member-a', runId: 'run-b', output: 'new run', raw: '', state: '' });
  });

  it('evicts the oldest card when more than eight are observed', () => {
    const buffer = new TeamMemberActivityBuffer();
    for (let index = 0; index < 9; index++) buffer.append({ workspaceId: 'workspace', projectId: 'project',
      cardId: `card-${index}`, actorId: 'member', runId: `run-${index}`, type: 'state', data: 'running' });
    const activity = buffer.forMember({ workspaceId: 'workspace', projectId: 'project', actorId: 'member' });
    expect(Object.keys(activity)).toHaveLength(8);
    expect(activity['card-0']).toBeUndefined();
    expect(activity['card-8']?.state).toBe('running');
  });
});

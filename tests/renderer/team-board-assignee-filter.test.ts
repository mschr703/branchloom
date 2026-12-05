import { expect, it } from 'vitest';
import { effectiveTeamBoardAssigneeFilter, readTeamBoardAssigneeFilter,
  saveTeamBoardAssigneeFilter, teamBoardAssigneeMatches } from '../../src/renderer/team-board-assignee-filter';

const own = '00000000-0000-4000-8000-000000000097';
const other = '00000000-0000-4000-8000-000000000098';

it('stores only member IDs in a personal workspace/project scope and rejects stale or missing identities', () => {
  const saved = new Map<string, string>();
  const storage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => { saved.set(key, value); } };
  const scope = `team:workspace:project:${own}`;
  saveTeamBoardAssigneeFilter(storage, scope, `member:${other}`);
  expect(readTeamBoardAssigneeFilter(storage, scope)).toBe(`member:${other}`);
  expect(readTeamBoardAssigneeFilter(storage, `team:workspace:project:${other}`)).toBe('all');
  expect(readTeamBoardAssigneeFilter(storage, `team:workspace:other-project:${own}`)).toBe('all');
  expect(effectiveTeamBoardAssigneeFilter(`member:${other}`, own, [other])).toBe(`member:${other}`);
  expect(effectiveTeamBoardAssigneeFilter(`member:${other}`, own, [])).toBe('all');
  expect(effectiveTeamBoardAssigneeFilter(`member:${other}`, null, [other])).toBe('all');
  saveTeamBoardAssigneeFilter(storage, scope, 'member:Alex' as `member:${string}`);
  expect(readTeamBoardAssigneeFilter(storage, scope)).toBe(`member:${other}`);
  expect([...saved.values()]).toEqual([`member:${other}`]);
});

it('matches only the chosen exact assignee or an unassigned card', () => {
  expect(teamBoardAssigneeMatches(own, 'all')).toBe(true);
  expect(teamBoardAssigneeMatches(own, `member:${own}`)).toBe(true);
  expect(teamBoardAssigneeMatches(other, `member:${own}`)).toBe(false);
  expect(teamBoardAssigneeMatches(null, 'unassigned')).toBe(true);
  expect(teamBoardAssigneeMatches(own, 'unassigned')).toBe(false);
});

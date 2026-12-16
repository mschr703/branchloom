import { expect, it } from 'vitest';
import { isTeamJoinLaunch, officialTeamOrigin, teamServiceOrigin } from '../../src/main/team-entry';
import { cloudAccountOrigin, profileForDistribution } from '../../src/main/cloud-account-origin';

it('keeps the normal desktop profile and selects a fixed service independently of the invitation', () => {
  expect(cloudAccountOrigin(officialTeamOrigin)).toBe('https://team.gitbranchloom.com');
  expect(teamServiceOrigin(null, false)).toBe(officialTeamOrigin);
  expect(teamServiceOrigin(null, true)).toBeNull();
  const dedicated = 'https://other.example.test';
  expect(teamServiceOrigin(dedicated, false)).toBe(dedicated);
  expect(profileForDistribution('root', true, null)).toBe(profileForDistribution('root', false, null));
  expect(profileForDistribution('root', true, dedicated)).not.toBe(profileForDistribution('root', true, null));
});

it('accepts only a request to open the form, with no supplied server, code or credentials', () => {
  expect(isTeamJoinLaunch(['app', 'branchloom://join'])).toBe(true);
  expect(isTeamJoinLaunch(['app', '--', 'branchloom://join/'])).toBe(true);
  for (const bad of ['branchloom://join?code=0000', 'branchloom://join#token', 'branchloom://join@elsewhere',
    'https://join', 'branchloom://join/path', 'branchloom://join:42', 'branchloom://join\n']) {
    expect(isTeamJoinLaunch(['app', bad])).toBe(false);
  }
  expect(isTeamJoinLaunch(['app', 'branchloom://join', 'branchloom://other'])).toBe(false);
});

import { expect, it } from 'vitest';
import { isTeamSilence, teamOutage } from '../../src/shared/team-outage';

const failed = (status: number) => `Coordinator request failed (HTTP ${status}).`;

it.each([teamOutage('https://team.example/cloud'), teamOutage('https://team.example'), failed(429), failed(500), failed(502), failed(503), failed(504)])(
  'waits for a team server that says "%s"', message => {
    expect(isTeamSilence(new Error(message))).toBe(true);
  });

it.each(['Team access was revoked or is unavailable.', 'Team action is not permitted for this project.', 'Team data changed. Reload before retrying.', failed(400), failed(404), failed(409)])(
  'takes "%s" for an answer', message => {
    expect(isTeamSilence(new Error(message))).toBe(false);
  });

it('does not take anything but an error for silence', () => {
  expect([undefined, null, failed(502), { message: failed(502) }].map(isTeamSilence)).toEqual([false, false, false, false]);
});

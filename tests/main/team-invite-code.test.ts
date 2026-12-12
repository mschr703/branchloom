import { describe, expect, it } from 'vitest';
import { checkedCoordinatorUrl } from '../../src/main/team-connection-store';
import { makeTeamInviteCode, readTeamInviteCode } from '../../src/shared/team-invite-code';

const secret = 'a'.repeat(43);

describe('one-value team invitation', () => {
  it.each(['https://team.example.org', 'https://62.83.156.249', 'http://127.0.0.1:4567',
    'http://100.73.95.17:4567'])('round-trips an allowed coordinator origin without weakening the secret', (origin) => {
    const code = makeTeamInviteCode(origin, secret);
    expect(code).toMatch(/^BL1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
    expect(readTeamInviteCode(code)).toEqual({ coordinatorUrl: origin, inviteSecret: secret });
    expect(checkedCoordinatorUrl(readTeamInviteCode(code).coordinatorUrl)).toBe(origin);
    expect(readTeamInviteCode(`  ${code}\n`)).toEqual({ coordinatorUrl: origin, inviteSecret: secret });
  });

  it('rejects malformed, truncated and noncanonical values before any network request', () => {
    const code = makeTeamInviteCode('https://team.example.org', secret);
    for (const invalid of ['', code.slice(0, -1), `${code}.extra`, code.replace('BL1.', 'BL2.'),
      code.replace(secret, 'b'.repeat(42)), 'x'.repeat(501)]) {
      expect(() => readTeamInviteCode(invalid)).toThrow('invalid');
    }
  });

  it('does not turn a code containing a foreign HTTP endpoint or URL credentials into a usable join', () => {
    for (const origin of ['http://evil.example.org', 'https://user:pass@team.example.org',
      'https://team.example.org/other']) {
      const code = makeTeamInviteCode(origin, secret);
      expect(() => checkedCoordinatorUrl(readTeamInviteCode(code).coordinatorUrl)).toThrow();
    }
  });
});

import { describe, expect, it } from 'vitest';
import { checkedCoordinatorUrl } from '../../src/main/team-connection-store';
import { cloudInvitePattern, makeTeamInviteCode, normalizeCloudInviteCode, readTeamInviteCode } from '../../src/shared/team-invite-code';

const secret = 'a'.repeat(43);

describe('cloud invitation input', () => {
  const grouped = '0123-4567-89AB-CDEF';
  const legacy = 'BLC1.' + 'xY_-'.repeat(10) + 'aBC';

  it('accepts user formatting only on input and preserves case-sensitive long codes', () => {
    for (const value of ['0123456789abcdef', '0123 4567 89aB cdef', ' 0123-4567 89ab-cdEF ', '0123\t4567 89ab cdef']) {
      expect(normalizeCloudInviteCode(value)).toBe(grouped);
      expect(cloudInvitePattern.test(value)).toBe(false);
    }
    for (const value of [grouped, 'GHJK-MNPQ-RSTV-WXYZ', legacy]) {
      expect(normalizeCloudInviteCode(' ' + value + '\n')).toBe(value);
      expect(cloudInvitePattern.test(value)).toBe(true);
      expect(() => readTeamInviteCode(value)).toThrow('invalid');
    }
  });

  it('rejects invalid letters, truncated codes, full URLs and ambiguous input', () => {
    for (const value of ['', grouped.slice(1), grouped + 'A', grouped + '-' + grouped, '0123-4567-89AB-CDß',
      '0123-4567-89AB-CDſF', 'https://team.example.org/' + grouped, '01234567\n89abcdef',
      legacy.toLowerCase(), legacy.slice(0, -1), legacy.replace('BLC1.', 'BLS1.'), legacy + '.extra',
      ...[...'IiLlOoUu'].map(letter => letter + grouped.slice(1))]) {
      expect(normalizeCloudInviteCode(value)).toBeNull();
      expect(cloudInvitePattern.test(value)).toBe(false);
    }
  });
});

describe('one-value team invitation', () => {
  it.each(['https://team.example.org', 'https://203.0.113.8', 'http://127.0.0.1:4567',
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

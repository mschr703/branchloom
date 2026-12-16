import { describe, expect, it } from 'vitest';
import { containsKnownCredential } from '../../src/main/team-member-content-scan';
import { assertSafeModelContext, redactSensitiveText, scanModelContext, sharedTeamTitle } from '../../src/main/sensitive-content';

const groups = ['0123', '4567', '89AB', 'CDEF'];
const code = groups.join('-');
const plain = groups.join('').toLowerCase();
const mask = '[ausgeblendet: Branchloom-Zugangscode]';

describe('compact invitation disclosure checks', () => {
  it('hides a copied code in shared content, even across a title cutoff', () => {
    const text = 'Karte (' + code + ')';
    expect(containsKnownCredential(text)).toBe(true);
    expect(redactSensitiveText(text)).toEqual({ text: 'Karte (' + mask + ')', redacted: true });
    expect(sharedTeamTitle('a'.repeat(145) + text)).toBe('[Sensitive title hidden]');
    expect(containsKnownCredential('docs/' + code + '.txt')).toBe(true);
    expect(containsKnownCredential(['GHJK', 'MNPQ', 'RSTV', 'WXYZ'].join('-').toLowerCase())).toBe(true);
  });

  it('identifies each occurrence without passing a code to the agent or echoing it in errors', () => {
    const url = 'https://team.example.test/cloud/join';
    const text = url + '\r\n' + plain + '\nEinladungscode: ' + code;
    const fields = [{ field: 'Karte', text }];
    expect(scanModelContext(fields)).toEqual([2, 3].map(line => ({ field: 'Karte', line, category: 'Branchloom-Zugangscode' })));
    expect(redactSensitiveText(text).text).toBe(url + '\r\n' + mask + '\nEinladungscode: ' + mask);
    expect(() => assertSafeModelContext(fields)).toThrow('Branchloom-Zugangscode');
    expect(() => assertSafeModelContext(fields)).not.toThrow(plain);
    expect(() => assertSafeModelContext(fields)).not.toThrow(code);
  });

  it('recognizes invitation labels and preserves their surrounding text', () => {
    for (const [prefix, value] of [
      ['Einladungscode: ', plain], ['Invitation code = ', plain], ['"inviteCode":"', plain],
      ['Kurzcode ', groups.join(' ')], ['invite_code=', code.toLowerCase()],
    ] as const) {
      expect(containsKnownCredential(prefix + value)).toBe(true);
      expect(redactSensitiveText(prefix + value).text).toBe(prefix + mask);
    }
  });

  it('allows ordinary identifiers, UUIDs, invalid symbols and incomplete codes', () => {
    for (const text of [
      'commit ' + plain, 'price 1234567890123456', '12345678-1234-4234-8123-123456789012',
      'prefix' + code, code + 'suffix', 'myinviteCode=' + plain, 'inviteCode=' + plain + '0',
      'Einladungscode: ' + plain.slice(1), ...[...'ILOU'].map(symbol => symbol + code.slice(1)),
    ]) {
      expect(containsKnownCredential(text)).toBe(false);
      expect(redactSensitiveText(text)).toEqual({ text, redacted: false });
    }
  });
});

import { expect, it } from 'vitest';
import { communityPageUrl } from '../../src/shared/community-page';

it('keeps community links fixed, including the official Discord invitation', () => {
  expect(communityPageUrl('discord')).toBe('https://discord.gg/cFXXkQjUV6');
  expect(communityPageUrl('repository')).toBe('https://github.com/mschr703/branchloom');
  expect(communityPageUrl('issues')).toBe('https://github.com/mschr703/branchloom/issues');
  expect(communityPageUrl('guide')).toBe('https://gitbranchloom.com/docs/');
  expect(communityPageUrl('license')).toBe('https://github.com/mschr703/branchloom/blob/main/LICENSE');
  expect(communityPageUrl('software')).toBe('https://github.com/mschr703/branchloom/blob/main/THIRD_PARTY_NOTICES.md');
});

it('rejects URLs, modified page names, inherited properties and non-string values', () => {
  for (const page of ['https://discord.gg/cFXXkQjUV6', 'https://example.com', 'discord/', 'discord ', 'Discord',
    'constructor', 'toString', '__proto__', null, ['discord'], { page: 'discord' }]) {
    expect(() => communityPageUrl(page)).toThrow('Unknown community page');
  }
});
